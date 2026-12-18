-- 004_messaging.sql
-- Private one-to-one messaging (FR-23 to FR-30).
-- Follows docs/database/database-design.md sections 3.7 to 3.9.
--
-- Scope: direct conversations and text messages only. Group conversations are
-- allowed by the schema shape for the later milestone but no group endpoint
-- exists yet.
--
-- Deletion rule implemented (see docs/database/messaging-schema.md):
--   * Only the sender can delete their own message.
--   * The row is kept as a tombstone: deleted_at is set and body/media_url are
--     cleared so deleted text is no longer stored or returned.
--   * No time window and no retention/cleanup policy are added because those
--     SRS decisions are still open.

CREATE TABLE conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL DEFAULT 'direct',
  title text,
  avatar_url text,
  created_by uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  direct_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT conversations_type_check CHECK (type IN ('direct', 'group')),
  CONSTRAINT conversations_direct_key_check CHECK (
    (type = 'direct' AND direct_key IS NOT NULL)
    OR (type = 'group' AND direct_key IS NULL)
  ),
  CONSTRAINT conversations_direct_fields_check CHECK (
    type = 'group' OR (title IS NULL AND avatar_url IS NULL)
  ),
  CONSTRAINT conversations_direct_key_unique UNIQUE (direct_key)
);

CREATE INDEX conversations_updated_idx ON conversations (updated_at DESC);

CREATE TABLE conversation_members (
  conversation_id uuid NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member',
  joined_at timestamptz NOT NULL DEFAULT now(),
  left_at timestamptz,
  last_read_at timestamptz,
  PRIMARY KEY (conversation_id, user_id),
  CONSTRAINT conversation_members_role_check
    CHECK (role IN ('owner', 'admin', 'member'))
);

CREATE INDEX conversation_members_user_idx
  ON conversation_members (user_id, left_at);

CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  type text NOT NULL DEFAULT 'text',
  body text,
  media_url text,
  reply_to_id uuid REFERENCES messages (id) ON DELETE SET NULL,
  client_event_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  edited_at timestamptz,
  deleted_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  CONSTRAINT messages_type_check CHECK (type IN ('text', 'image', 'system')),
  CONSTRAINT messages_body_length
    CHECK (body IS NULL OR char_length(body) BETWEEN 1 AND 4000),
  CONSTRAINT messages_text_body_required
    CHECK (type <> 'text' OR body IS NOT NULL OR deleted_at IS NOT NULL),
  CONSTRAINT messages_client_event_length
    CHECK (client_event_id IS NULL OR char_length(client_event_id) BETWEEN 1 AND 128),
  CONSTRAINT messages_deleted_body_cleared
    CHECK (deleted_at IS NULL OR (body IS NULL AND media_url IS NULL)),
  CONSTRAINT messages_read_requires_delivery
    CHECK (read_at IS NULL OR delivered_at IS NOT NULL)
);

-- Cursor pagination for history (newest first).
CREATE INDEX messages_conversation_created_idx
  ON messages (conversation_id, created_at DESC, id DESC);

-- Idempotent retries for the same sender and client event id.
CREATE UNIQUE INDEX messages_client_event_unique
  ON messages (conversation_id, sender_id, client_event_id)
  WHERE client_event_id IS NOT NULL;

CREATE INDEX messages_sender_created_idx
  ON messages (sender_id, created_at DESC);
