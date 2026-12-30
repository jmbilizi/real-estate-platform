// <copyright file="ErasureServiceTests.cs" company="PlaceholderCompany">
// Copyright (c) PlaceholderCompany. All rights reserved.
// </copyright>

using System.Net;
using AccountService.Configuration;
using AccountService.Data;
using AccountService.Helpers;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Xunit;

namespace AccountService.Tests.Helpers
{
    /// <summary>Unit tests for <see cref="ErasureService"/> (#803, #1090).</summary>
    public sealed class ErasureServiceTests : IDisposable
    {
        private const string Key = "test-internal-key-not-a-secret-0123456789";
        private const string AccountId = "0190a000-0000-7000-8000-00000000000a";

        private static readonly ErasureTarget Property = new() { Name = "property-service", BaseUrl = new Uri("http://property.test/") };
        private static readonly ErasureTarget Second = new() { Name = "fake-service", BaseUrl = new Uri("http://fake.test/") };

        private static readonly ErasureOptions Settings = new() { Targets = new() { Property } };

        private static readonly ErasureOptions TwoTargets = new() { Targets = new() { Property, Second } };

        private readonly FakeClock clock = new();
        private readonly AccountDbContext db = new(new DbContextOptionsBuilder<AccountDbContext>()
            .UseInMemoryDatabase($"Erasure-{Guid.NewGuid()}")
            .Options);

        private readonly FakeHttpMessageHandler idle = new(_ => new HttpResponseMessage(HttpStatusCode.OK));
        private readonly List<HttpClient> clients = new();

        public void Dispose()
        {
            foreach (var client in this.clients)
            {
                client.Dispose();
            }

            this.idle.Dispose();
            this.db.Dispose();
        }

        [Fact]
        public async Task DrainAsync_CallsPropertyService_WithTheKey_AndRemovesTheRow()
        {
            using var handler = new FakeHttpMessageHandler(_ => new HttpResponseMessage(HttpStatusCode.OK));
            await this.StageAsync();

            var done = await this.CreateService(handler).DrainAsync(Property);

            done.Should().Be(1);
            handler.Requests.Should().ContainSingle();
            var request = handler.Requests[0];
            request.Method.Should().Be(HttpMethod.Delete);
            request.RequestUri!.AbsolutePath.Should().Be($"/internal/account/{AccountId}/data");
            request.Headers.GetValues(InternalCallerOptions.HeaderName).Should().Equal(Key);
            (await this.db.PendingErasures.CountAsync()).Should().Be(0);
        }

        [Theory]
        [InlineData(HttpStatusCode.InternalServerError)]
        [InlineData(HttpStatusCode.Unauthorized)]
        public async Task DrainAsync_KeepsTheRow_AndBacksOff_WhenTheCallFails(HttpStatusCode status)
        {
            using var handler = new FakeHttpMessageHandler(_ => new HttpResponseMessage(status));
            await this.StageAsync();
            var service = this.CreateService(handler);

            (await service.DrainAsync(Property)).Should().Be(0);

            var row = await this.db.PendingErasures.SingleAsync();
            row.Attempts.Should().Be(1);
            row.NextAttemptAt.Should().BeAfter(this.clock.GetUtcNow().UtcDateTime);

            // Not due yet: the next sweep makes no call.
            (await service.DrainAsync(Property)).Should().Be(0);
            handler.Requests.Should().ContainSingle();
        }

        [Fact]
        public async Task DrainAsync_RetriesOnTheNextSweep_AfterAnOutage()
        {
            var outage = true;
            using var handler = new FakeHttpMessageHandler(_ => outage
                ? throw new HttpRequestException("property-service is down")
                : new HttpResponseMessage(HttpStatusCode.OK));
            await this.StageAsync();
            var service = this.CreateService(handler);

            (await service.DrainAsync(Property)).Should().Be(0);
            (await this.db.PendingErasures.CountAsync()).Should().Be(1);

            outage = false;
            this.clock.Advance(TimeSpan.FromHours(7));
            (await service.DrainAsync(Property)).Should().Be(1);
            (await this.db.PendingErasures.CountAsync()).Should().Be(0);
        }

        [Fact]
        public async Task DrainAsync_Succeeds_ForARepeatCall()
        {
            using var handler = new FakeHttpMessageHandler(_ => new HttpResponseMessage(HttpStatusCode.OK));
            var service = this.CreateService(handler);

            await this.StageAsync();
            await service.DrainAsync(Property);
            await this.StageAsync();
            (await service.DrainAsync(Property)).Should().Be(1);
        }

