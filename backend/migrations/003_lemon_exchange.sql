-- 003_lemon_exchange.sql
-- Lemon Exchange (FR-17 to FR-22) and the connection graph.
-- Follows docs/database/database-design.md sections 3.4, 3.5, and 3.17.
--
-- Rules enforced by the schema:
--   * A user cannot send a lemon to themselves.
--   * Only one pending exchange can exist per user pair in either direction.
--   * A connection row can exist only once per pair, stored in a normalized
--     order (user_low_id < user_high_id).
--   * Terminal exchanges always have responded_at set.
--   * outbox_events holds notification events written in the same transaction
--     as the exchange/connection change. Publishing to Kafka and creating
--     notification rows belongs to the dedicated notifications milestone.

CREATE TABLE lemon_exchanges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending',
  message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,
  CONSTRAINT lemon_exchanges_not_self CHECK (sender_id <> recipient_id),
  CONSTRAINT lemon_exchanges_status_check
    CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  CONSTRAINT lemon_exchanges_message_length
    CHECK (message IS NULL OR char_length(message) BETWEEN 1 AND 300),
  CONSTRAINT lemon_exchanges_responded_status
    CHECK (
      (status = 'pending' AND responded_at IS NULL)
      OR (status <> 'pending' AND responded_at IS NOT NULL)
    )
);

-- One pending request per pair, in either direction.
CREATE UNIQUE INDEX lemon_exchanges_one_pending_pair
  ON lemon_exchanges (LEAST(sender_id, recipient_id), GREATEST(sender_id, recipient_id))
  WHERE status = 'pending';

CREATE INDEX lemon_exchanges_recipient_idx
  ON lemon_exchanges (recipient_id, status, created_at DESC);

CREATE INDEX lemon_exchanges_sender_idx
  ON lemon_exchanges (sender_id, status, created_at DESC);

-- Accepted connections. Rows are created only by accepting a Lemon Exchange.
CREATE TABLE connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_low_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  user_high_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT connections_user_order CHECK (user_low_id < user_high_id),
  CONSTRAINT connections_pair_unique UNIQUE (user_low_id, user_high_id)
);

CREATE INDEX connections_user_high_idx ON connections (user_high_id);

-- Transactional outbox for Kafka events (docs/architecture/realtime-communication.md).
CREATE TABLE outbox_events (
  id uuid PRIMARY KEY,
  topic text NOT NULL,
  event_key text NOT NULL,
  envelope jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  CONSTRAINT outbox_events_attempts_check CHECK (attempts >= 0)
);

CREATE INDEX outbox_events_unpublished_idx
  ON outbox_events (created_at)
  WHERE published_at IS NULL;
