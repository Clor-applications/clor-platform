#!/usr/bin/env bash
# Move the live API between the two servers of deploy/aws/clor.cloudformation.yaml.
# The order, the checks and the way back: deploy/aws/README.md, "Moving to the
# faster server".
#
#   scripts/move-api-server.sh status    which servers exist and which is live (reads only)
#   scripts/move-api-server.sh add       make the next server beside the live one (the bill starts)
#   scripts/move-api-server.sh prepare   put the live release on it, check it starts, time both
#   scripts/move-api-server.sh switch    CUSTOMERS OFFLINE for a few minutes: move them to it
#   scripts/move-api-server.sh back      CUSTOMERS OFFLINE for a few minutes: return them to the first
#   scripts/move-api-server.sh retire    delete the first server (no way back after this)
#
# Every step but status only says what it would do until --go is added.
# The database is never touched: both servers use the same one.
set -euo pipefail
export AWS_PAGER='' AWS_DEFAULT_REGION=${AWS_REGION:-ap-south-1}
STACK=${CLOR_STACK:-clor} ALERTS=${CLOR_ALERTS_STACK:-clor-alerts}
TEMPLATE=deploy/aws/clor.cloudformation.yaml
READY_URL=${CLOR_READY_URL:-https://api.clor.in/ready}
STEP=${1:-} GO=${2:-}
cd "$(dirname "$0")/.."

say() { printf '   %s\n' "$1"; }
stop() { printf '\nStopped: %s\n' "$1" >&2; exit 1; }
case "$STEP" in status|add|prepare|switch|back|retire) ;; *) sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;; esac
case "$GO" in ''|--go) ;; *) stop "unknown option $GO" ;; esac

