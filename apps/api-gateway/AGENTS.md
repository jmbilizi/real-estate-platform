# API Gateway (api-gateway)

Ocelot-based .NET gateway — single entry point routing to internal microservices. Nx project name:
**`api-gateway`**.

## Commands

```bash
pnpm run gateway:serve                 # nx serve api-gateway
pnpm exec nx build api-gateway         # Also: lint, type-check, format
pnpm run nx:dotnet-build               # All .NET projects
```

## Notes

- Auth is **forwarded, not issued here**: cookie / opaque bearer / API key, validated by
  account-service (PRD §11.1). No JWT.
- The Ingress basic auth reads `Authorization`. A caller outside the cluster sends the user's
  credential in `X-User-Authorization`. `Middleware/UserAuthorizationHeaderMiddleware.cs` moves it
  to `Authorization` before Ocelot. The local web app does this when `API_GATEWAY_BASIC_AUTH` is
  set.
- Swagger aggregation via MMLib.SwaggerForOcelot; routing config lives in `Configuration/`.
- .NET conventions: Central Package Management (`Directory.Packages.props` at repo root) —
  versionless `<PackageReference>`; `.editorconfig` at root drives style; `pnpm run nx:reset` after
  any project add/remove to resync the .sln.
- See `PRD.md` §2 for the gateway's role in the overall architecture.

## Gateway-Local Endpoints

A `MapGet`/`MapPost` in `Startup.cs`, registered before `UseOcelot()`, is a gateway-local endpoint.
Use one only for data the gateway itself holds (see `/geo/region`, backed by `GeoIpService`). Route
everything else through Ocelot to a downstream service. A gateway-local endpoint bypasses Ocelot's
per-route QoS, so it must carry its own rate limit (`AddRateLimiter` / `RequireRateLimiting`).

## Client Identity (rate limits)

Ocelot buckets every rate limit on `X-Real-IP` (`ClientIdHeader`). `UseTrustedClientIp`
(`Extensions/TrustedClientIpExtensions.cs`) overwrites that header on every request. A caller never
sets it.

- Source of the value: the transport peer, or the `X-Forwarded-For` client when the peer is inside
  `TRUSTED_PROXY_NETWORKS` (comma-separated CIDRs).
- Behind ingress-nginx: the Deployment sets the pod CIDR (`10.244.0.0/16`, the k3s and Kind
  default). The ingress ConfigMap keeps `use-forwarded-headers` off, so nginx sets the client from
  its own peer.
- Local Skaffold, or the variable unset: no proxy is trusted. The peer is the client.
- Never call `UseForwardedHeaders` with empty known-proxy lists. The middleware then trusts every
  peer.
- Ocelot limits stay per replica, so the effective limit is the configured limit times the replica
  count.

## Quality of Service (timeouts and circuit breakers)

Every route in `Configuration/Routes/*.json` carries `QoSOptions`. `Startup.cs` calls
`AddOcelot(...).AddPolly()`. **A `QoSOptions` block with no `AddPolly()` registration parses and
applies none of it**, with no error: every configured timeout falls back to Ocelot's 90-second
default handler timeout, and there is no breaker at all. Never remove that call.

Use the current property names. Ocelot 24.1 still honours `TimeoutValue`,
`ExceptionsAllowedBeforeBreaking` and `DurationOfBreak`, but marks them obsolete and removes them in
25.0:

| Current             | Obsolete                          | Unit         |
| ------------------- | --------------------------------- | ------------ |
| `Timeout`           | `TimeoutValue`                    | milliseconds |
| `MinimumThroughput` | `ExceptionsAllowedBeforeBreaking` | failures     |
| `BreakDuration`     | `DurationOfBreak`                 | milliseconds |

`GlobalConfiguration.QoSOptions` in `Configuration/Ocelot.Settings.json` holds `FailureRatio` and a
conservative fallback for every property. Ocelot merges it into a route **property by property**,
and the route wins. So a route file added later with no `QoSOptions` still gets a timeout and a
breaker. Do not re-list `FailureRatio` per route.

**`SamplingDuration` must hold `MinimumThroughput` failures end to end.** Polly counts failures
inside that window, and a failing call occupies its whole `Timeout`. A window shorter than
`MinimumThroughput × Timeout` never collects enough of them: the breaker stays closed forever and
every caller pays the full timeout. Such a value still passes Polly's own floors, so nothing reports
it. Keep `SamplingDuration ≥ 1.5 × MinimumThroughput × Timeout`. `RouteQoSOptionsTests` enforces
that for every route and for the global fallback.

