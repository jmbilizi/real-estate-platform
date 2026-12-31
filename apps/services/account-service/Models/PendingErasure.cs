// <copyright file="PendingErasure.cs" company="PlaceholderCompany">
// Copyright (c) PlaceholderCompany. All rights reserved.
// </copyright>

using AccountService.Configuration;

namespace AccountService.Models;

/// <summary>
/// A deleted account whose data one target service has not yet erased (#803, #1090). The delete
/// writes one row per configured target in the same save as the account change. The sweep calls the
/// target, then deletes the row. No foreign key to AspNetUsers, so the row survives a later hard
/// delete of the account. A row of a target that left the list stays stored and is not called.
/// </summary>
internal sealed class PendingErasure
{
    /// <summary>Gets or sets the id of the deleted account. It is half of the key, so a repeat enqueue is a no-op.</summary>
    public string AccountId { get; set; } = string.Empty;

    /// <summary>Gets or sets the target name. It is the other half of the key.</summary>
    public string Target { get; set; } = ErasureOptions.PropertyServiceName;

    /// <summary>Gets or sets the UTC time the account was deleted.</summary>
    public DateTime CreatedAt { get; set; }

    /// <summary>Gets or sets how many calls to this target failed so far.</summary>
    public int Attempts { get; set; }

    /// <summary>Gets or sets the UTC time before which the sweep does not retry this target.</summary>
    public DateTime NextAttemptAt { get; set; }
}
