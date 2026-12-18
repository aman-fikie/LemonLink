# LEMONLINK Database Design

Status: Phase 2 design document. Migration `backend/migrations/001_auth_foundation.sql`
creates the `users`, `profiles`, and `sessions` tables (sections 3.1 to 3.3) used by the
implemented authentication endpoints; see `../database/authentication-schema.md`. No other
domain tables exist yet. Verification columns/tables are not implemented because the
verification method is an open decision. The design below is the target schema for the
approved requirements.

## 1. Principles

- PostgreSQL 16 is the source of truth. The primary accepts writes; the streaming replica
  is a hot standby.
- Tables are plural `snake_case`. Columns are `snake_case`.
- Primary keys are UUIDs (`uuid DEFAULT gen_random_uuid()`). UUIDs do not reveal user
  counts and are safe to expose in URLs and API responses. `gen_random_uuid()` is built into
  PostgreSQL 16; no extra extension is needed.
- Timestamps are `timestamptz`, stored in UTC. The database sets defaults with `now()`.
- Time-based rules use the database clock: story expiry is `created_at + interval '24 hours'`;
  age 13+ is calculated from `date_of_birth` on the server.
- Every foreign key has an explicit delete rule. Delete rules are chosen per relationship.
- Soft delete (`deleted_at`) is used where moderation, reports, or other users still need
  the row (posts, stories, messages). Hard delete is used for tokens and sessions when
  revoked, or with cascading when an account is permanently erased.
- Enums are implemented as `text` plus `CHECK` constraints (or PostgreSQL `ENUM` types).
  `CHECK` constraints are easier to extend with a migration and work with simple queries.
  This document uses `text + CHECK`.
- Partial unique indexes enforce state rules that must never break, such as one pending
  Lemon Exchange per pair and one pending community request per user.
- Data access is parameterized SQL through `pg`. Queries never concatenate user input.
- Schema changes are numbered SQL migration files applied by a small migration script. No
  ORM is planned; the reasons are in `../architecture/technology-decisions.md`.

## 2. Entity relationship overview

The full schema is split into three diagrams for readability. They are one database.

### 2.1 Identity, connections, and blocking

```mermaid
erDiagram
    USERS ||--|| PROFILES : "has one"
    USERS ||--o{ SESSIONS : "has many"
    USERS ||--o{ LEMON_EXCHANGES : "sends"
    USERS ||--o{ LEMON_EXCHANGES : "receives"
    USERS ||--o{ CONNECTIONS : "low user"
    USERS ||--o{ CONNECTIONS : "high user"
    USERS ||--o{ BLOCKS : "blocks"
    USERS ||--o{ BLOCKS : "is blocked"

    USERS {
        uuid id PK
        text username UK
        text email UK "nullable"
        text phone UK "nullable"
        text password_hash
        date date_of_birth
        text role "user | moderator"
        text status "active | suspended | deleted"
        timestamptz created_at
        timestamptz updated_at
    }
    PROFILES {
        uuid user_id PK, FK
        text display_name
        text bio
        text avatar_url
        text cover_url
        text locale "en | am"
        timestamptz updated_at
    }
    SESSIONS {
        uuid id PK
        uuid user_id FK
        uuid family_id
        text refresh_token_hash UK
        timestamptz expires_at
        timestamptz revoked_at
        timestamptz created_at
        timestamptz last_used_at
    }
    LEMON_EXCHANGES {
        uuid id PK
        uuid sender_id FK
        uuid recipient_id FK
        text status "pending | accepted | declined | cancelled"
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
    BLOCKS {
        uuid blocker_id PK, FK
        uuid blocked_id PK, FK
        timestamptz created_at
    }
```

Key design reasoning:

- **`users` and `profiles` are separate 1:1 tables.** Credentials and private account data
  live in `users`; public presentation lives in `profiles`. Public profile queries never
  touch `password_hash`, email, phone, or date of birth. It also keeps the auth module's
  table small and hot.
