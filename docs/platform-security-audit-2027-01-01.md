# CLOR platform security audit follow-up

Reviewed the nine findings in the 31 December report against upstream main at `cc6ed992e`. Work is local on `codex/platform-security-audit-20270101` in the separate clone at `.worktrees/platform-security-audit`. No migration, remote push, staging change or production release was performed.

| ID | Result | Evidence and remaining work |
| --- | --- | --- |
| S1 | Enforced in Caddy | Cloudflare Pages already enforced CSP. The Caddy deployment now permits the hashed bootstrap script, API, tiles and previews and denies framing. Static tests pin the hash to the HTML. Validate Caddy and smoke-test the served UI before rollout. |
| S2 | Verified | Configured password requirements and email verification already apply. Policy, reset and workspace tests passed. Company defaults remain unchanged. |
| S3 | Changed | Successful issue or refresh sets clor_rt and expires neev_rt. A legacy cookie is still accepted. Logout clears both. A losing refresh race does not change cookies. |
| S4 | Changed | Platform and standalone Books use a page-local bearer and a non-secret clor.session marker. Reload restores from the HttpOnly cookie. The separate employee portal uses its own credential and is outside this migration. |
| P1 | Bounded transport | Header receipt defaults to 15 seconds, total request receipt to 120 seconds and socket inactivity to 300 seconds. An idle timeout does not cancel database work. Active streams may continue. Do not automatically replay an ambiguous payment or write. |
| P2 | Configurable | DB_CONNECTION_LIMIT and DB_POOL_TIMEOUT_SECONDS are opt-in per-client defaults. Existing URL settings win. Size from the actual database budget, reserving capacity for all four clients per instance, replica overlap, jobs and administration. |
| P3 | No new cache | API reads share checks only within the request. Writes check fresh. The fallback cache for other callers is separate. No Redis dependency was introduced. |
| E1 | Changed | Central middleware returns stable codes for JSON, validation, duplicate, missing and generic errors. Explicit public codes and support references are preserved. Individual route-specific responses remain separate. |
| E2 | Changed | Production already emits structured logs. The development error handler no longer appends raw URLs or stacks to disk. It logs a sanitized path and request metadata. |

## Verification and integration

179 server tests on disposable local PostgreSQL databases, 81 platform web tests and 17 standalone Books tests passed. Server type checking and both web production builds passed. Targeted web lint had zero errors and two warnings in Accounting and the session provider. The builds warned about large chunks.

Git merge simulations passed separately against the accounting branch at `f9fa2c3f7`, Books GST at `27f42c5f0` and Quicko integration at `254719d19`. The DPDP work in progress was based on the same upstream commit. Its tracked patch applied cleanly in a dry run and untracked files did not overlap. Check again against updated heads before integration.

## Release considerations

Deploy API readers that understand both cookie names before exposing the new web clients. Avoid mixed traffic with an older API that only reads neev_rt once clor_rt is issued. Keep dual-read support on rollback or users may need to sign in again. In an isolated preview check sign-in, two tabs renewing together, sign-out, SSO, Books company links, downloads and document previews. Watch refresh limits on shared networks because reloads now require the API cookie. The work was verified locally and does not certify a live deployment.
