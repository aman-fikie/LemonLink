-- 010_notifications.sql
-- In-app notifications, device push endpoints, and Kafka consumer idempotency.
-- Follows docs/database/database-design.md sections 3.13 and 3.15 and
-- docs/architecture/backend-modules.md section 13.
--
-- Rows are created by the notifications-worker Kafka consumer. Deduplication
-- uses processed_events(event_id, consumer_group), not a unique constraint on
-- notifications, because one user can receive several similar notifications
-- from different events.

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  type text NOT NULL,
  actor_id uuid REFERENCES users (id) ON DELETE SET NULL,
  entity_type text,
  entity_id uuid,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  title text,
  body text,
  read_at timestamptz,
  push_sent_at timestamptz,
  push_attempts integer NOT NULL DEFAULT 0,
  push_last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notifications_type_length CHECK (char_length(type) BETWEEN 1 AND 80),
  CONSTRAINT notifications_entity_type_length CHECK (
    entity_type IS NULL OR char_length(entity_type) BETWEEN 1 AND 80
  ),
  CONSTRAINT notifications_push_attempts_check CHECK (push_attempts >= 0)
);

-- Notification list for one recipient, newest first.
CREATE INDEX notifications_user_created_idx
  ON notifications (user_id, created_at DESC, id DESC);

-- Unread badge count.
CREATE INDEX notifications_user_unread_idx
  ON notifications (user_id)
  WHERE read_at IS NULL;

-- Push worker retries; rows with a null push_sent_at still need delivery.
CREATE INDEX notifications_push_pending_idx
  ON notifications (created_at)
  WHERE push_sent_at IS NULL;

CREATE TABLE device_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  provider text NOT NULL,
  endpoint text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT device_tokens_provider_check
    CHECK (provider IN ('apns', 'unifiedpush')),
  CONSTRAINT device_tokens_endpoint_length CHECK (
    char_length(endpoint) BETWEEN 1 AND 2048
  )
);

CREATE INDEX device_tokens_user_idx ON device_tokens (user_id);

CREATE TABLE processed_events (
  event_id uuid NOT NULL,
  consumer_group text NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, consumer_group)
);
