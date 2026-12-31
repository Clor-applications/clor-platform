#!/usr/bin/env bash
# Render the real Compose project with dummy settings. Exercise the staging
# helper in a temporary directory with local stand-ins for AWS and Docker.
set -euo pipefail
cd "$(dirname "$0")/../.."
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
cp deploy/aws/{api.env,docker-compose.yml} deploy/ops-inference/docker-compose.override.yml "$root/"
sed 's|^cd /opt/clor$|cd "$STAGE_TEST_DIR"|' deploy/aws/clor-server.sh > "$root/stage.sh"
export STAGE_TEST_DIR="$root"
cd "$root"
test "$(grep -c '^cd "$STAGE_TEST_DIR"$' stage.sh)" = 1
printf 'API_IMAGE=demo:previous\nORIGIN_HOST=origin.invalid\n' > .env
printf 'OPS_AI_INFERENCE_IP=10.0.0.5\n' > secrets.env
touch console.env
API_IMAGE=demo:candidate docker compose config --format json | node -e '
  const assert = require("node:assert/strict");
  const { services } = JSON.parse(require("node:fs").readFileSync(0));
  const app = services.app;
  assert.equal(app.image, "demo:candidate");
  assert.equal(app.environment.OPS_AI_INFERENCE_IP, "10.0.0.5");
  assert.equal(app.environment.OPS_AI_TLS_DIR, "/run/clor-inference");
  const mounted = service => service.volumes?.find(v => v.target === "/run/clor-inference");
  assert.equal(mounted(app).source, "/etc/clor-inference/client");
  assert.equal(mounted(app).read_only, true);
  assert.equal(mounted(app).bind?.create_host_path ?? false, false);
  for (const [key, service] of Object.entries(services)) if (key !== "app") assert.ok(!mounted(service));
'
mkdir bin
cat > bin/aws <<'MOCK'
#!/bin/bash
  for name in DB_HOST DB_PASSWORD JWT_SECRET MAIL_SECRET_KEY EDGE_SECRET JOBS_TOKEN; do
    printf '/clor/prod/%s\tsample\n' "$name"
  done
  if [ "$SCENARIO" != default ]; then printf '/clor/prod/OPS_AI_INFERENCE_IP\t10.0.0.5\n'; fi
  if [ "$SCENARIO" = paused ]; then printf '/clor/prod/OPS_AI_WORDING\treviewed\n'; fi
MOCK
printf '#!/bin/bash\necho sample\n' > bin/curl
cat > bin/docker <<'MOCK'
#!/bin/bash
set -eu
  echo "$*" >> commands
  if [ "$1 $2" = 'compose run' ]; then
    test "$API_IMAGE" = demo:candidate
    test "$SCENARIO" != failure
  fi
MOCK
chmod +x bin/*
export PATH="$root/bin:/usr/bin:/bin"
for command_name in aws curl docker; do
  test "$(command -v "$command_name")" = "$root/bin/$command_name"
done
for mode in default paused enabled failure; do
  : > commands
  if SCENARIO=$mode bash stage.sh stage demo:candidate; then
    test "$mode" != failure
    grep -q '127.0.0.1:8081:8080 .*demo:candidate' commands
  else
    test "$mode" = failure
    if grep -q 'clor-api-next' commands; then exit 1; fi
  fi
  case "$mode" in
    enabled|failure) grep -q 'compose run --rm --no-deps -T app node dist/scripts/checkOpsWording.js --central' commands ;;
    *) if grep -Eq 'compose run|clor-inference' commands; then exit 1; fi ;;
  esac
  if [ "$mode" = enabled ]; then grep -q 'dst=/run/clor-inference,readonly' commands; fi
  echo "Passed $mode"
done