output() { aws cloudformation describe-stacks --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
state() { aws cloudformation describe-stacks --stack-name "$STACK" --query "Stacks[0].Parameters[?ParameterKey=='ApiServers'].ParameterValue" --output text; }
need() { [ "$NOW" = "$1" ] || stop "this step starts from '$1' and the servers are at '$NOW'."; }

on_server() { # on_server <server id> <script>
  local id status params
  params=$(node -e 'process.stdout.write(JSON.stringify({commands:[process.argv[1]],executionTimeout:["1200"]}))' "$2")
  id=$(aws ssm send-command --instance-ids "$1" --document-name AWS-RunShellScript --comment "clor move: $STEP" \
    --parameters "$params" --query Command.CommandId --output text) || return 1
  case "$id" in ''|None) return 1 ;; esac
  while :; do
    sleep 3
    status=$(aws ssm get-command-invocation --command-id "$id" --instance-id "$1" --query Status --output text 2>/dev/null || echo Pending)
    case "$status" in Pending|InProgress|Delayed) ;; *) break ;; esac
  done
  aws ssm get-command-invocation --command-id "$id" --instance-id "$1" --query StandardOutputContent --output text
  [ "$status" = Success ] || { aws ssm get-command-invocation --command-id "$id" --instance-id "$1" --query StandardErrorContent --output text >&2; return 1; }
}
reachable() { # a new server, or one whose public address just changed, takes a few minutes
  local n=1
  until [ "$(aws ssm describe-instance-information --filters "Key=InstanceIds,Values=$1" --query 'InstanceInformationList[0].PingStatus' --output text)" = Online ]; do
    [ "$n" -lt 60 ] || return 1
    n=$((n + 1)); sleep 5
  done
}
files() {
  printf 'set -e; mkdir -p /opt/clor; cd /opt/clor; echo %s | base64 -d | tar -xzf -; chmod +x clor-server.sh; export ORIGIN_HOST=origin.clor.in; ' \
    "$(tar -C deploy/aws -czf - docker-compose.yml Caddyfile api.env clor-server.sh | base64 | tr -d '\n')"
}
# AWS adds a blank line after what the server printed, so take the last line with something on it.
image_on() { on_server "$1" "grep '^$2=' /opt/clor/.env | cut -d= -f2-" | grep . | tail -1 || true; }
has_arm() { # has_arm <image>
  local repo=${1#*/}
  aws ecr batch-get-image --repository-name "${repo%%:*}" --image-ids "imageTag=${1##*:}" --query 'images[0].imageManifest' --output text | grep -q '"arm64"'
}

# Ask AWS what the change would do, and refuse anything beyond this step.
# The stack's label (app=clor) is said again each time: left out, AWS takes it
# off everything, the database included.
CHANGE=
plan_change() { # plan_change <ApiServers value> <allowed, e.g. Add:ApiServerNext>
  local out
  out=$(aws cloudformation deploy --stack-name "$STACK" --template-file "$TEMPLATE" --capabilities CAPABILITY_NAMED_IAM \
    --parameter-overrides "ApiServers=$1" --tags app=clor --no-execute-changeset) || stop "AWS did not accept the change: $out"
  CHANGE=$(printf '%s' "$out" | grep -o 'arn:aws:cloudformation:[^ ]*changeSet/[^ ]*' | head -1 || true)
  [ -n "$CHANGE" ] || stop "AWS planned no change."
  aws cloudformation describe-change-set --change-set-name "$CHANGE" --output json | node scripts/check-stack-change.mjs "$2" \
    || stop "the change would do more than this step. Nothing was changed."
}
apply_change() {
  aws cloudformation execute-change-set --change-set-name "$CHANGE" && aws cloudformation wait stack-update-complete --stack-name "$STACK"
}
answering() {
  local n=1
  until curl --fail --silent --max-time 20 --output /dev/null "$READY_URL"; do
    [ "$n" -lt 30 ] || return 1
    n=$((n + 1)); sleep 5
  done
}
watch_server() { # the two server alarms follow the live server
  aws cloudformation deploy --stack-name "$ALERTS" --template-file deploy/aws/alerts.cloudformation.yaml \
    --parameter-overrides "ApiInstanceId=$1" --no-fail-on-empty-changeset >/dev/null || say "The alarms still watch the other server: run the alerts command in deploy/aws/README.md."
}

NOW=$(state) || stop "aws is not signed in, or there is no '$STACK' stack."
case "$NOW" in ''|None) NOW=first-only ;; esac
if [ "$STEP" = status ]; then
  say "Servers: $NOW"; say "Live server: $(output ApiServerId)"
  exit 0
fi
case "$STEP" in
  add) need first-only; WHAT="make the next server beside the live one. Customers notice nothing; it costs about \$43 a month from now." ;;
  prepare) need both-first-live; WHAT="put the live release on the next server, check that it starts, and time both. Customers stay where they are." ;;
  switch) need both-first-live; WHAT="stop the first server, move the public address, start the next one. CUSTOMERS ARE OFFLINE for a few minutes." ;;
  back) need both-second-live; WHAT="stop the next server, move the public address back, start the first one. CUSTOMERS ARE OFFLINE for a few minutes." ;;
  retire) need both-second-live; WHAT="delete the first server and its disk. There is no way back to it after this." ;;
esac
say "Will $WHAT"
if [ "$GO" != --go ]; then say "Nothing was done. Add --go to do it."; exit 0; fi

