// <copyright file="ErasureService.cs" company="PlaceholderCompany">
// Copyright (c) PlaceholderCompany. All rights reserved.
// </copyright>

using AccountService.Configuration;
using AccountService.Data;
using AccountService.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AccountService.Helpers;

/// <summary>
/// Removes a deleted account's data in each configured target service (#803, #1090).
/// <see cref="Stage"/> records one erasure for each target with the delete. <see cref="DrainAsync"/>
/// calls one target and retries a failure on the next sweep. Only a 2xx answer completes an erasure,
/// so a target that is down, switched off or rejecting the key never loses the work and never reads
/// as done. A target outage never blocks the account delete.
/// </summary>
/// <param name="db">The account database.</param>
/// <param name="http">The client for the targets.</param>
/// <param name="caller">The shared internal key.</param>
/// <param name="options">The erasure options.</param>
/// <param name="timeProvider">The clock.</param>
/// <param name="logger">The logger.</param>
internal sealed partial class ErasureService(
    AccountDbContext db,
    HttpClient http,
    IOptions<InternalCallerOptions> caller,
    IOptions<ErasureOptions> options,
    TimeProvider timeProvider,
    ILogger<ErasureService> logger)
{
    /// <summary>
    /// Adds one pending row for each target to the context without saving. The caller's next save
    /// writes them with the account change, so the two cannot diverge.
    /// </summary>
    /// <param name="accountId">The deleted account.</param>
    internal void Stage(string accountId)
    {
        var now = timeProvider.GetUtcNow().UtcDateTime;
        foreach (var target in options.Value.ActiveTargets)
        {
            db.PendingErasures.Add(new PendingErasure
            {
                AccountId = accountId,
                Target = target.Name,
                CreatedAt = now,
                NextAttemptAt = now,
            });
        }
    }

    /// <summary>Calls one target for every account that is due. A failed call stays queued with a later retry time.</summary>
    /// <param name="target">The target to call. Other targets keep their own rows, counts and retry times.</param>
    /// <param name="cancellationToken">The cancellation token.</param>
    /// <returns>How many accounts the call completed.</returns>
    internal async Task<int> DrainAsync(ErasureTarget target, CancellationToken cancellationToken = default)
    {
        var settings = options.Value;
        var now = timeProvider.GetUtcNow().UtcDateTime;
        var due = await db.PendingErasures
            .Where(e => e.Target == target.Name && e.NextAttemptAt <= now)
            .OrderBy(e => e.NextAttemptAt)
            .Take(settings.BatchSize)
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);
        if (due.Count == 0)
        {
            return 0;
        }

        var key = caller.Value.Key;
        var done = 0;
        foreach (var row in due)
        {
            var failure = await this.CallAsync(target, row.AccountId, key, cancellationToken).ConfigureAwait(false);
            if (failure is null)
            {
                db.PendingErasures.Remove(row);
                done++;
            }
            else
            {
                row.Attempts++;
                row.NextAttemptAt = now + Backoff(row.Attempts, settings.MaxBackoff);
                LogFailed(logger, target.Name, row.Attempts, failure);
            }

            // One save per row, so a stop or a clash with another replica loses at most one row's bookkeeping.
            try
            {
                await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            }
            catch (DbUpdateConcurrencyException)
            {
                // Another sweep already removed the row. The call is idempotent, so nothing is lost.
                db.Entry(row).State = EntityState.Detached;
            }
        }

        return done;
    }

    private static TimeSpan Backoff(int attempts, TimeSpan max)
    {
        var minutes = Math.Pow(2, Math.Min(attempts, 16));
        return TimeSpan.FromMinutes(Math.Min(minutes, max.TotalMinutes));
    }

    [LoggerMessage(1391, LogLevel.Warning, "Account data erasure in {Target} failed on attempt {Attempts}: {Failure}. The next sweep retries.", EventName = "AccountErasureFailed")]
    private static partial void LogFailed(ILogger logger, string target, int attempts, string failure);

    /// <returns>Null on success, else a short failure label. It never holds the account id or the key.</returns>
    private async Task<string?> CallAsync(ErasureTarget target, string accountId, string key, CancellationToken cancellationToken)
    {
        try
        {
            using var request = new HttpRequestMessage(
                HttpMethod.Delete,
                new Uri(target.BaseUrl!, $"internal/account/{Uri.EscapeDataString(accountId)}/data"));
            request.Headers.TryAddWithoutValidation(InternalCallerOptions.HeaderName, key);
            using var response = await http.SendAsync(request, cancellationToken).ConfigureAwait(false);
            return response.IsSuccessStatusCode ? null : $"status {(int)response.StatusCode}";
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            // TaskCanceledException is the HttpClient timeout. A real shutdown has a cancelled token.
            cancellationToken.ThrowIfCancellationRequested();
            return ex.GetType().Name;
        }
    }
}
