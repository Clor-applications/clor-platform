# Private Ops pilot

**Prepared only.** The normal AWS release does not copy this overlay. No n8n process, public endpoint, additional scheduler or AWS resource is required for normal Ops behaviour.

## What happens on a check

The existing 15-minute Ops team job can request an order for two to eight eligible Sales drafts. It requires internal assistants, the built-in Sales agent scheduled every 15 minutes with Sales assigned, and the private connection. A held Sales item skips the whole batch. Only stage and a flag for 24 hours past follow-up (or creation for an unscheduled enquiry) leave the API. The workflow prioritises overdue items, then new enquiries, post-demo feedback and contacted leads. Ties retain the source order.

The only accepted response is a complete permutation of the batch. The owner’s review list uses it while record versions, membership, roster and switch revision still match. Finance keeps its slots. Review and send permissions do not change. The workflow cannot call CLOR, contact leads, change records, set prices or approve drafts. A two-second timeout or invalid result keeps the normal queue order.

## Owner review in My AI team

The optional `team-triage.json` workflow uses the existing 15-minute check. Each built-in agent must be scheduled and assigned the corresponding check. Manual, paused and custom agents do not send data. It works on the three oldest entries already shown per queue, preserves ties and leaves the separate Sales and Finance draft list alone.

| Agent | Assigned check | First to review |
| --- | --- | --- |
| Operations | Critical incidents | Unacknowledged alerts |
| Support | Urgent open tickets | Due follow-ups, then unassigned tickets, then replies owed |
| Finance | Payment reviews | Invoices past their due date in India |

Only queue names and fixed status labels leave the API. No identifiers, amounts, timestamps, titles, ticket messages or instructions are sent. The response can only reorder the supplied rows within each queue. A timeout, a malformed response, changed records or a changed roster restores normal ordering. No automatic acknowledgement, assignment, payment decision, reminder or message is possible. Report thresholds and approval rules stay in Ops.

## Verify without AWS

From the repository root, run `bash deploy/n8n/check-compose.sh` to verify the merged AWS configuration with synthetic values that check which services receive each file. The pull request test imports a copy with temporary credentials into a network-isolated container. It checks the saved connections and exercises rejected credentials, a valid request and an invalid batch. The ARM64 test runs with the pilot’s 768 MiB and one CPU limits. It times 24 successive eight-lead batches against the API’s two-second timeout and reports peak memory where available. The container is discarded.

For an additional offline check using Node 24 or later, install the matching libraries outside the application.

```sh
tools=$(mktemp -d)
npm install --prefix "$tools" --ignore-scripts --no-fund --no-audit @n8n/workflow-sdk@0.43.17 n8n-workflow@2.50.16 @n8n/tournament@1.17.3
NODE_PATH="$tools/node_modules" node deploy/n8n/verify.cjs
```

## Check the existing host

Run `bash deploy/n8n/test-host.sh` offline. Inspect the exact remote script with `bash deploy/n8n/check-host.sh --preview`. With an authenticated CLOR AWS CLI session, `bash deploy/n8n/check-host.sh --live` resolves the serving instance from the Mumbai stack and runs that fixed inspection via Systems Manager. It reads host counters and Docker metadata without reading customer data, changing the host or starting n8n.

The estimate reserves 768 MiB for n8n, 1,400 MiB for the staged API, the current API’s observed growth to peak and 384 MiB for other growth. Swap is excluded. The pilot also budgets 6 GiB free on Docker’s disk and one CPU of spare capacity by 15-minute load. These are planning assumptions. The staged API has no enforced memory limit. A restart resets the API peak, and a snapshot can miss bursts. A hold or missing measurement calls for investigation. Repeat during busy periods, check release peaks and confirm backup coverage independently before deciding.

## Release and recovery rehearsal

The ARM64 pull request job runs the real API image with four empty databases and the private Sales overlay. It uses two internal Docker networks and synthetic credentials. It measures migration and API startup peaks with one serving API, one staged API and n8n. The staging test caps the extra API at 1,400 MiB. It does not replay customer traffic or measure live production peaks.

The job stops n8n, checks the API fallback, copies the stopped volume into a separate empty volume, then requires the compiled Ops service to rank the same synthetic batch through the restored credential. It also exercises all three urgent queues before and after recovery. It checks that disabling assistants stops routing. Temporary archives include the test encryption key and are discarded on the runner. Never use this CI archive process to store real keys.

