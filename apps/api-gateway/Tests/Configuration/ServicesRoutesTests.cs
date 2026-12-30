// <copyright file="ServicesRoutesTests.cs" company="PlaceholderCompany">
// Copyright (c) PlaceholderCompany. All rights reserved.
// </copyright>

using FluentAssertions;
using Newtonsoft.Json.Linq;
using Xunit;

namespace ApiGateway.Tests.Configuration
{
    /// <summary>
    /// Guards the Services routes (#1079). Each route reaches services-service, has a rate limit, and
    /// never reaches an internal path. The gateway namespace is <c>/services</c>.
    /// </summary>
    public class ServicesRoutesTests
    {
        private static readonly string[] GetAndPut =
        [
            "GET",
            "PUT",
        ];

        private static readonly string[] GetOnly =
        [
            "GET",
        ];

        private static readonly string[] PostOnly =
        [
            "POST",
        ];

        public static TheoryData<string, string[], string> Expected => new()
        {
            { "/services/profiles/me", GetAndPut, "/profiles/me" },
            { "/services/profiles/me/submit", PostOnly, "/profiles/me/submit" },
            { "/services/staff/profiles/submitted", GetOnly, "/staff/profiles/submitted" },
            { "/services/staff/profiles/{id}", GetOnly, "/staff/profiles/{id}" },
            { "/services/staff/profiles/{id}/decision", PostOnly, "/staff/profiles/{id}/decision" },
            { "/services/staff/profiles/{id}/license-check", PostOnly, "/staff/profiles/{id}/license-check" },
            { "/services/requests", PostOnly, "/requests" },
            { "/services/public/professionals", GetOnly, "/public/professionals" },
            { "/services/public/professionals/{id}", GetOnly, "/public/professionals/{id}" },
        };

        [Theory]
        [MemberData(nameof(Expected))]
        public void TheRoute_HasTheMethods_TheDownstreamPath_AndARateLimit(string upstream, string[] methods, string downstream)
        {
            var route = Routes().Single(r => (string?)r["UpstreamPathTemplate"] == upstream);

            route["UpstreamHttpMethod"]!.Select(m => (string?)m).Should().Equal(methods);
            ((string?)route["DownstreamPathTemplate"]).Should().Be(downstream);
            ((string?)route["DownstreamHostAndPorts"]![0]!["Host"]).Should().Be("services-service-svc");
            ((int?)route["DownstreamHostAndPorts"]![0]!["Port"]).Should().Be(3004);
            ((bool?)route["RateLimitOptions"]!["EnableRateLimiting"]).Should().BeTrue();
            route["FileCacheOptions"].Should().BeNull();
        }

        [Fact]
        public void TheQueueRoute_OutranksTheOneProfileRoute()
        {
            // "submitted" also matches {id}. Ocelot takes the higher priority first.
            var queue = Routes().Single(r => (string?)r["UpstreamPathTemplate"] == "/services/staff/profiles/submitted");
            var one = Routes().Single(r => (string?)r["UpstreamPathTemplate"] == "/services/staff/profiles/{id}");

            ((int)queue["Priority"]!).Should().BeGreaterThan((int)one["Priority"]!);
        }

        [Fact]
        public void NoRoute_ReachesAnInternalPath()
        {
            Routes()
                .Select(r => (string?)r["DownstreamPathTemplate"] ?? string.Empty)
                .Should().NotContain(path => path.Contains("internal", StringComparison.OrdinalIgnoreCase));
            Routes()
                .Select(r => (string?)r["UpstreamPathTemplate"] ?? string.Empty)
                .Should().OnlyContain(path => path.StartsWith("/services/", StringComparison.Ordinal));
        }

        [Fact]
        public void TheFile_AdvertisesOneSwaggerDocument_NamedForTheDomain()
        {
            var endpoint = Document()["SwaggerEndPoints"]!.Single();

            ((string?)endpoint["Key"]).Should().Be("Services");
            ((string?)endpoint["Config"]![0]!["Url"]).Should().Be("http://services-service-svc:3004/openapi.json");
        }

        private static JArray Routes() => (JArray)Document()["Routes"]!;

        private static JObject Document()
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
