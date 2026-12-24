// <copyright file="GoogleSignInResult.cs" company="PlaceholderCompany">
// Copyright (c) PlaceholderCompany. All rights reserved.
// </copyright>

using AccountService.Models;

namespace AccountService.Helpers;

/// <summary>The result of <see cref="GoogleSignInService.SignInAsync"/>.</summary>
/// <param name="Status">What happened.</param>
/// <param name="User">For <c>SignedIn</c>, the account.</param>
/// <param name="Created">Whether this call created the account.</param>
/// <param name="DeviceApproved">Whether an emailed code approved this device. The caller then issues a device token.</param>
/// <param name="CodeSend">For <c>DeviceCodeRequired</c>, what the send did.</param>
/// <param name="CodeCheck">For <c>DeviceCodeRejected</c>, what the check found.</param>
internal sealed record GoogleSignInResult(
    GoogleSignInStatus Status,
    ApplicationUser? User = null,
    bool Created = false,
    bool DeviceApproved = false,
    DeviceCodeSend? CodeSend = null,
    EmailCodeVerifyResult? CodeCheck = null);
