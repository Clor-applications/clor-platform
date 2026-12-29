#!/bin/bash
# Verify the actual AWS service definitions using synthetic environment files.
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp ../aws/docker-compose.yml docker-compose.override.yml "$tmp/"
cd "$tmp"
# Some Compose builds strip env_file from JSON even with --no-env-resolution.
# Check what each service actually receives, including merge precedence.
for name in api secrets console sales; do
  file="$name.env"
  if [ "$name" = sales ]; then file=ops-sales.env; fi
  printf 'PROBE_%s=yes\nPROBE_LAST=%s\n' "$name" "$name" > "$file"
done
export API_IMAGE=example.invalid/clor:test ORIGIN_HOST=example.invalid
docker compose --profile console config --format json > merged.json
python3 - <<'PY'
import json
config = json.load(open("merged.json"))
services = config["services"]
instance = services["ops-n8n"]
assert int(instance["mem_limit"]) == int(instance["memswap_limit"]) == 768 * 1024**2
assert float(instance["cpus"]) == 1
assert config["networks"]["sales_only"]["internal"]
assert set(instance["networks"]) == {"sales_only"}
assert set(services["app"]["networks"]) == {"sales_only", "default"}
assert all("sales_only" not in svc["networks"] for key, svc in services.items() if key not in {"ops-n8n", "app"})
assert len(instance["ports"]) == 1 and instance["ports"][0]["host_ip"] == "127.0.0.1"
assert not instance.get("env_file") and not instance.get("privileged")
assert len(instance["volumes"]) == 1 and instance["volumes"][0]["type"] == "volume"
expected = {"app": ["api", "secrets", "sales"], "console": ["console"], "ticker": ["secrets"],
            "ops-n8n": [], "caddy": []}
for name, service in services.items():
    actual = {k: v for k, v in service.get("environment", {}).items() if k.startswith("PROBE_")}
    wanted = {"PROBE_" + key: "yes" for key in expected[name]}
    if wanted:
        wanted["PROBE_LAST"] = expected[name][-1]
    assert actual == wanted, name
print("AWS overlay passed isolation checks.")
PY
