# Real-time Private Messaging

Status: implemented in the private messaging milestone.

Code:

- Gateway: `backend/src/realtime/realtime.gateway.ts`
- Redis Socket.IO adapter: `backend/src/realtime/redis-io.adapter.ts`
- Shared presence: `backend/src/realtime/presence.service.ts`
- In-process bus REST → gateway: `backend/src/realtime/realtime.bus.ts`
- Messaging rules: `backend/src/messaging/`
- Flutter client: `mobile/lib/features/messaging/`

The platform design for all realtime features is in
[realtime-communication.md](realtime-communication.md). This document covers what
exists now for private messaging.

## 1. Architecture

```mermaid
flowchart LR
    A[Flutter app] -->|REST /api/v1| N[Nginx]
    A -->|Socket.IO /socket.io/| N
    N --> B1[backend-1]
    N --> B2[backend-2]
    B1 --> P[(PostgreSQL)]
    B2 --> P
    B1 <-->|pub/sub rooms and presence| R[(Redis)]
    B2 <-->|pub/sub rooms and presence| R
    B1 --> O[outbox_events]
    B2 --> O
```

- Every backend instance runs the NestJS HTTP API and the Socket.IO gateway.
- The gateway uses `@socket.io/redis-adapter` with two dedicated Redis connections
  (publish and subscribe), created from the shared `RedisService` settings in
  `main.ts`. A room emit on `backend-1` reaches a socket on `backend-2` through Redis,
  so Nginx needs no sticky sessions. `nginx.conf` already proxies `/socket.io/` with
  WebSocket upgrade and long timeouts.
- When Redis is unreachable at startup, `RedisIoAdapter` logs a warning and keeps the
  local adapter: single-instance realtime keeps working, presence reports offline, and
  health checks report Redis down. Cross-instance delivery is degraded, not faked.

## 2. Authentication and socket lifecycle

1. The Flutter client connects to `<API origin>/socket.io/` over WebSocket with the
   access JWT in the handshake field `auth.token` (never in the URL).
2. A namespace middleware (`server.use` in `afterInit`) calls
   `AuthService.authenticateSocketToken(token)`: it verifies the JWT signature and
   expiry, then checks the session row in PostgreSQL and that the user is active.
   Failures reject the handshake with `connect_error` and one of `UNAUTHORIZED`,
   `TOKEN_EXPIRED`, `INVALID_TOKEN`, or `SESSION_REVOKED`.
3. On success the socket joins `user:<userId>` and every active direct conversation
   room `conversation:<conversationId>` (blocked pairs are excluded). A user may have
   several sockets; all receive events.
4. A timer disconnects the socket when the access token expires and emits
   `auth:expired`. The Flutter client listens for `auth:expired` and reconnects with a
   fresh access token through `AuthController.withAccessToken`.
5. On disconnect, if the user has no remaining socket in `user:<id>`, presence is
   marked offline (with a `lastSeen` timestamp) and `presence:update` is sent to the
   user's connections.

## 3. Rooms and cross-instance delivery

| Room | Members | Used for |
| --- | --- | --- |
| `user:<userId>` | All sockets of one user | `conversation:updated`, `presence:update` |
| `conversation:<conversationId>` | Sockets of the two active members | `message:new`, `message:deleted`, `message:read`, `message:delivered` |

- On `message.created`, the gateway also runs `socketsJoin` for both users' sockets on
  the conversation room. A conversation opened while both users are already online
  therefore receives live events without reconnecting.
- REST writes publish an event on the in-process `RealtimeBus` after the database
  transaction commits. The gateway on that instance turns the bus event into room
  emits; the Redis adapter carries them to sockets on other instances.
- The bus carries only events generated locally. Every instance runs its own gateway
  and adapter, so any instance that handled the REST request fans out to all sockets.
- Kafka (`messaging.events`) is written through the transactional outbox in the same
  transaction as `message.created` / `message.deleted`. Kafka consumers are part of
  the notifications milestone; this milestone uses Kafka events only for later
  notification and fan-out work, not for live Socket.IO delivery.

## 4. Presence in Redis

| Key | Value | TTL | Notes |
| --- | --- | --- | --- |
| `presence:user:<userId>` | `1` | 90 s | Set on connect, refreshed by the socket heartbeat every 30 s, deleted when the last socket disconnects |
| `presence:last_seen:<userId>` | ISO timestamp | 30 days | Written when the user goes offline (smoke retention only; see open decisions) |

- Presence is shared, so `GET /conversations` reports `otherUser.online` from Redis on
  any instance.
- Presence is informational only. It never grants permission. If Redis is down, checks
  return offline instead of failing the request.
- New messages check presence inside the send flow: if the recipient is online, the
  message row is inserted with `delivered_at = now()` (`status: delivered`).
- `presence:update` is sent only to the user's accepted connections
  (`ConnectionsService.listConnectedUserIds`).

## 5. Event catalog

All client → server handlers validate the payload and enforce the same rules as the
REST endpoints through `MessagingService`. Acknowledgments use one envelope:
`{ "ok": true, "data": ... }` or
`{ "ok": false, "error": { "code": "...", "message": "..." } }`.

