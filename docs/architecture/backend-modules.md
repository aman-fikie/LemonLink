# LEMONLINK Backend Modules

Status: Phase 2 design document. No feature module below is implemented yet. Endpoints are
planned contracts under the global prefix `/api/v1`.

## 1. Shape of the backend

The backend is one NestJS application (a modular monolith). Each feature owns its tables,
services, controllers, DTOs, and tests. Modules talk to each other through exported service
methods, not by reading each other's tables directly. Cross-domain side effects go through
Kafka events.

Shared infrastructure is not a feature module:

| Shared part | Responsibility |
| --- | --- |
| `ConfigModule` | Load and validate environment variables at startup; fail fast if a required secret is missing |
| `DatabaseService` | PostgreSQL pool for the primary; transaction helper |
| `RedisService` | Redis client for cache, presence, and Socket.IO adapter; helpers for a separate adapter connection |
| `KafkaService` | Kafka producer and consumer factories; topic names in one constants file |
| `AuthGuard` / `RolesGuard` | Verify access JWT, attach the current user; enforce platform roles (`user`, `moderator`) |
| `RealtimeGateway` | Socket.IO connection auth, rooms, presence, event handlers |
| `EventsModule` | Outbox publisher, consumer runner, idempotency check with `processed_events` |
| `MediaService` | Validate and store uploaded images on the shared volume; return public URLs |
| `HealthModule` | `/api/v1/health` and `/api/v1/health/live` (already exists) |
| `SwaggerModule` | OpenAPI document at `/api/docs` (added in M2) |

### Module dependency rules

- Feature modules may call shared services and read their own tables.
- A module may call another module's exported service only in the direction shown in the
  dependency graph below. Cycles are not allowed.
- Authentication and Blocks are leaf services: many modules need them, they need no feature
  module.
- Events decouple the rest: for example, Connections does not call Notifications; it
  publishes `connection.created`, and the notification consumer reacts.

```mermaid
flowchart LR
    Auth --> Users
    Profiles --> Users
    Connections --> Users
    LemonExchange --> Connections
    LemonExchange --> Blocks
    Messaging --> Connections
    Messaging --> Blocks
    Groups --> Connections
    Groups --> Messaging
    Calls --> Connections
    Calls --> Blocks
    Posts --> Connections
    Posts --> Blocks
    Posts --> Media
    Stories --> Connections
    Stories --> Media
    Communities --> Users
    Notifications --> Users
    Moderation --> Users
    Moderation --> Blocks
```

## 2. Authentication

**Purpose:** prove who the user is. Create accounts, log in, issue and rotate tokens, end
sessions.

**Responsibilities**

- Register with username, email or phone, password, and date of birth. Reject users under
  13 (calculated on the server date, never trusted from the client).
- Hash passwords with Argon2id. Never log passwords or tokens.
- Issue a short-lived JWT access token (default 15 minutes) and a long-lived opaque refresh
  token (default 30 days), stored as a hash in `sessions`.
- Rotate refresh tokens on every refresh. If an old refresh token is reused, revoke that
  session family and return `401`.
- Logout ends one session. Logout-all ends every session for the user.
- Login accepts username, email, or phone plus password. Responses are identical for
  unknown user and wrong password, so the endpoint does not reveal which accounts exist.
- Rate limit login and register attempts per IP and per account identifier.

**Owns:** `users` (credentials and account fields), `sessions`.
**Exports:** `AuthService.verifyAccessToken`, `AuthService.getCurrentUser`, session revocation.
**Depends on:** Users (uniqueness checks), Redis (rate-limit counters, optional token
denylist until access expiry).

