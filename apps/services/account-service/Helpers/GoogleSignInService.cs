// <copyright file="GoogleSignInService.cs" company="PlaceholderCompany">
// Copyright (c) PlaceholderCompany. All rights reserved.
// </copyright>

using AccountService.Configuration;
using AccountService.Data;
using AccountService.Models;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AccountService.Helpers;

/// <summary>
/// Resolves a Google ID token to an account (#1049). A Google address with <c>email_verified</c>
/// is the second verified path that creates an account, after the sign-up code.
/// </summary>
/// <remarks>
/// Lookup order: the Google <c>sub</c> first, then the verified address. A match by address links
/// the Google login. A soft-deleted or locked account is refused, and the new-device code (#818) is
/// checked, before any link or session. Nothing here logs the token, the address or the <c>sub</c>.
/// </remarks>
/// <param name="db">The database.</param>
/// <param name="validator">The token validator.</param>
/// <param name="users">The user manager.</param>
/// <param name="signInManager">The sign-in manager. Its <c>CanSignInAsync</c> refuses a soft-deleted account.</param>
/// <param name="devices">The trusted device service.</param>
/// <param name="deviceCodes">The new-device code sender.</param>
/// <param name="codes">The code engine.</param>
/// <param name="options">The Google options.</param>
/// <param name="timeProvider">The clock.</param>
internal sealed class GoogleSignInService(
    AccountDbContext db,
    IGoogleIdTokenValidator validator,
    AppUserManager users,
    SignInManager<ApplicationUser> signInManager,
    DeviceTrustService devices,
    DeviceSignInService deviceCodes,
    EmailCodeService codes,
    IOptions<GoogleSignInOptions> options,
    TimeProvider timeProvider)
{
    /// <summary>The Identity login provider name stored for a Google link.</summary>
    internal const string Provider = "Google";

    private const int MaxAttempts = 3;

    /// <summary>Signs a caller in with a Google ID token.</summary>
    /// <param name="credential">The ID token.</param>
    /// <param name="code">The emailed new-device code, or null.</param>
    /// <param name="deviceToken">The device token the caller holds, or null.</param>
    /// <param name="cancellationToken">A token to cancel the call.</param>
    /// <returns>The outcome.</returns>
    internal async Task<GoogleSignInResult> SignInAsync(
        string? credential,
        string? code = null,
        string? deviceToken = null,
        CancellationToken cancellationToken = default)
    {
        var settings = options.Value;
        if (!settings.IsConfigured)
        {
            return new GoogleSignInResult(GoogleSignInStatus.NotConfigured);
        }

        if (string.IsNullOrWhiteSpace(credential))
        {
            return new GoogleSignInResult(GoogleSignInStatus.InvalidToken);
        }

        var identity = await validator.ValidateAsync(credential, settings.ClientId, cancellationToken).ConfigureAwait(false);
        if (identity is null)
        {
            return new GoogleSignInResult(GoogleSignInStatus.InvalidToken);
        }

        if (!identity.EmailVerified)
        {
            return new GoogleSignInResult(GoogleSignInStatus.EmailNotVerified);
        }

        if (!SignUpEmail.TryNormalize(identity.Email, out _, out var email))
        {
            return new GoogleSignInResult(GoogleSignInStatus.InvalidToken);
        }

        var deviceApproved = false;
        var existing = await users.FindByLoginAsync(Provider, identity.Subject).ConfigureAwait(false)
            ?? await users.FindByEmailAsync(email).ConfigureAwait(false);
        if (existing is not null)
        {
            if (!await this.CanSignInAsync(existing).ConfigureAwait(false))
            {
                return new GoogleSignInResult(GoogleSignInStatus.Refused);
            }

            if (existing.RequireDeviceCode)
            {
                var device = await devices.FindAsync(existing.Id, deviceToken, cancellationToken).ConfigureAwait(false);
                if (device is not null)
                {
                    await devices.TouchAsync(device, cancellationToken).ConfigureAwait(false);
                }
                else if (await this.ChallengeAsync(existing, code, cancellationToken).ConfigureAwait(false) is { } challenge)
                {
                    return challenge;
                }
                else
                {
                    deviceApproved = true;
                }
            }
        }

        var (user, created) = await this.ResolveAsync(identity, email, cancellationToken).ConfigureAwait(false);
        return user is null
            ? new GoogleSignInResult(GoogleSignInStatus.Refused)
            : new GoogleSignInResult(GoogleSignInStatus.SignedIn, user, created, deviceApproved);
    }

    private static bool IsRace(IdentityResult result) =>
        result.Errors.Any(e => e.Code
            is nameof(IdentityErrorDescriber.ConcurrencyFailure)
            or nameof(IdentityErrorDescriber.DuplicateEmail)
            or nameof(IdentityErrorDescriber.DuplicateUserName)
            or nameof(IdentityErrorDescriber.LoginAlreadyAssociated));

    /// <summary>Returns true on success and false on a lost race. Any other failure is a fault.</summary>
    private static bool Check(IdentityResult result, string operation)
    {
        if (result.Succeeded)
        {
            return true;
        }

        return IsRace(result)
            ? false
            : throw new InvalidOperationException(operation + " failed: " + string.Join(", ", result.Errors.Select(e => e.Code)));
    }

    private async Task<bool> CanSignInAsync(ApplicationUser user) =>
        await signInManager.CanSignInAsync(user).ConfigureAwait(false)
        && !await users.IsLockedOutAsync(user).ConfigureAwait(false);

    /// <summary>Sends or checks the new-device code. Returns null when the code is right.</summary>
    private async Task<GoogleSignInResult?> ChallengeAsync(ApplicationUser user, string? code, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(code))
        {
            var send = await deviceCodes.SendAsync(user, cancellationToken).ConfigureAwait(false);
            return send.Status == EmailCodeIssueStatus.Unavailable
                ? new GoogleSignInResult(GoogleSignInStatus.CodesUnavailable)
                : new GoogleSignInResult(GoogleSignInStatus.DeviceCodeRequired, CodeSend: send);
        }

        var check = await codes.VerifyAsync(user.Email!, EmailCodePurpose.NewDeviceSignIn, code, cancellationToken).ConfigureAwait(false);
        return check.Status switch
        {
            EmailCodeVerifyStatus.Verified => null,
            EmailCodeVerifyStatus.Unavailable => new GoogleSignInResult(GoogleSignInStatus.CodesUnavailable),
            _ => new GoogleSignInResult(GoogleSignInStatus.DeviceCodeRejected, CodeCheck: check),
        };
    }

    /// <summary>
    /// Finds, links or creates the account. A parallel sign-in can win any write, so a lost race
    /// runs again and finds the winner's row. A null user means the account cannot sign in.
    /// </summary>
    private async Task<(ApplicationUser? User, bool Created)> ResolveAsync(GoogleIdentity identity, string email, CancellationToken cancellationToken)
    {
        for (var attempt = 1; attempt <= MaxAttempts; attempt++)
        {
            // A retry must not see the state of a failed try.
            db.ChangeTracker.Clear();
            var transaction = db.Database.IsRelational()
                ? await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false)
                : null;
            await using (transaction)
            {
                try
                {
                    var step = await this.TryResolveAsync(identity, email, cancellationToken).ConfigureAwait(false);
                    if (step is { } done)
                    {
                        if (transaction is not null)
                        {
                            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
                        }

                        return done;
                    }
                }
                catch (DbUpdateException) when (attempt < MaxAttempts)
                {
                    // The unique index refused a parallel write. An open transaction rolls back on dispose.
                }
            }
        }

        throw new InvalidOperationException("The Google sign-in lost every race for the account.");
    }

    /// <summary>One try. Null means a lost race.</summary>
    private async Task<(ApplicationUser? User, bool Created)?> TryResolveAsync(GoogleIdentity identity, string email, CancellationToken cancellationToken)
    {
        var login = new UserLoginInfo(Provider, identity.Subject, Provider);
        var linked = await users.FindByLoginAsync(Provider, identity.Subject).ConfigureAwait(false);
        if (linked is not null)
        {
            return (await this.CanSignInAsync(linked).ConfigureAwait(false) ? linked : null, false);
        }

        var user = await users.FindByEmailAsync(email).ConfigureAwait(false);
        if (user is null)
        {
            var account = new ApplicationUser { UserName = email, Email = email, EmailConfirmed = true };
            return Check(await users.CreateAsync(account).ConfigureAwait(false), "The account create")
                && Check(await users.AddLoginAsync(account, login).ConfigureAwait(false), "The Google link")
                    ? (account, true)
                    : null;
        }

        if (!await this.CanSignInAsync(user).ConfigureAwait(false))
        {
            return (null, false);
        }

        if (!user.EmailConfirmed)
        {
            // Nobody proved this address before Google did, so another person may hold the
            // password, the keys or a session. The owner takes the account over without them.
            await AccountCredentials.StageRemovalAsync(db, user, timeProvider.GetUtcNow().UtcDateTime, cancellationToken).ConfigureAwait(false);
            user.EmailConfirmed = true;
            if (!Check(await users.UpdateSecurityStampAsync(user).ConfigureAwait(false), "The account claim"))
            {
                return null;
            }
        }

        return Check(await users.AddLoginAsync(user, login).ConfigureAwait(false), "The Google link") ? (user, false) : null;
    }
}
