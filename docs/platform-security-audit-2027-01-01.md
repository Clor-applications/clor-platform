# CLOR platform security audit follow-up

Reviewed the nine findings in the 31 December report against upstream main at `cc6ed992e`. Work is local on `codex/platform-security-audit-20270101` in the separate clone at `.worktrees/platform-security-audit`. No shared database migration, remote push, shared staging change or production release was performed.

| ID | Result | Evidence and remaining work |
| --- | --- | --- |
| S1 | Enforced in Caddy | Cloudflare Pages already enforced CSP. The Caddy deployment now permits the hashed bootstrap script, API, tiles and previews and denies framing. Static tests pin the hash to the HTML. Validate Caddy and smoke-test the served UI before rollout. |
| S2 | Verified | Configured password requirements and email verification already apply. Policy, reset and workspace tests passed. Company defaults remain unchanged. |
| S3 | Changed | Successful issue or refresh sets clor_rt and expires neev_rt. A legacy cookie is still accepted. Logout clears both. A losing refresh race does not change cookies. |
| S4 | Changed | Platform and standalone Books use a page-local bearer and a non-secret clor.session marker. Reload restores from the HttpOnly cookie. Employee browsers use a separate HttpOnly clor_portal cookie scoped to /api/portal. The local clor.portal.session value is a device identifier and cannot authenticate on its own. Native clients keep the bearer in memory only. |
| P1 | Bounded transport | Header receipt defaults to 15 seconds, total request receipt to 120 seconds and socket inactivity to 300 seconds. An idle timeout does not cancel database work. Active streams may continue. Do not automatically replay an ambiguous payment or write. |
| P2 | Bounded on AWS | Four explicit limits total 30 per process with a 10-second pool wait. At startup the AWS configuration checks the actual PostgreSQL and role limits before serving traffic. |
| P3 | No new cache | API reads share checks only within the request. Writes check fresh. The fallback cache for other callers is separate. No Redis dependency was introduced. |
| E1 | Changed | Central middleware returns stable codes for JSON, validation, duplicate, missing and generic errors. Explicit public codes and support references are preserved. Individual route-specific responses remain separate. |
| E2 | Changed | Production already emits structured logs. The development error handler no longer appends raw URLs or stacks to disk. It logs a sanitized path and request metadata. |

## Verification and integration

179 server tests on disposable local PostgreSQL databases, 81 platform web tests and 17 standalone Books tests passed. Server type checking and both web production builds passed. Targeted web lint had zero errors and two warnings in Accounting and the session provider. The builds warned about large chunks.

Git merge simulations passed separately against the accounting branch at `f9fa2c3f7`, Books GST at `27f42c5f0` and Quicko integration at `254719d19`. The security commits merge cleanly with main at `584843662` and the privacy branch at `d01160316` in separate merge simulations.

## Isolated follow-up on 1 January 2027

A disposable copy combined the security changes with the privacy code at
`24ae49a99` and the route inventory update at `d01160316`. Tests used local
PostgreSQL, synthetic accounts and a loopback API. No shared service received
test data. The integrated server type check and 144 web tests passed after
adding the missing Hindi privacy strings. Targeted web lint reported one
Fast Refresh warning in EmployeePortal and no errors.

Two browser tabs exercised activation, staff and employee login, cookie-based
restore, privacy notice access, independent logout and cross-tab logout. A
legacy employee sign-in migrated on reload and its stored token was removed.
The API tests covered expiry, revocation, cookie flags, legacy refresh rotation,
concurrent refresh and SSO with local OIDC and signed SAML fixtures. The SAML
test restored the cookie and verified the resulting user. The combined server
runs passed 107 tests initially, 26 in the expiry, route and capacity checks,
and 9 in the final load and cookie checks. Those runs overlap.

The AWS console showed clor-pg on db.t4g.small, 2 vCPUs, 2 GB RAM, PostgreSQL
18.6 and default.postgres18 in sync. The five-day DatabaseConnections chart
showed five-minute averages up to about 30. RDS computes max_connections from
DBInstanceClassMemory. The group lists 4 RDS, 2 reserved and 3 superuser slots.
No direct production SQL was run. The exact usable count and role limit are
checked at startup on the deployment target. The budget requires 78 usable
connections for two full processes plus 18 for preview, Console and operations.

On the combined local build all 80 API requests succeeded in five batches of
16. Median latency was 62 ms and p95 was 183 ms. The four pools handled 120
concurrent queries with observed limits of 8 Accounting, 8 Platform, 10 People
and 4 Payroll. Two sets of those pools also handled 240 queries within 60
connections. These are local results and do not predict production latency.

To repeat the two-pool-set test, run the following from the server directory
with the usual disposable local PostgreSQL test configuration.

```sh
CLOR_POOL_LOAD_TEST=1 node_modules/.bin/vitest run --maxWorkers=1 src/__tests__/databaseCapacity.test.ts
```

## Release considerations

Deploy API readers that understand both cookie names before exposing the new web clients. Avoid mixed traffic with an older API that only reads neev_rt once clor_rt is issued. Keep dual-read support on rollback or users may need to sign in again. For deployment, verify the database_pool_budget startup record, the real identity provider, Books company links, downloads and document previews. Native app restarts require another sign-in when no memory session survives. Watch refresh limits on shared networks because reloads now require the API cookie. The work was verified locally and does not certify a live deployment.
