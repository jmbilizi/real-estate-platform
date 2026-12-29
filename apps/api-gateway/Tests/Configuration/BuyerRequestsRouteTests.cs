// <copyright file="BuyerRequestsRouteTests.cs" company="PlaceholderCompany">
// Copyright (c) PlaceholderCompany. All rights reserved.
// </copyright>

using FluentAssertions;
using Newtonsoft.Json.Linq;
using Xunit;

namespace ApiGateway.Tests.Configuration
{
    /// <summary>
    /// Guards the "My requests" route (#1077). It returns personal data, so the gateway must never cache
    /// it, and it exposes a list only: no route takes a request id.
    /// </summary>
    public class BuyerRequestsRouteTests
    {
        private const string RequestsPath = "/property/requests";

        [Fact]
        public void TheRoute_IsGetOnly_RateLimited_AndReachesThePropertyService()
        {
            var route = Routes().Single(r => (string?)r["UpstreamPathTemplate"] == RequestsPath);

            route["UpstreamHttpMethod"]!.Select(m => (string?)m).Should().Equal("GET");
            ((string?)route["DownstreamPathTemplate"]).Should().Be("/requests");
            ((string?)route["DownstreamHostAndPorts"]![0]!["Host"]).Should().Be("property-service-svc");
            ((bool?)route["RateLimitOptions"]!["EnableRateLimiting"]).Should().BeTrue();
        }

        [Fact]
        public void TheRoute_HasNoGatewayCache()
        {
            var route = Routes().Single(r => (string?)r["UpstreamPathTemplate"] == RequestsPath);

            route["FileCacheOptions"].Should().BeNull();
            route["CacheOptions"].Should().BeNull();
        }

        [Fact]
        public void NoRoute_TakesARequestId()
        {
            Routes()
                .Select(r => (string?)r["UpstreamPathTemplate"] ?? string.Empty)
                .Where(path => path.StartsWith(RequestsPath + "/", StringComparison.OrdinalIgnoreCase))
                .Should().BeEmpty();
        }

        private static JArray Routes()
        {
            var directory = new DirectoryInfo(AppContext.BaseDirectory);
            while (directory is not null)
            {
                var candidate = Path.Combine(directory.FullName, "apps", "api-gateway", "Configuration", "Routes", "property-service-routes.json");
                if (File.Exists(candidate))
                {
                    return (JArray)JObject.Parse(File.ReadAllText(candidate))["Routes"]!;
                }

                directory = directory.Parent;
            }

            throw new DirectoryNotFoundException("Could not locate property-service-routes.json.");
        }
    }
}
