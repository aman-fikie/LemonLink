-- 008_stories.sql
-- 24-hour stories (FR-52 to FR-56).
-- Follows docs/database/database-design.md section 3.11.

CREATE TABLE stories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  caption text,
  media_url text,
  visibility text NOT NULL DEFAULT 'public',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  deleted_at timestamptz,
  CONSTRAINT stories_caption_length CHECK (
    caption IS NULL OR char_length(caption) <= 300
  ),
  CONSTRAINT stories_visibility_check CHECK (
    visibility IN ('public', 'connections')
  ),
  CONSTRAINT stories_caption_or_media_check CHECK (
    (caption IS NOT NULL AND caption <> '') OR media_url IS NOT NULL
  ),
  CONSTRAINT stories_expires_check CHECK (
    expires_at = created_at + interval '24 hours'
  )
);

CREATE INDEX stories_cleanup_idx
  ON stories (expires_at)
  WHERE deleted_at IS NULL;

CREATE INDEX stories_author_created_idx
  ON stories (author_id, created_at DESC)
  WHERE deleted_at IS NULL;
