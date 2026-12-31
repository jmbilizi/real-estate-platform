// <copyright file="CitiesRouteTests.cs" company="PlaceholderCompany">
// Copyright (c) PlaceholderCompany. All rights reserved.
// </copyright>

using FluentAssertions;
using Newtonsoft.Json.Linq;
using Xunit;

namespace ApiGateway.Tests.Configuration
{
    /// <summary>
    /// Guards the cities route (#1264). It must beat the `/property/listings/{id}` route, or "cities" reads as a listing id.
    /// </summary>
    public class CitiesRouteTests
    {
        private const string CitiesPath = "/property/listings/cities";

        [Fact]
        public void TheRoute_IsGetOnly_RateLimited_AndReachesThePropertyService()
        {
            var route = Routes().Single(r => (string?)r["UpstreamPathTemplate"] == CitiesPath);

            route["UpstreamHttpMethod"]!.Select(m => (string?)m).Should().Equal("GET");
            ((string?)route["DownstreamPathTemplate"]).Should().Be("/listings/cities");
            ((string?)route["DownstreamHostAndPorts"]![0]!["Host"]).Should().Be("property-service-svc");
            ((bool?)route["RateLimitOptions"]!["EnableRateLimiting"]).Should().BeTrue();
        }

        [Fact]
        public void TheRoute_HasAHigherPriorityThanTheListingIdRoute()
        {
            var routes = Routes();
            var cities = routes.Single(r => (string?)r["UpstreamPathTemplate"] == CitiesPath);
            var byId = routes.Single(r => (string?)r["UpstreamPathTemplate"] == "/property/listings/{id}");

            ((int?)cities["Priority"]).Should().BeGreaterThan((int?)byId["Priority"] ?? 0);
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
