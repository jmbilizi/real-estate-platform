// <copyright file="GoogleSignInAccountSafetyTests.cs" company="PlaceholderCompany">
// Copyright (c) PlaceholderCompany. All rights reserved.
// </copyright>

using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using AccountService.Configuration;
using AccountService.Data;
using AccountService.Helpers;
using AccountService.Models;
using FluentAssertions;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

#pragma warning disable CA2234 // Pass Uri objects instead of strings

namespace AccountService.Tests.Integration
{
    /// <summary>
    /// Google sign-in (#1049) on an account that needs more care: the new-device code (#818), an
    /// address nobody confirmed, and a lost race with a parallel sign-in.
    /// </summary>
    public class GoogleSignInAccountSafetyTests
    {
        private const string Path = "/account/login/google";
        private const string Email = "owner@example.com";
        private const string Password = "Old-passphrase-12345";

        [Fact]
        public async Task NewDeviceSetting_AsksForACode_AndLinksNothing()
        {
            using var mail = NoCooldown();
            using var factory = WithGoogle(mail);
            await CreateAccountAsync(factory, requireCode: true);
            using var client = factory.CreateClient();

            using var response = await PostAsync(client);

            response.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
            var body = await response.Content.ReadFromJsonAsync<JsonElement>();
            body.GetProperty("error").GetString().Should().Be("device_code_required");
            body.GetProperty("expiresInSeconds").GetInt32().Should().Be(600);
            body.TryGetProperty("accessToken", out _).Should().BeFalse();
            Codes(mail).Should().ContainSingle().Which.To.Should().Be(Email);
            (await LoginsAsync(factory)).Should().Be(0);
        }

        [Fact]
        public async Task NewDeviceSetting_TheRightCodeSignsIn_AndThatDeviceSkipsTheCode()
        {
            using var mail = NoCooldown();
            using var factory = WithGoogle(mail);
            await CreateAccountAsync(factory, requireCode: true);
            using var client = factory.CreateClient();
            (await PostAsync(client)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);

            using var verified = await PostAsync(client, Codes(mail).Last().CodeFromBody());

            verified.StatusCode.Should().Be(HttpStatusCode.OK);
            (await verified.Content.ReadAsStringAsync()).Should().Contain("accessToken");
            var device = verified.Headers.GetValues(DeviceTrustService.IssuedTokenHeader).Single();
            (await LoginsAsync(factory)).Should().Be(1);

            using var again = await PostAsync(client, device: device);
            again.StatusCode.Should().Be(HttpStatusCode.OK);
            Codes(mail).Should().ContainSingle();

            // The link does not replace the code: another device still needs one.
            (await PostAsync(client)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        }

        [Fact]
        public async Task NewDeviceSetting_AWrongCodeIsRefused_AndCounts()
        {
            using var mail = NoCooldown();
            using var factory = WithGoogle(mail);
            await CreateAccountAsync(factory, requireCode: true);
            using var client = factory.CreateClient();
            (await PostAsync(client)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
            var wrong = Codes(mail).Last().CodeFromBody() == "000000" ? "111111" : "000000";

            using var response = await PostAsync(client, wrong);

            response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
            var body = await response.Content.ReadFromJsonAsync<JsonElement>();
            body.GetProperty("error").GetString().Should().Be("invalid_code");
            body.GetProperty("attemptsLeft").GetInt32().Should().Be(4);
            (await LoginsAsync(factory)).Should().Be(0);

            for (var i = 0; i < 4; i++)
            {
                await PostAsync(client, wrong);
            }

            using var locked = await PostAsync(client, wrong);
            locked.StatusCode.Should().Be(HttpStatusCode.TooManyRequests);
            locked.Headers.RetryAfter.Should().NotBeNull();
        }

        [Fact]
        public async Task NewDeviceSetting_FailsClosed_WhenNoCodeCanBeSent()
        {
            using var mail = new AccountRecoveryFactory(canSend: false);
            using var factory = WithGoogle(mail);
            await CreateAccountAsync(factory, requireCode: true);
            using var client = factory.CreateClient();

            using var response = await PostAsync(client);

            response.StatusCode.Should().Be(HttpStatusCode.ServiceUnavailable);
            (await LoginsAsync(factory)).Should().Be(0);
        }

        [Fact]
        public async Task UnconfirmedAccount_IsClaimed_WithoutTheCredentialsAnotherPersonMayHold()
        {
            using var mail = NoCooldown();
            using var factory = WithGoogle(mail);
            var id = await CreateAccountAsync(factory, confirmed: false);
            using (var scope = factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
                db.ApiKeys.Add(new ApiKey { Id = "key", UserId = id, Name = "test", Prefix = "ck_test", KeyHash = "hash", CreatedAt = DateTime.UtcNow });
                await db.SaveChangesAsync();
            }

            using var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true });
            (await client.PostAsJsonAsync("/account/login?useCookies=true", new { email = Email, password = Password })).StatusCode.Should().Be(HttpStatusCode.OK);
            using var owner = factory.CreateClient();

            using var response = await PostAsync(owner);

            response.StatusCode.Should().Be(HttpStatusCode.OK);
            response.Headers.Contains("X-Account-Created").Should().BeFalse();
            (await client.GetAsync("/account/profile")).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
            (await owner.PostAsJsonAsync("/account/login", new { email = Email, password = Password })).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
            using var check = factory.Services.CreateScope();
            var after = check.ServiceProvider.GetRequiredService<AccountDbContext>();
            var user = await after.Users.AsNoTracking().SingleAsync();
            user.Id.Should().Be(id);
            user.EmailConfirmed.Should().BeTrue();
            user.PasswordHash.Should().BeNull();
            (await after.ApiKeys.AsNoTracking().SingleAsync()).RevokedAt.Should().NotBeNull();
        }

