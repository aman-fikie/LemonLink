# Lemon Exchange and Connections Schema

Migration: `backend/migrations/003_lemon_exchange.sql`.

It creates `lemon_exchanges`, `connections`, and `outbox_events`. It follows
`docs/database/database-design.md` sections 3.4, 3.5, and 3.17. The `blocks` table from
`002_blocks.sql` is read, not changed.

## Relationships

```mermaid
erDiagram
    USERS ||--o{ LEMON_EXCHANGES : "sends"
    USERS ||--o{ LEMON_EXCHANGES : "receives"
    USERS ||--o{ CONNECTIONS : "user_low_id"
    USERS ||--o{ CONNECTIONS : "user_high_id"
    LEMON_EXCHANGES ||--o| CONNECTIONS : "accepted exchange creates"

    LEMON_EXCHANGES {
        uuid id PK
        uuid sender_id FK
        uuid recipient_id FK
        text status
        text message
        timestamptz created_at
        timestamptz responded_at
    }

    CONNECTIONS {
        uuid id PK
        uuid user_low_id FK
        uuid user_high_id FK
        timestamptz created_at
    }

    OUTBOX_EVENTS {
        uuid id PK
        text topic
        text event_key
        jsonb envelope
        timestamptz created_at
        timestamptz published_at
        integer attempts
    }
```

- `lemon_exchanges` and `connections` are separate. An exchange is a request with a
  lifecycle (`pending`, `accepted`, `declined`, `cancelled`). A connection row exists only
  after the recipient accepts.
- Exchange rows are kept as history. A pair can have several exchanges over time, but only
  one pending exchange at a time.
- `connections` stores each pair once in normalized order (`user_low_id < user_high_id`).
- Both tables cascade on user delete.

## `lemon_exchanges`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | `DEFAULT gen_random_uuid()` |
| `sender_id` | `uuid` NOT NULL FK → `users(id)` ON DELETE CASCADE | Who sent the lemon |
| `recipient_id` | `uuid` NOT NULL FK → `users(id)` ON DELETE CASCADE | Who can accept or decline |
| `status` | `text` NOT NULL DEFAULT `'pending'` | `pending`, `accepted`, `declined`, `cancelled` |
| `message` | `text` nullable | Optional greeting, 1 to 300 characters when present |
| `created_at` | `timestamptz` NOT NULL DEFAULT `now()` | |
| `responded_at` | `timestamptz` nullable | Set when the exchange leaves `pending` |

Constraints:

- `lemon_exchanges_not_self`: `CHECK (sender_id <> recipient_id)`.
- `lemon_exchanges_status_check`: status is one of the four values.
- `lemon_exchanges_message_length`: message is null or 1 to 300 characters.
- `lemon_exchanges_responded_status`: pending rows have `responded_at IS NULL`; terminal
  rows have `responded_at IS NOT NULL`.

Indexes:

- `lemon_exchanges_one_pending_pair`: unique on
  `(LEAST(sender_id, recipient_id), GREATEST(sender_id, recipient_id)) WHERE status = 'pending'`.
  This is the database guarantee for **one pending request per pair in either direction**.
  Concurrent duplicate sends hit this index (`23505`) and return `409 EXCHANGE_ALREADY_PENDING`.
- `lemon_exchanges_recipient_idx`: `(recipient_id, status, created_at DESC)` for the inbox.
- `lemon_exchanges_sender_idx`: `(sender_id, status, created_at DESC)` for sent requests.

## `connections`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | `DEFAULT gen_random_uuid()` |
| `user_low_id` | `uuid` NOT NULL FK → `users(id)` ON DELETE CASCADE | The smaller user id |
| `user_high_id` | `uuid` NOT NULL FK → `users(id)` ON DELETE CASCADE | The larger user id |
| `created_at` | `timestamptz` NOT NULL DEFAULT `now()` | When the exchange was accepted |

Constraints and indexes:

- `connections_user_order`: `CHECK (user_low_id < user_high_id)`.
- `connections_pair_unique`: `UNIQUE (user_low_id, user_high_id)` — a pair cannot have two
  connection rows. Accepting an exchange uses `INSERT ... ON CONFLICT DO NOTHING` and
  returns the existing row, so repeated or concurrent accepts stay idempotent.
- `connections_user_high_idx`: index on `user_high_id`; the primary key covers
  `user_low_id` lookups.

## `outbox_events`

Shared transactional outbox from `docs/architecture/realtime-communication.md` (section 3.1
and 3.2). Created here because Lemon Exchange is the first producer.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | Also the `eventId` in the envelope |
| `topic` | `text` NOT NULL | `connection.events` |
| `event_key` | `text` NOT NULL | Exchange id, or `<lowUserId>:<highUserId>` for connection events |
| `envelope` | `jsonb` NOT NULL | Common event envelope |
| `created_at` | `timestamptz` NOT NULL DEFAULT `now()` | |
| `published_at` | `timestamptz` nullable | Null until the Kafka publisher sends it |
| `attempts` | `integer` NOT NULL DEFAULT 0 | Publisher attempt counter, `>= 0` |

Index `outbox_events_unpublished_idx`: partial `(created_at) WHERE published_at IS NULL`
for the publisher poll.

`notifications`, `device_tokens`, and `processed_events` are **not** created by this
migration. They belong to the dedicated notifications milestone (M7).

## Transactional rules

- **Send**: within one transaction, checks recipient, block, existing connection, and
  pending request, inserts the exchange, and inserts the `exchange.requested` outbox row.
  Any failure rolls back all rows. A duplicate pending insert from a race maps to `409`.
- **Accept**: within one transaction, reads the exchange with `SELECT ... FOR UPDATE`,
  checks the recipient and status, inserts the connection (`ON CONFLICT`), sets
  `status = 'accepted'` with `responded_at = now()`, and inserts `exchange.accepted` and
  (only when a new connection row is created) `connection.created`. A second concurrent
  accept waits on the row lock, then sees `accepted` and returns the same result.
- **Decline / cancel**: same row lock; `UPDATE ... WHERE status = 'pending'` moves the row
  once and inserts the matching outbox event.
- **Remove connection**: deletes the row and inserts `connection.removed` in one
  transaction. Exchange history is untouched.

## Apply the migration

```bash
cd backend
npm run migrate
```

Live PostgreSQL verification of this migration was not run in this milestone because
Docker was not running on the build machine. Apply it to the Compose PostgreSQL before
running the API against a real database.
