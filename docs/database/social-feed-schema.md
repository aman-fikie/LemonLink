# Social Feed Schema

Migration `backend/migrations/007_posts.sql` creates the `posts` table. It follows
`docs/database/database-design.md` section 3.10 and covers FR-46 to FR-51.

## `posts`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | `DEFAULT gen_random_uuid()` |
| `author_id` | uuid FK → `users(id)` ON DELETE CASCADE | Post owner |
| `body` | text NOT NULL DEFAULT `''` | Trimmed text, max 5000 characters. Empty allowed when media is present |
| `media_url` | text nullable | Managed path under `/media/posts/<uuid>.<jpg\|png\|webp>` |
| `visibility` | text NOT NULL DEFAULT `'public'` | `public` or `connections` |
| `created_at` | timestamptz NOT NULL | `DEFAULT now()` |
| `updated_at` | timestamptz NOT NULL | Updated on edits and soft delete |
| `deleted_at` | timestamptz nullable | Soft delete; all reads filter `deleted_at IS NULL` |

### Constraints

- `posts_body_length`: `char_length(body) <= 5000`.
- `posts_visibility_check`: `visibility IN ('public', 'connections')`.
- `posts_body_or_media_check`: `body <> '' OR media_url IS NOT NULL`.

The service also trims input, validates managed media URLs, and enforces both checks
before writing so clients receive `400 VALIDATION_ERROR`.

### Indexes

- `posts_author_created_idx` on `(author_id, created_at DESC) WHERE deleted_at IS NULL` —
  profile post lists and author lookups.
- `posts_created_idx` on `(created_at DESC) WHERE deleted_at IS NULL` — global visible feed.

Connections-only visibility, blocking, and active-author checks are enforced in the
repository SQL on every read, using `users`, `blocks`, and `connections`. Feed pagination
uses keyset comparison on `(created_at, id)` so pages stay stable while new posts arrive.

## Related tables read by the feed

- `users` / `profiles`: author username, display name, avatar, and active status.
- `blocks`: symmetric block filtering (`blocker_id`/`blocked_id` in both directions). The
  block-management endpoints arrive in the moderation milestone; the table exists now.
- `connections`: accepted pairs stored once as `(user_low_id, user_high_id)` with
  `user_low_id < user_high_id`.
- `outbox_events`: transactional outbox rows for `post.created`, `post.updated`, and
  `post.deleted`.

## Scope notes

- No likes, comments, or post-view tables are added. The approved requirements do not
  include them (`docs/database/database-design.md`).
- Stories are a separate milestone/table and are not part of migration 007.
- Soft-deleted post rows stay for moderation/report references. Managed media files are
  removed when a post is deleted or its media is replaced.
