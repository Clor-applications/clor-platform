-- Existing members start at the same version as new ones. The version is
-- scoped to one member. Routine sign-in code checks do not change access.
ALTER TABLE console_member ADD COLUMN IF NOT EXISTS access_revision INTEGER NOT NULL DEFAULT 1;
