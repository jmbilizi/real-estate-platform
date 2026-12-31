// <copyright file="ServicesCategoriesRouteTests.cs" company="PlaceholderCompany">
// Copyright (c) PlaceholderCompany. All rights reserved.
// </copyright>

using FluentAssertions;
using Newtonsoft.Json.Linq;
using Xunit;

namespace ApiGateway.Tests.Configuration
{
    /// <summary>
    /// Guards the public category read (#1213). services-service runs in dev only. The file has no
    /// SwaggerEndPoints and no ServiceName on purpose: a Swagger entry for a service that is not
    /// deployed makes the aggregated docs endpoint answer 500 for every service.
    /// </summary>
    public class ServicesCategoriesRouteTests
    {
        [Fact]
        public void TheRoute_IsGetOnly_RateLimited_NeverCached_AndReachesTheServicesService()
        {
            var route = Config()["Routes"]!.Single();

            route["UpstreamPathTemplate"]!.Value<string>().Should().Be("/services/categories");
            route["UpstreamHttpMethod"]!.Select(m => (string?)m).Should().Equal("GET");
            route["DownstreamPathTemplate"]!.Value<string>().Should().Be("/services/categories");
            route["DownstreamHostAndPorts"]![0]!["Host"]!.Value<string>().Should().Be("services-service-svc");
            route["DownstreamHostAndPorts"]![0]!["Port"]!.Value<int>().Should().Be(3004);
            route["RateLimitOptions"]!["EnableRateLimiting"]!.Value<bool>().Should().BeTrue();
            route["FileCacheOptions"].Should().BeNull();
            route["CacheOptions"].Should().BeNull();
        }

        [Fact]
        public void TheFile_AddsNoSwaggerEndpoint_SoAnUndeployedServiceCannotBreakTheDocs()
        {
            var config = Config();

            config["SwaggerEndPoints"].Should().BeNull();
            config["ServiceName"].Should().BeNull();
        }

        private static JObject Config()
        {
            var directory = new DirectoryInfo(AppContext.BaseDirectory);
            while (directory is not null)
            {
                var candidate = Path.Combine(directory.FullName, "apps", "api-gateway", "Configuration", "Routes", "services-service-routes.json");
                if (File.Exists(candidate))
                {
                    return JObject.Parse(File.ReadAllText(candidate));
                }

                directory = directory.Parent;
            }

            throw new DirectoryNotFoundException("Could not locate services-service-routes.json.");
        }
    }
}
