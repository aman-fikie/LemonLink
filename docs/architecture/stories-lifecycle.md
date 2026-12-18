# Stories Lifecycle Architecture

Status: implemented (FR-52 to FR-56). Covers story creation, visibility, blocking,
24-hour expiry, reliable multi-instance cleanup, Redis caching, Kafka outbox events,
media handling, and the Flutter stories UI.

## Backend

- Feature module: `backend/src/stories/` (`StoriesModule`, `StoriesController`,
  `StoriesService`, `StoriesRepository`, `StoryCacheService`, `StoriesCleanupService`,
  DTOs and types). Registered in `AppModule`.
- Schema: `backend/migrations/008_stories.sql` (`stories` table, constraints, partial
  indexes). See `docs/database/stories-schema.md`.
- Mutations run in PostgreSQL transactions. `OutboxService.record` writes
  `story.created`, `story.deleted`, and `story.expired` rows to `outbox_events`
  (`content.events` topic) in the same transaction. Payloads contain ids only, never
  captions or media. The Kafka publisher and notifications consumers remain part of the
  notifications milestone.
- Author data is read by joining `users` and `profiles` on each query; no author data
  is stored in Kafka events.

### Visibility and blocking

Every read and delete applies the same rules:

1. Story is not soft-deleted and `expires_at > now()` using the database clock.
2. Author `users.status = 'active'`.
3. No block row exists between viewer and author in either direction.
4. Viewer is the author, or the story is `public`, or the story is `connections` and an
   accepted `connections` row exists for the pair.

- Hidden or expired stories return `404 STORY_NOT_FOUND` on delete attempts, so blocked
  users cannot confirm that a story exists. A visible story deleted by another user
  returns `403 STORY_FORBIDDEN`.
- `GET /stories` returns groups ordered by newest story, with the viewer's own group
  first. Every author group lists that author's visible active stories newest first.

### 24-hour expiry timeline

1. **Create**: `stories.expires_at` defaults to `now() + interval '24 hours'`. The
   table check `stories_expires_check` guarantees `expires_at = created_at + 24 hours`.
   Client-supplied expiry fields are rejected by DTO validation.
2. **Active (0–24 h)**: Reads include the story while `expires_at > now()`.
3. **Expired (after 24 h), before cleanup**: Read queries filter `expires_at > now()`,
   so the story disappears from feeds and delete endpoints immediately at the 24-hour
   mark, even if cleanup has not run yet.
4. **Cleanup**: A background job marks the row deleted and removes managed media.
5. **Deleted**: Soft-deleted rows are never returned. `DELETE /stories/:id` performs
   the same soft delete early (author only).

### Cleanup reliability across multiple instances

`StoriesCleanupService` runs on a timer in every backend instance. The interval comes
from `STORY_CLEANUP_INTERVAL_MS` (default 120,000 ms; values below 1,000 ms are
ignored). The timer is `unref()`'d and cleared on module destroy.

Two layers prevent duplicate or lost work:

1. **Shared Redis lock**: Each cycle tries
   `SET stories:cleanup:lock <token> PX 60000 NX`. Only the instance that gets the lock
   runs a cleanup cycle. The lock is released with a compare-and-delete Lua script so
   an instance only removes its own token. If another instance holds the lock or Redis
   is unavailable, the cycle returns `null` and the next tick retries.
2. **Per-row database locks**: `cleanupExpiredStories` selects expired rows in batches
   of 100 (up to 20 batches per cycle). Each story is processed in its own transaction:
   - `SELECT ... FOR UPDATE SKIP LOCKED` locks the row. If another transaction holds
     it, the row is skipped and not double-processed.
   - Managed story media is deleted from the shared volume. `deleteStoryMedia` returns
     `false` only when the file cannot be removed; missing files and unmanaged URLs
     count as success. If deletion fails, the row stays eligible and the next cycle
     retries it.
   - The row is marked `deleted_at = now()` and a `story.expired` outbox row is
     written in the same transaction.
   - If the transaction fails, it rolls back and the row remains eligible for retry.

After a cycle that expired at least one story, Redis cache versions are invalidated for
the affected authors and their accepted connections. Cache invalidation is best-effort;
the cache TTL bounds stale data.

### Redis cache

- `StoryCacheService` caches `GET /stories` per viewer for at most 30 seconds. The TTL
  is also capped at the earliest `expiresAt` in the response, so an expired story is
  never served from cache even before cleanup runs.
- Keys are versioned globally and per viewer:
  - `stories:global:version`
  - `stories:user:<viewerId>:version`
  - `stories:user:<viewerId>:g<global>:v<user>:feed`
- Create, delete, and expiry invalidate the author and their accepted connections.
- Cache read or write errors fall back to PostgreSQL and never fail a request.

Related connection and block changes are expected to invalidate story cache versions
for affected users in those modules when they change; the short TTL plus global version
bounds any missed invalidation.

### Media

- `MediaService.saveStoryMedia` detects JPEG/PNG/WebP from magic bytes, enforces the
  5 MB limit, and writes random filenames to `<MEDIA_DIR>/stories/`.
- The API validates that `mediaUrl` on create is a managed `/media/stories/...` path.
- Early deletion and expiry cleanup remove the managed file. Nginx serves `/media/`
  from the shared `media_uploads` volume in Compose.

### Outbox events

| Event | Topic | Payload |
| --- | --- | --- |
| `story.created` | `content.events` | `{ storyId, authorId, visibility }` |
| `story.deleted` | `content.events` | `{ storyId, authorId }` |
| `story.expired` | `content.events` | `{ storyId, authorId }` |

`producer` is `"stories"`. Events carry ids only, never captions or media.

### Viewing records

No viewing records or view counts are stored. The approved database design explicitly
excludes story-view tables (`docs/database/database-design.md`).

## Flutter

- `mobile/lib/features/stories/`:
  - `stories_strip.dart` — horizontal stories row at the top of the Home feed, with an
    "Your story" add button and one ring per visible author group.
  - `create_story_screen.dart` — caption (max 300), optional photo upload, Public or
    Connections-only visibility selection, 24-hour notice, and publish action.
  - `story_viewer_screen.dart` — full-screen viewer with author header, progress bars
    for the author's stories, previous/next navigation, visibility label, caption, and
    owner delete with confirmation.
  - `application/stories_models.dart`, `stories_api.dart`, `stories_controller.dart` —
    models, REST client, and Riverpod state.
- Routes in `lib/core/router/app_router.dart`: `/stories/create` and
  `/stories/:userId`; both require a session and redirect to `/login` when signed out.
- All strings are in `app_en.arb` and `app_am.arb`; themes use LEMONLINK dark/light
  colors and shared widgets.

## Tests

- Backend: `backend/src/stories/stories.http.spec.ts` covers authentication,
  validation, client expiry rejection, 24-hour expiry calculation, media upload and
  deletion, public vs connections-only visibility, grouping and ordering, blocking in
  both directions, suspended authors, expiry at 24 hours before cleanup, cleanup
  idempotency and media removal, shared Redis lock multi-instance behavior, cache
  invalidation, and delete permissions.
- Flutter: `mobile/test/stories_test.dart` covers the stories row, story creation and
  visibility selection, photo upload, viewer navigation, owner delete, hidden delete
  action for other users, and signed-out route protection.
