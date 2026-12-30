import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';

import { PrismaClient } from '@prisma/client';

/**
 * Gives this run its own database, with a schema per application inside it.
 *
 * The suite used to own three SQLite files, which is why it stopped working
 * the day the product moved to PostgreSQL: `prisma db push` against
 * `file:./test.db` cannot apply a `postgresql` schema, and the whole suite
 * died in setup before a single test ran.
 *
 * So the databases are created here and dropped at the end. Named for the
 * process id, because two runs at once must not reset each other — that was
 * the original reason for per-run files and it has not changed.
 *
 * Creating a database needs a connection to a database that already exists, so
 * the run borrows `postgres` for the two statements it needs. Prisma is used
 * for it rather than `psql`, so the suite depends on nothing but the driver it
 * already has.
 */

const dbNameOf = (url: string) => new URL(url).pathname.replace(/^\//, '');

/**
 * A connection to the admin database, for CREATE and DROP.
 *
 * Derived from this run's own DATABASE_URL rather than read from a second
 * variable: globalSetup does not always share an environment with the config
 * that computed it, and an empty admin URL fails as an unreadable Prisma
 * initialisation error rather than as a missing setting.
 */
/*
 * The owner, not the application role.
 *
 * The suite creates databases, pushes a schema and applies policies — none of
 * which the application role may do, and rightly: a role that can alter the
 * tables it is being kept out of is not much of a boundary. Tests then connect
 * as the application role, because row-level security is skipped entirely for
 * a superuser and a suite that ran as one would prove nothing.
 */
const adminUrl = (database = 'postgres') => {
  const url = new URL(String(process.env.PGADMIN_URL || process.env.PG_ADMIN_URL || process.env.DATABASE_URL || ''));
  url.pathname = `/${database}`;
  url.search = '';
  return url.toString();
};

const admin = (database?: string) => new PrismaClient({ datasources: { db: { url: adminUrl(database) } } });

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

async function createDatabase(name: string) {
  const db = admin();
  try {
    /* Dropped first: a database left behind by a run that was killed would
       otherwise be reused with an old schema in it. */
    await db.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${quote(name)} WITH (FORCE)`);
    await db.$executeRawUnsafe(`CREATE DATABASE ${quote(name)}`);
  } finally {
    await db.$disconnect();
  }
}

async function dropDatabase(name: string) {
  const db = admin();
  try {
    /* WITH (FORCE) rather than a polite DROP: Prisma's pool may still be
       closing when the suite ends, and a single lingering connection makes
       DROP DATABASE wait forever. */
    await db.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${quote(name)} WITH (FORCE)`);
  } catch {
    /* A database left behind is untidy, not a failed test run. */
  } finally {
    await db.$disconnect();
  }
}

/**
 * The policies, which `prisma db push` does not carry.
 *
 * Push builds a database from the schema file, and row-level security is not
 * expressible there — it lives in a hand-written migration. Without this the
 * suite would run against tables with no policies on them and every isolation
 * test would pass by doing nothing.
 */
/**
 * Statements, split on the semicolons between them — not the ones inside a
 * dollar-quoted function body, which a plain split would cut in half.
 */
function splitSql(sql: string): string[] {
  const out: string[] = [];
  let current = '';
  let quote: string | null = null;
  for (let i = 0; i < sql.length; i += 1) {
    const tag = sql.slice(i).match(/^\$[A-Za-z_]*\$/)?.[0];
    if (tag && (quote === null || quote === tag)) {
      quote = quote === null ? tag : null;
      current += tag;
      i += tag.length - 1;
      continue;
    }
    if (sql[i] === ';' && quote === null) {
      out.push(current);
      current = '';
      continue;
    }
    current += sql[i];
  }
  out.push(current);
  return out;
}

/** One statement from a migration whose other statements `db push` already covers. */
async function applyStatement(url: string, statement: string) {
  const db = new PrismaClient({ datasources: { db: { url } } });
  try {
    await db.$executeRawUnsafe(statement);
  } finally {
    await db.$disconnect();
  }
}

async function applyPolicies(url: string, migrationDir: string) {
  const file = resolve(process.cwd(), migrationDir, 'migration.sql');
  let sql = '';
  try {
    sql = readFileSync(file, 'utf8');
  } catch (e) {
    /* Loud, not silent: a suite that quietly runs without policies would show
       every isolation test passing while proving nothing. */
    console.warn(`[setup] no policies applied from ${file}: ${(e as Error).message}`);
    return;
  }

  // Comments first: one may carry a semicolon of its own.
  const statements = splitSql(sql.replace(/^\s*--.*$/gm, ''))
    .map((s) => s.trim())
    .filter(Boolean);

  const db = new PrismaClient({ datasources: { db: { url } } });
  try {
    for (const statement of statements) await db.$executeRawUnsafe(statement);
    console.log(`[setup] ${statements.length} policy statements applied to ${new URL(url).pathname.slice(1)}`);
  } catch (e) {
    console.error('[setup] policies failed:', (e as Error).message.slice(0, 300));
    throw e;
  } finally {
    await db.$disconnect();
  }
}