        [Fact]
        public async Task ConfirmedAccount_KeepsItsPassword_WhenGoogleLinks()
        {
            using var mail = NoCooldown();
            using var factory = WithGoogle(mail);
            await CreateAccountAsync(factory);
            using var client = factory.CreateClient();

            (await PostAsync(client)).StatusCode.Should().Be(HttpStatusCode.OK);

            (await client.PostAsJsonAsync("/account/login", new { email = Email, password = Password })).StatusCode.Should().Be(HttpStatusCode.OK);
        }

        [Fact]
        public async Task Created_IsMarkedOnTheFirstSignInOnly()
        {
            using var mail = NoCooldown();
            using var factory = WithGoogle(mail);
            using var client = factory.CreateClient();

            using var first = await PostAsync(client);
            using var second = await PostAsync(client);

            first.Headers.GetValues("X-Account-Created").Should().Equal("true");
            second.StatusCode.Should().Be(HttpStatusCode.OK);
            second.Headers.Contains("X-Account-Created").Should().BeFalse();
        }

        [Theory]
        [InlineData(true)]
        [InlineData(false)]
        public async Task ALostRace_SignsInToTheWinnersAccount(bool raceOnTheAccount)
        {
            using var mail = NoCooldown();
            var race = new RaceInterceptor(raceOnTheAccount);
            using var factory = WithGoogle(mail, race);
            if (!raceOnTheAccount)
            {
                await CreateAccountAsync(factory);
            }

            race.Winner = async () =>
            {
                if (raceOnTheAccount)
                {
                    await CreateAccountAsync(factory);
                }

                using var scope = factory.Services.CreateScope();
                var users = scope.ServiceProvider.GetRequiredService<UserManager<ApplicationUser>>();
                var user = await users.FindByEmailAsync(Email);
                (await users.AddLoginAsync(user!, new UserLoginInfo("Google", "sub-owner", "Google"))).Succeeded.Should().BeTrue();
            };
            using var client = factory.CreateClient();

            using var response = await PostAsync(client);

            race.Fired.Should().BeTrue();
            response.StatusCode.Should().Be(HttpStatusCode.OK);
            response.Headers.Contains("X-Account-Created").Should().BeFalse();
            (await LoginsAsync(factory)).Should().Be(1);
            using var check = factory.Services.CreateScope();
            (await check.ServiceProvider.GetRequiredService<AccountDbContext>().Users.CountAsync()).Should().Be(1);
        }

