# CLOR on AWS

The API and the database on AWS in Mumbai (`ap-south-1`), in place of Cloud Run
and Cloud SQL. The web app, the website and `api.clor.in` stay on Cloudflare.

**Status: LIVE since 23 Nov 2026.** `api.clor.in` (the Worker) forwards to
`https://origin.clor.in`, the AWS server; the data is the Cloud SQL export
taken after Cloud Run was closed (345 tables, row counts equal table by
table). Cloud Run `clor-api` still exists with ingress `internal` and its
scheduler job paused: the fallback for one week, then to be deleted on the
owner's word. **Release with `scripts/release-aws.sh`, not `scripts/release.sh`**
(that one deploys to the closed Cloud Run service).

Going back within the fallback week loses what was written on AWS since:
`ORIGIN` in `deploy/cloudflare/api-proxy/wrangler.toml` back to the run.app
address and `wrangler deploy`; `gcloud run services update clor-api --ingress all`;
`gcloud scheduler jobs resume clor-api-jobs`.

Learnt in the rehearsal and the cutover:
- The image cannot be built on the server (the compiler runs out of memory
  on 2 GB). It is built on the Mac for `linux/amd64`, which needs Docker's
  x86 emulation (`docker run --privileged --rm tonistiigi/binfmt --install amd64`, once).
- The RDS administrator is not a superuser: it cannot drop a database
  `clor_app` owns. `restore-copies.sh --replace` drops them as `clor_app`.
- An API started against a copy runs its background jobs (29 job runs in a
  few minutes). For a rehearsal that is noise; never start one against a copy
  while the real one is still serving if a job could send mail twice.

## Why

Cloud Run was set to sleep when idle (first request after a quiet spell waited
for a cold start) and the database was Cloud SQL's smallest tier (shared CPU,
0.6 GB, 25 connections). Here the server never sleeps and the database has
2 vCPU, 2 GB (1 GB until 26 Dec 2026).

## What runs

| Part | What | About, per month |
|---|---|---|
| API server | EC2 `c8g.large` (2 vCPU, 4 GB, ARM), Docker: Caddy + the API image + the jobs wake call | $39 |
| First server, stopped serving | EC2 `t3a.small`, kept as the way back until `retire` (below), with its disk and address | $13 |
| Database | RDS PostgreSQL `db.t4g.small` (2 GB, since 26 Dec 2026), 20 GB, nightly backup kept 7 days, restore to any minute | $33 |
| Disk, public address | 30 GB, one IPv4 | $7 |
| Image store, snapshots, one secret | ECR, RDS snapshots, Secrets Manager | $2 |
| **Total** | | **about $94, then $81 after `retire`** |

$1,000 of credits last about 12 months at $81. Prices read from the AWS price
list on 23 Nov 2026, the live server's on 25 Dec 2026 ($0.054 an hour);
set a budget alert (step 2). The bill is by the hour the machines exist, not by use.

The database went from 1 GB to 2 GB on 26 Dec 2026 (2 min 23 s offline): at 1 GB
it had about 90 MB free and used swap, and the ten-minute jobs took 10 s; at
2 GB they took 0.4 s.

Request path: browser, Cloudflare Worker `clor-api-proxy` (`api.clor.in`),
`https://origin.clor.in` (Caddy on the server), the API container, RDS.
The API still refuses anything that did not come through the Worker
(`EDGE_SECRET`), so nothing changes for the web app or the mobile apps.

Files in this folder: `clor.cloudformation.yaml` (everything AWS makes),
`docker-compose.yml`, `Caddyfile`, `api.env` (plain settings),
`clor-server.sh` (runs on the server). The release script is
`scripts/release-aws.sh`.

Moved after the cutover: the Ops log lookup (CloudWatch, group `clor/api`),
the release and rollback workflows, and the Engineering Console (below).
Still on Google Cloud: the three outside checks that open `api.clor.in/health`,
`app.clor.in` and `clor.in` every five minutes (they only open a public
address, so they still work), and the old services kept as the fallback. The
alerts on the server and the database are on AWS (Alerts, below).

## Setting it up (once)

1. **AWS command line on the Mac.** Install it, then sign in to the AWS
   account that holds the credits, with region `ap-south-1`:
   `brew install awscli`, then `aws configure sso` (or `aws configure` with an
   access key of an administrator user).

