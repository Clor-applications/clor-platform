-- Run with psql using the Console application's normal login. No member or incident rows are read.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '10s';
SET LOCAL search_path = pg_catalog, public;
DO $check$
DECLARE
  target text;
  permission text;
BEGIN
  IF current_database() <> 'clor_console' OR current_user <> 'clor_console_app' THEN
    RAISE EXCEPTION 'Use the Console application login on clor_console.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_roles r WHERE r.rolname = current_user AND
      (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolbypassrls OR r.rolreplication
       OR EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid))
  ) THEN
    RAISE EXCEPTION 'The Console login has extra privileges. Ask the database owner to review its role.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'console_member' AND column_name = 'access_revision'
      AND data_type = 'integer' AND is_nullable = 'NO' AND column_default = '1'
  ) THEN
    RAISE EXCEPTION 'Member review is unavailable. Ask the database owner to check migration 003 and member access.';
  END IF;
  FOREACH target IN ARRAY ARRAY['public.console_member', 'public.console_incident', 'public.console_audit_event'] LOOP
    IF to_regclass(target) IS NULL THEN
      RAISE EXCEPTION 'Missing %. Ask the database owner to check Console migrations.', target;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_class WHERE oid = target::regclass AND relowner = current_user::regrole)
       OR has_table_privilege(target, 'DELETE, TRUNCATE') THEN
      RAISE EXCEPTION 'The Console login can remove data from %. Ask the database owner to review access.', target;
    END IF;
    FOREACH permission IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE'] LOOP
      IF target = 'public.console_audit_event' AND permission = 'UPDATE' THEN
        IF has_any_column_privilege(target, 'UPDATE') THEN
          RAISE EXCEPTION 'The Console login can edit audit history. Ask the database owner to remove that permission.';
        END IF;
      ELSIF NOT has_table_privilege(target, permission) THEN
        RAISE EXCEPTION 'The Console login needs % on %. Ask the database owner to check its grants.', permission, target;
      END IF;
    END LOOP;
  END LOOP;
  IF NOT has_sequence_privilege('public.console_audit_event_id_seq', 'USAGE') THEN
    RAISE EXCEPTION 'The Console login cannot record audit events. Check access to the audit sequence.';
  END IF;
END
$check$;
ROLLBACK;
\echo Console member review, incident and audit permissions checked. No records changed.
