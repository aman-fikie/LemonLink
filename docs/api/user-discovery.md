# User Discovery API

Base URL: `/api/v1`. All endpoints require a Bearer access token.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/discovery/search` | Search users by username and/or display name |
| GET | `/discovery/qr/me` | Get the current user's QR-code payload |

## Search

Query parameters:

- `q`: search both username and display name.
- `username`: search by username only.
- `displayName`: search by display name only.
- `limit`: 1 to 50, default 20.

At least one of `q`, `username`, or `displayName` is required. Empty queries return `400 VALIDATION_ERROR`.

Response: an array of basic public profiles (`id`, `username`, `displayName`, `bio`, `avatarUrl`, `coverUrl`).

The current user, suspended or deleted users, and blocked users in either direction are excluded. Private account fields are never returned.

## QR code

`GET /discovery/qr/me` returns:

- `payload`: `lemonlink://profile/<username>` (safe profile URL only)
- `username`
- `profileUrl`: `/profiles/<username>`

The payload contains no email, phone, token, or other private data. Flutter renders the QR image from this payload and scans it with the camera. Scanning does not bypass privacy or blocking: the scanned username is opened through `GET /profiles/:username`, which enforces the same rules.

## Error codes

- `401 UNAUTHORIZED` / session errors.
- `400 VALIDATION_ERROR`: missing search query or invalid limit.
- `404 PROFILE_NOT_FOUND`: current profile missing.