**Planned endpoints**

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/auth/register` | Create account; returns tokens and basic user |
| POST | `/auth/login` | Log in with identifier + password |
| POST | `/auth/refresh` | Rotate refresh token, return new token pair |
| POST | `/auth/logout` | Revoke current session |
| POST | `/auth/logout-all` | Revoke all sessions of the current user |

**Events produced:** none required for the core flow. Optional `user.registered` later.
**Product rule enforced:** minimum age 13+.

## 3. Users

**Purpose:** own the account identity and the user directory. Answer "does this user exist,
is the account active, what is their public identity".

**Responsibilities**

- Store username, email, phone, password hash, date of birth, platform role, account
  status (`active`, `suspended`, `deleted`).
- Provide search by username or display name for finding people to connect with. Search
  excludes blocked pairs and suspended accounts.
- Return a minimal public card: id, username, display name, avatar, whether the requester
  is connected or has a pending exchange.
- Never return email, phone, date of birth, or password hash in public responses. The
  authenticated owner may read their own email/phone.
- Account suspension is set by Moderation; suspended users cannot log in or use sockets.

**Owns:** `users` (shared with Authentication as the same table; Users owns profile-facing
account fields, Authentication owns credentials and sessions).
**Exports:** `UsersService.findById`, `findByUsername`, `assertActive`, `search`.
**Depends on:** Blocks (filter search), Redis (cache public cards briefly).

**Planned endpoints**

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/users/search?q=` | Find users by username or display name |
| GET | `/users/:id` | Minimal public card (block-aware) |

## 4. Profiles

**Purpose:** own how a user presents themselves.

**Responsibilities**

- Store display name, bio, avatar URL, cover image URL, preferred locale (`en` or `am`).
- Read and update the current user's profile (`/profiles/me`).
- Upload avatar through the media service. Only image types are allowed, with a size limit
  and a re-encoded or sanitized file name.
- Public profile read applies block rules: a blocked pair gets `404`, not a visible error.
- Date of birth stays in `users`, not in the profile. Display age band (for example
  "13-17" or "18+") only if the product later needs it; do not show the exact birth date.

**Owns:** `profiles`.
**Depends on:** Users, Media, Blocks.
**Exports:** `ProfilesService.getCard(userId)` for use by connections, posts, messages.

**Planned endpoints**

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/profiles/me` | Current user's profile and private account settings |
| PATCH | `/profiles/me` | Update display name, bio, locale |
| POST | `/profiles/me/avatar` | Upload avatar image |
| GET | `/profiles/:username` | Public profile (block-aware) |

**Rules:** Profile visibility follows the platform rules: Public profiles can be found in
search; Connections-only content on the profile is filtered per viewer. Visibility controls
are the same as content visibility.

## 5. Connections

**Purpose:** own the accepted connection graph. Connections are the basis for messaging,
calls, group membership, and feed visibility.

**Responsibilities**

- A connection row exists **only after** a Lemon Exchange is accepted by the recipient.
  There is no endpoint to add a connection directly.
- Store each pair once, normalised (`user_low_id < user_high_id`) with a unique
  constraint, so A-B and B-A cannot both exist.
- List the current user's connections; remove a connection (disconnect) by either side.
- Expose a fast `areConnected(a, b)` and `getConnectionIds(userId)` service used by other
  modules. Cache the check in Redis with short TTL and invalidate on changes.
- Full blocking: Moderation/Blocks calls Connections to remove the connection when a block
  is created. No connection means no messaging, no calls, and no group adds.

**Owns:** `connections`.
**Depends on:** Users, Blocks, Redis.
**Exports:** `ConnectionsService.areConnected`, `listForUser`, `createFromExchange`,
`removeConnection`.

**Planned endpoints**

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/connections` | List my connections |
| DELETE | `/connections/:userId` | Disconnect from a user |

**Events consumed:** `exchange.accepted` (creates the connection) — or Lemon Exchange calls
`createFromExchange` inside the same database transaction as accepting the request.
**Events produced:** `connection.created`, `connection.removed`.

## 6. Lemon Exchange

**Purpose:** the request-and-acceptance flow that creates connections.

**Responsibilities**

- Send a request to a recipient with an optional short message. The recipient must be an
  active user, not the sender, not blocked, and not already connected. Duplicate pending
  requests between the same pair are rejected by a partial unique index.
