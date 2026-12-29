#!/bin/bash
# Read-only snapshot of the serving API host. Never print env, logs or Docker config.
set -euo pipefail

# AWS-RunShellScript runs this fixed block as root. No local input is interpolated.
snapshot() {
  cat <<'HOST'
set -eu
cd /opt/clor
export LC_ALL=C
printf 'arch=%s\n' "$(uname -m)"
printf 'cpus=%s\n' "$(getconf _NPROCESSORS_ONLN)"
awk '{print "load15=" $3}' /proc/loadavg
awk '/^MemTotal:|^MemAvailable:|^SwapTotal:|^SwapFree:/ {
  sub(/:$/, "", $1); print $1 "=" int($2 / 1024)
}' /proc/meminfo
root=$(docker info --format '{{.DockerRootDir}}')
test -d "$root"
df -Pk "$root" | awk 'NR==2 {print "disk=" int($4 / 1024)}'
printf 'compose=%s\n' "$(docker compose version --short)"
pilot=$(docker ps -q --filter label=com.docker.compose.project=clor --filter label=com.docker.compose.service=ops-n8n)
if [ -n "$pilot" ]; then echo pilot=running; else echo pilot=absent; fi
app=$(docker ps -q --filter label=com.docker.compose.project=clor --filter label=com.docker.compose.service=app)
test -n "$app"
pid=$(docker inspect --format '{{.State.Pid}}' "$app")
test "$pid" -gt 0
group=$(awk -F: '$1=="0" {print $3}' "/proc/$pid/cgroup")
test -n "$group"
cd "/sys/fs/cgroup$group"
awk '{print "current=" int($1/1048576)}' memory.current
if [ -r memory.peak ]; then
  awk '{print "peak=" int(($1+1048575)/1048576)}' memory.peak
fi
awk '$1=="oom_kill" {print "oom=" $2}' memory.events
HOST
}

review() {
  awk -F= '
    NF == 0 { next }
    NF != 2 || seen[$1]++ { bad=1 }
    { v[$1]=$2 }
    END {
      split("cpus MemTotal MemAvailable SwapTotal SwapFree disk current oom", fields, " ")
      for (i in fields) if (v[fields[i]] !~ /^[0-9]+$/) bad=1
      if (bad || v["load15"] !~ /^[0-9]+([.][0-9]+)?$/ || v["arch"] !~ /^(aarch64|x86_64)$/ ||
          v["pilot"] !~ /^(running|absent)$/ || v["compose"] !~ /^v?[0-9]+[.][0-9]+[.][0-9]+([-+][a-zA-Z0-9.-]+)?$/) {
        print "HOLD - incomplete or invalid host metrics"; exit 2
      }
      printf "%s, %d CPUs, 15-minute load %s, Compose %s, pilot %s\n", v["arch"], v["cpus"], v["load15"], v["compose"], v["pilot"]
      printf "MiB available %d of %d, swap used %d, Docker disk free %d\n", v["MemAvailable"], v["MemTotal"], v["SwapTotal"]-v["SwapFree"], v["disk"]
      if (v["peak"] !~ /^[0-9]+$/) {
        print "HOLD - API peak unavailable"; exit 2
      }
      printf "API cgroup MiB now %d, peak %d, OOM kills %d\n", v["current"], v["peak"], v["oom"]
      # Allow the live API to return to its observed peak. Budget one more
      # API for release staging, the sidecar limit and an operating margin.
      need=768+1400+384+(v["peak"]-v["current"])
      printf "Estimated release headroom after reserves %+d MiB\n", v["MemAvailable"]-need
      if (v["cpus"] < 2 || v["SwapFree"] > v["SwapTotal"] || v["MemAvailable"] > v["MemTotal"] || v["peak"] < v["current"] ||
          v["MemAvailable"] < need || v["disk"] < 6144 || v["oom"] > 0 ||
          v["load15"] >= v["cpus"]-1 || v["pilot"] != "absent" || v["compose"] !~ /^v?(2|5)[.]/) {
        print "HOLD - review capacity or host compatibility"; exit 1
      }
      print "Snapshot within budget. Verify peak traffic, backups and staging before activation."
    }'
}

case "${1:-}" in
  --review) review; exit ;;
  --preview) snapshot; exit ;;
  --live) ;;
  *) echo "Usage: bash check-host.sh --preview | --live | --review < snapshot" >&2; exit 2 ;;
esac

export AWS_REGION=ap-south-1 AWS_PAGER=""
server=$(aws cloudformation describe-stacks --stack-name clor \
  --query "Stacks[0].Outputs[?OutputKey=='ApiServerId'].OutputValue | [0]" --output text)
[[ $server =~ ^i-[0-9a-f]{17}$ ]] || { echo "No serving API instance found" >&2; exit 2; }
params=$(snapshot | python3 -c 'import json,sys; print(json.dumps({"commands":[sys.stdin.read()], "executionTimeout":["30"]}))')
id=$(aws ssm send-command --instance-ids "$server" --document-name AWS-RunShellScript \
  --timeout-seconds 60 --comment 'CLOR read-only Sales capacity snapshot' \
  --parameters "$params" --query Command.CommandId --output text)
aws ssm wait command-executed --instance-id "$server" --command-id "$id"
aws ssm get-command-invocation --instance-id "$server" --command-id "$id" \
  --query StandardOutputContent --output text | review
