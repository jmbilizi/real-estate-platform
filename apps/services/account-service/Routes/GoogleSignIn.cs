// <copyright file="GoogleSignIn.cs" company="PlaceholderCompany">
// Copyright (c) PlaceholderCompany. All rights reserved.
// </copyright>

using AccountService.Dtos;
using AccountService.Helpers;
using AccountService.Models;
using Microsoft.AspNetCore.Identity;

namespace AccountService.Routes;

/// <summary>
/// <c>POST /account/login/google</c>: signs in, or signs up, with a Google ID token (#1049).
/// Anonymous. It issues the session as <c>/account/login</c> does.
/// </summary>
/// <remarks>
/// An account with the new-device setting (#818) gets the challenge of <c>/account/login</c>. The
/// caller then sends the same credential with <c>code</c>. The credential with no code asks for a
/// new code.
/// </remarks>
internal static class GoogleSignIn
{
    internal const string UnavailableError = "google_unavailable";
    internal const string InvalidTokenError = "invalid_token";
    internal const string EmailNotVerifiedError = "email_not_verified";
    internal const string SignInFailedError = "sign_in_failed";

    /// <summary>The response header that marks a session of a new account. The body is the framework's.</summary>
    internal const string CreatedHeader = "X-Account-Created";

    internal static IEndpointRouteBuilder MapGoogleSignInRoutes(this IEndpointRouteBuilder app)
    {
        // POST /account/login/google?useCookies=true&useSessionCookies=false
        // { credential, code? } -> the session, as /account/login issues it.
        app.MapPost("/account/login/google", async (
                GoogleSignInRequest request,
                GoogleSignInService service,
                DeviceTrustService devices,
                SignInManager<ApplicationUser> signInManager,
                HttpContext http,
                bool? useCookies,
                bool? useSessionCookies) =>
            {
                var result = await service.SignInAsync(
                    request.Credential,
                    request.Code,
                    http.Request.Headers[DeviceTrustService.TokenHeader].ToString(),
                    http.RequestAborted).ConfigureAwait(false);
                switch (result.Status)
                {
                    case GoogleSignInStatus.SignedIn:
                        if (result.DeviceApproved)
                        {
                            await DeviceSignIn.IssueDeviceAsync(devices, http, result.User!.Id).ConfigureAwait(false);
                        }

                        if (result.Created)
                        {
                            http.Response.Headers[CreatedHeader] = "true";
                        }

                        // The same choice /account/login makes. SignInAsync runs AppSignInManager,
                        // so the session carries the security stamp and the app is recorded.
                        var useCookieScheme = useCookies == true || useSessionCookies == true;
                        var isPersistent = useCookies == true && useSessionCookies != true;
                        signInManager.AuthenticationScheme = useCookieScheme
                            ? IdentityConstants.ApplicationScheme
                            : IdentityConstants.BearerScheme;
                        await signInManager.SignInAsync(result.User!, isPersistent).ConfigureAwait(false);

                        // The sign-in wrote the cookie or the bearer token body.
                        return Results.Empty;
                    case GoogleSignInStatus.NotConfigured:
                        return Results.Json(new { error = UnavailableError }, statusCode: StatusCodes.Status503ServiceUnavailable);
                    case GoogleSignInStatus.DeviceCodeRequired:
                        return Results.Json(
                            new
                            {
                                error = DeviceSignInFilter.RequiredError,
                                resendAfterSeconds = result.CodeSend!.ResendAfterSeconds,
                                expiresInSeconds = result.CodeSend.ExpiresInSeconds,
                                reason = result.CodeSend.Reason,
                            },
                            statusCode: StatusCodes.Status401Unauthorized);
                    case GoogleSignInStatus.DeviceCodeRejected:
                        return result.CodeCheck!.Status == EmailCodeVerifyStatus.Locked
                            ? DeviceSignIn.Limited(http, result.CodeCheck.RetryAfterSeconds)
                            : Results.Json(
                                new { error = DeviceSignIn.InvalidCodeError, attemptsLeft = result.CodeCheck.AttemptsLeft },
                                statusCode: StatusCodes.Status400BadRequest);
                    case GoogleSignInStatus.CodesUnavailable:
                        return Results.Json(new { error = DeviceSignIn.CodesUnavailableError }, statusCode: StatusCodes.Status503ServiceUnavailable);
                    case GoogleSignInStatus.EmailNotVerified:
                        return Results.Json(new { error = EmailNotVerifiedError }, statusCode: StatusCodes.Status401Unauthorized);
                    case GoogleSignInStatus.Refused:
                        // The same answer for a soft-deleted and a locked account.
                        return Results.Json(new { error = SignInFailedError }, statusCode: StatusCodes.Status401Unauthorized);
                    default:
                        return Results.Json(new { error = InvalidTokenError }, statusCode: StatusCodes.Status401Unauthorized);
                }
            })
            .AddEndpointFilter<AccountRecoveryThrottleFilter>();

        return app;
    }
}