- Only the recipient can accept or decline. Only the sender can cancel a pending request.
  Any other user gets `403`.
- Accepting a request marks it `accepted`, sets `responded_at`, and creates the connection
  in one database transaction with an outbox event. Declining marks it `declined`.
- A pending request older than a configurable limit (for example 30 days) can be auto-closed
  by a scheduled job in a later milestone; not required for the first version.
- Blocking cancels pending requests between the pair.

**Owns:** `lemon_exchanges`.
**Depends on:** Connections, Users, Blocks.

**Planned endpoints**

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/lemon-exchanges` | Send request `{ recipientId, message? }` |
| GET | `/lemon-exchanges?direction=incoming\|outgoing&status=pending` | List my requests |
| POST | `/lemon-exchanges/:id/accept` | Recipient accepts; creates connection |
| POST | `/lemon-exchanges/:id/decline` | Recipient declines |
| POST | `/lemon-exchanges/:id/cancel` | Sender cancels |

**Events produced:** `exchange.requested`, `exchange.accepted`, `exchange.declined`,
`exchange.cancelled`, `connection.created`.

## 7. Messaging

**Purpose:** private one-to-one and group conversations. Private messaging is restricted
to connections.

**Responsibilities**

- Direct conversations: create or reuse a conversation only when both users are
  connections. The unique `direct_key` prevents duplicate threads.
- Send a message only if the sender is an active member of the conversation and, for direct
  conversations, still connected to the other user (not blocked, no disconnect).
- List conversations ordered by last message. Load message history with cursor pagination.
- Unread state per member uses `last_read_at` on `conversation_members`.
- Messages can be text or an image attachment. Deleted messages keep a tombstone
  (`deleted_at`) so clients can show "message deleted".
- No message content goes to Kafka. Events carry ids only; the notification consumer reads
  what it needs from PostgreSQL. This limits personal data in the event log.

**Owns:** `conversations` (direct type), `conversation_members`, `messages`, `outbox_events`.
**Depends on:** Connections, Blocks, Users, Media, Redis (cache unread counts), Realtime.
**Exports:** `MessagingService.assertMember`, `createSystemMessage`.

**Planned endpoints**

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/conversations` | List my conversations with last message and unread count |
| POST | `/conversations/direct` | Open or create a direct conversation `{ userId }` |
| GET | `/conversations/:id/messages?before=&limit=` | Message history |
| POST | `/conversations/:id/messages` | Send a message (also available over Socket.IO) |
| PATCH | `/conversations/:id/read` | Mark conversation read up to a message |
| DELETE | `/messages/:id` | Delete my message (tombstone) |

**Realtime events:** `message:new`, `message:deleted`, `conversation:updated`.
**Kafka events produced:** `message.created`, `message.deleted`.
**Product rule enforced:** messages only between connections; group membership rules owned
by Groups.

## 8. Groups

**Purpose:** multi-user conversations. Group creators can add only their existing
connections.

**Responsibilities**

- A group is a `conversations` row with `type = 'group'`, a title, optional avatar, and
  `created_by`. Members live in `conversation_members` with a role:
  `owner`, `admin`, `member`.
- Creating a group makes the creator the `owner`. Initial members must all be the
  creator's connections. Adding any user who is not a connection of the adding actor is
  rejected (`403 CONNECTION_REQUIRED`).
- Owner and admins can add members (connections of the actor, not necessarily of the owner),
  remove members, and promote or demote admins. The owner can leave only by transferring
  ownership or deleting the group.
- Any member can leave. Removed or left members keep message history for past messages
  only if their `left_at` is set; they cannot read new messages.
- A user who disconnects or is blocked: the direct rule does not apply to groups, but
  blocking still hides the blocked user's messages and profile in the UI and blocks
  direct messages and calls. Group membership is not automatically removed by a block;
  moderation can handle abuse. This is recorded as an open design question.

