-- 006_calls.sql
-- One-to-one audio/video calls (FR-39 to FR-45).
-- Follows docs/database/database-design.md section 3.16.
--
-- The calls table stores durable call history. Signaling state is short-lived
-- in Redis. One active call per user is enforced in service logic, not with a
-- database constraint, because active calls are transient.

CREATE TABLE calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  caller_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  callee_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  type text NOT NULL,
  status text NOT NULL DEFAULT 'ringing',
  started_at timestamptz NOT NULL DEFAULT now(),
  answered_at timestamptz,
  ended_at timestamptz,
  ended_by uuid REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT calls_type_check CHECK (type IN ('audio', 'video')),
  CONSTRAINT calls_status_check CHECK (
    status IN ('ringing', 'accepted', 'declined', 'missed', 'cancelled', 'ended', 'failed')
  ),
  CONSTRAINT calls_distinct_participants CHECK (caller_id <> callee_id)
);

CREATE INDEX calls_caller_started_idx
  ON calls (caller_id, started_at DESC);

CREATE INDEX calls_callee_started_idx
  ON calls (callee_id, started_at DESC);