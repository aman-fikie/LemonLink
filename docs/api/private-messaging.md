# Private Messaging API

Base URL: `/api/v1`. All endpoints require a Bearer access token
(`Authorization: Bearer <token>`) and return `401` for a missing, expired, or revoked
session. Errors use the standard body
`{ statusCode, code, message, details?, path, requestId?, timestamp }`.

OpenAPI: the same endpoints and DTOs appear in Swagger at `/api/docs` under the
`Private Messaging` tag.

Scope: one-to-one private conversations and text messages (FR-23 to FR-30). Group
messaging, image attachments, audio/video calls, and message notifications are later
milestones.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/conversations/direct` | Create or retrieve the direct conversation with a connection |
| GET | `/conversations` | List my conversations (newest activity first) |
| GET | `/conversations/:id` | Get one conversation |
| GET | `/conversations/:id/messages` | Conversation history, cursor paginated, newest first |
| POST | `/conversations/:id/messages` | Send a text message |
| PATCH | `/conversations/:id/read` | Mark incoming messages read |
| DELETE | `/messages/:id` | Delete one of my messages (tombstone) |

All `:id` path parameters must be UUIDs; an invalid UUID returns `400 VALIDATION_ERROR`.

## Create or retrieve a direct conversation

`POST /conversations/direct`

Request:

```json
{ "userId": "22222222-2222-4222-8222-222222222222" }
```

Response `200` (the same response for create and retrieve; the pair always maps to one
conversation):

```json
{
  "id": "b2c3d4e5-0000-4000-8000-000000000002",
  "type": "direct",
  "otherUser": {
    "id": "22222222-2222-4222-8222-222222222222",
    "username": "dawit_kebede",
    "displayName": "Dawit Kebede",
    "avatarUrl": null,
    "online": true,
    "lastSeen": null
  },
  "lastMessage": null,
  "unreadCount": 0,
  "createdAt": "2026-12-17T09:00:00.000Z",
  "updatedAt": "2026-12-17T09:00:00.000Z"
}
```

Rules (FR-23, FR-24, FR-28):

- The two users must have an accepted connection (`connections` row).
- A block in either direction rejects the request.
- The target must be an active user.
- Concurrent calls for the same pair return the same conversation (unique `direct_key`).
- `online` and `lastSeen` come from shared Redis presence. Presence is informational only.

Errors:

- `400 VALIDATION_ERROR`: invalid `userId`.
- `400 SELF_CONVERSATION_NOT_ALLOWED`: the user id is the signed-in user.
- `403 CONNECTION_REQUIRED`: the users are not connected.
- `403 MESSAGING_BLOCKED`: either user blocked the other.
- `404 USER_NOT_FOUND`: the target does not exist or is not active.

## List my conversations

`GET /conversations?limit=20&cursor=<nextCursor>`

- `limit`: 1 to 50, default 20.
- `cursor`: opaque `nextCursor` from the previous page. A bad cursor returns
  `400 VALIDATION_ERROR`.
- Blocked pairs are hidden. Conversations whose connection was later removed stay in
  the list so history remains readable.
- Sorted by `updatedAt` (last message time) descending.
- `unreadCount` counts incoming messages that are not deleted and not read yet.

Response `200`:

```json
{
  "items": [
    {
      "id": "b2c3d4e5-0000-4000-8000-000000000002",
      "type": "direct",
      "otherUser": { "id": "22222222-2222-4222-8222-222222222222", "username": "dawit_kebede", "displayName": "Dawit Kebede", "avatarUrl": null, "online": true, "lastSeen": null },
      "lastMessage": {
        "id": "a1b2c3d4-0000-4000-8000-000000000001",
        "body": "See you at 5.",
        "senderId": "22222222-2222-4222-8222-222222222222",
        "createdAt": "2026-12-17T10:00:00.000Z",
        "deleted": false
      },
      "unreadCount": 2,
      "createdAt": "2026-12-17T09:00:00.000Z",
      "updatedAt": "2026-12-17T10:00:00.000Z"
    }
  ],
  "nextCursor": null
}
```

When the latest message is deleted, `lastMessage.deleted` is `true` and `body` is
`null`.

## Get one conversation

`GET /conversations/:id`

Response `200`: one conversation object, as above.

Errors:

- `404 CONVERSATION_NOT_FOUND`: unknown id, or the signed-in user is not an active
  member. Non-members get `404` so the API does not reveal that a conversation exists.
- `403 MESSAGING_BLOCKED`: a block exists between the two members.

## Conversation history

`GET /conversations/:id/messages?limit=30&cursor=<nextCursor>`

- `limit`: 1 to 100, default 30.
- `cursor`: opaque `nextCursor` from the previous page; loads **older** messages.
- Items are newest first. The Flutter chat screen renders them with a reversed list.
- Deleted messages are returned as tombstones: `deleted: true`, `body: null`,
  `deletedAt` set. They stay in history so both people see "message deleted".
- Fetching history marks incoming undelivered messages delivered and publishes
  `message:delivered` to the conversation room.

Response `200`:

```json
{
  "items": [
    {
      "id": "a1b2c3d4-0000-4000-8000-000000000001",
      "conversationId": "b2c3d4e5-0000-4000-8000-000000000002",
      "sender": {
        "id": "11111111-1111-4111-8111-111111111111",
        "username": "mekdes_alemu",
        "displayName": "Mekdes Alemu",
        "avatarUrl": "/media/avatars/mekdes.png"
      },
      "type": "text",
      "body": "Selam! Are we still meeting for coffee?",
      "mediaUrl": null,
      "deleted": false,
      "deletedAt": null,
      "createdAt": "2026-12-17T10:00:00.000Z",
      "deliveredAt": "2026-12-17T10:00:04.000Z",
      "readAt": null,
      "status": "delivered",
      "clientEventId": null
    }
  ],
  "nextCursor": "MjAyNi0xMi0xN1QxMDowMDowMC4wMDBafGE..."
}
```

Errors:

- `400 VALIDATION_ERROR`: bad limit or cursor.
- `403 MESSAGING_BLOCKED`: blocked pair.
- `404 CONVERSATION_NOT_FOUND`: unknown id or non-member.

## Send a text message

`POST /conversations/:id/messages`

Request:

```json
{
  "body": "Selam! Are we still meeting for coffee?",
  "clientEventId": "client-2f9d7a0e"
}
```

- `body`: required text, trimmed, 1 to 4000 characters. Unicode (for example Amharic)
  is allowed.
- `clientEventId`: optional, up to 128 characters. A retry with the same
  `conversationId`, sender, and `clientEventId` returns the existing message and does
  not create a duplicate.

Response `201`: a message object, as above. `status` starts as:

- `delivered` with `deliveredAt` set when the recipient is online (shared Redis
  presence).
- `sent` when the recipient is offline. It becomes delivered when the recipient
  receives it live or loads the conversation.

Rules enforced in one transaction (FR-25, FR-28, FR-29, FR-30):

- The sender must be an active member of the direct conversation.
- The two users must still have an accepted connection. Removing the connection
  rejects new messages with `403 CONNECTION_REQUIRED`.
- No block may exist in either direction (`403 MESSAGING_BLOCKED`).
- The message insert, conversation `updated_at`, and the `message.created` outbox event
  commit together. The conversation row is locked for the transaction so concurrent
  sends stay ordered.

Errors:

- `400 VALIDATION_ERROR`: empty, whitespace-only, or over 4000 characters; bad
  `clientEventId`.
- `403 CONNECTION_REQUIRED`: connection was removed.
- `403 MESSAGING_BLOCKED`: blocked pair.
- `404 CONVERSATION_NOT_FOUND`: unknown id or non-member.

## Mark messages read

`PATCH /conversations/:id/read`

Request (all fields optional):

```json
{ "lastReadMessageId": "a1b2c3d4-0000-4000-8000-000000000001" }
```

- With `lastReadMessageId`, incoming messages up to and including that message are
  marked read.
- Without it, every unread incoming message is marked read.
- Read messages also get `deliveredAt` if it was missing. A user's own messages are
  never marked read by that user.
- The member row `last_read_at` is updated and `message:read` is published to the
  conversation room.

Response `200`:

```json
{
  "conversationId": "b2c3d4e5-0000-4000-8000-000000000002",
  "readerId": "22222222-2222-4222-8222-222222222222",
  "readAt": "2026-12-17T10:05:00.000Z",
  "messageIds": ["a1b2c3d4-0000-4000-8000-000000000001"]
}
```

Errors: `403 MESSAGING_BLOCKED`, `404 CONVERSATION_NOT_FOUND`,
`404 MESSAGE_NOT_FOUND` (anchor message is unknown or belongs to another
conversation).

## Delete my message

`DELETE /messages/:id`

Response `200`: the message tombstone:

```json
{
  "id": "a1b2c3d4-0000-4000-8000-000000000001",
  "conversationId": "b2c3d4e5-0000-4000-8000-000000000002",
  "sender": { "id": "11111111-1111-4111-8111-111111111111", "username": "mekdes_alemu", "displayName": "Mekdes Alemu", "avatarUrl": null },
  "type": "text",
  "body": null,
  "mediaUrl": null,
  "deleted": true,
  "deletedAt": "2026-12-17T10:10:00.000Z",
  "createdAt": "2026-12-17T10:00:00.000Z",
  "deliveredAt": null,
  "readAt": null,
  "status": "sent",
  "clientEventId": null
}
```

Rules (FR-27):

- Only the sender can delete their own message. Any other user, member or not, gets
  `403 MESSAGE_FORBIDDEN`.
- The row is kept as a tombstone: `deleted_at` is set and `body` / `media_url` are
  cleared, so the text is no longer returned by any endpoint.
- Repeating the call is idempotent and writes no second event.
- The sender can still delete their own message after a disconnect or block.
- `message.deleted` is written to the outbox (`messaging.events`) and published over
  Socket.IO.

Errors: `403 MESSAGE_FORBIDDEN`, `404 MESSAGE_NOT_FOUND`.

### Deletion rules that are still open in the SRS

The requirements do not define these rules, so this milestone does **not** invent
them:

- "Delete for me" versus "delete for everyone". The implemented behaviour is the
  tombstone from the existing architecture documents: the message is replaced by
  "This message was deleted." for both participants.
- A deletion time window (for example "within 5 minutes"). There is no time limit.
- Retention or cleanup of tombstones and the outbox. No cleanup job or retention period
  is added. These need an SRS decision before a later change.

## Error codes

| Code | Status | Meaning |
| --- | --- | --- |
| `VALIDATION_ERROR` | 400 | Bad input, limit, or cursor |
| `UNAUTHORIZED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` / `SESSION_REVOKED` | 401 | Missing or invalid session |
| `SELF_CONVERSATION_NOT_ALLOWED` | 400 | Opening a chat with yourself |
| `CONNECTION_REQUIRED` | 403 | No accepted connection between the users |
| `MESSAGING_BLOCKED` | 403 | A block exists in either direction |
| `MESSAGE_FORBIDDEN` | 403 | Trying to delete someone else's message |
| `CONVERSATION_NOT_FOUND` | 404 | Unknown conversation or non-member |
| `MESSAGE_NOT_FOUND` | 404 | Unknown message or anchor from another conversation |
| `USER_NOT_FOUND` | 404 | Unknown or inactive target user |

## Related realtime events

The same rules are enforced on Socket.IO events (`message:send`, `conversation:read`,
`conversation:join`). See
[../architecture/realtime-messaging.md](../architecture/realtime-messaging.md) for the
socket event catalog and [../database/messaging-schema.md](../database/messaging-schema.md)
for the schema.
