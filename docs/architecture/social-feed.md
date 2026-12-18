# Social Feed Architecture

Status: implemented (FR-46 to FR-51). Covers posts, media upload, feed reads,
visibility, blocking, Redis caching, Kafka outbox events, and the Flutter feed UI.

## Backend

- Feature module: `backend/src/posts/` (`PostsModule`, `PostsController`,
  `PostsService`, `PostsRepository`, `FeedCacheService`, DTOs and types).
- Each response reads author data by joining `users` and `profiles`; no author profile
  data is stored in Kafka events or cache entries beyond the returned post card.
- Mutations run in PostgreSQL transactions. `OutboxService.record` writes `post.created`,
  `post.updated`, and `post.deleted` rows to `outbox_events` (`content.events` topic) in
  the same transaction. Payloads contain ids and visibility only, never post bodies or
  media. The Kafka publisher consumer remains part of the notifications milestone.
- Schema: `backend/migrations/007_posts.sql` (`posts` table, constraints, partial indexes).

### Visibility and blocking SQL

Every single-post read, list query, edit, and delete applies the same rules:

1. Post is not soft-deleted and the author's `users.status = 'active'`.
2. No block row exists between viewer and author in either direction.
3. The viewer is the author, or the post is `public`, or the post is `connections` and an
   accepted `connections` row exists for the pair.

- `GET /posts` lists all visible posts (public from any active author plus
  connections-only from connections) newest first with keyset pagination.
- `GET /feed` lists the viewer's own posts plus posts from accepted connections (the
  connections feed defined in `docs/architecture/backend-modules.md`).
- `GET /users/:id/posts` returns one author's posts that the viewer may see. Missing,
  suspended, or blocked authors return `404 USER_NOT_FOUND`.
- Hidden posts return `404 POST_NOT_FOUND` on single reads and hidden edits, so blocked
  users cannot confirm that a post exists. A visible post edited/deleted by another user
  returns `403 POST_FORBIDDEN`.

### Redis cache

- `FeedCacheService` caches `GET /feed` pages per viewer for 45 seconds (the design range
  is 30–60 seconds).
- Keys are versioned per viewer:
  - version counter: `feed:user:<viewerId>:version`
  - cached page: `feed:user:<viewerId>:v<version>:<cursor|first>:<limit>`
- Cache-aside: read cache; on miss load from PostgreSQL and write the page. A cache read
  or write error falls back to PostgreSQL.
- Invalidation after commit increments the version for the author and all accepted
  connections when a post is created, updated, or deleted. Accepted connection creation
  (`LemonExchangeService.accept`) and connection removal (`ConnectionsService`) also
  increment both users' versions. Block management endpoints are not implemented yet;
  when they are added, they must invalidate both users' keys as well.
- `GET /posts` and profile post lists are not cached; they always query PostgreSQL. This
  avoids serving stale public posts to viewers who cannot be enumerated for invalidation.

### Media

- `MediaService.savePostMedia` detects JPEG/PNG/WebP from magic bytes, enforces the 5 MB
  limit, and writes random filenames to `<MEDIA_DIR>/posts/`.
- The API validates that `mediaUrl` on create/update is a managed `/media/posts/...` path.
- Replacing media or deleting a post removes the old managed file. Avatar handling is
  unchanged.
- Compose mounts the shared `media_uploads` volume into backend instances and Nginx.
  Nginx serves `/media/`; without Nginx the Nest app serves the same folder.

## Flutter

- `mobile/lib/features/feed/`:
  - `feed_screen.dart` — feed list, loading/error/empty states, pull to refresh, infinite
    pagination, owner edit/delete actions, visibility labels, media thumbnails.
  - `create_post_screen.dart` — text, image picker/upload, Public/Connections-only
    selector, error feedback.
  - `post_details_screen.dart` — full post view, media, visibility, owner delete.
  - `edit_post_screen.dart` — edit body, visibility, and replace media.
  - `application/feed_controller.dart` — Riverpod state for feed pages, create/delete,
    and `postDetailsProvider` for one post.
  - `application/feed_api.dart` / `feed_models.dart` — HTTP client and models.
- Routes in `mobile/lib/core/router/app_router.dart`: `/posts/create`, `/posts/:id`,
  `/posts/:id/edit` (all protected; `/posts/...` redirects to `/login` when signed out).
- UI uses shared widgets and theme/semantic colors, LEMONLINK branding, dark/light
  themes, and English/Amharic ARB strings (including feed loading, details, edit, delete
  confirmation, media help, and error messages).

## Tests

- Backend: `backend/src/posts/posts.http.spec.ts` covers authentication on all endpoints,
  creation and validation, managed media upload/replace/delete, size/type rejection,
  visibility, blocking in both directions, suspended authors, edit/delete permissions,
  pagination, outbox events, and Redis cache hit/invalidation. Run with `npm test`.
- Flutter: `mobile/test/feed_test.dart` covers feed rendering, creating a
  connections-only post, post details and delete, editing body/visibility, and auth
  redirect for post routes. Run with `flutter test`.

## Open items

- Block/unblock endpoints and their cache invalidation belong to the moderation milestone.
- Likes, comments, and post-view tracking are not in the approved requirements.
- Stories (24-hour expiry) are a separate milestone.
- A Kafka outbox publisher/consumer is not implemented yet; outbox rows wait for the
  notifications milestone.
- Public feed placement: `GET /feed` follows the Phase 2 connections-feed design, while
  `GET /posts` keeps the visible (public + connections) feed used by the current home
  screen.
