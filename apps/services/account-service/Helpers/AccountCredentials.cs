// <copyright file="AccountCredentials.cs" company="PlaceholderCompany">
// Copyright (c) PlaceholderCompany. All rights reserved.
// </copyright>

using AccountService.Data;
using AccountService.Models;
using Microsoft.EntityFrameworkCore;

namespace AccountService.Helpers;

/// <summary>Removes every credential that lets someone back in to an account.</summary>
internal static class AccountCredentials
{
    /// <summary>
    /// Stages the removal of the password, the API keys, the external logins and the pending email
    /// changes. The caller rotates the security stamp, which saves the staged rows and ends every
    /// cookie and bearer session.
    /// </summary>
    /// <param name="db">The database.</param>
    /// <param name="user">The tracked account.</param>
    /// <param name="now">The time of the call, in UTC.</param>
    /// <param name="cancellationToken">A token to cancel the call.</param>
    /// <returns>A task that completes when the changes are staged.</returns>
    internal static async Task StageRemovalAsync(AccountDbContext db, ApplicationUser user, DateTime now, CancellationToken cancellationToken)
    {
        // No hash means no password sign-in. The owner sets a new password by emailed code.
        user.PasswordHash = null;
        user.UpdatedAt = now;

        // A key is a credential the stamp does not cover.
        var keys = await db.ApiKeys
            .Where(k => k.UserId == user.Id && k.RevokedAt == null)
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);
        foreach (var apiKey in keys)
        {
            apiKey.RevokedAt = now;
        }

        // A linked Google login signs in by subject, whatever the address is now (#1049).
        var logins = await db.UserLogins
            .Where(l => l.UserId == user.Id)
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);
        db.UserLogins.RemoveRange(logins);

        var pending = await db.PendingEmailChanges
            .Where(p => p.UserId == user.Id)
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);
        db.PendingEmailChanges.RemoveRange(pending);
    }
}
