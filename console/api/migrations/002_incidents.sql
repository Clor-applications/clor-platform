CREATE TABLE console_incident (
  id TEXT PRIMARY KEY,
  alarm_id TEXT NOT NULL,
  detected_at TIMESTAMPTZ NOT NULL,
  owner_name TEXT NOT NULL,
  step TEXT NOT NULL CHECK (step IN ('OPEN', 'INVESTIGATING', 'FIX_IN_PROGRESS', 'VERIFIED')),
  events JSONB NOT NULL,
  UNIQUE (alarm_id, detected_at)
);

-- One unresolved incident per alarm, even when the alarm recovers and then fires again.
CREATE UNIQUE INDEX console_incident_active_alarm ON console_incident (alarm_id) WHERE step <> 'VERIFIED';
CREATE INDEX console_incident_detected_at ON console_incident (detected_at DESC);
