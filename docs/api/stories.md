# Stories API

Base path: `/api/v1`. All endpoints require a Bearer access token
(`Authorization: Bearer <access-token>`). Swagger/OpenAPI is served at
`/api/docs` under the `Stories` tag. Covers FR-52 to FR-56 and follows
`docs/database/database-design.md` section 3.11.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/stories` | Create a 24-hour story (caption and/or media) |
| GET | `/stories` | Visible active stories grouped by author |
| POST | `/stories/media` | Upload story media (multipart field `media`) |
| DELETE | `/stories/:id` | Delete an own story early |

There are no story-view tables or viewing endpoints. The approved requirements do
not include view tracking (`docs/database/database-design.md`, section 3.11).

### Create a story

`POST /stories`

Body:

```json
{
  "caption": "Optional text, up to 300 characters",
  "mediaUrl": "/media/stories/optional-uploaded-image.png",
  "visibility": "public"
}
```

- At least one of `caption` (after trimming) or `mediaUrl` is required.
- `caption` is optional, max 300 characters; a blank caption with no media is rejected.
- `visibility` defaults to `public`; allowed values are `public` and `connections`.
- `mediaUrl` must be null/empty or a managed path returned by `POST /stories/media`
  (`/media/stories/<uuid>.(jpg|png|webp)`). External URLs, other media folders, and
  path traversal are rejected.
- `expiresAt` is never accepted from the client. Unknown fields are rejected with
  `400 VALIDATION_ERROR`. The database sets `expires_at = created_at + 24 hours`
  (`stories_expires_check`).
- Returns `201` with `StoryDto`.
- Writes a `story.created` outbox event on the `content.events` topic with ids only.

### Story response (`StoryDto`)

```json
{
  "id": "uuid",
  "author": {
    "id": "uuid",
    "username": "mekdes_alemu",
    "displayName": "Mekdes Alemu",
    "avatarUrl": "/media/avatars/x.png"
  },
  "caption": "Coffee ceremony today.",
  "mediaUrl": "/media/stories/x.png",
  "visibility": "public",
  "createdAt": "2026-12-18T10:00:00.000Z",
  "expiresAt": "2026-12-19T10:00:00.000Z"
}
```

`caption` and `mediaUrl` are nullable. `expiresAt` is always exactly 24 hours after
`createdAt`.

### List stories

`GET /stories`

Returns active, unexpired stories the signed-in user may see, grouped by author:

```json
{
  "groups": [
    {
      "author": {
        "id": "uuid",
        "username": "mekdes_alemu",
        "displayName": "Mekdes Alemu",
        "avatarUrl": "/media/avatars/x.png"
      },
      "stories": [ /* StoryDto, newest first */ ]
    }
  ]
}
```

- Each group contains one author's visible active stories, ordered newest first
  (`created_at DESC, id DESC`).
- Groups are ordered by their newest story, except the viewer's own group is moved to
  the front.
- Expired stories (`expires_at <= now()`) are hidden by the query even before cleanup
  marks them deleted. Expiry uses the PostgreSQL clock.
- Suspended authors (`users.status <> 'active'`) are excluded.
- Blocking is symmetric: a block row in either direction between the viewer and an
  author hides that author's stories from the viewer.
- No pagination parameters are defined; active stories are limited in practice by the
  24-hour lifetime. All groups are returned in one response.

### Visibility and blocking

- `public`: all registered active users, except blocked pairs.
- `connections`: the author and accepted connections only. A connection exists only
  after a Lemon Exchange request is accepted.
- The author always sees their own active stories.
- Blocked pairs never see each other's stories, even if they are connections.

### Delete a story

`DELETE /stories/:id`

- Author only. Returns `204` with no body.
- Soft-deletes the row (`deleted_at = now()`) and deletes managed story media from the
  shared media volume.
- Writes a `story.deleted` outbox event with ids only.
- A visible story deleted by another user returns `403 STORY_FORBIDDEN`.
- A hidden story (for example a connections-only story for a non-connection), a blocked
  author's story, an expired story, an already-deleted story, or an unknown id returns
  `404 STORY_NOT_FOUND`.

### Upload story media

`POST /stories/media`

- Multipart form-data with one file field named `media`.
- Accepted content types, detected from magic bytes: JPEG, PNG, WebP.
- Maximum size: 5 MB.
- Stored with a random name under `/media/stories/<uuid>.<ext>` on the shared media
  volume. Nginx serves the volume at `/media/` in Compose; the API serves it directly
  when run without Nginx.
- Returns `200` with `{ "mediaUrl": "/media/stories/<uuid>.<ext>" }`.

## Caching and events

- `GET /stories` is cached per viewer in Redis for at most 30 seconds. The TTL is also
  capped at the earliest story expiry in the response, so an expired story is never
  served from cache before cleanup runs.
- Cache keys use a global version and a per-viewer version
  (`stories:global:version`, `stories:user:<viewerId>:version`). Story create, delete,
  and expiry increment the global version and the version for the author and their
  accepted connections.
- Cache failures fall back to PostgreSQL and never fail a request.
- Outbox events on `content.events` (`producer: "stories"`, payload ids only):
  - `story.created`: `{ storyId, authorId, visibility }`
  - `story.deleted`: `{ storyId, authorId }`
  - `story.expired`: `{ storyId, authorId }`

## Error codes

- `401 UNAUTHORIZED`: missing, expired, or revoked access token.
- `400 VALIDATION_ERROR`: invalid caption, visibility, media URL, unknown fields, or
  missing file.
- `400 INVALID_MEDIA_TYPE`: file content is not JPEG, PNG, or WebP.
- `413 PAYLOAD_TOO_LARGE`: media file is larger than 5 MB.
- `403 STORY_FORBIDDEN`: a non-author tried to delete a visible story.
- `404 STORY_NOT_FOUND`: story does not exist, is deleted, is expired, or is hidden
  from the viewer.
