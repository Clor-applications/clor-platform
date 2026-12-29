#!/bin/bash
# Exercise the local assessment only. No AWS credentials or Docker daemon needed.
set -euo pipefail
cd "$(dirname "$0")"
bash check-host.sh --preview | sh -n
baseline='arch=aarch64
cpus=2
load15=0.10
MemTotal=3900
MemAvailable=3100
SwapTotal=2048
SwapFree=2048
disk=7000
compose=2.40.3
pilot=absent
current=400
peak=600
oom=0'

expect() {
  local rc=0
  printf '%s\n\n' "$2" | bash check-host.sh --review > /dev/null || rc=$?
  if [ "$rc" != "$1" ]; then
    echo "Expected $1, got $rc for $2" >&2
    exit 1
  fi
}

expect 0 "$baseline"
expect 0 "${baseline/2.40.3/v5.6.1}"
expect 0 "${baseline/3100/2752}"
expect 1 "${baseline/3100/2751}"
expect 1 "${baseline/600/1000}"
expect 1 "${baseline/7000/4096}"
expect 1 "${baseline/absent/running}"
expect 1 "${baseline/oom=0/oom=1}"
expect 1 "${baseline/0.10/1.20}"
expect 1 "${baseline/2.40.3/1.29.0}"
expect 2 "${baseline/peak=600/}"
expect 2 "${baseline/7000/unknown}"
expect 2 "$baseline"$'\npilot=absent'
expect 2 ""
echo 'Host capacity fixtures passed.'