        [Fact]
        public async Task Stage_QueuesOneRowForEachTarget()
        {
            await this.StageAsync(TwoTargets);

            (await this.db.PendingErasures.Select(e => e.Target).OrderBy(t => t).ToListAsync())
                .Should().Equal("fake-service", "property-service");
        }

        [Fact]
        public void ActiveTargets_DefaultsToPropertyService_WhenNoneIsConfigured()
        {
            var targets = new ErasureOptions().ActiveTargets;

            targets.Should().ContainSingle().Which.Name.Should().Be("property-service");
            targets[0].BaseUrl!.ToString().Should().Be("http://property-service-svc:3002/");
        }

        [Fact]
        public async Task DrainAsync_FailureOfOneTarget_DoesNotRepeatOrDelayTheOther()
        {
            using var down = new FakeHttpMessageHandler(_ => throw new HttpRequestException("fake-service is down"));
            using var up = new FakeHttpMessageHandler(_ => new HttpResponseMessage(HttpStatusCode.OK));
            await this.StageAsync(TwoTargets);

            (await this.CreateService(down).DrainAsync(Second)).Should().Be(0);
            (await this.CreateService(up).DrainAsync(Property)).Should().Be(1);

            var rows = await this.db.PendingErasures.ToListAsync();
            var left = rows.Should().ContainSingle().Subject;
            left.Target.Should().Be("fake-service");
            left.Attempts.Should().Be(1);
            up.Requests.Should().ContainSingle().Which.RequestUri!.Host.Should().Be("property.test");

            // The second target comes back. Its row completes and property-service gets no second call.
            this.clock.Advance(TimeSpan.FromHours(7));
            (await this.CreateService(up).DrainAsync(Second)).Should().Be(1);
            (await this.db.PendingErasures.CountAsync()).Should().Be(0);
            up.Requests.Should().HaveCount(2);
            up.Requests[1].RequestUri!.Host.Should().Be("fake.test");
        }

        [Fact]
        public async Task DrainAsync_LeavesTheRowOfATargetThatLeftTheList_AndNeverCallsIt()
        {
            using var handler = new FakeHttpMessageHandler(_ => new HttpResponseMessage(HttpStatusCode.OK));
            await this.StageAsync(TwoTargets);
            var onlyProperty = this.CreateService(handler, new ErasureOptions { Targets = new() { Property } });

            (await onlyProperty.DrainAsync(Property)).Should().Be(1);
            (await onlyProperty.DrainAsync(Property)).Should().Be(0);

            handler.Requests.Should().ContainSingle();
            (await this.db.PendingErasures.SingleAsync()).Target.Should().Be("fake-service");
        }

        [Fact]
        public async Task DrainAsync_KeepsTheRow_WhenTheCallTimesOut()
        {
            using var handler = new FakeHttpMessageHandler(_ => throw new TaskCanceledException("timeout"));
            await this.StageAsync();

            (await this.CreateService(handler).DrainAsync(Property)).Should().Be(0);

            (await this.db.PendingErasures.CountAsync(e => e.Target == "property-service")).Should().Be(1);
        }

        [Theory]
        [InlineData("Targets", "")]
        [InlineData("Duplicate", "")]
        [InlineData("Name", "")]
        public void Validate_RejectsABadTargetList(string kind, string unused)
        {
            _ = unused;
            var bad = kind switch
            {
                "Duplicate" => new ErasureOptions { Targets = new() { Property, Property } },
                "Name" => new ErasureOptions { Targets = new() { new ErasureTarget { Name = "Bad Name", BaseUrl = Property.BaseUrl } } },
                _ => new ErasureOptions { Targets = new() { new ErasureTarget { Name = "ok", BaseUrl = null } } },
            };

            bad.Validate().Should().NotBeNull();
            Settings.Validate().Should().BeNull();
        }

        private async Task StageAsync(ErasureOptions? options = null)
        {
            this.CreateService(this.idle, options).Stage(AccountId);
            await this.db.SaveChangesAsync();
        }

        private ErasureService CreateService(HttpMessageHandler handler, ErasureOptions? options = null)
        {
            var http = new HttpClient(handler, disposeHandler: false);
            this.clients.Add(http);
            return new ErasureService(
                this.db,
                http,
                Options.Create(new InternalCallerOptions { Key = Key }),
                Options.Create(options ?? Settings),
                this.clock,
                NullLogger<ErasureService>.Instance);
        }
    }
}
