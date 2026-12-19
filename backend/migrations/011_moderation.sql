-- 011_moderation.sql
-- Reports, moderation audit history, and moderation event support.
-- Follows docs/database/database-design.md sections 3.14 and
-- docs/architecture/backend-modules.md section 14.

CREATE TABLE reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  target_type text NOT NULL,
  target_id uuid NOT NULL,
  reason text NOT NULL,
  details text,
  status text NOT NULL DEFAULT 'open',
  reviewed_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  CONSTRAINT reports_target_type_check
    CHECK (target_type IN ('user', 'post', 'story', 'message', 'community')),
  CONSTRAINT reports_reason_check
    CHECK (reason IN ('harassment', 'spam', 'impersonation', 'other')),
  CONSTRAINT reports_status_check
    CHECK (status IN ('open', 'reviewing', 'resolved', 'dismissed')),
  CONSTRAINT reports_details_length
    CHECK (details IS NULL OR char_length(details) <= 1000)
);

-- Moderation queue: filter by status, newest first.
CREATE INDEX reports_status_created_idx
  ON reports (status, created_at DESC, id DESC);

-- Context lookup for one target.
CREATE INDEX reports_target_idx ON reports (target_type, target_id);

-- Reporter status tracking.
CREATE INDEX reports_reporter_created_idx
  ON reports (reporter_id, created_at DESC, id DESC);

-- One open or reviewing report per reporter per target.
CREATE UNIQUE INDEX reports_one_active_per_reporter_target
  ON reports (reporter_id, target_type, target_id)
  WHERE status IN ('open', 'reviewing');

CREATE TABLE moderation_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid REFERENCES reports (id) ON DELETE SET NULL,
  moderator_id uuid REFERENCES users (id) ON DELETE SET NULL,
  action text NOT NULL,
  target_type text,
  target_id uuid,
  from_status text,
  to_status text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT moderation_actions_action_length
    CHECK (char_length(action) BETWEEN 1 AND 80)
);

CREATE INDEX moderation_actions_report_idx
  ON moderation_actions (report_id, created_at ASC, id ASC);
CREATE INDEX moderation_actions_moderator_idx
  ON moderation_actions (moderator_id, created_at DESC);