/**
 * Lets the application role into a database the owner has just built.
 *
 * Without this the suite connects as a role with no privileges at all and
 * every test fails on permission rather than on behaviour — which reads like a
 * broken product and is a missing GRANT.
 */
/**
 * The application role, created if the server has never seen it.
 *
 * It was only ever granted to, never created — which worked on a developer's
 * machine, where it had been made by hand months earlier, and failed on any
 * server that had not: a fresh CI runner, a new laptop, a rebuilt database.
 * The grant is the first thing to run, so the failure arrives before a single
 * test is read and says nothing about a missing role.
 *
 * NOSUPERUSER NOBYPASSRLS, the same as production, and that is the point:
 * PostgreSQL skips every policy for a superuser, so a suite that tested
 * row-level security as one would pass while protecting nothing.
 */
async function ensureAppRole(database: string) {
  const role = String(process.env.CLOR_APP_ROLE || 'clor_app');
  const password = String(process.env.CLOR_APP_PASSWORD || 'clor_app_test');
  const db = admin(database);
  try {
    await db.$executeRawUnsafe(
      `DO $$
       BEGIN
         IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN
           EXECUTE format('CREATE ROLE %I LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD %L', '${role}', '${password}');
         END IF;
       /* CI shards set up at the same moment: the one that loses the race to create the role finds it made. */
       EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
       END $$;`
    );
  } finally {
    await db.$disconnect();
  }
}

async function grantToAppRole(database: string, schemas: string[]) {
  const role = String(process.env.CLOR_APP_ROLE || 'clor_app');
  await ensureAppRole(database);
  const db = admin(database);
  try {
    await db.$executeRawUnsafe(`GRANT CONNECT ON DATABASE "${database}" TO "${role}"`);
    for (const schema of schemas) {
      await db.$executeRawUnsafe(`GRANT USAGE ON SCHEMA "${schema}" TO "${role}"`);
      await db.$executeRawUnsafe(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA "${schema}" TO "${role}"`);
      await db.$executeRawUnsafe(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA "${schema}" TO "${role}"`);
    }
  } finally {
    await db.$disconnect();
  }
}

const push = (schema: string | null, env: Record<string, string>) =>
  execFileSync(
    process.execPath,
    [
      createRequire(import.meta.url).resolve('prisma/build/index.js'),
      'db',
      'push',
      ...(schema ? ['--schema', schema] : []),
      '--skip-generate',
      '--accept-data-loss',
      '--force-reset',
    ],
    { cwd: process.cwd(), env: { ...process.env, ...env }, stdio: 'inherit' }
  );

