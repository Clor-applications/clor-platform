#!/bin/bash
# Disposable GitHub runner only. No production environment, AWS calls or live keys.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]] || exit 2
umask 077
cd "$(dirname "$0")"
pilot=$PWD
tmp=$(mktemp -d)
project="pilot$(openssl rand -hex 8)"
original="${project}_original"
restored="${project}_restored"
export TEST_STATE="$original"
cp rehearsal.yml docker-compose.override.yml "$tmp"
cd "$tmp"
dc() { docker compose -p "$project" -f rehearsal.yml -f docker-compose.override.yml "$@"; }
cleanup() {
  dc down -v --timeout 15 >/dev/null || true
  docker volume rm "$original" "$restored" >/dev/null || true
  rm -rf "$tmp"
}
trap cleanup EXIT
base=postgresql://clor_ci:clor_ci@db:5432
cat > ci.env <<ENV
NODE_ENV=production
JWT_SECRET=$(openssl rand -hex 32)
MAIL_SECRET_KEY=$(openssl rand -hex 32)
DATABASE_URL=$base/clor_main
PAYROLL_DATABASE_URL=$base/clor_payroll
PEOPLE_DATABASE_URL=$base/clor_people
PLATFORM_DATABASE_URL=$base/clor_platform
CLOR_N8N_ISOLATED_TEST=yes
ENV
key=$(openssl rand -hex 32)
triage=$(openssl rand -hex 32)
printf 'OPS_N8N_SALES_TARGET=sidecar\nOPS_N8N_SALES_TOKEN=%s\n' "$key" > ops-sales.env
printf 'OPS_N8N_TRIAGE_TARGET=sidecar\nOPS_N8N_TRIAGE_TOKEN=%s\n' "$triage" >> ops-sales.env
docker volume create "$original" >/dev/null
docker volume create "$restored" >/dev/null
dc up -d --wait db
for name in main payroll people platform; do
  dc exec -T db createdb -U clor_ci "clor_$name"
done
migrate() {
  dc run --rm -T --no-deps -e MIGRATE_ONLY=1 staged sh -ec '
    sh scripts/cloudrun-start.sh > /tmp/migrate.log
    echo "Migration peak bytes $(cat /sys/fs/cgroup/memory.peak)"
  '
}
ready() {
  local name=$1 port=$2 path=$3
  for i in {1..60}; do
    if dc exec -T "$name" node -e "fetch('http://127.0.0.1:$port/$path').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then
      echo "$name ready"
      return 0
    fi
    sleep 2
  done
  echo "$name failed readiness" >&2
  return 1
}
check_sales() {
  dc exec -T app node --input-type=module - "$1" < "$pilot/rehearsal.mjs"
}
migrate
printf '%s\n%s' "$key" "$triage" | dc run --rm -T --no-deps -v "$pilot:/pilot:ro" \
  -e CLOR_N8N_ISOLATED_TEST=yes --entrypoint node ops-n8n /pilot/smoke.cjs --seed-only
unset key triage
dc up -d --no-deps app ops-n8n
ready app 8080 ready
ready ops-n8n 5678 healthz/readiness
check_sales connected
# Run the normal migration check again with the current API and n8n still up.
migrate
dc up -d --no-deps staged
ready staged 8080 ready
ready app 8080 ready
for name in app staged ops-n8n; do
  peak=$(dc exec -T "$name" node -e '
    const read = file => require("node:fs").readFileSync("/sys/fs/cgroup/" + file, "utf8");
    if (!/^oom_kill 0$/m.test(read("memory.events"))) process.exit(1);
    console.log(read("memory.peak").trim());
  ')
  echo "$name peak $(( (peak + 1048575) / 1048576 )) MiB"
  test "$(docker inspect -f '{{.RestartCount}}' "$(dc ps -q "$name")")" = 0
done
check_sales connected_again
dc stop staged
dc stop -t 45 ops-n8n
check_sales offline
# Cold copy all SQLite files and the credential encryption key together.
# This archive contains disposable test material only and is never uploaded.
docker run --rm --network none -v "$original:/state:ro" clor-api:pilot tar -C /state -cf - . > state.tar
dc rm -f ops-n8n
export TEST_STATE="$restored"
docker run --rm -i --network none -v "$restored:/state" clor-api:pilot tar -C /state -xf - < state.tar
dc up -d --no-deps ops-n8n
actual=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/home/node/.n8n"}}{{.Name}}{{end}}{{end}}' "$(dc ps -q ops-n8n)")
test "$actual" = "$restored"
ready ops-n8n 5678 healthz/readiness
check_sales restored
ready app 8080 ready
# Systems Manager forwards to this address from the EC2 host. An internal-only
# Docker network does not reliably support host port publishing.
editor=$(dc ps -q ops-n8n)
test -z "$(docker port "$editor")"
ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$editor")
[[ $ip =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]
for path in healthz/readiness ""; do
  curl --fail --silent --show-error --max-time 5 -o /dev/null "http://$ip:5678/$path"
done
echo "Host can reach the private editor with no published port"
