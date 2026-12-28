-- One shared schedule. [start,end) lets successive shifts meet at the handover.
-- Cancelling a shift removes it from the schedule. History remains in console_audit_event.
CREATE TABLE console_duty (
  id TEXT PRIMARY KEY,
  starts_at BIGINT NOT NULL,
  ends_at BIGINT NOT NULL CHECK (ends_at > starts_at),
  lead_id TEXT NOT NULL REFERENCES console_member(id),
  backup_id TEXT REFERENCES console_member(id) CHECK (backup_id <> lead_id),
  EXCLUDE USING gist (int8range(starts_at, ends_at, '[)') WITH &&)
);
