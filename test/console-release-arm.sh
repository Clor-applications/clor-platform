#!/bin/bash
# Only the disposable GitHub ARM runner, using the local image and clor-pg
# created by the proof job. No registry push, AWS commands or live settings.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} = true && ${GITHUB_EVENT_NAME:-} = pull_request ]] || exit 2
work=$(mktemp -d "$RUNNER_TEMP/console-proof-XXXXXXXX")
export COMPOSE_PROJECT_NAME=clorproof
docker network create proof-db
docker network connect proof-db clor-pg
docker exec -i clor-pg psql -X -U clor_ci -d postgres -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE clor_console_owner LOGIN PASSWORD 'test-owner';
CREATE ROLE clor_console_app LOGIN PASSWORD 'test-app';
CREATE DATABASE clor_console OWNER clor_console_owner;
SQL
test "$(docker run --rm clor-console:arm cat dist/console-revision)" = "$(git rev-parse HEAD)"
docker run --rm --network proof-db \
  -e CONSOLE_DATABASE_URL=postgresql://clor_console_owner:test-owner@clor-pg/clor_console \
  clor-console:arm node dist/migrate.js
cp console/api/scripts/grant-runtime.sql deploy/aws/docker-compose.yml "$work/"
# Only replace host-specific paths, cloud commands, wait time and the registry
# pull. Run the actual Compose, startup probe and switch inside this directory.
sed -e 's|^cd /opt/clor$|cd "$PROOF"|' -e 's/ -lt 20 / -lt 6 /' deploy/aws/clor-server.sh > "$work/server.sh"
cd "$work"
export PROOF="$work"
grep -qx 'cd "$PROOF"' server.sh
grep -q '^    candidate=$(docker compose ' server.sh
touch api.env secrets.env
cat > docker-compose.override.yml <<'YAML'
networks:
  default:
    external: true
    name: proof-db
YAML
cat > .env <<'ENV'
ORIGIN_HOST=example.invalid
API_IMAGE=clor-api:arm
CONSOLE_IMAGE=clor-console:previous
ENV
cat > console.env <<'ENV'
CONSOLE_SESSION_SECRET=test-session-secret-for-local-compose-proof
CONSOLE_EDGE_SECRET=test-edge
CONSOLE_OWNER_EMAILS=owner@example.invalid
CONSOLE_OWNER_SETUP_CODE=test-only-setup-code
CONSOLE_DATABASE_URL=postgresql://clor_console_app:test-app@clor-pg/clor_console
ENV
cp console.env proposed.env
echo 'PROOF_VERSION=proposed' >> proposed.env
curl() { echo test-region; }
aws() { sed 's/=/\t/' proposed.env; }
docker() {
  if [[ "$1" = pull ]]; then [[ "$3" = clor-console:arm ]]; else command docker "$@"; fi
}
export -f curl aws docker
docker tag clor-console:arm clor-console:previous
docker compose --profile console up -d --no-deps console
console_id() { docker compose --profile console ps -q console; }
before=$(console_id)
test -n "$before"
if bash server.sh console clor-console:arm > refused.log 2>&1; then
  echo 'The candidate started without grants.' >&2
  exit 1
fi
cat refused.log
grep -q 'startup or database check failed' refused.log
test "$(console_id)" = "$before"
grep -qx 'CONSOLE_IMAGE=clor-console:previous' .env
if grep -q PROOF_VERSION console.env; then exit 1; fi
docker exec -i clor-pg psql -X -U clor_console_owner -d clor_console -v ON_ERROR_STOP=1 < grant-runtime.sql
bash server.sh console clor-console:arm
after=$(console_id)
test -n "$after" && test "$after" != "$before" || exit 1
grep -qx 'CONSOLE_IMAGE=clor-console:arm' .env
grep -qx 'PROOF_VERSION=proposed' console.env
docker exec "$after" node -e 'if (process.env.PROOF_VERSION !== "proposed" || process.env.CONSOLE_RELEASE_CHECK) process.exit(1)'
docker compose --profile console down