- **`sessions` stores refresh token hashes, not the tokens.** A database leak does not give
  usable refresh tokens. `family_id` groups rotated tokens: reuse of an old token revokes
  the whole family.
- **`lemon_exchanges` and `connections` are separate.** The request has a lifecycle
  (pending, accepted, declined, cancelled) and history. A connection exists only after
  acceptance. A sender can send several requests over time, so the accepted exchange is
  kept for audit.
- **`connections` stores each pair once with ordered ids** (`user_low_id < user_high_id`,
  enforced by `CHECK` and a unique constraint). This makes "are A and B connected?"
  one index lookup and prevents duplicates in either direction.
- **`blocks` is directional** (blocker → blocked) but blocking behavior is symmetric: all
  queries exclude the pair in both directions.

### 2.2 Messaging, calls, and devices

```mermaid
erDiagram
    USERS ||--o{ CONVERSATION_MEMBERS : "joins"
    CONVERSATIONS ||--o{ CONVERSATION_MEMBERS : "has"
    CONVERSATIONS ||--o{ MESSAGES : "contains"
    USERS ||--o{ MESSAGES : "sends"
    MESSAGES ||--o{ MESSAGES : "replies to (optional)"
    USERS ||--o{ CALLS : "caller"
    USERS ||--o{ CALLS : "callee"
    USERS ||--o{ DEVICE_TOKENS : "registers"

    CONVERSATIONS {
        uuid id PK
        text type "direct | group"
        text title "group only"
        text avatar_url "group only"
        uuid created_by FK
        text direct_key UK "nullable, sorted user pair"
        timestamptz created_at
        timestamptz updated_at
    }
    CONVERSATION_MEMBERS {
        uuid conversation_id PK, FK
        uuid user_id PK, FK
        text role "owner | admin | member"
        timestamptz joined_at
        timestamptz left_at "nullable"
        timestamptz last_read_at "nullable"
    }
    MESSAGES {
        uuid id PK
        uuid conversation_id FK
        uuid sender_id FK
        text type "text | image | system"
        text body "nullable"
        text media_url "nullable"
        uuid reply_to_id FK "nullable"
        text client_event_id "idempotency, nullable"
        timestamptz created_at
        timestamptz edited_at "nullable"
        timestamptz deleted_at "nullable"
    }
    CALLS {
        uuid id PK
        uuid caller_id FK
        uuid callee_id FK
        text type "audio | video"
        text status
        timestamptz started_at
        timestamptz answered_at "nullable"
        timestamptz ended_at "nullable"
        uuid ended_by FK "nullable"
    }
    DEVICE_TOKENS {
        uuid id PK
        uuid user_id FK
        text provider "apns | unifiedpush"
        text endpoint UK
        timestamptz created_at
        timestamptz last_seen_at
    }
```

Key design reasoning:

- **One `conversations` table for direct and group chats.** Both have members and messages;
  sharing the table keeps `messages` and `conversation_members` simple. `type` separates
  behavior. Group-only fields are nullable for direct chats.
- **`direct_key`** is the two user ids sorted and joined (for example
  `lowUuid:highUuid`). A unique index on it allows only one direct conversation per pair.
  For groups it is `NULL`; PostgreSQL unique indexes allow multiple `NULL` values.
- **`conversation_members` has a composite primary key** `(conversation_id, user_id)` and a
  `left_at` timestamp. Leaving preserves old messages for the leaving user's history
  references and for other members. Queries for active members filter `left_at IS NULL`.
- **`messages.client_event_id`** lets a Socket.IO retry with the same id be ignored (unique
  per conversation and sender via partial unique index). This prevents duplicate messages on
  bad mobile networks.
- **Calls are history, not signaling.** Signaling state is short-lived in Redis. The
  `calls` row records who called whom, type, status, and timestamps. One active call per
  user is enforced in Redis/service logic, not with a database constraint (active calls are
  transient).
