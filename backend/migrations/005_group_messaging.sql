-- 005_group_messaging.sql
-- Group messaging (FR-31 to FR-38).
-- Follows docs/database/database-design.md sections 3.7 to 3.9 and 007/.
--
-- The messaging migration (004) already created the shared tables with the
-- `group` conversation type, `owner/admin/member` roles, and `left_at`.
-- This migration adds the group-specific integrity rules that the service
-- relies on:
--   * a group conversation must have a non-empty title (1 to 100 characters);
--   * a partial index for listing groups ordered by last activity.
--
-- Deletion, blocking, and ownership rules stay in the service exactly as
-- documented in docs/database/group-messaging-schema.md. No new tables are
-- needed because direct and group conversations share conversations,
-- conversation_members, and messages (decision D-24).

ALTER TABLE conversations
  ADD CONSTRAINT conversations_group_title_check CHECK (
    type <> 'group'
    OR (
      title IS NOT NULL
      AND char_length(btrim(title)) BETWEEN 1 AND 100
    )
  );

CREATE INDEX conversations_group_updated_idx
  ON conversations (updated_at DESC, id DESC)
  WHERE type = 'group';