case "$STEP" in
  add)
    plan_change both-first-live Add:ApiServerNext
    apply_change || stop "AWS could not make the server and put things back. The live server was not touched."
    reachable "$(output NextApiServerId)" || stop "the next server does not answer yet. Wait a few minutes before 'prepare'."
    say "The next server is up. Next step: prepare."
    ;;
  prepare)
    FIRST=$(output FirstApiServerId); NEXT=$(output NextApiServerId)
    API=$(image_on "$FIRST" API_IMAGE); CONSOLE=$(image_on "$FIRST" CONSOLE_IMAGE)
    [ -n "$API" ] && [ -n "$CONSOLE" ] || stop "the live server did not say what it serves."
    for image in "$API" "$CONSOLE"; do has_arm "$image" || stop "${image##*/} has no ARM build. Run the 'ARM image' workflow for it first."; done
    on_server "$NEXT" "cloud-init status --wait >/dev/null; $(files)./clor-server.sh stage $API; docker pull --quiet $CONSOLE; docker pull --quiet caddy:2-alpine; docker pull --quiet curlimages/curl:8.11.1" \
      || stop "the release did not start on the next server. Customers are still on the first."
    say "Timing both servers with the same work:"
    on_server "$NEXT" "cd /opt/clor && ./clor-server.sh measure $API" || stop "could not time the next server."
    # The first server keeps its own clor-server.sh until its next release: "measure" runs there from a copy.
    on_server "$FIRST" "F=\$(mktemp); echo $(base64 < deploy/aws/clor-server.sh | tr -d '\n') | base64 -d > \$F; bash \$F measure $API; rm -f \$F" || stop "could not time the first server."
    say "The next server is ready. Next step, in a quiet hour: switch."
    ;;
  switch)
    FIRST=$(output FirstApiServerId); NEXT=$(output NextApiServerId)
    API=$(image_on "$FIRST" API_IMAGE); CONSOLE=$(image_on "$FIRST" CONSOLE_IMAGE)
    [ -n "$API" ] && [ -n "$CONSOLE" ] || stop "the live server did not say what it serves."
    for image in "$API" "$CONSOLE"; do has_arm "$image" || stop "${image##*/} has no ARM build. Nothing was changed."; done
    on_server "$NEXT" "docker image inspect $API $CONSOLE >/dev/null" || stop "the next server does not have the live release. Run 'prepare' again. Nothing was changed."
    plan_change both-second-live ''
    say "Customers offline from $(date '+%H:%M:%S')."
    on_server "$FIRST" "cd /opt/clor && docker compose --profile console stop" || stop "the first server did not stop cleanly. Start it again: on it, cd /opt/clor and docker compose --profile console up -d."
    if ! apply_change; then
      on_server "$FIRST" "cd /opt/clor && docker compose --profile console up -d" || true
      stop "AWS did not move the address. The first server was started again; check $READY_URL."
    fi
    reachable "$NEXT" && on_server "$NEXT" "$(files)./clor-server.sh switch $API && ./clor-server.sh console $CONSOLE" && answering \
      || stop "the next server is not serving. Return customers now with: scripts/move-api-server.sh back --go"
    say "Serving again at $(date '+%H:%M:%S')."
    watch_server "$NEXT"
    say "Before the next release set the repository variable API_RUNNER to ubuntu-24.04-arm."
    ;;
  back)
    FIRST=$(output FirstApiServerId); NEXT=$(output NextApiServerId)
    plan_change both-first-live ''
    say "Customers offline from $(date '+%H:%M:%S')."
    # Both must not serve at once, but a next server that no longer answers must not block the way back.
    if [ "$(aws ssm describe-instance-information --filters "Key=InstanceIds,Values=$NEXT" --query 'InstanceInformationList[0].PingStatus' --output text)" = Online ]; then
      on_server "$NEXT" "cd /opt/clor && docker compose --profile console stop" || say "The next server did not stop cleanly; going on."
    else say "The next server does not answer; going on without it."; fi
    apply_change || stop "AWS did not move the address back. In the EC2 console, Elastic IPs, associate the address with $FIRST, then start the API on it."
    reachable "$FIRST" && on_server "$FIRST" "cd /opt/clor && docker compose --profile console up -d" && answering \
      || stop "the first server is not serving yet. On it, cd /opt/clor and docker compose ps."
    say "Serving again at $(date '+%H:%M:%S'), on the release the first server had before the move."
    watch_server "$FIRST"
    say "Delete the repository variable API_RUNNER before the next release."
    ;;
  retire)
    answering || stop "$READY_URL does not answer; the first server stays."
    plan_change second-only Remove:ApiServer
    apply_change || stop "AWS could not delete the first server."
    say "The first server is gone."
    ;;
esac
