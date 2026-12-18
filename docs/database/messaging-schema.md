# Messaging Schema

Migration: `backend/migrations/004_messaging.sql` (after `003_lemon_exchange.sql`).
Source of truth for the tables: `backend/src/messaging/messaging.repository.ts`.

This follows `database-design.md` sections 3.7 to 3.9 with two additions:
`messages.delivered_at` and `messages.read_at` for the FR-26 delivery and read
indicators of one-to-one conversations. `conversation_members.last_read_at` is still
updated and is used for unread calculations.

## Tables

### `conversations`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | `gen_random_uuid()` |
| `type` | `text` | `direct` or `group`; only `direct` is created in this milestone |
| `title` | `text` nullable | NULL for direct |
| `avatar_url` | `text` nullable | NULL for direct |
| `created_by` | `uuid` FK → `users(id)` ON DELETE CASCADE | Requester who opened the direct chat |
| `direct_key` | `text` nullable, UNIQUE | `leastId:greatestId` for direct, NULL for group |
| `created_at`, `updated_at` | `timestamptz` | `updated_at` changes on each new message |

Constraints:

- `conversations_type_check`: `type IN ('direct', 'group')`.
- `conversations_direct_key_check`: direct has a `direct_key`; group has none.
- `conversations_direct_fields_check`: direct rows have no title or avatar.
- `conversations_direct_key_unique`: one direct conversation per user pair. Concurrent
  creates resolve with `ON CONFLICT DO NOTHING` and the existing row.

Index: `conversations_updated_idx (updated_at DESC)` for the conversation list.

### `conversation_members`

| Column | Type | Notes |
| --- | --- | --- |
| `conversation_id` | `uuid` FK → `conversations(id)` ON DELETE CASCADE | Part of PK |
| `user_id` | `uuid` FK → `users(id)` ON DELETE CASCADE | Part of PK |
| `role` | `text` | `owner`, `admin`, `member`; direct uses `member` |
| `joined_at` | `timestamptz` | |
| `left_at` | `timestamptz` nullable | Removed or left; active members have NULL |
| `last_read_at` | `timestamptz` nullable | Last read marker for unread counts |

Constraint: `conversation_members_role_check`.
Index: `conversation_members_user_idx (user_id, left_at)`.

Direct conversations get exactly two member rows in the same transaction as the
conversation (service rule; PostgreSQL cannot express "exactly two" simply).

### `messages`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | |
| `conversation_id` | `uuid` FK → `conversations(id)` ON DELETE CASCADE | |
| `sender_id` | `uuid` FK → `users(id)` ON DELETE CASCADE | |
| `type` | `text` | `text`, `image`, `system`; the API creates `text` only |
| `body` | `text` nullable | 1 to 4000 characters; required for text messages unless deleted |
| `media_url` | `text` nullable | Image messages (later milestone) |
| `reply_to_id` | `uuid` FK → `messages(id)` ON DELETE SET NULL | Optional |
| `client_event_id` | `text` nullable | Idempotency for retries, up to 128 characters |
| `created_at` | `timestamptz` | |
| `edited_at` | `timestamptz` nullable | Not used yet |
| `deleted_at` | `timestamptz` nullable | Tombstone time |
| `delivered_at` | `timestamptz` nullable | Added for FR-26 |
| `read_at` | `timestamptz` nullable | Added for FR-26 |

Constraints:

- `messages_type_check`: `type IN ('text', 'image', 'system')`.
- `messages_body_length`: body is NULL or 1 to 4000 characters.
- `messages_text_body_required`: a text row needs a body or a tombstone.
- `messages_client_event_length`: client event id 1 to 128 characters or NULL.
- `messages_deleted_body_cleared`: a tombstone has NULL `body` and `media_url`.
- `messages_read_requires_delivery`: `read_at` requires `delivered_at`.

Indexes:

- `messages_conversation_created_idx (conversation_id, created_at DESC, id DESC)`:
  history pagination and last-message lookup.