- **`device_tokens` stores push endpoints per device.** A user can have several devices.
  Firebase is not used; `provider` is `apns` (iOS) or `unifiedpush` (Android). One row per
  device endpoint; the same endpoint refreshes `last_seen_at` instead of duplicating.

### 2.3 Content, communities, notifications, moderation, and async support

```mermaid
erDiagram
    USERS ||--o{ POSTS : "authors"
    USERS ||--o{ STORIES : "authors"
    USERS ||--o{ COMMUNITIES : "owns"
    COMMUNITIES ||--o{ COMMUNITY_MEMBERS : "has"
    USERS ||--o{ COMMUNITY_MEMBERS : "joins"
    COMMUNITIES ||--o{ COMMUNITY_MEMBERSHIP_REQUESTS : "receives"
    USERS ||--o{ COMMUNITY_MEMBERSHIP_REQUESTS : "submits"
    USERS ||--o{ NOTIFICATIONS : "receives"
    USERS ||--o{ NOTIFICATIONS : "acts (optional)"
    USERS ||--o{ REPORTS : "submits"
    USERS ||--o{ REPORTS : "reviews (optional)"

    POSTS {
        uuid id PK
        uuid author_id FK
        text body
        text media_url "nullable"
        text visibility "public | connections"
        timestamptz created_at
        timestamptz updated_at
        timestamptz deleted_at "nullable"
    }
    STORIES {
        uuid id PK
        uuid author_id FK
        text caption "nullable"
        text media_url "nullable"
        text visibility "public | connections"
        timestamptz created_at
        timestamptz expires_at "created_at + 24h"
        timestamptz deleted_at "nullable"
    }
    COMMUNITIES {
        uuid id PK
        uuid owner_id FK
        text name UK
        text description
        text category
        text avatar_url "nullable"
        timestamptz created_at
        timestamptz updated_at
    }
    COMMUNITY_MEMBERS {
        uuid community_id PK, FK
        uuid user_id PK, FK
        text role "owner | admin | member"
        timestamptz joined_at
    }
    COMMUNITY_MEMBERSHIP_REQUESTS {
        uuid id PK
        uuid community_id FK
        uuid user_id FK
        text status "pending | approved | rejected | cancelled"
        uuid reviewed_by FK "nullable"
        timestamptz created_at
        timestamptz reviewed_at "nullable"
    }
    NOTIFICATIONS {
        uuid id PK
        uuid user_id FK
        text type
        uuid actor_id FK "nullable"
        text entity_type "nullable"
        uuid entity_id "nullable"
        jsonb payload
        text title "optional, localized later"
        text body "optional, localized later"
        timestamptz read_at "nullable"
        timestamptz created_at
    }
    REPORTS {
        uuid id PK
        uuid reporter_id FK
        text target_type "user | post | story | message | community"
        uuid target_id
        text reason
        text details "nullable"
        text status "open | reviewing | resolved | dismissed"
        uuid reviewed_by FK "nullable"
        timestamptz created_at
        timestamptz reviewed_at "nullable"
    }
```

Supporting infrastructure tables (not shown in the diagram):

```mermaid
erDiagram
    OUTBOX_EVENTS {
        uuid id PK
        text topic
        text event_key
        jsonb envelope
        timestamptz created_at
        timestamptz published_at "nullable"
        int attempts
    }
    PROCESSED_EVENTS {
        uuid event_id PK
        text consumer_group PK
        timestamptz processed_at
    }
    SCHEMA_MIGRATIONS {
        text version PK
        timestamptz applied_at
    }
```

Key design reasoning:

- **`posts` and `stories` keep one optional media URL** for the approved feature set.
  Multi-image albums are not an approved requirement and are not designed here.
- **`stories.expires_at`** is required and is set by the server/database, never accepted from
  the client. Reads filter `expires_at > now()` even before cleanup runs. The cleanup job
  deletes expired rows or marks them deleted and removes their media.
