// <copyright file="ErasureOptions.cs" company="PlaceholderCompany">
// Copyright (c) PlaceholderCompany. All rights reserved.
// </copyright>

using System.Text.RegularExpressions;

namespace AccountService.Configuration;

/// <summary>
/// Settings for the account erasure calls (#803, #1090). Section <c>AccountErasure</c>. An account
/// deletion queues one erasure for each target. A target is a name and an address. Add or remove a
/// service with one entry: <c>AccountErasure:Targets:0:Name</c> and <c>AccountErasure:Targets:0:BaseUrl</c>.
/// </summary>
internal sealed partial class ErasureOptions
{
    /// <summary>The configuration section name.</summary>
    public const string SectionName = "AccountErasure";

    /// <summary>The name of the first target. Rows queued before #1090 carry it.</summary>
    public const string PropertyServiceName = "property-service";

    /// <summary>Gets or sets the targets. An empty list means property-service at its in-cluster address.</summary>
    public List<ErasureTarget> Targets { get; set; } = new();

    /// <summary>Gets or sets how often the sweep runs.</summary>
    public TimeSpan SweepInterval { get; set; } = TimeSpan.FromMinutes(1);

    /// <summary>Gets or sets the timeout of one call.</summary>
    public TimeSpan RequestTimeout { get; set; } = TimeSpan.FromSeconds(5);

    /// <summary>Gets or sets the longest wait between two attempts for one account and target.</summary>
    public TimeSpan MaxBackoff { get; set; } = TimeSpan.FromHours(6);

    /// <summary>Gets or sets how many accounts one sweep handles for each target.</summary>
    public int BatchSize { get; set; } = 50;

    /// <summary>Gets the targets in use. The list is never empty.</summary>
    public IReadOnlyList<ErasureTarget> ActiveTargets => this.Targets.Count > 0
        ? this.Targets
        : new ErasureTarget[] { new() { Name = PropertyServiceName, BaseUrl = new Uri("http://property-service-svc:3002/") } };

    /// <summary>Checks the values.</summary>
    /// <returns>A message when a value is wrong, else <see langword="null"/>.</returns>
    internal string? Validate()
    {
        if (this.SweepInterval <= TimeSpan.Zero || this.RequestTimeout <= TimeSpan.Zero || this.MaxBackoff <= TimeSpan.Zero)
        {
            return $"{SectionName} durations must be positive.";
        }

        if (this.BatchSize < 1)
        {
            return $"{SectionName}:{nameof(this.BatchSize)} must be at least 1.";
        }

        var names = new HashSet<string>(StringComparer.Ordinal);
        foreach (var target in this.Targets)
        {
            if (!NamePattern().IsMatch(target.Name) || !names.Add(target.Name))
            {
                return $"{SectionName}:Targets needs a unique lower-case name for each target.";
            }

            if (target.BaseUrl is null || !target.BaseUrl.IsAbsoluteUri)
            {
                return $"{SectionName}:Targets needs an absolute BaseUrl for each target.";
            }
        }

        return null;
    }

    [GeneratedRegex("^[a-z][a-z0-9-]{0,62}$")]
    private static partial Regex NamePattern();
}