**Owns:** `conversations` (group type), `conversation_members`, `messages` (shared with
Messaging).
**Depends on:** Connections, Blocks, Messaging, Users, Media.

**Planned endpoints**

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/groups` | Create group `{ title, memberIds[] }` |
| GET | `/groups/:id` | Group details and members |
| PATCH | `/groups/:id` | Update title/avatar (owner/admin) |
| POST | `/groups/:id/members` | Add members (connections of actor only) |
| DELETE | `/groups/:id/members/:userId` | Remove member or leave |
| PATCH | `/groups/:id/members/:userId/role` | Promote/demote admin (owner) |

**Events produced:** `group.created`, `group.member_added`, `group.member_removed`.

## 9. Calls

**Purpose:** one-to-one audio and video calls between connections, with call history.

**Responsibilities**

- Create a call record in state `ringing` only if caller and callee are connections and no
  block exists. Reject if the callee is already in an active call or has no online socket
  (missed call event can still be recorded).
- Return TURN credentials (time-limited, see `realtime-communication.md`) when the client
  needs relay candidates.
- Signaling (offer, answer, ICE candidates, accept, decline, end) goes over Socket.IO. The
  server relays signaling messages only between the two participants of the call and checks
  that the sender is a participant.
- Ringing timeout (for example 30 seconds) marks the call `missed` and ends it.
- Call records are immutable history: `started_at`, `answered_at`, `ended_at`, status,
  duration computed from timestamps.
- No call audio or video passes through NestJS in the normal path. If TURN relay is used,
  media passes through coturn.

**Owns:** `calls`, short-lived call state in Redis (active call per user, signaling state).
**Depends on:** Connections, Blocks, Users, Realtime, Kafka.
**Exports:** `CallsService.getActiveCall(userId)`.

**Planned endpoints**

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/calls` | Start a call `{ calleeId, type }`; returns call record |
| GET | `/calls/history?cursor=&limit=` | My call history |
| GET | `/calls/:id` | Call details for a participant |
| GET | `/calls/turn-credentials` | Short-lived ICE server list (STUN/TURN) |

**Socket.IO events (see `realtime-communication.md`):** `call:incoming`, `call:accepted`,
`call:declined`, `call:offer`, `call:answer`, `call:ice-candidate`, `call:ended`,
`call:busy`, `call:missed`.
**Kafka events produced:** `call.initiated`, `call.answered`, `call.ended`, `call.missed`.
**Product rule enforced:** calls only between connections.

## 10. Posts

**Purpose:** share text and image posts with Public or Connections-only visibility.

**Responsibilities**

- Create, read, update, and delete posts. Editing is allowed only by the author.
- Visibility: `public` means any authenticated user who is not blocked; `connections` means
  the author and accepted connections only. Every read query applies this filter, including
  cached feeds.
- Feed: posts from the viewer's connections plus the viewer's own posts, ordered by
  `created_at` descending, cursor paginated. Public posts from non-connections are visible
  on the author's public profile, not mixed into the connections feed.
- Cache feed pages in Redis per viewer for a short TTL (for example 30-60 seconds). Delete
  related cache keys on create/update/delete/block/connection change. PostgreSQL stays the
  source of truth.
- A post by a blocked user is hidden in both directions.
- Delete is a soft delete (`deleted_at`) so moderation and reports can still reference it.

**Owns:** `posts`, `outbox_events`.
**Depends on:** Connections, Blocks, Users, Media, Redis.