- `messages_client_event_unique (conversation_id, sender_id, client_event_id) WHERE
  client_event_id IS NOT NULL`: duplicate retries return the existing row.
- `messages_sender_created_idx (sender_id, created_at DESC)`: sender history and
  moderation lookups.

## Relationships

```mermaid
erDiagram
    users ||--o{ conversations : "creates"
    users ||--o{ conversation_members : "belongs to"
    conversations ||--|{ conversation_members : "has 2 (direct)"
    conversations ||--o{ messages : "contains"
    users ||--o{ messages : "sends"
    messages ||--o{ messages : "reply_to_id"
```

Foreign key delete rules:

- Deleting a user cascades to their conversations they created, memberships, and
  messages. Account deletion is not implemented; the design document says account
  deletion should anonymize users, so these cascades follow the target schema.
- Deleting a conversation cascades to its members and messages.
- Deleting a message sets replies' `reply_to_id` to NULL.

## Message lifecycle

| Stage | Write | Result |
| --- | --- | --- |
| Sent | `POST /conversations/:id/messages` or socket `message:send` | Row inserted. If the recipient is online in shared presence, `delivered_at` is set in the same insert; otherwise NULL. `status` is `sent` or `delivered`. |
| Delivered | Recipient loads history (`GET .../messages`) or receives the live event while online | `delivered_at = now()` for incoming undelivered messages. |
| Read | `PATCH /conversations/:id/read` or socket `conversation:read` | `read_at = now()` (and `delivered_at` if missing) for incoming unread messages; member `last_read_at` updated. |
| Deleted | `DELETE /messages/:id` | `deleted_at = now()`, `body = NULL`, `media_url = NULL`. The row stays as a tombstone. |

Derived API status: `read` if `read_at` is set, else `delivered` if `delivered_at` is
set, else `sent`.

## Transactions and concurrency

- **Open conversation**: one transaction checks connection and block, inserts the
  conversation (or reads the existing `direct_key` row), and inserts both member rows.
- **Send**: one transaction locks the conversation row (`SELECT ... FOR UPDATE`),
  checks membership, block, and connection, checks `client_event_id` idempotency,
  inserts the message, touches `conversations.updated_at`, and records the outbox
  event. A unique violation on `messages_client_event_unique` is handled by returning
  the existing message.
- **Read receipts**: one transaction validates access, resolves the optional anchor
  message, updates unread incoming messages up to the cut-off, and updates the member
  marker. Repeated or concurrent calls only change rows that are still unread.
- **Delete**: one transaction locks the message row, checks the sender, clears the
  body, and records the `message.deleted` outbox event. A repeated call returns the
  tombstone and writes no event.
- **History / conversation reads**: membership and block checks happen in the same
  request. Loading history also marks incoming messages delivered before the page is
  read, so the returned rows include the new `deliveredAt`.

## Outbox events (`messaging.events`)

| Event | Key | Payload (ids only, no message text) |
| --- | --- | --- |
| `message.created` | `conversationId` | `{ messageId, conversationId, senderId, recipientId }` |
| `message.deleted` | `conversationId` | `{ messageId, conversationId, senderId, recipientId }` |

Producer: `messaging`. Topic mapping lives in `backend/src/events/events.constants.ts`.
A Kafka publisher and consumers are part of the notifications milestone.

## Deletion rule and unresolved SRS decisions

Implemented rule (from the existing architecture documents, soft delete D-22):

- Only the sender deletes their own message.
- The row becomes a tombstone for both participants; deleted text is not stored or
  returned.
- No time window, no "delete for me", no retention or cleanup policy.

Open SRS decisions that must be confirmed before adding more deletion behaviour:

1. Delete for everyone or delete for me only.
2. A time limit for deleting a message.
3. Retention or cleanup of tombstones and message rows.
4. Whether deleted messages count as unread for the recipient (currently they do not).
