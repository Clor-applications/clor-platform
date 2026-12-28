\set ON_ERROR_STOP on
BEGIN;
DO $target$
BEGIN
  IF current_database() <> 'clor_console' OR current_user <> 'clor_console_owner' THEN
    RAISE EXCEPTION 'Apply Console setup grants only as the Console owner in clor_console.';
  END IF;
END
$target$;
GRANT SELECT, INSERT, UPDATE ON public.console_member TO clor_console_app;
GRANT SELECT, INSERT, UPDATE ON public.console_incident TO clor_console_app;
GRANT SELECT, INSERT ON public.console_audit_event TO clor_console_app;
-- A cancellation removes one shift and preserves its history in the audit log.
GRANT SELECT, INSERT, DELETE ON public.console_duty TO clor_console_app;
GRANT USAGE ON SEQUENCE public.console_audit_event_id_seq TO clor_console_app;
COMMIT;
