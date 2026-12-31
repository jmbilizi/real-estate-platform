// <copyright file="HomePlansRouteTests.cs" company="PlaceholderCompany">
// Copyright (c) PlaceholderCompany. All rights reserved.
// </copyright>

using FluentAssertions;
using Newtonsoft.Json.Linq;
using Xunit;

namespace ApiGateway.Tests.Configuration
{
    /// <summary>
    /// Guards the move plan routes (#1167). They return personal data, so the gateway must never cache them.
    /// </summary>
    public class HomePlansRouteTests
    {
        [Theory]
        [InlineData("/property/home-plans", "/home-plans", "GET,POST")]
        [InlineData("/property/home-plans/{id}", "/home-plans/{id}", "GET,PATCH")]
        [InlineData("/property/home-plans/{id}/tasks", "/home-plans/{id}/tasks", "POST")]
        [InlineData("/property/home-plans/{id}/tasks/{taskId}", "/home-plans/{id}/tasks/{taskId}", "PATCH,DELETE")]
        public void TheRoute_IsRateLimited_NeverCached_AndReachesThePropertyService(
            string upstream, string downstream, string methods)
        {
            var route = Routes().Single(r => (string?)r["UpstreamPathTemplate"] == upstream);

            string.Join(",", route["UpstreamHttpMethod"]!.Select(m => (string?)m)).Should().Be(methods);
            ((string?)route["DownstreamPathTemplate"]).Should().Be(downstream);
            ((string?)route["DownstreamHostAndPorts"]![0]!["Host"]).Should().Be("property-service-svc");
            ((bool?)route["RateLimitOptions"]!["EnableRateLimiting"]).Should().BeTrue();
            route["FileCacheOptions"].Should().BeNull();
            route["CacheOptions"].Should().BeNull();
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
