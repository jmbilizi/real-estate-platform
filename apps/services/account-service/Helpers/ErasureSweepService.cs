// <copyright file="ErasureSweepService.cs" company="PlaceholderCompany">
// Copyright (c) PlaceholderCompany. All rights reserved.
// </copyright>

using AccountService.Configuration;
using Microsoft.Extensions.Options;

namespace AccountService.Helpers;

/// <summary>Runs <see cref="ErasureService.DrainAsync"/> on a timer, one independent pass for each target (#803, #1090).</summary>
/// <param name="scopes">The scope factory, because the erasure service is scoped.</param>
/// <param name="options">The erasure options.</param>
/// <param name="timeProvider">The clock for the timer.</param>
/// <param name="logger">The logger.</param>
internal sealed partial class ErasureSweepService(
    IServiceScopeFactory scopes,
    IOptions<ErasureOptions> options,
    TimeProvider timeProvider,
    ILogger<ErasureSweepService> logger) : BackgroundService
{
    /// <inheritdoc/>
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // The first pass waits one interval, so a restart does not call the targets at once.
        using var timer = new PeriodicTimer(options.Value.SweepInterval, timeProvider);
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken).ConfigureAwait(false))
            {
                await this.RunOnceAsync(stoppingToken).ConfigureAwait(false);
            }
        }
        catch (OperationCanceledException)
        {
            // Normal shutdown.
        }
    }

    [LoggerMessage(1392, LogLevel.Information, "Account data erasure in {Target} completed for {Count} accounts.", EventName = "AccountErasureCompleted")]
    private static partial void LogCompleted(ILogger logger, string target, int count);

    [LoggerMessage(1393, LogLevel.Error, "Account data erasure sweep for {Target} failed: {Error}", EventName = "AccountErasureSweepFailed")]
    private static partial void LogSweepFailed(ILogger logger, string target, string error);

    private async Task RunOnceAsync(CancellationToken stoppingToken)
    {
        // Each target runs in its own scope and task, so a slow or failing target delays no other.
        await Task.WhenAll(options.Value.ActiveTargets.Select(target => this.RunTargetAsync(target, stoppingToken))).ConfigureAwait(false);
    }

    private async Task RunTargetAsync(ErasureTarget target, CancellationToken stoppingToken)
    {
        try
        {
            using var scope = scopes.CreateScope();
            var service = scope.ServiceProvider.GetRequiredService<ErasureService>();
            var count = await service.DrainAsync(target, stoppingToken).ConfigureAwait(false);
            if (count > 0)
            {
                LogCompleted(logger, target.Name, count);
            }
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // A failed pass must not stop the loop. The next tick retries.
            LogSweepFailed(logger, target.Name, ex.GetType().Name);
        }
    }
}