- **`communities` has an `owner_id` for the creator**, while day-to-day administration is
  stored in `community_members.role` with `owner` or `admin`. `community_members` only
  contains approved members. A request becoming `approved` inserts the member row in the
  same transaction.
- **`community_membership_requests` keeps history** of approved and rejected requests. A
  partial unique index allows only one `pending` request per `(community_id, user_id)`.
- **`notifications` stores a type and JSON payload with ids** so the Flutter app renders
  text in the user's language (English or Amharic). Optional `title`/`body` columns are
  reserved for admin broadcast messages that have no structured client template; normal
  social notifications use the payload + client template.
  `actor_id` is nullable because some notifications are system notifications.
- **`reports.target_id` is polymorphic** (the target table depends on `target_type`), so it
  cannot have a foreign key. This is a deliberate trade-off: one simple table for all report
  types, with integrity enforced in the Moderation service and checked by a test. The
  alternative (separate report tables per target) was rejected as four near-identical
  tables. Report rows survive if the target is soft-deleted; the service still handles a
  missing target.
- **`outbox_events` and `processed_events`** support the Kafka flow described in
  `../architecture/realtime-communication.md`. `processed_events` key is
  `(event_id, consumer_group)` so two different consumers can handle the same event.
- **No comments, likes, or story-view tables** are designed because those features are not
  in the approved requirements. Adding them later is a new migration and a new decision.

## 3. Entity definitions

### 3.1 `users`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | `DEFAULT gen_random_uuid()` |
| `username` | `citext` or `text` | Required. Unique. Case-insensitive. 3–30 chars, letters, digits, underscore. Stored lower-case plus a check |
| `email` | `citext` | Nullable. Unique when present |
| `phone` | `text` | Nullable. Unique when present. E.164 format preferred |
| `password_hash` | `text` | Required. Argon2id hash from the Auth module |
| `date_of_birth` | `date` | Required. Never shown publicly. Used for 13+ check and age-appropriate defaults |
| `role` | `text` | `user` or `moderator`. Default `user`. Not community admin |
| `status` | `text` | `active`, `suspended`, `deleted`. Default `active` |
| `created_at`, `updated_at` | `timestamptz` | Default `now()`; `updated_at` touched by the service |

At least one of `email` or `phone` is required at registration; username is always
required. This is enforced by a `CHECK` on the users table, because the product allows login
with username, email, or phone.

### 3.2 `profiles`

| Column | Type | Notes |
| --- | --- | --- |
| `user_id` | `uuid` PK, FK → `users(id)` ON DELETE CASCADE | One profile per user |
| `display_name` | `text` | Required, 1–80 chars |
| `bio` | `text` | Nullable, max 300 chars |
| `avatar_url` | `text` | Nullable |
| `cover_url` | `text` | Nullable |
| `locale` | `text` | `en` or `am`, default `en` |
| `created_at`, `updated_at` | `timestamptz` | |

Registered users get a profile row in the same transaction as the user row.

### 3.3 `sessions`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | Session id, also placed in the JWT `sid` claim |
| `user_id` | `uuid` FK → `users(id)` ON DELETE CASCADE | |
| `family_id` | `uuid` | Same for all tokens rotated from one login |
| `refresh_token_hash` | `text` | Unique. SHA-256 of the opaque refresh token (tokens have high entropy, so a fast hash is acceptable; passwords use Argon2id) |
| `expires_at` | `timestamptz` | Refresh expiry |
| `revoked_at` | `timestamptz` nullable | Set on logout, rotation reuse, or logout-all |
| `created_at`, `last_used_at` | `timestamptz` | |
| `user_agent`, `ip` | `text`/`inet` nullable | Shown in session list later; optional in first version |

Index: `(user_id, revoked_at, expires_at)` for "active sessions of user" checks.