**Planned endpoints**

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/posts` | Create post `{ body, visibility, mediaUrl? }` |
| GET | `/feed?cursor=&limit=` | Connections feed for the current user |
| GET | `/posts/:id` | Single post (visibility enforced) |
| PATCH | `/posts/:id` | Edit own post |
| DELETE | `/posts/:id` | Soft-delete own post |
| GET | `/users/:id/posts?cursor=` | Posts visible to the viewer on a profile |

**Kafka events produced:** `post.created`, `post.updated`, `post.deleted`.
**Product rule enforced:** Public / Connections-only visibility; block filtering.

## 11. Stories

**Purpose:** 24-hour ephemeral photo or text stories.

**Responsibilities**

- Create a story with visibility (`public` or `connections`) and `expires_at =
  created_at + interval '24 hours'`, set by the database clock.
- Story feed shows unexpired stories from the viewer's connections (and own stories),
  respecting visibility and blocks. Stories are grouped by author.
- Every read filters `expires_at > now()` and `deleted_at IS NULL`. The API never returns
  expired stories even if cleanup has not run yet.
- Cleanup: a scheduled job runs every few minutes, finds expired stories, deletes media
  files, marks rows deleted, and publishes `story.expired`. PostgreSQL `pg_cron` is not
  required; a NestJS interval job guarded by a Redis lock (`SET NX PX`) stops multiple
  instances from doing the same cleanup twice.
- Redis caches active story ids per viewer with a TTL capped at the earliest expiry.
- Story views are not part of the approved requirements and are not implemented.

**Owns:** `stories`.
**Depends on:** Connections, Blocks, Users, Media, Redis.

**Planned endpoints**

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/stories` | Create a 24-hour story `{ caption, mediaUrl?, visibility }` |
| GET | `/stories` | Stories visible to me that have not expired |
| DELETE | `/stories/:id` | Delete own story early |

**Kafka events produced:** `story.created`, `story.expired`.
**Product rule enforced:** expires after 24 hours; Public / Connections-only visibility.

## 12. Communities

**Purpose:** interest communities with administrator-approved membership.

**Responsibilities**

- Create a community; the creator becomes its first administrator (`owner`). A community
  needs a name, description, optional avatar, and category.
- Users request to join. A request is `pending` until an administrator of that community
  approves or rejects it. There is no self-join endpoint.
- Approved membership is stored in `community_members` with role `admin` or `member`.
  Owners/admins can promote members to admin, remove members, or approve pending requests.
- A user can have only one pending request per community (partial unique index) and cannot
  request again while already a member.
- Blocked users: blocked pairs do not see each other in member lists; requests from a user
  who is blocked by an administrator can still be handled by another administrator.
- Community content/feeds are not part of the approved requirements. A community in this
  phase is membership and administration only.

**Owns:** `communities`, `community_membership_requests`, `community_members`.
**Depends on:** Users, Blocks.

**Planned endpoints**

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/communities` | Create community (creator is owner/admin) |
| GET | `/communities?q=&cursor=` | List/search communities |
| GET | `/communities/:id` | Community details and my membership state |
| POST | `/communities/:id/join-requests` | Request membership |
| GET | `/communities/:id/join-requests?status=pending` | List requests (community admin) |
| POST | `/communities/join-requests/:id/approve` | Approve request (community admin) |
| POST | `/communities/join-requests/:id/reject` | Reject request (community admin) |
| DELETE | `/communities/:id/members/:userId` | Leave community or remove member (admin) |
| PATCH | `/communities/:id/members/:userId/role` | Promote/demote admin (owner) |

**Kafka events produced:** `community.membership_requested`, `community.membership_approved`,
`community.membership_rejected`.
**Product rule enforced:** membership requires administrator approval.

## 13. Notifications

**Purpose:** tell users about events they care about, in-app and by device push.

**Responsibilities**

- Consume domain events from Kafka in a dedicated consumer group (for example
  `notifications-worker`). Map each event to recipients: do not notify the actor about
  their own action; do not notify users who are blocked or not allowed to see the content.
- Store one `notifications` row per recipient with a type, actor id, entity reference, and
  a JSON payload that holds ids, not prebuilt sentences. The client renders the text in
  English or Amharic from the user's locale. This avoids storing one sentence in one
  language and makes both languages work.
- In-app delivery: emit `notification:new` to `user:<recipientId>` over Socket.IO.
- Push delivery: register device tokens (`device_tokens`). The push worker sends through
  APNs (iOS) and UnifiedPush/ntfy (Android). **Firebase is not used** because the project
  rules forbid it. See the open question on Android push below.
- Read/unread state: the user can mark one notification read or all read.
- Push delivery failures are retried and do not fail the original action. The notification
  row exists even when push fails.

**Owns:** `notifications`, `device_tokens`, `processed_events`.
**Depends on:** Users, Realtime, push provider client.

**Planned endpoints**

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/notifications?cursor=&limit=` | My notifications (newest first) |
| PATCH | `/notifications/:id/read` | Mark one read |
| POST | `/notifications/read-all` | Mark all read |
| POST | `/devices` | Register or refresh a push endpoint/token |
| DELETE | `/devices/:id` | Remove a device |
| GET | `/notifications/unread-count` | Unread badge count |

