#!/bin/sh
# Cloud Run entrypoint for the API.
#
# Builds the four datasource URLs from ONE secret (DB_PASSWORD) plus non-secret
# settings, so Secret Manager holds a single database credential instead of four
# full URLs. Connects over the Cloud SQL unix socket that Cloud Run mounts at
# /cloudsql/<instance> when the service has the Cloud SQL connection attached.
#
# Each Prisma client has its own pool, sized to how busy that database is:
#   clor_main 3 (every accounting screen), clor_platform 4 (sign-in, membership,
#   permission and Admin center lookups), people 5 (People, Attendance and the
#   Homes that read many People tables at once), payroll 2.
# People and payroll need at least two: code inside a transaction still reads
# through the plain client now and then, and with one connection that read waits
# on the transaction holding it until the 5s transaction timeout (seen 25-31 Oct).
# Every query runs in a short transaction that names the company (row-level
# security), so a Home page's 15-20 parallel requests queued for 2 connections
# and took 5-40 s (23 Nov 2026); the pools were raised then.
# 14 per instance, and the API runs ONE instance (max-instances 1, set on the
# service) so the total stays inside db-f1-micro: 25 connections, minus 3
# reserved, ~3 used by Cloud SQL itself and up to ~6 for clor-console.
# Raising max-instances again means shrinking these, or a bigger database tier.
# Override per database with DB_POOL_MAIN / _PLATFORM / _PAYROLL / _PEOPLE.
#
# DB_NAME_SUFFIX (e.g. _staging) points a second service at its own four
# databases on the same instance: clor_main_staging, clor_payroll_staging, ...
#
# If DATABASE_URL is already set (local/dev), nothing is composed.
#
# Two modes, one script, because the migrate job runs this same image:
#   MIGRATE_ONLY=1  apply the migrations and exit. What the pre-deploy Cloud Run
#                   job runs, before the new revision takes any traffic.
#   (unset)         serve. Migrations are NOT applied here (13 Nov 2026): when
#                   every instance migrated at start, one bad migration took
#                   down all of them at once and could leave a failed row that
#                   blocked every later deploy (seen 12 Nov 2026). A migration
#                   that fails in the job leaves the old revision serving.
#   MIGRATE_ON_START=1 restores the old behaviour, for a one-off recovery.
set -e

if [ -z "$DATABASE_URL" ]; then
  : "${DB_USER:?DB_USER is not set}"
  : "${DB_PASSWORD:?DB_PASSWORD is not set}"
  if [ -n "$DB_HOST" ]; then
    # A database reached by name over the network (Amazon RDS, deploy/aws):
    # TLS is required, and the password must be URL-safe (letters and digits).
    base="postgresql://${DB_USER}:${DB_PASSWORD}@${DB_HOST}:${DB_PORT:-5432}"
    q="sslmode=require&connection_limit"
  else
    : "${CLOUDSQL_INSTANCE:?CLOUDSQL_INSTANCE (Cloud Run) or DB_HOST (anywhere else) is not set}"
    base="postgresql://${DB_USER}:${DB_PASSWORD}@localhost"
    q="host=/cloudsql/${CLOUDSQL_INSTANCE}&connection_limit"
  fi
  s="${DB_NAME_SUFFIX:-}"
  export DATABASE_URL="${base}/clor_main${s}?${q}=${DB_POOL_MAIN:-3}"
  export PAYROLL_DATABASE_URL="${base}/clor_payroll${s}?${q}=${DB_POOL_PAYROLL:-2}"
  export PEOPLE_DATABASE_URL="${base}/clor_people${s}?${q}=${DB_POOL_PEOPLE:-5}"
  export PLATFORM_DATABASE_URL="${base}/clor_platform${s}?${q}=${DB_POOL_PLATFORM:-4}"
fi

if [ -n "$PRIVACY_CHECK" ]; then
  exec node dist/scripts/checkPrivacyRelease.js
fi

if [ -n "$MIGRATE_ONLY" ]; then
  npm run prisma:deploy
  echo "migrations applied"
  exit 0
fi

if [ -n "$MIGRATE_ON_START" ]; then
  echo "MIGRATE_ON_START is set: applying migrations in the serving container"
  npm run prisma:deploy
fi

exec node dist/index.js