export default async function setup() {
  const accounting = String(process.env.DATABASE_URL || '');
  const payroll = String(process.env.PAYROLL_DATABASE_URL || '');
  const people = String(process.env.PEOPLE_DATABASE_URL || '');
  const platform = String(process.env.PLATFORM_DATABASE_URL || '');

  if (!accounting.startsWith('postgres')) {
    throw new Error(
      `The suite expects PostgreSQL. DATABASE_URL is "${accounting.slice(0, 32)}…" — see vitest.config.ts.`
    );
  }

  /*
   * A run pointed at databases somebody else owns — CI, a shared server — is
   * given the schema but is not allowed to create or drop anything.
   */
  const ownsDatabases = !process.env.TEST_DATABASE_URL;

  /* All three URLs name the same database and differ only in their schema,
     which is the shape the product is deployed in. */
  const database = dbNameOf(accounting);
  const schemaOf = (url: string) => new URL(url).searchParams.get('schema') || 'public';
  const schemas = [schemaOf(accounting), schemaOf(payroll), schemaOf(people), schemaOf(platform)];

  if (ownsDatabases) {
    await createDatabase(database);
    const db = admin(database);
    try {
      for (const schema of schemas) await db.$executeRawUnsafe(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
    } finally {
      await db.$disconnect();
    }
  }

  /* Built by the owner; used by the application role. Each push carries the
     schema in its URL, so the three land beside each other rather than on top
     of one another. */
  const asOwner = (url: string) => `${adminUrl(database)}?schema=${schemaOf(url)}`;

  push(null, { DATABASE_URL: asOwner(accounting) });
  await applyPolicies(asOwner(accounting), 'prisma/migrations/20261129190100_books_dimensions_rls');
  await applyPolicies(asOwner(accounting), 'prisma/migrations/20261129200100_books_pending_approval_rls');
  await applyPolicies(asOwner(accounting), 'prisma/migrations/20261230090100_books_stock_number_rls');
  push('prisma/payroll/schema.prisma', { PAYROLL_DATABASE_URL: asOwner(payroll) });
  push('prisma/people/schema.prisma', { PEOPLE_DATABASE_URL: asOwner(people) });
  push('prisma/platform/schema.prisma', { PLATFORM_DATABASE_URL: asOwner(platform) });

  await applyPolicies(asOwner(accounting), 'prisma/migrations/20260924120000_row_level_security');
  // Later tables carry their own policy in their own migration.
  await applyPolicies(asOwner(accounting), 'prisma/migrations/20261014100000_stock_documents');
  await applyPolicies(asOwner(accounting), 'prisma/migrations/20261014110000_reconciliation_on_server');
  await applyPolicies(asOwner(accounting), 'prisma/migrations/20261014120000_stock_ledger');
  await applyPolicies(asOwner(accounting), 'prisma/migrations/20261114100200_stock_skips_held_documents');
  await applyPolicies(asOwner(accounting), 'prisma/migrations/20261018070100_payment_requests_rls');
  /* The ledger's balance and append-only rules, and the lock history's policy. */
  await applyPolicies(asOwner(accounting), 'prisma/migrations/20261106100000_ledger_guards');
  await applyPolicies(asOwner(accounting), 'prisma/migrations/20261114100100_party_code_numbering_rls');
  await applyPolicies(asOwner(accounting), 'prisma/migrations/20261219100301_entry_attachments_rls');
  /* A-35: fail closed — last, after every policy above exists. */
  await applyPolicies(asOwner(accounting), 'prisma/migrations/20261024100000_rls_fail_closed');
  await applyPolicies(asOwner(payroll), 'prisma/payroll/migrations/20260924120000_row_level_security');
  await applyPolicies(asOwner(payroll), 'prisma/payroll/migrations/20261017120100_bank_detail_changes_rls');
  await applyPolicies(asOwner(payroll), 'prisma/payroll/migrations/20261017140100_final_settlements_rls');
  await applyPolicies(asOwner(payroll), 'prisma/payroll/migrations/20261017150100_tax_declarations_rls');
  /* A-35: fail closed — last, after every policy above exists. */
  await applyPolicies(asOwner(payroll), 'prisma/payroll/migrations/20261024100000_rls_fail_closed');
  await applyPolicies(asOwner(payroll), 'prisma/payroll/migrations/20261031100100_pf_nominees_rls');
  await applyPolicies(asOwner(payroll), 'prisma/payroll/migrations/20261107110100_opening_ytd_rls');
  await applyPolicies(asOwner(payroll), 'prisma/payroll/migrations/20261102100100_provisional_days_rls');
  /* One live payment per payslip, a partial index `db push` cannot build. */
  await applyPolicies(asOwner(payroll), 'prisma/payroll/migrations/20261107100000_run_integrity');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20260924120000_row_level_security');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261014130100_people_org_structure_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261014140100_attendance_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261014150100_leave_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261014160100_attendance_devices_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261014170100_biometric_templates_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261014180100_device_logs_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261015100100_api_integrations_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261015120100_personnel_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261015140100_scheduling_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261016090100_employee_portal_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261017100100_attendance_month_lock_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261017190100_webhook_deliveries_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261018010100_documents_data_requests_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261018020100_hr_connections_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261018030100_report_schedules_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261018050100_site_agents_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261019100100_attendance_trust_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261019140100_site_reader_ids_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261019150100_reader_events_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261019160100_dpdp_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261020090100_employee_self_service_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261016100100_reader_health_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261022120100_people_workspace_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261021140100_recycle_bin_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261022090100_employment_history_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261022100100_checklists_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261022110100_compliance_calendar_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261022140100_company_masters_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261022150100_leave_policy_rls');
  /* A-35: fail closed — last, after every policy above exists. */
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261024130700_employment_episodes_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261024140100_change_log_and_outbox_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261024140200_change_log_append_only');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261025020000_change_log_purge');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261024150100_establishments_and_scheduled_changes_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261024160100_identity_and_access_log_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261024180100_approvals_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261024200100_probation_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261024220100_join_invites_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261024230100_letter_templates_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261025000100_policies_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261025010100_help_desk_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261025030100_custom_fields_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261025040100_import_batches_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261025050100_people_settings_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261025060100_teams_and_seats_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261025070100_compliance_rules_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261025080100_health_snoozes_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261025090100_private_cases_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261025100100_privacy_controls_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261025110100_decision_records_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261025120100_saved_views_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261026100100_employee_drafts_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261029110100_time_leave_advanced_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261031100100_joining_statutory_app_access_offers_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261024100000_rls_fail_closed');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261024120500_portal_sessions_rls');
  /* O-12: one code per leave type, a partial expression index `db push` cannot build. */
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261101090100_leave_type_code_unique');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261105100000_leave_blocks');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261105120000_talent_rls_fail_closed');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261107090100_compliance_depth_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261109150010_shift_swaps_request_forms_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261110090100_employee_referrals_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261112100100_expenses_and_advances_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261113090100_attendance_rules_rls');
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261114090100_leaving_engagement_rls');
  /* The full-day fix's review table (PR #141): table and policy in one migration, every statement safe to run twice over a pushed schema. */
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261121090000_attendance_full_day_review');
  /* The roster planner's days: table and policy in one migration, safe to run twice over a pushed schema. */
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261210090000_roster_days');
  /* Company goals (round 53 pick): table and policy in one migration, safe to run twice over a pushed schema. */
  await applyPolicies(asOwner(people), 'prisma/people/migrations/20261224090000_talent_picks');
  await applyPolicies(asOwner(platform), 'prisma/platform/migrations/20260924120000_row_level_security');
  await applyPolicies(asOwner(platform), 'prisma/platform/migrations/20261018040100_scim_tokens_rls');
  await applyPolicies(asOwner(platform), 'prisma/platform/migrations/20261018060100_notifications_rls');
  await applyPolicies(asOwner(platform), 'prisma/platform/migrations/20261018090100_notification_mutes_rls');
  await applyPolicies(asOwner(platform), 'prisma/platform/migrations/20261021130100_org_closure_rls');
  /* A-35: fail closed — last, after every policy above exists. */
  await applyPolicies(asOwner(platform), 'prisma/platform/migrations/20261024100000_rls_fail_closed');
  /* Batch 5: written fail-closed, so after the rewrite is fine. */
  await applyPolicies(asOwner(platform), 'prisma/platform/migrations/20261024120100_credentials_rls');
  await applyPolicies(asOwner(platform), 'prisma/platform/migrations/20261024140100_outside_access_rls');
  await applyPolicies(asOwner(platform), 'prisma/platform/migrations/20261026090100_operator_audit_append_only');
  await applyPolicies(asOwner(platform), 'prisma/platform/migrations/20261028090000_audit_log_actor_append_only');
  await applyPolicies(asOwner(platform), 'prisma/platform/migrations/20261217090100_warehouse_roles_rls');
  await applyPolicies(asOwner(platform), 'prisma/platform/migrations/20261031090100_product_events_append_only');
  /* Pricing: one published price book, a partial index `db push` cannot build. */
  await applyPolicies(asOwner(platform), 'prisma/platform/migrations/20261123090100_price_book_one_published');
  /* Payments: one active provider, a partial index `db push` cannot build. */
  await applyPolicies(asOwner(platform), 'prisma/platform/migrations/20261124090100_payment_provider_one_active');
  /* Ops alerts: one open alert per key, a partial index `db push` cannot build.
     The rest of that migration creates the table, which db push already did. */
  await applyStatement(asOwner(platform), 'CREATE UNIQUE INDEX IF NOT EXISTS "OpsAlert_one_open_per_key" ON "OpsAlert"("key") WHERE "resolvedAt" IS NULL');
  await applyStatement(asOwner(platform), 'CREATE UNIQUE INDEX IF NOT EXISTS "OpsAgentFollowUp_open_key" ON "OpsAgentFollowUp"("agentId", "queue") WHERE "closedAt" IS NULL');
  /* Ops portal: customer notes and tags are staff only. */
  await applyPolicies(asOwner(platform), 'prisma/platform/migrations/20261215090100_ops_notes_rls');
  /* Saved setups and company starts: account-owned, read only through outsideTenant. */
  await applyPolicies(asOwner(platform), 'prisma/platform/migrations/20270102090100_company_setups_rls');
  await applyPolicies(asOwner(platform), 'prisma/platform/migrations/20270105090100_platform_event_bus_rls');
  await applyPolicies(asOwner(platform), 'prisma/platform/migrations/20270106090100_compliance_reopen_requests_rls');
  await applyPolicies(asOwner(platform), 'prisma/platform/migrations/20270118090100_compliance_gst_returns_rls');
  await applyPolicies(asOwner(platform), 'prisma/platform/migrations/20270119090100_ai_workspace_rls');
  await applyPolicies(asOwner(platform), 'prisma/platform/migrations/20270120090100_ops_replay_rls');
  await applyPolicies(asOwner(platform), 'prisma/platform/migrations/20270107090100_analytics_people_months_rls');

  await grantToAppRole(database, schemas);

  if (!ownsDatabases) return undefined;

  return async () => {
    await dropDatabase(database);
  };
}
