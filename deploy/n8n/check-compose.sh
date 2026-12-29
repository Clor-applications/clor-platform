#!/bin/bash
# Verify the actual AWS service definitions using empty environment files.
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp ../aws/docker-compose.yml docker-compose.override.yml "$tmp/"
cd "$tmp"
touch api.env secrets.env console.env ops-sales.env
export API_IMAGE=example.invalid/clor:test ORIGIN_HOST=example.invalid
docker compose --profile console config --format json --no-env-resolution > merged.json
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
assert [e["path"].split("/")[-1] for e in services["app"]["env_file"]] == ["api.env","secrets.env","ops-sales.env"]
assert not any(x["path"].endswith("ops-sales.env") for k, svc in services.items() if k != "app" for x in svc.get("env_file", []))
print("AWS overlay passed isolation checks.")
PY