### 3.4 `lemon_exchanges`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | |
| `sender_id`, `recipient_id` | `uuid` FK → `users(id)` | `CHECK (sender_id <> recipient_id)` |
| `status` | `text` | `pending`, `accepted`, `declined`, `cancelled`. Default `pending` |
| `message` | `text` nullable | Short greeting, max 300 chars |
| `created_at`, `responded_at` | `timestamptz` | |

Indexes and constraints:

- `CREATE UNIQUE INDEX ... ON lemon_exchanges (LEAST(sender_id, recipient_id), GREATEST(sender_id, recipient_id)) WHERE status = 'pending';` — one pending request per pair in either direction.
- Index `(recipient_id, status, created_at DESC)` for the inbox and `(sender_id, status, created_at DESC)` for sent requests.
- Partial unique index on connections already guarantees a pair cannot be connected twice.

### 3.5 `connections`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | |
| `user_low_id`, `user_high_id` | `uuid` FK → `users(id)` ON DELETE CASCADE | `CHECK (user_low_id < user_high_id)` |
| `created_at` | `timestamptz` | |

Constraint: `UNIQUE (user_low_id, user_high_id)`. Index on each column separately for
"my connections" lookups. The API normalizes the pair before insert and when querying.

### 3.6 `blocks`

| Column | Type | Notes |
| --- | --- | --- |
| `blocker_id` | `uuid` FK → `users(id)` ON DELETE CASCADE | Part of PK |
| `blocked_id` | `uuid` FK → `users(id)` ON DELETE CASCADE | Part of PK |
| `created_at` | `timestamptz` | |

`PRIMARY KEY (blocker_id, blocked_id)`, `CHECK (blocker_id <> blocked_id)`. Blocked-pair
checks query both directions with `(a = $1 AND b = $2) OR (a = $2 AND b = $1)`; an index on
`blocked_id` supports the reverse lookup.

### 3.7 `conversations`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | |
| `type` | `text` | `direct` or `group` |
| `title` | `text` nullable | Required for groups (service check), null for direct |
| `avatar_url` | `text` nullable | Groups only |
| `created_by` | `uuid` FK → `users(id)` | Direct: requester who opened it |
| `direct_key` | `text` nullable, unique | `leastId:greatestId` for direct, `NULL` for group |
| `created_at`, `updated_at` | `timestamptz` | `updated_at` changes on new message for sorting |

Check: `(type = 'direct' AND direct_key IS NOT NULL) OR (type = 'group' AND direct_key IS NULL)`.
Index `(updated_at DESC)` for "my conversations" join ordering.

### 3.8 `conversation_members`

| Column | Type | Notes |
| --- | --- | --- |
| `conversation_id` | `uuid` FK → `conversations(id)` ON DELETE CASCADE | Part of PK |
| `user_id` | `uuid` FK → `users(id)` | Part of PK |
| `role` | `text` | `owner`, `admin`, `member`. Direct conversations use `member` |
| `joined_at` | `timestamptz` | |
| `left_at` | `timestamptz` nullable | Removed or left |
| `last_read_at` | `timestamptz` nullable | Unread calculations |

Index `(user_id, left_at)` for "conversations of user". For direct conversations, exactly
two member rows are created in the same transaction as the conversation; PostgreSQL cannot
express "exactly two" as a simple constraint, so a service test covers it.

### 3.9 `messages`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | |
| `conversation_id` | `uuid` FK → `conversations(id)` ON DELETE CASCADE | |
| `sender_id` | `uuid` FK → `users(id)` | System messages use the actor who caused them or a service marker (`type = 'system'`) |
| `type` | `text` | `text`, `image`, `system` |
| `body` | `text` nullable | Max 4000 chars; required for text messages (service check) |
| `media_url` | `text` nullable | Image messages |
| `reply_to_id` | `uuid` FK → `messages(id)` ON DELETE SET NULL | Optional |
| `client_event_id` | `text` nullable | Idempotency for Socket.IO retries |
| `created_at`, `edited_at`, `deleted_at` | `timestamptz` | |
| `delivered_at`, `read_at` | `timestamptz` nullable | Added in `004_messaging.sql` for one-to-one delivery and read indicators (FR-26) |