## Recovery before activation

Database backups do not cover the local n8n volume. If no protected backup is available, rehearse a clean rebuild on a disposable volume before activation. The checked-in JSON is the source of truth. Keep all new edits in version control and execution saving off. After a loss, keep routing disabled, repeat owner setup, import the reviewed workflow, rotate the dedicated credential at both ends and repeat synthetic acceptance before reconnecting. A rebuild cannot recover unexported edits, user accounts or local history. If these must survive, arrange a tested encrypted backup first. Never restore a stale credential into a running integration.

## Activation plan for the existing AWS host

1. Before activation, check available memory, peak API usage, free space, the host backup policy and Docker Compose version. The sidecar has a 768 MiB memory limit without swap and one CPU. If headroom is insufficient, leave it off. No instance resize, new service, public route, ingress rule or paid model is part of this pilot.
2. After separate activation approval and deployment of the Ops code, place `docker-compose.override.yml` beside the production `/opt/clor/docker-compose.yml`. Create an empty root-only `/opt/clor/ops-sales.env` with mode 0600 before loading the overlay. Confirm with `docker compose config --quiet`. Never print merged production secrets. Keep the override in the host configuration inventory for future rebuilds.
3. Start only `ops-n8n` with Docker Compose. Check that no ports are published. Use the private editor procedure below and complete owner setup. Keep the editor private. Preserve the encrypted credential store and its encryption key in the protected volume. Do not enable public MCP access or pass CLOR database credentials into n8n.
4. Import `sales-follow-ups.json` as an inactive workflow. In the n8n credential manager create a dedicated Header Auth credential named CLOR Sales. Set the header name to `X-CLOR-Sales-Key` with a fresh random 32-byte hex value. Bind it to Sales batch. Never put it into the workflow JSON, tickets or console logs. Check both branches, test with synthetic leads, then publish on the private instance. Keep execution data saving disabled.
5. Only after the private workflow test succeeds, put `OPS_N8N_SALES_TARGET=sidecar` and the matching `OPS_N8N_SALES_TOKEN` into the API-only environment file through protected provisioning. Do not use the shared jobs token or shared secrets file. Recreate the API under the existing release controls. Check readiness, then verify the next scheduled review and inspect the API logs for fallback warnings. No customer send is part of acceptance.
6. Roll back by clearing the two settings, recreating the API and verifying ordinary ordering. Stop the sidecar, retain its volume and remove the optional override when retiring it. Do not delete workflow history or backups during rollback.

## Enable or pause triage independently

Import `team-triage.json` inactive. Bind a new Header Auth credential named CLOR Triage to Team batch with header `X-CLOR-Triage-Key` and a separate random 32-byte hex value. Test synthetic inputs and rejection of the Sales key before publishing on the private instance. In the same API-only `ops-sales.env`, set `OPS_N8N_TRIAGE_TARGET=sidecar` and `OPS_N8N_TRIAGE_TOKEN` through protected provisioning. Recreate the API through release controls. Verify the next scheduled check on the owner page. Clear only these two settings and recreate the API to disable triage without disabling Sales. The two integrations are off by default.

## Private editor

Use an authorised Systems Manager session on the serving EC2 instance. In `/opt/clor`, run the following checks. The first command must show no port bindings. The second prints the private address to use for this session. Resolve it again after any recreation.

```sh
docker port "$(docker compose ps -q ops-n8n)"
docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$(docker compose ps -q ops-n8n)"
```

On the operator workstation, set `SERVER` to the stack’s current `ApiServerId` and `EDITOR_IP` to that container address. Use the [Session Manager remote host tunnel](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-sessions-start.html) with the Session Manager plugin installed.

```sh
aws ssm start-session --region ap-south-1 --target "${SERVER:?}" \
  --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters "host=${EDITOR_IP:?},portNumber=5678,localPortNumber=5678"
```

Open `http://localhost:5678` on the workstation. Close the tunnel after setup. Keep the editor off public routes. The rehearsal checks the host-to-container connection and the absence of published ports. It does not use an AWS session.

For a host-based development API only, target `local` uses loopback with port 5678 or `OPS_N8N_LOCAL_PORT`. The sidecar address and path are fixed. The API does not follow redirects.
