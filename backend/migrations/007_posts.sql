-- 007_posts.sql
-- Social feed posts (FR-46 to FR-51).
-- Follows docs/database/database-design.md section 3.10.

CREATE TABLE posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  body text NOT NULL DEFAULT '',
  media_url text,
  visibility text NOT NULL DEFAULT 'public',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT posts_body_length CHECK (char_length(body) <= 5000),
  CONSTRAINT posts_visibility_check CHECK (visibility IN ('public', 'connections')),
  CONSTRAINT posts_body_or_media_check CHECK (body <> '' OR media_url IS NOT NULL)
);

CREATE INDEX posts_author_created_idx
  ON posts (author_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX posts_created_idx
  ON posts (created_at DESC)
  WHERE deleted_at IS NULL;