Indexes:

- `(conversation_id, created_at DESC, id DESC)` for cursor pagination.
- Partial unique `(conversation_id, sender_id, client_event_id) WHERE client_event_id IS NOT NULL`.
- `(sender_id, created_at DESC)` for "my messages" and moderation lookups.

### 3.10 `posts`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | |
| `author_id` | `uuid` FK → `users(id)` ON DELETE CASCADE | |
| `body` | `text` | Max 5000 chars; may be empty when `media_url` is present (service check) |
| `media_url` | `text` nullable | |
| `visibility` | `text` | `public` or `connections` |
| `created_at`, `updated_at`, `deleted_at` | `timestamptz` | |

Indexes: `(author_id, created_at DESC) WHERE deleted_at IS NULL` for profiles; a feed that
merges connections needs `(created_at DESC)` filtered by `author_id = ANY(...)` and
`deleted_at IS NULL`. The exact feed query is optimized with `EXPLAIN` when implemented.

### 3.11 `stories`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | |
| `author_id` | `uuid` FK → `users(id)` ON DELETE CASCADE | |
| `caption` | `text` nullable | Max 300 chars |
| `media_url` | `text` nullable | A story needs caption or media (service check) |
| `visibility` | `text` | `public` or `connections` |
| `created_at` | `timestamptz` | |
| `expires_at` | `timestamptz` | `DEFAULT (now() + interval '24 hours')`, never set from client input |
| `deleted_at` | `timestamptz` nullable | |

Indexes: `(expires_at) WHERE deleted_at IS NULL` for cleanup; `(author_id, created_at DESC)`
for active stories of connections.

### 3.12 `communities`, `community_members`, `community_membership_requests`

`communities`:

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | |
| `owner_id` | `uuid` FK → `users(id)` | Creator, also stored as `owner` in members |
| `name` | `text` | Unique case-insensitive, 3–80 chars |
| `description` | `text` | Max 500 chars |
| `category` | `text` | Short category label |
| `avatar_url` | `text` nullable | |
| `created_at`, `updated_at` | `timestamptz` | |

`community_members`:

| Column | Type | Notes |
| --- | --- | --- |
| `community_id` | `uuid` FK → `communities(id)` ON DELETE CASCADE | Part of PK |
| `user_id` | `uuid` FK → `users(id)` ON DELETE CASCADE | Part of PK |
| `role` | `text` | `owner`, `admin`, `member` |
| `joined_at` | `timestamptz` | |

`community_membership_requests`:

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | |
| `community_id` | `uuid` FK → `communities(id)` ON DELETE CASCADE | |
| `user_id` | `uuid` FK → `users(id)` ON DELETE CASCADE | |
| `status` | `text` | `pending`, `approved`, `rejected`, `cancelled` |
| `reviewed_by` | `uuid` FK → `users(id)` nullable | Admin who approved/rejected |
| `created_at`, `reviewed_at` | `timestamptz` | |

Constraints:

- Partial unique index on `(community_id, user_id) WHERE status = 'pending'` — one pending request per user per community.
- Index `(community_id, status, created_at)` for the admin request list.
- Index `(user_id, status)` for "my requests".
- Approval inserts into `community_members` and updates the request in one transaction. A unique key on `community_members(community_id, user_id)` prevents double membership.
- At least one member must keep the `owner` role; the service enforces ownership transfer before an owner leaves (cannot be a simple constraint).

