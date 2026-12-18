-- 002_blocks.sql
-- Blocking foundation required by profile access rules (FR-11).
-- Follows docs/database/database-design.md section 3.6.
--
-- Block rows are directional (blocker -> blocked), but profile visibility is
-- enforced symmetrically in both directions. The block management endpoints
-- arrive with the moderation milestone.

CREATE TABLE blocks (
  blocker_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CONSTRAINT blocks_not_self CHECK (blocker_id <> blocked_id)
);

-- Fast reverse lookup for "who blocked me" checks.
CREATE INDEX blocks_blocked_id_idx ON blocks (blocked_id);