| Event | Direction | Payload | Server checks |
| --- | --- | --- | --- |
| `message:send` | client → server | `{ conversationId, body, clientEventId? }` | UUID, body 1–4000 chars after trim, clientEventId ≤ 128; member, connection, block; idempotent per `clientEventId` |
| `conversation:read` | client → server | `{ conversationId, lastReadMessageId? }` | member, block, anchor belongs to conversation |
| `conversation:join` | client → server | `{ conversationId }` | member and not blocked; joins the conversation room |
| `message:new` | server → client | `{ conversationId, message }` | conversation room |
| `message:deleted` | server → client | `{ conversationId, messageId }` | conversation room |
| `message:read` | server → client | `{ conversationId, readerId, messageIds, readAt }` | conversation room |
| `message:delivered` | server → client | `{ conversationId, messageIds, deliveredAt }` | conversation room |
| `conversation:updated` | server → client | `{ conversationId }` | both users' rooms |
| `presence:update` | server → client | `{ userId, status: "online" \| "offline", lastSeen }` | rooms of the user's connections |
| `auth:expired` | server → client | none; socket is disconnected after | socket |

`message:send` and `conversation:read` acknowledge with the message / read receipt
object in `data`; errors use the `error.code` values from
[../api/private-messaging.md](../api/private-messaging.md).

Not implemented in this milestone: typing indicators (`typing:start` /
`typing:stop`), per-user socket rate limiting, and `notification:new` (notifications
milestone). These are listed in the platform design document.

## 6. Message flow

```mermaid
sequenceDiagram
    participant A as Sender app
    participant API as NestJS REST
    participant DB as PostgreSQL
    participant G as Gateway + Redis adapter
    participant B as Recipient socket

    A->>API: POST /conversations/:id/messages
    API->>DB: tx: lock conversation, check member/connection/block, insert message, touch conversation, insert outbox message.created
    DB-->>API: commit
    API->>G: bus message.created
    G->>B: message:new + conversation:updated (via Redis if on another instance)
    API-->>A: 201 message (delivered if recipient online)
    B->>API: PATCH /conversations/:id/read
    API->>DB: tx: mark incoming read, update last_read_at
    API->>G: bus messages.read
    G-->>A: message:read + conversation:updated
```

- Sending through REST is the path used by the Flutter app so the sender gets an
  authoritative response even if the socket is reconnecting. `message:send` over
  Socket.IO calls the same `MessagingService.sendMessage` and is covered by tests for
  socket-first clients.
- REST loading of history marks incoming messages delivered and publishes
  `message:delivered` to the conversation room.

## 7. Flutter integration

- `SocketIoMessagingRealtimeClient`
  (`mobile/lib/features/messaging/application/realtime_client.dart`) wraps
  `socket_io_client` with the access token in `auth` and WebSocket transport.
- `MessagingRealtimeManager` keeps one shared connection per app session, refreshes
  the token through `AuthController.withAccessToken`, and reconnects on
  `auth:expired`.
- `ConversationListController` listens for `conversation:updated`, message events and
  presence, and reloads the list silently. It shows a "Connection lost. Reconnecting…"
  banner when the socket is down.
- `ChatController` loads conversation and history over REST, marks incoming messages
  read, appends `message:new`, applies `message:deleted`, and updates delivery/read
  indicators from `message:delivered` and `message:read`. On reconnect it reloads the
  latest page silently and merges missed messages.
- Sending and deleting use REST so errors (for example `CONNECTION_REQUIRED` after a
  disconnect) are shown as localized messages. Loading works over REST even while the
  socket is reconnecting.

## 8. Security summary

- Only established connections can open a conversation or send messages
  (`CONNECTION_REQUIRED`).
- Blocked pairs cannot send or read (`MESSAGING_BLOCKED`); blocked conversations are
  hidden from the list.
- Only active members can read messages, mark read, join the room, or receive room
  events. Non-members get `CONVERSATION_NOT_FOUND` (404).
- Only the sender can delete a message (`MESSAGE_FORBIDDEN`).
- Socket handshakes verify the JWT and the active session; expired tokens disconnect
  the socket. Logout also disconnects the socket from the Flutter app.
- Outbox payloads carry ids only, never message text.

## 9. Verification and limits

Tests: `backend/src/messaging/messaging.http.spec.ts` (25 tests with in-memory
repositories) and `backend/src/realtime/realtime.gateway.spec.ts` (10 tests with a
real Socket.IO server and `socket.io-client`), plus
`mobile/test/messaging_test.dart` (17 widget tests).

Not verified in this environment:

- The Redis Socket.IO adapter across two live backend instances. Docker and Redis are
  not running on the development machine, so multi-instance delivery through Redis
  was not executed. The gateway tests use the single-instance in-memory adapter; a
  Compose run with `backend-1` and `backend-2` behind Nginx is still needed to confirm
  cross-instance delivery, presence shared through Redis, and the live PostgreSQL
  migration.
- `004_messaging.sql` was not applied to a live PostgreSQL database for the same
  reason. Repository SQL is covered only through the fakes.
