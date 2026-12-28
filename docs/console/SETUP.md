# Engineering Console: one-time setup

For an existing CLOR release, follow [the AWS Console guide](../../deploy/aws/README.md#the-engineering-console)
and the [database upgrade and check](#upgrade-and-check-an-existing-console) below.
Console has its own database, service and web release. The Google Cloud steps
describe the original setup. Skip them for the AWS deployment.

For local practice run `npm run console:dev`, then open
http://127.0.0.1:5191/api/auth/dev. The practice service uses simulated data.

Order matters: 1 to 4 make the Console itself work (read-only screens, pull
requests, log, members). 5 to 7 switch on Release and Roll back.

## 0. Ways to sign in: all optional, at least one

No sign-in method is built in. Each is on when its own settings are present,
and the sign-in page shows only those. The service will not start unless
somebody can get in as an owner.

| Method | On when | Needs |
|---|---|---|
| Email address and password | `CONSOLE_OWNER_EMAILS` and `CONSOLE_OWNER_SETUP_CODE` (16+ characters) are set | Nothing outside the Console |
| GitHub | All five `CONSOLE_GITHUB_*` settings are set (step 1) | A GitHub App |
| CLOR staff login | `CONSOLE_CLOR_GRANT_PUBLIC_KEY` is set (step 8) | A release of the customer app |

Whichever is used, the Console asks for its own authenticator code before it
shows anything. A password is stored only as a salted scrypt hash.

**First owner by password:** open the Console, "I have a setup code", your
address from `CONSOLE_OWNER_EMAILS`, the code from `CONSOLE_OWNER_SETUP_CODE`,
a new password of 12 characters or more. The code stops working for you once
your password is set. Other people: Members → Add member → email address; the
Console shows a one-time setup code, once, to pass to them (good for three
days). Reset password does the same for someone who has forgotten theirs.

**Without GitHub** the Console still shows the cloud rows on Overview, the
Log and Members. Rows and actions that need GitHub (tests, pull requests,
release, roll back) say "Not connected". **Without the Cloudflare read
token** the Web app and Website rows say the same.

## 1. GitHub App (optional: GitHub sign-in, pull requests, releases)

**Done 15 Nov 2026**: the app is `clor-console` (App ID 5766527, installed on
`Clor-applications`), its private key and client secret are the secrets
`console-github-private-key` and `console-github-client-secret`, and the
Console is deployed with them:

```
CONSOLE_ENABLE_CLOR=1 CONSOLE_OWNER_GITHUB_IDS=<owner's numeric id> CONSOLE_GITHUB_APP_ID=5766527 \
  CONSOLE_GITHUB_INSTALLATION_ID=182120311 CONSOLE_GITHUB_CLIENT_ID=<the app's client id> \
  console/api/scripts/deploy.sh <owner address>
```

Every later deploy of the Console needs the same settings, or GitHub and the
CLOR login switch off again. How the app was made:

GitHub → the `Clor-applications` organisation → Settings → Developer settings
→ GitHub Apps → New GitHub App.

| Field | Value |
|---|---|
| Name | CLOR Console |
| Homepage URL | `https://console.clor.in` |
| Callback URL | `https://console.clor.in/api/auth/callback` |
| Expire user authorization tokens | On |
| Request user authorization during installation | Off |
| Webhook | Off |
| Where can it be installed | Only on this account |

Repository permissions:

| Permission | Access | Used for |
|---|---|---|
| Metadata | Read | Required by GitHub |
| Contents | Read | Commits, tags, what is waiting to release |
| Pull requests | Read and write | List, merge, close |
| Issues | Read and write | The `full-tests` label, the closing comment |
| Actions | Read and write | Read runs, start CI, release and rollback |
| Deployments | Read and write | Approve a waiting release run |

No organisation or account permissions. After creating it: generate a client
secret, generate a private key (a `.pem` file downloads), then Install App →
only the `clor-platform` repository. Note the App ID, the Client ID and the
installation id (the number at the end of the installation page's address).

Your own GitHub numeric id (not your username) is the first owner:
`gh api user --jq .id`.

## 2. Database

A new database on the existing instance, with two roles: one that owns the
tables and runs migrations, one the Console runs as.

```sql
-- as the instance's admin user, connected to the postgres database
CREATE ROLE clor_console_owner LOGIN PASSWORD '<generate>';
CREATE ROLE clor_console_app   LOGIN PASSWORD '<generate>';
CREATE DATABASE clor_console OWNER clor_console_owner;
REVOKE ALL ON DATABASE clor_console FROM PUBLIC;
GRANT CONNECT ON DATABASE clor_console TO clor_console_app;
```

### Upgrade and check an existing Console

Skip the role and database creation above for an existing installation.
The database owner should verify a recoverable backup and the target
`clor_console` before applying changes. From `console/api`, build the reviewed
revision with `npm ci && npm run build`. Use the approved owner connection
in `CONSOLE_DATABASE_URL` for `npm run migrate`. Check the migration list
through `003_member_review.sql` and `004_duty.sql`. Keep the owner connection
out of the running service.

From the repository root, use the approved connection for each command.
The owner applies the [runtime grants](../../console/api/scripts/grant-runtime.sql)
after migrations. The service can read, add and cancel shifts. It cannot
edit them in place or truncate the schedule. Console records each booking
or cancellation and its audit entry together.

```sh
psql -X -d clor_console -U clor_console_owner -f console/api/scripts/grant-runtime.sql
```

Before switching services, use the normal application login and the prepared
PostgreSQL connection to run the [read-only check](../../console/api/scripts/check-database.sql)
from the repository root. Keep credentials out of commands and reports.

```sh
psql -X -d clor_console -U clor_console_app -f console/api/scripts/check-database.sql
```

If it fails, leave the working service running. Ask the database owner to check
the named migration or permission. The grants do not remove excessive
permissions. Correct those separately with the database owner. Run the check
again after corrections. Keep customer database isolation checks separate.

To test the check locally with PostgreSQL installed and a non-root user, run
`bash console/api/scripts/test-database-check.sh`. It creates its own temporary
database server with network listening disabled and removes it after the test.
With Node 22 and the Console API dependencies installed, run
`bash console/api/scripts/test-database-check.sh --with-service` to include
Owner and Viewer sessions using the restricted database login. This simulates
sign-in and a failed audit write on that private server only.

The log is append-only twice over: the app role has no UPDATE or DELETE on
it, and a trigger refuses them for every role.

Check (spec, criterion 6): connected as `clor_console_app` to each customer
database, `SELECT 1 FROM "User" LIMIT 1` must fail with permission denied.

## 3. Console API on Cloud Run

```bash
PROJECT=clor-apps-511409; REGION=asia-south1

gcloud iam service-accounts create clor-console-run --project $PROJECT --display-name "Engineering Console (read only)"
SA=clor-console-run@$PROJECT.iam.gserviceaccount.com
for ROLE in roles/run.viewer roles/cloudsql.viewer roles/cloudsql.client; do
  gcloud projects add-iam-policy-binding $PROJECT --member "serviceAccount:$SA" --role $ROLE --condition None
done
```

`run.viewer` and `cloudsql.viewer` are the reads on Overview and Releases.
`cloudsql.client` lets it connect to the instance; which database it can
open is decided by step 2. It has no role that changes anything.

Secrets (Secret Manager, each readable by `clor-console-run` only):

| Secret | Value |
|---|---|
| `console-session-secret` | 48 random bytes: `openssl rand -base64 48` |
| `console-database-url` | `postgresql://clor_console_app:<password>@/clor_console?host=/cloudsql/clor-apps-511409:asia-south1:clor-pg` |
| `console-github-private-key` | The `.pem` file from step 1 |
| `console-github-client-secret` | From step 1 |
| `console-cf-read-token` | From step 4 |

Build and deploy (from the repository root):

```bash
gcloud builds submit console/api --project $PROJECT --tag $REGION-docker.pkg.dev/$PROJECT/clor/console-api:$(git rev-parse --short=7 HEAD)

gcloud run deploy clor-console --project $PROJECT --region $REGION \
  --image $REGION-docker.pkg.dev/$PROJECT/clor/console-api:$(git rev-parse --short=7 HEAD) \
  --service-account $SA --allow-unauthenticated --min-instances 0 --max-instances 2 \
  --add-cloudsql-instances $PROJECT:$REGION:clor-pg \
  --set-env-vars NODE_ENV=production,CONSOLE_WEB_ORIGIN=https://console.clor.in,CONSOLE_API_ORIGIN=https://console.clor.in,CONSOLE_OWNER_GITHUB_IDS=<your numeric id>,CONSOLE_GITHUB_APP_ID=<app id>,CONSOLE_GITHUB_INSTALLATION_ID=<installation id>,CONSOLE_GITHUB_CLIENT_ID=<client id>,CONSOLE_CF_ACCOUNT_ID=<cloudflare account id> \
  --set-secrets CONSOLE_SESSION_SECRET=console-session-secret:latest,CONSOLE_DATABASE_URL=console-database-url:latest,CONSOLE_GITHUB_PRIVATE_KEY=console-github-private-key:latest,CONSOLE_GITHUB_CLIENT_SECRET=console-github-client-secret:latest,CONSOLE_CF_READ_TOKEN=console-cf-read-token:latest
```

"Allow unauthenticated" means Google does not ask for a Google login; the
Console's own sign-in guards every route. The service refuses to start if a
setting is missing and names it in its log.

The API has no address of its own. `console.clor.in/api/*` is forwarded to it
by a Cloudflare Pages Function (`console/web/functions/api/[[path]].js`), the
same arrangement as `api.clor.in`. Two things tie them together:

- `ORIGIN` in `console/web/wrangler.toml`: the service's `run.app` address.
- An edge secret, so the `run.app` address answers nothing directly:
  `openssl rand -hex 32`, stored as the secret `console-edge-secret`, given to
  the service as `CONSOLE_EDGE_SECRET`, and to the page with
  `wrangler pages secret put CONSOLE_EDGE_SECRET --project-name clor-console`.

## 4. Console page on Cloudflare Pages

- Cloudflare → My Profile → API Tokens → Create Token → custom: **Account →
  Cloudflare Pages → Read**, this account only. That is `console-cf-read-token`.
- Workers & Pages → Create → Pages → project name `clor-console`, direct upload.
- Publish: `npm run console:build`, then from `console/web`: `wrangler pages deploy --branch main`
  (it reads `wrangler.toml` there and uploads the page and the forwarder).
- Custom domain `console.clor.in` on that project.

Done 15 Nov 2026: the project, the page and `console.clor.in` exist. `ORIGIN`
is still empty, so `/api` answers "The Console server is not set up yet."

Open https://console.clor.in, sign in with GitHub, set up your authenticator.
Overview, Pull requests, Log and Members work from here. Release and Roll
back answer "GitHub answered 404" until steps 5 to 7 are done.

## 5. Google Cloud access for GitHub Actions (no stored key)

```bash
PROJECT=clor-apps-511409; NUMBER=$(gcloud projects describe $PROJECT --format='value(projectNumber)')
REPO=Clor-applications/clor-platform

gcloud iam workload-identity-pools create github --project $PROJECT --location global
gcloud iam workload-identity-pools providers create-oidc clor-platform --project $PROJECT --location global \
  --workload-identity-pool github --issuer-uri https://token.actions.githubusercontent.com \
  --attribute-mapping "google.subject=assertion.sub,attribute.repository=assertion.repository" \
  --attribute-condition "assertion.repository=='$REPO' && assertion.ref=='refs/heads/main'"

gcloud iam service-accounts create clor-release  --project $PROJECT --display-name "Release from GitHub Actions"
gcloud iam service-accounts create clor-rollback --project $PROJECT --display-name "Roll back from GitHub Actions"

# Each account can be used only by a job in its own GitHub environment.
POOL=principal://iam.googleapis.com/projects/$NUMBER/locations/global/workloadIdentityPools/github/subject
gcloud iam service-accounts add-iam-policy-binding clor-release@$PROJECT.iam.gserviceaccount.com  --project $PROJECT --role roles/iam.workloadIdentityUser --member "$POOL/repo:$REPO:environment:production"
gcloud iam service-accounts add-iam-policy-binding clor-rollback@$PROJECT.iam.gserviceaccount.com --project $PROJECT --role roles/iam.workloadIdentityUser --member "$POOL/repo:$REPO:environment:production-rollback"
```

`clor-release` needs what the release Mac's Google account uses today for
`scripts/release.sh`: create a Cloud SQL backup, submit a Cloud Build as
`clor-build`, update and run the `clor-api-migrate` job, deploy and move
traffic on `clor-api`, act as `clor-api-run`. Grant those and no more; list
what the Mac's account holds with
`gcloud projects get-iam-policy $PROJECT --flatten="bindings[].members" --filter="bindings.members:<that account>" --format="value(bindings.role)"`.

`clor-rollback` needs only to read the service and its revisions and to update
the service's traffic: `roles/run.developer` on the `clor-api` service alone
(`gcloud run services add-iam-policy-binding clor-api ...`), and **not**
"act as" on `clor-api-run`, so it cannot start a new revision. Cloud Run has
no traffic-only permission; confirm on `clor-api-staging` that this account
can move traffic and cannot deploy an image before trusting it in production.

## 6. GitHub environments, variables and secrets

Repository → Settings → Environments.

| Environment | Deployment branches | Required reviewers | Prevent self-review |
|---|---|---|---|
| `production` | `main` only | The owner | Off (the owner starts and approves) |
| `production-rollback` | `main` only | None | n/a |

Repository variables (Settings → Secrets and variables → Actions → Variables):

| Variable | Value |
|---|---|
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | `projects/<number>/locations/global/workloadIdentityPools/github/providers/clor-platform` |
| `GCP_RELEASE_SERVICE_ACCOUNT` | `clor-release@clor-apps-511409.iam.gserviceaccount.com` |
| `GCP_ROLLBACK_SERVICE_ACCOUNT` | `clor-rollback@clor-apps-511409.iam.gserviceaccount.com` |
| `WRANGLER_VERSION` | The exact version on the release Mac: `wrangler --version` |

Secrets on the `production` environment only (never repository-wide):

| Secret | Value |
|---|---|
| `CLOUDFLARE_API_TOKEN` | A token with Account → Cloudflare Pages → Edit |
| `CLOUDFLARE_ACCOUNT_ID` | The Cloudflare account id |
| `AGENT_SIGNING_KEY` | Optional: the contents of `~/.config/clor/agent-signing.key`. Leave it out and the connector is built unsigned, as on a Mac without the key |

## 7. Branch rule

Settings → Rules → the rule for `main` → "Require review from Code Owners".
`.github/CODEOWNERS` then makes every change to `.github/`, the release
scripts, `deploy/` and `console/api/` need the owner's review. This is what
stops a pull request from rewriting the release workflow to leak its access.

## 8. Sign-in with a CLOR login (optional; GitHub sign-in works without it)

The Console can also be opened with a CLOR staff login. The customer API makes
a one-minute pass; the Console checks it with a public key. The private key
lives only in the customer API, the public key only in the Console.

**Done 15 Nov 2026**: the key pair is in Secret Manager, the customer API
carries the private key (revision `clor-api-00135-fw2`), and the Console
carries the public key. Sign in with CLOR is live. What follows is how it was
switched on, and how to do it again:

| Secret | Holds | Goes to |
|---|---|---|
| `CONSOLE_GRANT_PRIVATE_KEY` | The private key | `clor-api` only |
| `console-clor-grant-public-key` | The public key | `clor-console` only |

To switch it on, in this order:

1. Merge this work and release the customer app (`scripts/release.sh --go`),
   so the pass route and the Ops confirm screen are live.
2. Give the customer API the private key (a new revision; move traffic to it
   as for any release):
   `gcloud run services update clor-api --project clor-apps-511409 --region asia-south1 --update-secrets CONSOLE_GRANT_PRIVATE_KEY=CONSOLE_GRANT_PRIVATE_KEY:latest --update-env-vars CONSOLE_API_ORIGIN=https://console.clor.in`
   and let `clor-api-run` read that secret.
3. Give the Console the public key: `CONSOLE_ENABLE_CLOR=1 console/api/scripts/deploy.sh <owner address>`.
   The same address becomes an owner by CLOR login, joined to the member it
   already has by password.

Doing 3 before 1 puts a "Sign in with CLOR" button on the Console that leads
to an Ops page which ignores it.

To make a new pair (rotation):

```bash
openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt | gcloud secrets versions add CONSOLE_GRANT_PRIVATE_KEY --data-file=-
gcloud secrets versions access latest --secret CONSOLE_GRANT_PRIVATE_KEY | openssl ec -pubout 2>/dev/null | gcloud secrets versions add console-clor-grant-public-key --data-file=-
```

How it then works:

- Only CLOR staff in Ops (with their Ops authenticator) can get a pass.
- The Console still decides who gets in, from its own Members list, and asks
  for **its own** authenticator code before it shows anything. A fault in the
  customer API does not open the Console by itself.
- Someone who came in with CLOR can read. To release, roll back, merge or
  close they connect their own GitHub account (Your sign-in), because those
  are done on GitHub in their name. The owner needs a GitHub account either
  way: GitHub only lets a GitHub user approve a release.
- You, the first owner: nothing to do. Your address is named in the
  Console's settings (`CONSOLE_OWNER_CLOR_EMAILS`), so your first CLOR sign-in
  makes you an owner on the member you already have.
- Others: Members → Add member, by GitHub username, CLOR login address, or both.

To switch it off: remove `CONSOLE_CLOR_GRANT_PUBLIC_KEY` from `clor-console`.

## First release from the Console, on staging first

1. Actions → Release → Run workflow → `stage`, with the head commit of
   `main`. Approve it. Compare the result with a `scripts/release.sh --stage`
   from the Mac on the same commit: same revision tag, no traffic.
2. Roll back on staging: point `scripts/release.sh` at the staging service
   by hand and confirm the rollback account can move traffic and nothing else.
3. Only then use Stage and Release in the Console.

The Mac path (`scripts/release.sh --stage`, `--go`, `--rollback <revision> --go`)
keeps working and is the way in when GitHub or the Console is down.

## Running it on a laptop

```bash
npm ci && npm ci --prefix console/api
npm run console:dev
```

Page on http://127.0.0.1:5191, API on 4010 with canned GitHub and cloud
answers and a memory store. Sign in at `/api/auth/dev` (owner, as if by
GitHub), `/api/auth/dev?via=clor` (owner, as if by CLOR login),
`/api/auth/dev?id=1002&login=dev-engineer` or `?id=1003&login=dev-viewer`.
The API refuses to start this way when `NODE_ENV=production`.

Tests: `npm test --prefix console/api` (add
`CONSOLE_TEST_POSTGRES_URL=postgresql://$(whoami)@localhost:5434/postgres` to
include the Postgres store), `npx vitest run console/web`, and
`node console/check-separation.mjs`.
