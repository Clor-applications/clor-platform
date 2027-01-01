#!/bin/bash
# Rehearse the standalone service using the already installed loopback model.
# Temporary credentials are test-only and discarded on exit.
set -euo pipefail
cd "$(dirname "$0")/../../server"
unset OPS_AI_WORDING OPS_AI_LOCAL_MODEL
bash ../deploy/ops-inference/build.sh
dir=$(mktemp -d)
function cleanup() {
  if [ -n "${worker:-}" ]; then
    kill "$worker" 2>/dev/null || true
    wait "$worker" 2>/dev/null || true
  fi
  rm -rf "$dir"
}
trap cleanup EXIT
export OPS_AI_INFERENCE_IP=127.0.0.1
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$dir/ca.key" -out "$dir/ca.pem" -days 1 -subj /CN=TestCA 2>/dev/null
for role in server client; do
  mkdir "$dir/$role"
  cp "$dir/ca.pem" "$dir/$role/"
  openssl req -new -newkey rsa:2048 -nodes -keyout "$dir/$role/key.pem" -out "$dir/request" -subj "/CN=$role" 2>/dev/null
  echo "extendedKeyUsage=${role}Auth" > "$dir/ext"
  if [ "$role" = server ]; then echo "subjectAltName=DNS:ops-inference.clor.internal" >> "$dir/ext"; fi
  openssl x509 -req -in "$dir/request" -CA "$dir/ca.pem" -CAkey "$dir/ca.key" -CAcreateserial -out "$dir/$role/cert.pem" -days 1 -extfile "$dir/ext" 2>/dev/null
done
OPS_AI_TLS_DIR="$dir/server" node dist/ops-inference.mjs &
worker=$!
export OPS_AI_TLS_DIR="$dir/client"
sleep 1
kill -0 "$worker"
endpoint=https://ops-inference.clor.internal:9443/v1/ops/infer
probe() { curl --noproxy '*' --resolve ops-inference.clor.internal:9443:127.0.0.1 --cacert "$dir/ca.pem" -sS -H 'Content-Type: application/json' -w '%{http_code}' "$@" "$endpoint"; }
if probe -d '{"task":"intro"}' > /dev/null 2>&1; then echo 'Expected a client certificate challenge'; exit 1; fi
echo 'Refused missing client certificate.'
test "$(probe --key "$dir/client/key.pem" --cert "$dir/client/cert.pem" -d '{"task":"intro","prompt":"unauthorized"}')" = 400
echo 'refused extra input'
node --import tsx src/scripts/checkOpsWording.ts --central

if [ "${1:-}" = --journey ]; then
  # Pin a local owner and let the test harness allocate a disposable database.
  # Never use caller-specified test DB names or a configured remote database.
  for var in TEST_DATABASE_URL TEST_PAYROLL_DATABASE_URL TEST_PEOPLE_DATABASE_URL TEST_PLATFORM_DATABASE_URL; do
    export "$var="
  done
  export PGADMIN_URL="postgresql://$(id -un)@127.0.0.1:5432/postgres"
  CLOR_OPS_MODEL_JOURNEY=1 ./node_modules/.bin/vitest run src/__tests__/opsModelJourney.test.ts
fi
