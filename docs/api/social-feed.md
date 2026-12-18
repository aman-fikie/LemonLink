# Social Feed API

Base path: `/api/v1`. All endpoints require a Bearer access token
(`Authorization: Bearer <access-token>`). Swagger/OpenAPI is served at
`/api/docs` under the `Social Feed` tag.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/posts` | Create a post |
| GET | `/posts?limit=&cursor=` | Visible feed for the signed-in user |
| GET | `/feed?limit=&cursor=` | Connections feed (own posts + accepted connections) |
| GET | `/users/:id/posts?limit=&cursor=` | Posts by one author visible to the viewer |
| GET | `/posts/:id` | Get one visible post |
| PATCH | `/posts/:id` | Edit body, media, or visibility (author only) |
| DELETE | `/posts/:id` | Soft-delete a post (author only) |
| POST | `/posts/media` | Upload post media (multipart field `media`) |

### Create a post

`POST /posts`

Body:

```json
{
  "body": "Optional text, up to 5000 characters",
  "mediaUrl": "/media/posts/optional-uploaded-image.png",
  "visibility": "public"
}
```

- At least one of `body` (after trimming) or `mediaUrl` is required.
- `visibility` defaults to `public`; allowed values are `public` and `connections`.
- `mediaUrl` must be null/empty or a managed path returned by `POST /posts/media`
  (`/media/posts/<name>.(jpg|png|webp)`). External URLs and path traversal are rejected.
- Returns `201` with `PostDto`.
- Writes a `post.created` outbox event on the `content.events` topic with ids only.

### Post response (`PostDto`)

```json
{
  "id": "uuid",
  "author": {
    "id": "uuid",
    "username": "mekdes_alemu",
    "displayName": "Mekdes Alemu",
    "avatarUrl": "/media/avatars/x.png"
  },
  "body": "Text",
  "mediaUrl": "/media/posts/x.png",
  "visibility": "public",
  "createdAt": "2026-12-18T10:00:00.000Z",
  "updatedAt": "2026-12-18T10:00:00.000Z"
}
```

Deleted posts are not returned. Soft-deleted rows stay in PostgreSQL for moderation.

### Feed reads

All list endpoints return:

```json
{
  "items": [ /* PostDto */ ],
  "nextCursor": "opaque-cursor-or-null"
}
```

- Newest first: `ORDER BY created_at DESC, id DESC`.
- Cursor pagination: pass `nextCursor` back as `?cursor=`. An invalid cursor returns
  `400 VALIDATION_ERROR`.
- `limit` defaults to `20`; values are clamped to `1..50`. Non-numeric or non-positive
  values fall back to `20`.
- `GET /posts` returns public posts from any active author plus connections-only posts
  from the viewer's accepted connections. The viewer's own posts are included.
- `GET /feed` returns the viewer's own posts plus posts from accepted connections. Public
  posts from non-connections are not mixed into this feed. Responses are cached per viewer
  in Redis for 45 seconds.
- `GET /users/:id/posts` returns posts by the profile author that the viewer may see:
  public posts, own posts, and connections-only posts when connected. It returns
  `404 USER_NOT_FOUND` when the author is missing, suspended, or blocked in either
  direction.
- `GET /posts/:id` returns `404 POST_NOT_FOUND` when the post is deleted, the author is not
  active, or the post is not visible to the viewer (including blocked pairs).

### Visibility and blocking

- `public`: all registered active users, except blocked pairs.
- `connections`: author and accepted connections only.
- Blocking is symmetric for reads: a block in either direction hides posts, profile lists,
  and feed entries. Blocked users receive `404` instead of `403` so hidden posts do not
  leak their existence.
- Connections-only posts are hidden from non-connections in single-post reads, feeds, and
  profile lists.

### Edit a post

`PATCH /posts/:id`

- Author only. A visible post edited by another user returns `403 POST_FORBIDDEN`; a post
  hidden from the caller returns `404 POST_NOT_FOUND`.
- Accepts any of `body`, `mediaUrl` (nullable to clear media), `visibility`.
- At least one field is required. Empty body with no media is rejected.
- Replacing or clearing managed post media deletes the old file from the media volume.
- Writes a `post.updated` outbox event.

### Delete a post

`DELETE /posts/:id`

- Author only. Returns `204` with no body.
- Soft-deletes the row (`deleted_at`) and deletes managed post media from disk.
- Writes a `post.deleted` outbox event.
- Deleting again or deleting a hidden post returns `404 POST_NOT_FOUND`.

### Upload post media

`POST /posts/media`

- Multipart form-data with one file field named `media`.
- Accepted content types, detected from magic bytes: JPEG, PNG, WebP.
- Maximum size: 5 MB.
- Stored with a random name under `/media/posts/<uuid>.<ext>` on the shared media volume.
  Nginx serves the volume at `/media/` in Compose; the API serves it directly when run
  without Nginx.
- Returns `200` with `{ "mediaUrl": "/media/posts/<uuid>.<ext>" }`.

## Caching and events

- Connections feed pages are cached in Redis per viewer with a 45-second TTL. Keys are
  versioned (`feed:user:<viewerId>:version`). Post create, update, and delete increment the
  version for the author and their accepted connections. Connection accept/remove also
  invalidates both users.
- Cache failures fall back to PostgreSQL and never fail a request.
- Outbox events: `post.created`, `post.updated`, `post.deleted` on `content.events`. Event
  payloads carry ids and visibility only, never post bodies or media data.

## Error codes

- `401 UNAUTHORIZED`: missing, expired, or revoked access token.
- `400 VALIDATION_ERROR`: invalid body, cursor, visibility, media URL, or missing file.
- `400 INVALID_MEDIA_TYPE`: file content is not JPEG, PNG, or WebP.
- `413 PAYLOAD_TOO_LARGE`: media file is larger than 5 MB.
- `403 POST_FORBIDDEN`: a non-author tried to edit or delete a visible post.
- `404 POST_NOT_FOUND`: post does not exist, is deleted, or is hidden from the viewer.
- `404 USER_NOT_FOUND`: profile author does not exist, is suspended, or is blocked.