2. **Budget alert**, so credits never run out unseen: AWS console, Billing,
   Budgets, a monthly cost budget of $40 with an email at 80%.

3. **Create everything:**

   ```bash
   aws cloudformation deploy --region ap-south-1 --stack-name clor --template-file deploy/aws/clor.cloudformation.yaml --capabilities CAPABILITY_NAMED_IAM --tags app=clor
   ```

   About 15 minutes (the database is the slow part). Then read what it made:

   ```bash
   aws cloudformation describe-stacks --region ap-south-1 --stack-name clor --query 'Stacks[0].Outputs' --output table
   ```

4. **DNS (Cloudflare dashboard):** an `A` record `origin` pointing at
   `ApiPublicAddress`, **DNS only (grey cloud)**. Caddy gets its own
   certificate for `origin.clor.in` the first time it starts.

5. **Secrets.** Each one is a `SecureString` in AWS Parameter Store under
   `/clor/prod/`, with the same name and value it has in Google Secret Manager:
   `JWT_SECRET`, `MAIL_SECRET_KEY`, `EDGE_SECRET`, `JOBS_TOKEN`, `SMTP_USER`,
   `SMTP_PASS`, `CONSOLE_GRANT_PRIVATE_KEY`, and any other secret or private
   setting the Cloud Run service carries (compare with
   `gcloud run services describe clor-api --format=yaml`:
   `CLOR_OPERATOR_USER_IDS`, `CONSOLE_API_ORIGIN`, the `R2_*` file-store keys,
   `FILE_STORE`, and so on). Two are new:

   - `DB_HOST`: the `DatabaseHost` output.
   - `DB_PASSWORD`: a new password for the `clor_app` database user,
     **letters and digits only** (it goes into a connection address).

   `JWT_SECRET` and `MAIL_SECRET_KEY` must be the same values as today: a
   different `JWT_SECRET` signs everyone out, and a different `MAIL_SECRET_KEY`
   makes every stored mail and connector password unreadable.

## Moving the data (the cutover)

Do it once as a rehearsal, with production untouched (skip steps 1, 6 and 7),
and time it. Then for real, in a quiet hour:

1. **Stop writes.** Announce the window. Anything written to Cloud SQL after
   the copy starts is lost, so for the window make the Worker answer 503
   ("back in 20 minutes") instead of forwarding.
2. **Copy out** of Cloud SQL. The nightly copies are already exports of the
   four databases (`gs://clor-apps-511409-db-copies`, docs/BACKUP-AND-RESTORE.md).
   For the real cutover make fresh ones after writes have stopped:
   `gcloud sql export sql clor-pg gs://clor-apps-511409-db-copies/cutover/clor_main.sql.gz --database clor_main`,
   and the same for `clor_payroll`, `clor_people`, `clor_platform`.
3. **Send** the four files to a folder in the `TransferBucket`
   (`gcloud storage cp` to the Mac, then `aws s3 cp`).
4. **Restore** on the server (the only machine that can reach RDS), through
   Systems Manager: `ADMIN_SECRET_ARN=<DatabaseAdminSecret> ./restore-copies.sh s3://<TransferBucket>/<folder>`
   (`deploy/aws/restore-copies.sh`; `--replace` drops a rehearsal's databases
   first). It makes the `clor_app` role, restores everything as that role, so
   it owns the tables as on Cloud SQL, and prints tables, policies and size
   per database. The exports carry no owners or grants; row-level security
   policies come with them and are FORCEd, so the owner is still bound.
5. **Check before any customer sees it:** `scripts/release-aws.sh --stage`
   builds the image, runs the migrations (none should be pending) and starts
   the API against RDS; then compare row counts of the largest tables in both
   databases, and sign in through a temporary Worker route
   (`api-aws.clor.in` with `ORIGIN=https://origin.clor.in`).
6. **Switch:** `scripts/release-aws.sh --go --skip-web --skip-website`, then
   in `deploy/cloudflare/api-proxy/wrangler.toml` set
   `ORIGIN = "https://origin.clor.in"` and `wrangler deploy`. Check
   `https://api.clor.in/ready` and sign in on all six app addresses.
7. **Afterwards:** pause the Cloud Scheduler job `clor-api-jobs` (the server
   wakes its own jobs now). Keep Cloud Run and Cloud SQL as they are for a
   week. Going back within that week means pointing `ORIGIN` at the run.app
   address again, and loses whatever was written on AWS in between. After the
   week, on the owner's word: delete `clor-api`, `clor-console`, `clor-pg`,
   `clor-pg-staging` (take a final export first) and close billing.

