# Lemon Exchange and Connections API

Base URL: `/api/v1`. All endpoints require a Bearer access token (`Authorization: Bearer <token>`)
and return `401` for a missing, expired, or revoked session.

OpenAPI: the same endpoints and DTOs appear in Swagger at `/api/docs` under the
`Lemon Exchange` and `Connections` tags.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/lemon-exchanges` | Send a digital lemon to another user |
| GET | `/lemon-exchanges` | List incoming, outgoing, or all exchanges of the signed-in user |
| GET | `/lemon-exchanges/:id` | Get one exchange and its status |
| POST | `/lemon-exchanges/:id/accept` | Recipient accepts; creates the connection |
| POST | `/lemon-exchanges/:id/decline` | Recipient declines; no connection is created |
| POST | `/lemon-exchanges/:id/cancel` | Sender cancels a pending request |
| GET | `/connections` | List established connections |
| DELETE | `/connections/:userId` | Remove a connection |

## Send a lemon

`POST /lemon-exchanges`

Request body:

```json
{
  "recipientId": "3f6c0c2e-2d7b-4e0e-8a0f-6f0a4c1e9a4e",
  "message": "Sharing a lemon with you."
}
```

- `recipientId`: required UUID of an active user. Cannot be the signed-in user.
- `message`: optional, trimmed, up to 300 characters. An empty message is stored as `null`.

Response `201`: a Lemon Exchange object (below) with `status: "pending"` and
`direction: "outgoing"`. Sending does **not** create a connection.

Errors:

- `400 VALIDATION_ERROR`: bad UUID, missing recipient, or message over 300 characters.
- `400 SELF_EXCHANGE_NOT_ALLOWED`: sender equals recipient.
- `403 EXCHANGE_BLOCKED`: either user blocked the other.
- `404 RECIPIENT_NOT_FOUND`: recipient does not exist or is not active.
- `409 ALREADY_CONNECTED`: the users are already connected.
- `409 EXCHANGE_ALREADY_PENDING`: a pending request already exists for the pair in either
  direction.

## List exchanges

`GET /lemon-exchanges?direction=incoming|outgoing&status=pending|accepted|declined|cancelled&limit=20&cursor=...`

- `direction`: optional. `incoming` (sent to me), `outgoing` (sent by me). Omit to get the
  full exchange history (both directions).
- `status`: optional status filter.
- `limit`: 1 to 50, default 20.
- `cursor`: opaque `nextCursor` from the previous page.

Response `200`:

```json
{
  "items": [ { "id": "...", "status": "pending", "direction": "incoming", "...": "..." } ],
  "nextCursor": "eyJjcmVhdGVkQXQiOi..."
}
```

`nextCursor` is `null` when there are no more rows. Newest exchanges come first.

## Get one exchange

`GET /lemon-exchanges/:id`

Only the sender and the recipient can read the exchange. Response `200`: a Lemon Exchange
object. Errors: `404 EXCHANGE_NOT_FOUND`, `403 EXCHANGE_FORBIDDEN` for any other user.

### Lemon Exchange object

```json
{
  "id": "a1b2c3d4-0000-4000-8000-000000000001",
  "status": "pending",
  "message": "Sharing a lemon with you.",
  "direction": "outgoing",
  "sender": {
    "id": "11111111-1111-4111-8111-111111111111",
    "username": "mekdes_alemu",
    "displayName": "Mekdes Alemu",
    "avatarUrl": "/media/avatars/mekdes.png"
  },
  "recipient": {
    "id": "22222222-2222-4222-8222-222222222222",
    "username": "dawit_kebede",
    "displayName": "Dawit Kebede",
    "avatarUrl": null
  },
  "createdAt": "2026-12-17T10:00:00.000Z",
  "respondedAt": null
}
```

`direction` is relative to the signed-in user. `respondedAt` is set when the exchange leaves
`pending`.

## Accept an exchange

`POST /lemon-exchanges/:id/accept`

- Only the recipient can accept (`403 EXCHANGE_FORBIDDEN` for the sender or any other user).
- Requires `status = pending`; otherwise `409 EXCHANGE_NOT_PENDING`.
- If either user blocked the other, `403 EXCHANGE_BLOCKED`.
- Marks the exchange `accepted`, sets `respondedAt`, creates the connection, and writes
  notification outbox events in one database transaction.
- Repeating the call (or calling it concurrently from two requests) returns `200` with the
  same accepted exchange and never creates a second connection or duplicate events.

Response `200`: the accepted Lemon Exchange object with `direction: "incoming"` for the
recipient.

## Decline an exchange

`POST /lemon-exchanges/:id/decline`

- Only the recipient can decline (`403 EXCHANGE_FORBIDDEN` otherwise).
- Creates no connection. Sets `status: "declined"` and `respondedAt`.
- Declining again returns the same result (`200`). Accepting after a decline returns
  `409 EXCHANGE_NOT_PENDING`.

Response `200`: the declined Lemon Exchange object.

## Cancel an exchange

`POST /lemon-exchanges/:id/cancel`

- Only the sender can cancel a pending exchange (`403 EXCHANGE_FORBIDDEN` otherwise).
- Sets `status: "cancelled"` and `respondedAt`. Repeating returns the same result.
- After a decline or cancel, the pair can send a new lemon. History keeps the old rows.

Response `200`: the cancelled Lemon Exchange object.

## List connections

`GET /connections?limit=20&cursor=...`

Returns accepted connections of the signed-in user, newest first. A connection exists only
after a Lemon Exchange is accepted.

Response `200`:

```json
{
  "items": [
    {
      "id": "connection-uuid",
      "connectedAt": "2026-12-17T11:00:00.000Z",
      "user": {
        "id": "22222222-2222-4222-8222-222222222222",
        "username": "dawit_kebede",
        "displayName": "Dawit Kebede",
        "bio": "Coffee and community.",
        "avatarUrl": null
      }
    }
  ],
  "nextCursor": null
}
```

## Remove a connection

`DELETE /connections/:userId`

- Either side of a connection can remove it. Returns `204` with an empty body.
- Returns `404 CONNECTION_NOT_FOUND` when the users are not connected (including calling it
  for your own user id).
- Exchange history is kept for both users.
- After removal, the pair can send new Lemon Exchanges and reconnect.

## Error codes summary

| HTTP | Code | Meaning |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | Bad body, query, UUID, or cursor |
| 400 | `SELF_EXCHANGE_NOT_ALLOWED` | Sending a lemon to yourself |
| 403 | `EXCHANGE_BLOCKED` | A block exists in either direction |
| 403 | `EXCHANGE_FORBIDDEN` | Not the recipient/sender, or not a participant |
| 404 | `RECIPIENT_NOT_FOUND` | Unknown or inactive recipient |
| 404 | `EXCHANGE_NOT_FOUND` | Unknown exchange id |
| 404 | `CONNECTION_NOT_FOUND` | Unknown connection |
| 409 | `ALREADY_CONNECTED` | The users are already connected |
| 409 | `EXCHANGE_ALREADY_PENDING` | A pending request exists for the pair |
| 409 | `EXCHANGE_NOT_PENDING` | Exchange is already accepted, declined, or cancelled |

Error responses use the shared JSON shape (`statusCode`, `code`, `message`, `path`,
`requestId`, `timestamp`).

## Notifications

The API does not return notification objects yet. Each state change writes an event to
`outbox_events` in the same transaction (see `docs/architecture/lemon-exchange-workflow.md`).
In-app and push delivery are completed by the dedicated notifications milestone.
