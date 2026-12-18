# Stories Schema

Migration `backend/migrations/008_stories.sql` creates the `stories` table. It follows
`docs/database/database-design.md` section 3.11 and covers FR-52 to FR-56.

## `stories`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | `DEFAULT gen_random_uuid()` |
| `author_id` | uuid NOT NULL FK → `users(id)` ON DELETE CASCADE | Story owner |
| `caption` | text nullable | Trimmed text, max 300 characters. May be null when media is present |
| `media_url` | text nullable | Managed path under `/media/stories/<uuid>.<jpg\|png\|webp>` |
| `visibility` | text NOT NULL DEFAULT `'public'` | `public` or `connections` |
| `created_at` | timestamptz NOT NULL | `DEFAULT now()` |
| `expires_at` | timestamptz NOT NULL | `DEFAULT (now() + interval '24 hours')`; never set from client input |
| `deleted_at` | timestamptz nullable | Soft delete used for early deletion and expiry cleanup |

### Constraints

- `stories_caption_length`: `caption IS NULL OR char_length(caption) <= 300`.
- `stories_visibility_check`: `visibility IN ('public', 'connections')`.
- `stories_caption_or_media_check`: `(caption IS NOT NULL AND caption <> '') OR media_url IS NOT NULL`.
- `stories_expires_check`: `expires_at = created_at + interval '24 hours'`. This
  guarantees the 24-hour lifetime at the database level; clients cannot choose an
  expiry time.

The service also trims input, validates managed media URLs, and rejects empty stories
before writing so clients receive `400 VALIDATION_ERROR`.

### Indexes

- `stories_cleanup_idx` on `(expires_at) WHERE deleted_at IS NULL` — finds expired
  rows for the cleanup job.
- `stories_author_created_idx` on `(author_id, created_at DESC) WHERE deleted_at IS NULL` —
  active stories by author, including connection story reads.

## Queries and read rules

Every read applies all of these conditions in SQL:

1. `deleted_at IS NULL` and `expires_at > now()` (database clock; expired rows are
   hidden before cleanup runs).
2. Author is active (`users.status = 'active'`), joined with `profiles` for username,
   display name, and avatar.
3. No block row exists between viewer and author in either direction (`blocks`:
   `blocker_id`/`blocked_id` checked both ways).
4. Viewer is the author, or `visibility = 'public'`, or `visibility = 'connections'`
   and an accepted `connections` pair exists:
   `user_low_id = LEAST(author_id, viewer_id)` and
   `user_high_id = GREATEST(author_id, viewer_id)`.

The list query orders by `created_at DESC, id DESC` and groups by author in the
service; the viewer's own group is moved first.

Cleanup selects expired rows with:

```sql
SELECT ... FROM stories
WHERE deleted_at IS NULL AND expires_at <= now()
ORDER BY expires_at ASC, id ASC
LIMIT $1;
```

Each row is then locked in its own transaction with
`SELECT ... WHERE id = $1 AND deleted_at IS NULL AND expires_at <= now() FOR UPDATE SKIP LOCKED LIMIT 1`.
`SKIP LOCKED` plus the shared Redis lock in `StoriesCleanupService` prevents two
backend instances from expiring the same story twice.

## Related tables

- `users` / `profiles`: author identity and active status.
- `blocks`: symmetric block filtering.
- `connections`: accepted pairs; connection acceptance is what makes a
  `connections`-only story visible.
- `outbox_events`: transactional outbox rows for `story.created`, `story.deleted`, and
  `story.expired` on the `content.events` topic.

## Scope notes

- No `story_views` table or view-count fields are added. Story view tracking is not in
  the approved requirements (`docs/database/database-design.md`).
- Expired and early-deleted stories stay as soft-deleted rows (`deleted_at` set) so
  moderation and references remain valid; managed media files are deleted from disk.
- Stories are soft-deleted rather than hard-deleted, so a physical purge job is not
  part of this migration.