## Releases from GitHub

`.github/workflows/release.yml` and `rollback.yml` run `scripts/release-aws.sh`
on GitHub's machines, so no Mac is needed. The release runs on x86, or on ARM
once the repository variable `API_RUNNER` is `ubuntu-24.04-arm`; it must match
the live server, and the script stops before touching anything if it does not. They sign in to AWS as the role
`clor-release` (the template's `ReleaseRole`), which only a run in this
repository's `production` environment can take. A rollback runs in that
environment too, so it needs the same approval.

### Before approving Stage or Go

Stage leaves customers on the current service, but **runs migrations on the live database**.
Check the proposed version, all pending migrations, compatibility with the current
service and the recovery plan. Console has a separate migration command. Apply
its database changes before switching its service and publishing its web app.

The general database check in Console shows the latest recovery time. For each
API release, check the run for `Verified snapshot clor-pg-rel-<sha7> for clor-pg`.
A retry waits for the same backup and verifies its source and status again.
If the check fails, ask the database owner to inspect the exact snapshot before
retrying. Confirm its creation time and the recovery plan for later writes.
An available snapshot alone does not establish that a restore has been tested.

If a later step fails, check which database changes ran and which version is
serving. Rolling back the API leaves migrations, the web app and website in
place. Keep any restore test separate from customer databases.

### One-time setup in GitHub Settings under Environments

| Where | Name | Value |
|---|---|---|
| `production`, variable | `AWS_RELEASE_ROLE_ARN` | the stack's `ReleaseRoleArn` output |
| repository variable | `WRANGLER_VERSION` | an exact version, e.g. the Mac's (`wrangler --version`) |
| `production`, secrets | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | a token that may edit Cloudflare Pages; without it a release publishes the API only and says so |
| `production`, secret (optional) | `AGENT_SIGNING_KEY` | the connector signing key |

The environment: `main` only, and a required reviewer.

## The Engineering Console

`console.clor.in` (Cloudflare Pages, `console/web`) forwards `/api/*` to
`https://console-origin.clor.in`, the compose service `console` on the same
server (since 24 Nov 2026). Its database `clor_console` is on the same RDS
instance, under its own user; its settings are in Parameter Store under
`/clor/console/`. It reads AWS with the server's role: releases from the
image store, the serving one and the last migration from `/opt/clor/state`
(written by `clor-server.sh`), backups from RDS.

- Before replacing the Console service, follow the [database upgrade and check](../../docs/console/SETUP.md#upgrade-and-check-an-existing-console).
  Verify the backup, migrations through `004_duty.sql` and the matching grants on
  `clor_console`. Run the [read-only check](../../console/api/scripts/check-database.sql)
  as `clor_console_app`. Keep the existing service running on any failure.
  Check signed-in coverage separately before publishing the new page.
- Build the Console API from a clean checkout of the approved commit. Check
  `git status --porcelain` is empty. Pass `--build-arg CONSOLE_REVISION="$(git rev-parse HEAD)"`
  when building `console/api` with Docker. Compare the full version in
  `dist/console-revision` inside the image with the approved commit. A build
  without this value reports an unknown service version. A page match cannot
  substitute for it. Build for the live server's processor
  (the stack's `ApiArchitecture` output), push it to
  the `clor/console` repository, then on the server
  `./clor-server.sh console <image>`. Use the reviewed server script and
  Compose file together. Verify the image reference and schedule one release
  at a time. An API release does not replace the Console service.
- The script starts a private copy with the proposed settings. Images with
  `CONSOLE_RELEASE_CHECK` support run the same read-only SQL check before
  listening. Older images only prove startup. Keep the manual database
  check above for every release. Failure before the switch leaves the running
  service in place. If the replacement fails to start, the script tries the
  previous image and settings, checks its health and returns failure even
  when recovery succeeds. On first installation there is no prior version.
- On any failure, hold the web release. Check which version is running, sign
  in and verify the current schedule. Ask the shift lead to confirm cover
  privately if it is unclear. If recovery is unconfirmed, contact the
  responsible engineer immediately. Avoid repeating any pending changes
  until the schedule and Audit log agree. A health response alone cannot
  confirm a staff sign-in or an actual handover.
- New Console page: `npm run console:build`, then `wrangler pages deploy
  --branch main` in `console/web`.

### Ops platform checks

Ops writes the last 12 diagnostic summaries in `/opt/clor/state/platform-checks/runs.json`.
Only the API container mounts that directory for writing. Console reads it through
its existing read-only state volume. The summaries hold readiness results and counts.
The API's operator audit records who started each run.

### Cloud alerts and incidents

The [Console database steps](../../docs/console/SETUP.md#upgrade-and-check-an-existing-console)
include the grants for incidents. Complete them before starting the new image.

Update the CLOR AWS stack to apply the server role's `cloudwatch:DescribeAlarms`
permission. The Console reads the eight named metric alarms from `clor-alerts`.
An Engineer or Owner can track an alarm, record the fix, and close the incident
after a new CloudWatch read confirms recovery. The first person to track the
alarm owns the incident. The incident records live in the Console database.
Verify the production view against the existing CloudWatch alarms. Use the local
preview or a test environment when simulating failures or recovery.

### Request lookup

Find request uses `logs:FilterLogEvents` scoped to the `clor/api` log group.
Before publishing the feature, verify that the deployed Console's AWS role
can perform that read. Review the infrastructure change set for unrelated
changes before applying it on the shared API server.

The Console looks up an exact request ID and returns only the operation label,
method, status, duration, timestamp, and release when the logs identify it.
Engineer and Owner members can attach that summary to an open incident. The
existing `console_incident.events` column stores the attachment.

### Release Health and integrations

The Console compares the 15 minutes on either side of the shared API's recorded
go-live time using the existing request-log permission. It waits two more minutes
for log ingestion and requires at least 30 completed requests in each window.
`serving.json` records the previous API image on the next successful cutover.

Integrations lists the Console's existing connections and links to its dashboards,
notifications, activity, and audit log. The notification inbox refreshes while the
Console is open. Read status is saved in the member's current browser.

The Console's Pages Function uses its Workers AI binding for release explanations.
Verify that the Cloudflare account is on Workers Free before setting the Pages
secret `CONSOLE_WORKERS_AI_FREE` to `1`. Deploy the Pages project, then test an
explanation with an Engineer or Owner sign-in. Leave the flag unset on Workers
Paid. Remove the flag and redeploy before any plan upgrade. Cloudflare stops
inference when the daily free allowance runs out and resets it at midnight UTC.
The Console writes the status summary from its verified checks. The model
receives aggregate release metrics and selected alarm states to choose the next
checks from a fixed list, with at most 20 attempts per hour on the Console server.

Optional dashboard links are read from `/clor/console/CONSOLE_GRAFANA_DASHBOARD_URL`,
`/clor/console/CONSOLE_GLITCHTIP_URL`, and `/clor/console/CONSOLE_UPTIME_KUMA_URL`.
Use the private HTTPS dashboard addresses without credentials, query strings, or
fragments. The tools use their own sign-in and telemetry setup.

## Moving to the faster server

**Status: customers moved 26 Dec 2026, 00:54 IST; 68 seconds offline.** Steps 1
to 5 are done, `API_RUNNER` is set, and the stack is at `both-second-live`. The
first server is stopped and kept as the way back. Left: `retire`, on the owner's
word, after a good week (from 2 Jan 2027).

Why: one People Home load fills both processors of the `t3a.small` for 2 to 3
seconds (measured on the live server, 25 Dec 2026). The processor averages about
1%, so the busy alarm never sees it. The database is also in the other zone,
which matters less. The next server is a `c8g.large`: faster
processors, 4 GB, in the database's zone (b).

The two servers stand side by side and share the one database, so no data moves
and going back loses nothing. `ApiServers` in the template says which exist and
which holds the public address; `scripts/move-api-server.sh` takes it one step
at a time, says what it would do until `--go` is added, and before each change
asks AWS for the plan and refuses it if the database, the network or the live
server would be changed.

| Measured 25 and 26 Dec 2026 | `t3a.small`, zone a | `c8g.large`, zone b |
|---|---|---|
| The same work (`clor-server.sh measure`) | 141 ms | 47 ms |
| A new connection to the database | 1.4 ms | 0.4 ms |
| People Home's own request, in the browser, server warm | 2.1 to 3.1 s | 0.7 s |

The first minute after a start is slower (6 s and 2.5 s were seen): judge the
speed after a few page loads.

| Extra cost per month | |
|---|---|
| While both servers exist | about $43 (server $39, second public address $4) |
| After the first is deleted | about $30 more than today |

Do no release between steps 2 and 4.

1. `add`: makes the next server. Customers notice nothing.
2. Give the live releases an ARM build: GitHub, Actions, **ARM image**, once for
   `api` with the serving release and once for `console` with its own. Do the
   API release before it too, so a rollback still has somewhere to go.
3. `prepare`: starts the live release on the next server, stops it again, and
   times both servers with the same work. **Go on only if the next one is
   clearly faster**; otherwise delete it (below) and nothing was lost.
4. `switch`, in a quiet hour: customers are offline while the first server
   stops, the address moves and the next one starts and gets its certificate.
   It took 68 seconds on 26 Dec 2026; allow 3 to 6 minutes. Pages show an error meanwhile. The script ends when
   `https://api.clor.in/ready` answers, and points the two server alarms at the
   new server.
5. Set the repository variable `API_RUNNER` to `ubuntu-24.04-arm`. Sign in on
   each app, open People Home, and compare with the figures above. Look at the
   log for "Can't reach database server", which appeared 260 to 455 times a day.
6. After a week without trouble, `retire` deletes the first server.

**The way back**, any time before step 6: `back`. The same few minutes offline,
and nothing written meanwhile is lost. The first server starts the release it
had before the move, so delete `API_RUNNER` and release again if there were
newer ones.

**Giving up after step 1, 2 or 3:** deploy the stack with `ApiServers=first-only`
(and `--tags app=clor`, or AWS takes that label off everything);
the next server is deleted and its cost stops.

What does not come along: the last 12 Ops platform check summaries, kept on the
server's disk. After `retire`, a rollback works to releases that have an ARM
build only.

The system images in the template are exact on purpose. Until this change the
template asked for the newest one, so any update of the stack, even an unrelated
one, would have replaced the live server with an empty one.

## Alerts

`deploy/aws/alerts.cloudformation.yaml` is a stack of its own, `clor-alerts`,
so making or changing an alert never touches the server or the database. It
sends an e-mail when:

| Alert | Means |
|---|---|
| `clor-server-down` | the API server fails AWS's status checks for 10 minutes |
| `clor-server-busy` | its processor is above 85% for 15 minutes |
| `clor-api-errors` | more than 5 requests failed with a server error in 5 minutes |
| `clor-api-silent` | the API wrote no log line for 30 minutes (jobs call it every 10) |
| `clor-db-busy` | the database's processor is above 85% for 15 minutes |
| `clor-db-disk-low` | the database has under 3 GB of disk left |
| `clor-db-memory-low` | the database has under 100 MB of memory free for 15 minutes |
| `clor-db-connections-high` | more than 80 connections are open (micro allows about 110) |

About $1 a month. Make it, or change it, with:

```
aws cloudformation deploy --region ap-south-1 --stack-name clor-alerts \
  --template-file deploy/aws/alerts.cloudformation.yaml \
  --parameter-overrides AlertEmail=<address> \
    ApiInstanceId=$(aws cloudformation describe-stack-resource --region ap-south-1 \
      --stack-name clor --logical-resource-id ApiServer \
      --query StackResourceDetail.PhysicalResourceId --output text)
```

AWS then sends the address one e-mail, "AWS Notification - Subscription
Confirmation". Nothing arrives until its link is opened.

Once it is confirmed, delete the Google alert policies that watch nothing any
more: Cloud SQL down, API 5xx, and the Cloud Scheduler job. Keep the three
outside checks and their policies.

## Day to day

- Release: `scripts/release-aws.sh` (dry run), `--stage`, `--go`.
- Roll back: `scripts/release-aws.sh --rollback <sha7> --go`.
- Logs: Session Manager on `clor-api`, then
  `cd /opt/clor && docker compose logs --tail 200 app`.
- Restore the database: RDS console, `clor-pg`, Actions, "Restore to point in
  time" makes a second database; point `DB_HOST` at it.
- Bigger server: "Moving to the faster server", above.
- Bigger database: change `DbInstanceClass`
  with the same `cloudformation deploy` command plus
  `--parameter-overrides DbInstanceClass=db.t4g.medium`. A few minutes of
  downtime. Raise the `DB_POOL_*` numbers in `api.env` with it.