### 3.13 `notifications`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | |
| `user_id` | `uuid` FK → `users(id)` ON DELETE CASCADE | Recipient |
| `type` | `text` | e.g. `exchange_requested`, `exchange_accepted`, `message_received`, `group_added`, `community_requested`, `community_approved`, `community_rejected`, `missed_call`, `moderation_action` |
| `actor_id` | `uuid` FK → `users(id)` nullable | User who caused the event; null for system |
| `entity_type` | `text` nullable | e.g. `conversation`, `community`, `call` |
| `entity_id` | `uuid` nullable | Target id for navigation |
| `payload` | `jsonb` | Minimal ids/data for client localization; no secrets |
| `title`, `body` | `text` nullable | Reserved for messages without a client template |
| `read_at` | `timestamptz` nullable | Null = unread |
| `created_at` | `timestamptz` | |

Indexes: `(user_id, created_at DESC)` for the list; partial index
`(user_id) WHERE read_at IS NULL` for unread count. Deduplication is handled by the
consumer via `processed_events`, not by a unique constraint on notifications (a user can
legitimately receive two similar notifications from different events).

### 3.14 `reports`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | |
| `reporter_id` | `uuid` FK → `users(id)` ON DELETE CASCADE | |
| `target_type` | `text` | `user`, `post`, `story`, `message`, `community` |
| `target_id` | `uuid` | No FK (polymorphic); service validates existence |
| `reason` | `text` | Short code or label, e.g. `harassment`, `spam`, `impersonation`, `other` |
| `details` | `text` nullable | Max 1000 chars |
| `status` | `text` | `open`, `reviewing`, `resolved`, `dismissed` |
| `reviewed_by` | `uuid` FK → `users(id)` nullable | Platform moderator |
| `created_at`, `reviewed_at` | `timestamptz` | |

Indexes: `(status, created_at)` for the moderation queue; `(target_type, target_id)` for
moderation context; partial unique index on `(reporter_id, target_type, target_id) WHERE
status IN ('open', 'reviewing')` — one open report per reporter per target. A database
trigger is not used for polymorphic integrity; a service check plus integration test is the
selected approach.

### 3.15 `device_tokens`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | |
| `user_id` | `uuid` FK → `users(id)` ON DELETE CASCADE | |
| `provider` | `text` | `apns` or `unifiedpush` |
| `endpoint` | `text` unique | Device token or UnifiedPush endpoint URL |
| `created_at`, `last_seen_at` | `timestamptz` | |

Index `(user_id)` for sending to all devices of a user. A device that changes owner is
reassigned: endpoint is unique, the row's `user_id` is updated on registration.

### 3.16 `calls`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | |
| `caller_id`, `callee_id` | `uuid` FK → `users(id)` | `CHECK (caller_id <> callee_id)` |
| `type` | `text` | `audio` or `video` |
| `status` | `text` | `ringing`, `accepted`, `declined`, `missed`, `cancelled`, `ended`, `failed` |
| `started_at` | `timestamptz` | Default `now()` (ring start) |
| `answered_at` | `timestamptz` nullable | |
| `ended_at` | `timestamptz` nullable | |
| `ended_by` | `uuid` FK → `users(id)` nullable | Who ended it, if a user did |

Indexes: `(caller_id, started_at DESC)` and `(callee_id, started_at DESC)` for history.
Call history rows are not cached in Redis permanently.

### 3.17 Async infrastructure tables

`outbox_events`:

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | Also the `eventId` in the envelope |
| `topic` | `text` | Target Kafka topic |
| `event_key` | `text` | Kafka message key (ordering) |
| `envelope` | `jsonb` | Full event envelope |
| `created_at` | `timestamptz` | |
| `published_at` | `timestamptz` nullable | Null until successfully sent |
| `attempts` | `int` | Default 0; incremented on failure for diagnostics |

Index: partial `(created_at) WHERE published_at IS NULL` for the publisher poll. Published
rows can be deleted after a retention period (for example 7 days) in a later cleanup job.

`processed_events`:

| Column | Type | Notes |
| --- | --- | --- |
| `event_id` | `uuid` | Part of PK |
| `consumer_group` | `text` | Part of PK |
| `processed_at` | `timestamptz` | |

