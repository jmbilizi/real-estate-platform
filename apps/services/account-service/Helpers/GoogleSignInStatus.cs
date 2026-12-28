// <copyright file="GoogleSignInStatus.cs" company="PlaceholderCompany">
// Copyright (c) PlaceholderCompany. All rights reserved.
// </copyright>

namespace AccountService.Helpers;

/// <summary>The outcome of a Google sign-in.</summary>
internal enum GoogleSignInStatus
{
    /// <summary>The caller is signed in. <c>User</c> is set.</summary>
    SignedIn,

    /// <summary>No client ID is configured.</summary>
    NotConfigured,

    /// <summary>The token failed validation.</summary>
    InvalidToken,

    /// <summary>Google did not verify the address.</summary>
    EmailNotVerified,

    /// <summary>The account is soft-deleted or locked out.</summary>
    Refused,

    /// <summary>The account asks for an emailed code on this device. <c>CodeSend</c> is set.</summary>
    DeviceCodeRequired,

    /// <summary>The emailed code did not verify. <c>CodeCheck</c> is set.</summary>
    DeviceCodeRejected,

    /// <summary>The account needs a code and none can be sent or checked.</summary>
    CodesUnavailable,
}