| Class            | Routes                                                                                       | `Timeout` | `MinimumThroughput` | `SamplingDuration` | `BreakDuration` |
| ---------------- | -------------------------------------------------------------------------------------------- | --------- | ------------------- | ------------------ | --------------- |
| Fast public read | `/property/listings/meta`, `/property/listings/{id}/card` (#549)                             | 3000      | 5                   | 30000              | 5000            |
| Listing detail   | `/property/listings/{id}` (#907, same data as `/{id}/page`)                                  | 5000      | 5                   | 45000              | 5000            |
| Public search    | `/property/listings` (exact `COUNT(*)` per search)                                           | 5000      | 5                   | 45000              | 5000            |
| Map read         | `/property/listings/map` (capped pins, #377, #546)                                           | 5000      | 5                   | 45000              | 5000            |
| Inquiry write    | `/property/listings/{id}/inquiries` (#131)                                                   | 5000      | 5                   | 45000              | 5000            |
| Saved homes      | `/property/listings/{id}/saved`, `/property/saved-homes`, `/property/saved-homes/{id}` (#23) | 5000      | 5                   | 45000              | 5000            |
| Looking for      | `/property/looking-for`, `/property/looking-for/{id}` (#768)                                 | 5000      | 5                   | 45000              | 5000            |
| My requests      | `/property/requests` (#1077)                                                                 | 5000      | 5                   | 45000              | 5000            |
| Move plans       | `/property/home-plans`, `/property/home-plans/{id}` (#1167)                                  | 5000      | 5                   | 45000              | 5000            |
| Auth write       | `/account/*` (password hashing, outbound email)                                              | 10000     | 4                   | 60000              | 10000           |
| Model inference  | `/inference/embeddings`                                                                      | 30000     | 2                   | 90000              | 15000           |
| Inference read   | `/inference/models`                                                                          | 5000      | 5                   | 45000              | 10000           |
| Inference probe  | `/inference/health`, `/inference/ready`                                                      | 3000      | 5                   | 30000              | 10000           |

The threshold falls as the timeout rises, for the same reason: two consecutive 30-second timeouts on
an inference call is already an outage, and demanding five would need a three-minute window.

The search timeout is a product judgement, not a measurement: a shopper abandons a search well
before five seconds. Measure the p95 of `/property/listings` against a populated Bright dataset and
revisit this one value alone. Never raise the global fallback to cover one slow route.

**Degraded-response contract.** `Middleware/UpstreamUnavailableMiddleware.cs` replaces Ocelot's
empty error body with the envelope the property surface uses:

```json
{ "error": { "code": "upstream_unavailable", "message": "..." } }
```

The status is the one Ocelot chose: **503** for a timeout or an open breaker, **502** for a
connection that never opened. A client treats `error.code === "upstream_unavailable"` as "retry
later" and tells it apart from a 404 or a validation error by the code alone. Timeout and
breaker-open share one code because Ocelot maps both to `RequestTimedOutError`, and the difference
changes nothing a client can do.

**On a write, `upstream_unavailable` means indeterminate, not "nothing happened".** The gateway
abandons a `/account/signup/complete` or `/account/password/reset/complete` call at 10 seconds; the
service may still commit it. A client that retries blindly gets a duplicate-account error or a
consumed-token error and shows the person the wrong reason. Retry a write only when the operation is
idempotent or the client can check the outcome first.

The three surfaces behind these routes do not share one error envelope. `property-service` uses
`{ "error": { "code", "message" } }`, `account-service` uses `{ "error": "<string>" }`, and the
inference service uses FastAPI's `{ "detail": "<string>" }`. So this body matches the property
surface and adds a third shape on the other two. This divergence is recorded, not resolved: it is
each service's own contract to converge, not a consequence of the gateway's own responses (#177).

**The gateway's own contract lives in `@cribstop/gateway-contracts`** (`libs/gateway-contracts`),
not in `@cribstop/property-contracts` — a gateway-enforced response is not one service's claim to
make, and fires on account and inference routes too. It defines two codes:

| Code                   | Status     | Source                                         |
| ---------------------- | ---------- | ---------------------------------------------- |
| `upstream_unavailable` | 502 or 503 | `Middleware/UpstreamUnavailableMiddleware.cs`  |
| `rate_limited`         | 429        | Ocelot's own rate limiter (`RateLimitOptions`) |

A 429's body used to be `RateLimitOptions.QuotaExceededMessage` as a bare, unparsable sentence — a
client's `Response.json()` threw on it, so the rate-limit fact never reached the browser even though
the 429 status itself did. `Configuration/Ocelot.Settings.json` now sets that message to the JSON
envelope `Middleware/RateLimitContract.cs` documents, so it parses like every other gateway
response. `Tests/Configuration/RateLimitOptionsTests.cs` keeps the two in sync.

**Double every brace in `QuotaExceededMessage` (#955).** Ocelot 24 passes the message to
`string.Format`. A bare `{` throws a `FormatException`, and every over-quota request then gets an
empty 500 instead of the 429. `Tests/Qos/RateLimitBehaviourTests.cs` runs the real pipeline over
quota and asserts the 429 body and `Retry-After`.

QoS does not apply to `/swagger/docs/...`. `MMLib.SwaggerForOcelot` fetches each downstream document
with its own `HttpClient`, outside Ocelot's request pipeline.
