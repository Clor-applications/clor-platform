# Private inference for CLOR Ops

The optional service runs on a separate, always-on private host. The existing Ops API schedules work and enforces review. The worker has no CLOR database connection, user session, cloud model token or messaging integration. A normal release does not enable the service.

## Rehearse first

Use Node 22, OpenSSL, curl and the server development dependencies with generated Prisma clients. Start a loopback-only Ollama instance with the approved `qwen3:4b-instruct` model already installed. The verification script never pulls weights. From the repository root run `bash deploy/ops-inference/verify.sh`.

The check builds the standalone worker, creates temporary TLS identities, binds loopback port 9443, tests rejection of missing credentials and extra fields, then checks 18 fixed wording tasks and nine report examples. It stops the worker and removes the test credentials on exit. It does not read records or write usage. Review all wording and timings on the target hardware. Check cold starts and concurrent requests against the 6.5 second timeout.

Run `bash deploy/ops-inference/verify-aws.sh` to validate the deployment locally with Docker Compose and Node. It renders the Compose configuration using dummy settings, then substitutes local scripts for AWS, Docker and curl to check staging with inference off, paused, enabled and failing. It does not launch containers or contact AWS.

## Provision a private worker

1. Use a host with capacity for the model and two simultaneous requests. Keep Ollama on 127.0.0.1 port 11434, with cloud routing disabled. Restrict traffic to the worker's private TCP port 9443 from the API only. Keep the host off the public ingress path. No outbound model provider is required.
2. Provision a dedicated trust root and separate server and client certificates. The server certificate needs DNS SAN `ops-inference.clor.internal` and server authentication usage. Only the Ops API should hold a client identity with client authentication usage. Each side needs its own `cert.pem`, `key.pem` and trusted `ca.pem`. Keep the signing key offline. Do not reuse the rehearsal credentials. Rotate before expiry and restart the worker after replacing its certificates.
3. Run `npm --prefix server run ops:inference:build` from a clean build. Copy only `server/dist/ops-inference.mjs` to `/opt/clor-inference/` on the model host. The included systemd unit expects Node 22 at `/usr/bin/node`, a dedicated unprivileged `clor-inference` user and group, and the server credentials under `/etc/clor-inference/tls` readable only by that service and root.
4. Set `OPS_AI_INFERENCE_IP` to the host's private IPv4 address in `/etc/clor-inference/worker.env`. Install the unit under `/etc/systemd/system/`, reload systemd and enable the service. It binds only the specified address. The API uses that address with a fixed TLS server name.

## Activate and roll back

- Release the API before the web app. On the API host mount the client credentials read-only. On the AWS API host install the app settings from `docker-compose.override.yml` in `/opt/clor/docker-compose.override.yml`. Merge them into any existing overrides. The release replaces the base Compose file and regenerates `.env`, so keep the override separate. Set `/clor/prod/OPS_AI_INFERENCE_IP` in Parameter Store to the private worker address. The release reads this into `secrets.env`. Leave `OPS_AI_WORDING` and `OPS_AI_LOCAL_MODEL` unset.
- With the worker address set and wording overrides off, AWS staging runs the candidate image against the private worker using the live app’s Compose mounts. It checks 18 wording tasks and nine report routes, then mounts the API client credentials read-only in the temporary HTTP container. A failed check stops the rollout before traffic switches. The existing release workflow runs database migrations before staging.
- Before enabling traffic, run `node dist/scripts/checkOpsWording.js --central` from the configured API environment. Confirm all tasks pass. In a test environment open **AI Workspace → Draft review → AI diagnostics → Test server AI** and try “Where is the heaviest workload?” in the manager. Check a synthetic Sales draft, its source and the approval prompt. Stop the test worker, try an uncached task and verify the saved fallback. Restart it and check recovery after the one-minute failure cache expires.
- Scheduled preparation still requires the existing internal assistants switch and an active API job runner. Verify the next 15-minute check, then check Monitoring for accepted, failed and rejected calls. No new scheduler is needed. Capacity and hosting costs depend on the selected host.
- To pause inference, set `OPS_AI_WORDING=reviewed` and restart the API. To restore the original browser-first behaviour, remove the overlay, worker address, TLS directory and wording overrides, then recreate the API. The worker can then be stopped. Existing pending drafts keep their normal approval and expiry rules.
