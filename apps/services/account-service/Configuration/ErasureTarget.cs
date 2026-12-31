// <copyright file="ErasureTarget.cs" company="PlaceholderCompany">
// Copyright (c) PlaceholderCompany. All rights reserved.
// </copyright>

namespace AccountService.Configuration;

/// <summary>One service that erases an account's data on <c>DELETE /internal/account/{id}/data</c>.</summary>
internal sealed class ErasureTarget
{
    /// <summary>Gets or sets the name. It is stored with each pending row and named in the log.</summary>
    public string Name { get; set; } = string.Empty;

    /// <summary>Gets or sets the in-cluster address.</summary>
    public Uri? BaseUrl { get; set; }
}
