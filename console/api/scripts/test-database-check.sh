#!/bin/bash
# Local integration test. Only a new, private PostgreSQL cluster on a Unix socket.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $# -gt 1 || ( $# -eq 1 && $1 != --with-service ) ]]; then
  echo "Usage: $0 [--with-service]" >&2
  exit 2
fi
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
"$bin/pg_ctl" -D "$work/db" -l "$work/log" -o "-k $work -p 5432 -c listen_addresses=''" -w start >/dev/null
query() {
  local user=$1 db=$2
  shift 2
  env -i PATH="$PATH" "$bin/psql" -X -q -v ON_ERROR_STOP=1 -h "$work" -p 5432 -U "$user" -d "$db" "$@"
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
# Exercise the same check that blocks the candidate before it listens.
service_check() {
  if [[ $with_service != yes ]]; then return; fi
  env -i PATH="$PATH" node --import tsx --input-type=module - "$work" "$1" <<'JS'
import assert from 'node:assert/strict';
import { checkReleaseDatabase } from './src/releaseCheck.ts';
const [, , socket, expected] = process.argv;
const check = checkReleaseDatabase('postgresql://clor_console_app@localhost:5432/clor_console?host=' + encodeURIComponent(socket));
if (expected === 'ok') await check;
else await assert.rejects(check, error => error.message.includes(expected));
console.log('Candidate database check verified', expected);
JS
}
with_service=no
if [[ ${1:-} == --with-service ]]; then with_service=yes; fi
owner -f migrations/001_init.sql -f migrations/002_incidents.sql
owner -c 'GRANT SELECT, INSERT, UPDATE ON console_member TO clor_console_app'
reject 'migration 003'
owner -f migrations/003_member_review.sql
reject 'needs SELECT on public.console_incident'
# The old release could pass the check even when shift coverage could not load.
owner -c 'GRANT SELECT, INSERT, UPDATE ON console_incident TO clor_console_app;
          GRANT SELECT, INSERT ON console_audit_event TO clor_console_app;
          GRANT USAGE ON SEQUENCE console_audit_event_id_seq TO clor_console_app'
reject 'migration 004'
service_check 'migration 004'
owner -f migrations/004_duty.sql
reject 'needs SELECT on public.console_duty'
service_check 'needs SELECT on public.console_duty'
# Exercise exactly the grants supplied by the provisioning script.
if query postgres postgres -f scripts/grant-runtime.sql >"$work/result" 2>&1 || ! grep -Fq 'only as the Console owner' "$work/result"; then
  cat "$work/result"
  exit 1
fi
owner -f scripts/grant-runtime.sql
check
service_check ok
if [[ $with_service == yes ]]; then
  # A deliberately refused audit write must leave the matching shift intact.
  owner -c "ALTER TABLE console_audit_event ADD CONSTRAINT test_failure CHECK (reason <> 'Simulate audit failure')"
  if ! env -i PATH="$PATH" node --import tsx test/runtimeDuty.ts "$work" 2>"$work/service-errors" ||
     ! grep -Fq 'violates check constraint "test_failure"' "$work/service-errors"; then
    cat "$work/service-errors" >&2
    exit 1
  fi
fi
for permission in SELECT INSERT DELETE; do
  owner -c "REVOKE $permission ON console_duty FROM clor_console_app"
  reject "needs $permission on public.console_duty"
  owner -f scripts/grant-runtime.sql
done
owner -c 'GRANT UPDATE (lead_id) ON console_duty TO clor_console_app'
reject 'can edit or clear shifts'
owner -c 'REVOKE UPDATE (lead_id) ON console_duty FROM clor_console_app'
owner -c 'GRANT TRUNCATE ON console_duty TO clor_console_app'
reject 'can edit or clear shifts'
owner -c 'REVOKE TRUNCATE ON console_duty FROM clor_console_app'
owner -c 'ALTER TABLE console_duty RENAME TO original_duty;
          CREATE TABLE console_duty (LIKE original_duty);
          GRANT SELECT, INSERT, DELETE ON console_duty TO clor_console_app'
reject 'migration 004'
# A constraint on a different field still lets two people cover the same period.
owner -c 'ALTER TABLE console_duty ADD EXCLUDE USING btree (id WITH =)'
reject 'migration 004'
owner -c 'DROP TABLE console_duty; ALTER TABLE original_duty RENAME TO console_duty'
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
