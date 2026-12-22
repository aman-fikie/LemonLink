-- 013_message_metadata.sql
-- Add structured metadata to messages for system events such as call history.

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS metadata jsonb;