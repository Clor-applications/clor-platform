#!/bin/bash
# Local integration test. Only a new, private PostgreSQL cluster on a Unix socket.
set -euo pipefail
cd "$(dirname "$0")/.."
bin=$(pg_config --bindir)
work=$(mktemp -d /tmp/clor-db-check.XXXXXXXX)
cleanup() {
  if [[ -f "$work/db/postmaster.pid" ]]; then
    "$bin/pg_ctl" -D "$work/db" -m fast -w stop >/dev/null || return 1
  fi
  rm -rf "$work"
}
trap cleanup EXIT
env -i PATH="$PATH" LC_ALL=C "$bin/initdb" -D "$work/db" -U postgres --auth-local=trust --auth-host=reject >/dev/null
"$bin/pg_ctl" -D "$work/db" -l "$work/log" -o "-k $work -c listen_addresses=''" -w start >/dev/null
query() {
  local user=$1 db=$2
  shift 2
  env -i PATH="$PATH" "$bin/psql" -X -q -v ON_ERROR_STOP=1 -h "$work" -U "$user" -d "$db" "$@"
}
query postgres postgres <<'SQL'
CREATE ROLE clor_console_owner LOGIN;
CREATE ROLE clor_console_app LOGIN;
CREATE DATABASE clor_console OWNER clor_console_owner;
SQL
owner() { query clor_console_owner clor_console "$@"; }
check() { query clor_console_app clor_console -f scripts/check-database.sql; }
reject() {
  if check >"$work/result" 2>&1 || ! grep -Fq "$1" "$work/result"; then
    cat "$work/result"
    exit 1
  fi
  echo "Blocked as expected — $1"
}
owner -f migrations/001_init.sql -f migrations/002_incidents.sql
owner -c 'GRANT SELECT, INSERT, UPDATE ON console_member TO clor_console_app'
reject 'migration 003'
owner -f migrations/003_member_review.sql
reject 'needs SELECT on public.console_incident'
# Exercise exactly the grants supplied by the provisioning script.
if query postgres postgres -f scripts/grant-runtime.sql >"$work/result" 2>&1 || ! grep -Fq 'only as the Console owner' "$work/result"; then
  cat "$work/result"
  exit 1
fi
owner -f scripts/grant-runtime.sql
check
if owner -f scripts/check-database.sql >"$work/result" 2>&1 || ! grep -Fq 'Use the Console application login' "$work/result"; then
  cat "$work/result"
  exit 1
fi
owner -c 'REVOKE USAGE ON SEQUENCE console_audit_event_id_seq FROM clor_console_app'
reject 'cannot record audit events'
owner -c 'GRANT USAGE ON SEQUENCE console_audit_event_id_seq TO clor_console_app'
owner -c 'REVOKE UPDATE ON console_incident FROM clor_console_app'
reject 'needs UPDATE on public.console_incident'
owner -c 'GRANT UPDATE ON console_incident TO clor_console_app'
owner -c 'GRANT UPDATE (reason) ON console_audit_event TO clor_console_app'
reject 'can edit audit history'
owner -c 'REVOKE UPDATE (reason) ON console_audit_event FROM clor_console_app'
owner -c 'GRANT TRUNCATE ON console_member TO clor_console_app'
reject 'can remove data'
owner -c 'REVOKE TRUNCATE ON console_member FROM clor_console_app'
check