**Events consumed:** `exchange.requested`, `exchange.accepted`, `connection.created`,
`message.created`, `group.member_added`, `group.member_removed`,
`community.membership_requested`, `community.membership_approved`,
`community.membership_rejected`, `call.missed`.
**Events produced:** none required.
**Product rule enforced:** in-app and push delivery.

## 14. Moderation

**Purpose:** reporting, blocking, and platform moderation (safety).

**Responsibilities**

- **Blocking:** create and remove blocks for the blocker. A block is full blocking:
  it removes any connection, cancels pending Lemon Exchange requests between the pair,
  hides posts, stories, profiles, and search results in both directions, and blocks
  messages and calls in both directions. Block checks are enforced in every read and
  write path, not only in the UI.
- **Reports:** a user can report another user, a post, a story, a message, or a community
  with a reason and optional details. Duplicate open reports by the same reporter on the
  same target are rejected.
- **Platform moderation:** users with platform role `moderator` list open reports, change
  status (`open`, `reviewing`, `resolved`, `dismissed`), and can suspend accounts through
  Users. Community-level admins are scoped to their own community and are not platform
  moderators.
- **Audit:** reports keep reporter, target reference, status, reviewer, and timestamps.
  Moderator actions are logged with the acting moderator id.
- Moderation publishes events for the notification consumer when action affects a user.

**Owns:** `blocks`, `reports`.
**Depends on:** Users, Connections, LemonExchange, Realtime (force-disconnect blocked user's
call/socket rooms if needed), Kafka.
**Exports:** `BlocksService.isBlocked(a, b)` / `getBlockedIds(userId)` used by all read/write
paths.

**Planned endpoints**

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/blocks` | List users I blocked |
| POST | `/blocks` | Block a user `{ userId }` |
| DELETE | `/blocks/:userId` | Unblock |
| POST | `/reports` | Report a target `{ targetType, targetId, reason, details? }` |
| GET | `/moderation/reports?status=open` | List reports (platform moderator only) |
| PATCH | `/moderation/reports/:id` | Update report status or action (moderator only) |

**Events produced:** `user.blocked`, `user.unblocked`, `report.created`,
`moderation.action_taken`.

## 15. Cross-cutting HTTP rules

- All protected endpoints require a valid access token; public endpoints are only register
  and login.
- Every handler that takes an id checks ownership or membership on the server.
- All list endpoints use cursor pagination and a maximum `limit` (default 20, max 50).
- DTO validation rejects unexpected fields and wrong types with `400`.
- Errors carry a stable code so the Flutter client can localize them in English or
  Amharic.
- Idempotency: accepting a Lemon Exchange twice returns the same result or `409`, and does
  not create two connections. Sending the same Socket.IO event with a duplicate client
  message id is ignored.

## 16. Implementation order suggestion

The recommended order follows dependencies: shared foundation, Auth + Users + Profiles,
Lemon Exchange + Connections + Blocks, Messaging + realtime, Posts + Stories, Groups +
Communities, Notifications + Kafka consumers, Calls + TURN, then moderation and polish.
See the Phase 2 response and `../milestones.md`.
