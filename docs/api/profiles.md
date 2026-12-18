# Profile API

Base URL: `/api/v1`. All endpoints require a Bearer access token.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/profiles/me` | Get the signed-in user's own profile |
| POST | `/profiles/me` | Create the signed-in user's profile if it is missing |
| PATCH | `/profiles/me` | Update display name, bio, and locale |
| POST | `/profiles/me/avatar` | Upload a profile photo (multipart, field `avatar`) |
| GET | `/profiles/:username` | Get a basic public profile |

## Own profile response (`OwnProfileDto`)

Fields: `id`, `username`, `displayName`, `bio`, `avatarUrl`, `coverUrl`, `locale`, `createdAt`, `updatedAt`.

## Public profile response (`PublicProfileDto`)

Fields: `id`, `username`, `displayName`, `bio`, `avatarUrl`, `coverUrl`.

Profile APIs never return email, phone, date of birth, password data, role, status, or tokens. `PATCH /auth/me` still updates account/profile data for backward compatibility; profile endpoints are canonical for profile data.

## Avatar upload

- Multipart form field: `avatar`.
- Accepted types: JPEG, PNG, WebP, checked by file content (magic bytes).
- Maximum size: 2 MB.
- The file gets a random name under `/media/avatars/<uuid>.<ext>`.
- Uploading a new photo replaces and deletes the previous managed avatar.

## Error codes

- `401 UNAUTHORIZED` / session errors: missing or invalid access token.
- `404 PROFILE_NOT_FOUND`: own profile missing, or public profile missing, inactive, deleted, suspended, or blocked in either direction.
- `409 PROFILE_EXISTS`: profile already exists on `POST /profiles/me`.
- `400 VALIDATION_ERROR`: invalid body or missing avatar file.
- `400 INVALID_MEDIA_TYPE`: file content is not JPEG/PNG/WebP.
- `413 PAYLOAD_TOO_LARGE`: avatar larger than 2 MB.

## Privacy and blocking

- Only the owner can modify a profile.
- Blocked users cannot view the blocker's profile in either direction; the API returns `404 PROFILE_NOT_FOUND`.
- `coverUrl` is currently always null because cover image upload is not implemented.