        private static AccountRecoveryFactory NoCooldown() =>
            new(configureCodes: c =>
            {
                c.ResendCooldown = TimeSpan.Zero;
                c.MaxPerHour = 100;
                c.MaxPerDay = 100;
            });

        private static WebApplicationFactory<TestEntryPoint> WithGoogle(AccountRecoveryFactory factory, IInterceptor? interceptor = null) =>
            factory.WithWebHostBuilder(builder => builder.ConfigureServices(services =>
            {
                services.Configure<GoogleSignInOptions>(options => options.ClientId = "test-client");
                services.AddSingleton<IGoogleIdTokenValidator>(new OwnerGoogle());
                if (interceptor is not null)
                {
                    var original = services.Last(d => d.ServiceType == typeof(DbContextOptions<AccountDbContext>));
                    services.Remove(original);
                    services.Add(new ServiceDescriptor(
                        original.ServiceType,
                        provider => new DbContextOptionsBuilder<AccountDbContext>((DbContextOptions<AccountDbContext>)original.ImplementationFactory!(provider))
                            .AddInterceptors(interceptor)
                            .Options,
                        original.Lifetime));
                }
            }));

        private static List<OutboundEmail> Codes(AccountRecoveryFactory factory) =>
            factory.AlreadyRegisteredNotices.Where(m => m.Kind == EmailKind.Code).ToList();

        private static async Task<HttpResponseMessage> PostAsync(HttpClient client, string? code = null, string? device = null)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, Path) { Content = JsonContent.Create(new { credential = "good", code }) };
            if (device is not null)
            {
                request.Headers.Add(DeviceTrustService.TokenHeader, device);
            }

            return await client.SendAsync(request);
        }

        private static async Task<string> CreateAccountAsync(WebApplicationFactory<TestEntryPoint> factory, bool requireCode = false, bool confirmed = true)
        {
            using var scope = factory.Services.CreateScope();
            var users = scope.ServiceProvider.GetRequiredService<UserManager<ApplicationUser>>();
            var user = new ApplicationUser { UserName = Email, Email = Email, EmailConfirmed = confirmed, RequireDeviceCode = requireCode };
            (await users.CreateAsync(user, Password)).Succeeded.Should().BeTrue();
            return user.Id;
        }

        private static async Task<int> LoginsAsync(WebApplicationFactory<TestEntryPoint> factory)
        {
            using var scope = factory.Services.CreateScope();
            return await scope.ServiceProvider.GetRequiredService<AccountDbContext>().UserLogins.CountAsync();
        }

        private sealed class OwnerGoogle : IGoogleIdTokenValidator
        {
            public Task<GoogleIdentity?> ValidateAsync(string idToken, string clientId, CancellationToken cancellationToken = default) =>
                Task.FromResult<GoogleIdentity?>(new GoogleIdentity("sub-owner", Email, true));
        }

        /// <summary>
        /// Lets another sign-in win just before the first matching insert, then fails that insert as
        /// the Postgres unique index does. The in-memory provider has no such index.
        /// </summary>
        private sealed class RaceInterceptor(bool onTheAccount) : SaveChangesInterceptor
        {
            internal Func<Task>? Winner { get; set; }

            internal bool Fired { get; private set; }

            public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
            {
                var added = eventData.Context!.ChangeTracker.Entries().Where(e => e.State == EntityState.Added).Select(e => e.Entity);
                if (this.Winner is { } winner && added.Any(e => onTheAccount ? e is ApplicationUser : e is IdentityUserLogin<string>))
                {
                    this.Winner = null;
                    this.Fired = true;
                    await winner();
                    throw new DbUpdateException("duplicate key value violates unique constraint");
                }

                return await base.SavingChangesAsync(eventData, result, cancellationToken);
            }
        }
    }
}