`processed_events` grows without limit; a later cleanup removes rows older than the Kafka
retention window.

`schema_migrations`:

| Column | Type | Notes |
| --- | --- | --- |
| `version` | `text` PK | Migration file name |
| `applied_at` | `timestamptz` | |

## 4. Relationship summary

| Relationship | Cardinality | Rule |
| --- | --- | --- |
| User ↔ Profile | 1 : 1 | Profile required; cascade delete with user |
| User ↔ Session | 1 : N | Revoked on logout; expire by `expires_at` |
| User ↔ Lemon Exchange | 1 : N (as sender and recipient) | Recipient accepts/declines; sender cancels |
| User ↔ Connection | N : M, stored once per pair | Exists only from an accepted exchange |
| User ↔ Block | N : M, directed rows, symmetric behavior | Full blocking both directions |
| Conversation ↔ Member (User) | N : M via `conversation_members` | Direct: 2 members; groups: owner/admin/member |
| Conversation ↔ Message | 1 : N | Only active members can read/send |
| Message ↔ Message | 1 : N reply | Optional reply target |
| User ↔ Post | 1 : N | Visibility per post |
| User ↔ Story | 1 : N | Expires 24h after creation |
| User ↔ Community (owner) | 1 : N | Creator is owner/admin |
| Community ↔ User (members) | N : M via `community_members` | Approved members only |
| Community ↔ Membership request | 1 : N | One pending request per user |
| User ↔ Notification | 1 : N | Recipient; optional actor |
| User ↔ Report | 1 : N | Reporter; optional reviewer |
| User ↔ Device token | 1 : N | Push delivery |
| User ↔ Call | 1 : N (as caller and callee) | One-to-one calls only |
| Outbox / processed events | independent | Kafka support |

## 5. Index, query, and lifecycle notes

- All list queries use keyset (cursor) pagination on `(created_at, id)` instead of large
  `OFFSET`s.
- Feed queries for "posts of my connections" filter by an array of connection ids. With
  thousands of connections this becomes expensive; caching and a fan-out consumer are the
  later answer. The first implementation keeps the SQL query and measures it.
- Deletion policy:
  - Account deletion (if added later) anonymizes `users` rather than hard deleting, because
    messages, reports, and moderation history reference user ids. `status = 'deleted'` and
    anonymized fields can be used; this needs a final privacy requirement before M2 schema is
    frozen.
  - Posts, stories, and messages use `deleted_at` soft delete.
  - Sessions/device tokens are hard deleted or marked revoked/removed as appropriate.
- No personal data is stored in Redis longer than its TTL; no message bodies in Kafka events.
- Migration order matches milestones: M2 creates `users`, `profiles`, `sessions`;
  M3 adds `lemon_exchanges`, `connections`, `blocks`; M4 adds `posts`, `stories`; M5 adds
  `conversations`, `conversation_members`, `messages`; M6 adds groups (same conversation
  tables) and the community tables; M7 adds `notifications`, `device_tokens`, and outbox /
  processed tables; M8 adds `calls`; M9 completes `reports` and moderation fields.

## 6. Open database questions

1. **Account deletion / data export:** keep anonymized rows or hard delete with cascades?
   This affects FK rules and privacy compliance.
2. **Phone verification:** no SMS provider is planned (paid service). If phone is accepted
   at registration without verification, one person can register another person's number.
   Options: verify by email later, or document phone as unverified.
3. **Replica read routing:** which exact read queries move to the replica, and what lag
   threshold is acceptable?
4. **Report polymorphism:** keep the single `reports` table with service checks, or split
   per target type if strict FK integrity is required by the course?
5. **Group behavior after a block:** hide messages in the group, remove membership, or leave
   membership unchanged with only direct features blocked? Current design says hide and
   block direct contact; this needs product approval.
6. **Notification payload vs stored text:** confirm that client-side localization of
   notifications is acceptable for both languages, or whether server-rendered text is
   required for some notification types.
