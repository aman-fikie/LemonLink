# LEMONLINK Real-time Communication

Status: platform design document. The Socket.IO gateway with JWT auth, the Redis adapter,
shared presence, and private messaging events are implemented; see
[realtime-messaging.md](realtime-messaging.md). Kafka consumers are part of the notifications
milestone and WebRTC calls are part of the calls milestone.

## 1. Two different channels

| Need | Mechanism | Why |
| --- | --- | --- |
| Live events for one connected user (new message, notification, incoming call, signaling) | Socket.IO over Nginx, shared across instances with the Redis adapter | A socket is already open; delivery is immediate; works without polling |
| Reliable background work (create notification, push delivery, moderation audit, fan-out) | Kafka topics with consumer groups | Durable, ordered per key, retryable, survives API crashes and restarts |

Socket.IO is for clients that are online now. Kafka is for work that must happen even if no
client is connected and even if the request that triggered it has ended.

## 2. Socket.IO

### 2.1 Connection and authentication

1. The Flutter app connects to `https://<host>/socket.io/` with the access JWT in the
   handshake `auth.token`. It does not send the token in a URL query string.
2. Nginx forwards the WebSocket upgrade to a backend instance (`/socket.io/` location).
3. The gateway verifies the JWT signature, expiry, and session state. It rejects unknown or
   suspended users before accepting the connection.
4. On success the socket joins:
   - `user:<userId>` — always. Used for notifications and incoming calls. A user may have
     several sockets (several devices); all are in the room.
   - `conversation:<conversationId>` — only for conversations the user is an active member
     of, and for direct conversations only while the connection still exists.
   - `call:<callId>` — only the two participants, only while the call is active.
5. On token expiry, the socket is disconnected with a distinct error code (or a re-auth
   event is required) and the app refreshes the access token and reconnects. The server
   enforces this; it does not trust the client to leave.

Room membership is checked against PostgreSQL when joining. A user cannot subscribe to
another user's room by sending arbitrary ids.

### 2.2 Cross-instance delivery

- Each backend instance runs the Socket.IO server. The Redis adapter
  (`@socket.io/redis-adapter`) connects with the shared Redis.
- When instance A emits to room `user:42`, the adapter publishes to Redis; instance B,
  which holds user 42's socket, delivers it. The app code does not care which instance holds
  which socket.
- Redis is required for realtime correctness across instances. If Redis is down, local
  sockets still work but cross-instance and multi-instance behavior is degraded. The health
  endpoint reports Redis as down, and the gateway should reject new connections or log
  loudly rather than pretend cross-instance delivery works.
- No sticky sessions are required because Socket.IO's polling transport can be upgraded and
  the adapter handles broadcasts. Nginx long timeouts keep WebSocket connections open.

### 2.3 Event catalog

Client → server events carry a `clientEventId` for idempotency where they cause a write.

| Event | Direction | Payload (ids only where possible) | Server checks |
| --- | --- | --- | --- |
| `message:send` | client → server | `{ conversationId, clientEventId, body?, mediaUrl? }` | member, direct connection, not blocked, rate limit |
| `conversation:read` | client → server | `{ conversationId, lastReadMessageId }` | membership |
| `typing:start` / `typing:stop` | client → server | `{ conversationId }` | membership; ephemeral, not stored |
| `message:new` | server → client | `{ conversationId, message }` | room: `conversation:<id>` |
| `message:deleted` | server → client | `{ conversationId, messageId }` | room: `conversation:<id>` |
| `conversation:updated` | server → client | `{ conversationId, lastMessage, unreadCount }` | room: `user:<id>` |
| `notification:new` | server → client | `{ notification }` | room: `user:<id>` |
| `presence:update` | server → client | `{ userId, status, lastSeen? }` | sent only to connections |
| `call:incoming` | server → client | `{ callId, callerId, type }` | room: `user:<calleeId>` |
| `call:accepted` / `call:declined` / `call:ended` / `call:busy` | both | `{ callId }` | participant only |
| `call:offer` / `call:answer` | both | `{ callId, sdp }` | participant only |
| `call:ice-candidate` | both | `{ callId, candidate }` | participant only |

- The `message:send` handler writes the message through the same Messaging service as the
  REST endpoint, so rules and events exist in one place.
- Typing indicators and presence are ephemeral. They are not stored in PostgreSQL.
- Each event handler validates the payload (size limits, required ids) and applies a per-user
  rate limit in Redis.

### 2.4 Disconnect and presence cleanup

- On disconnect, the gateway removes the socket from its rooms and schedules presence
  cleanup. If the user has no other socket after a short grace period (for example 30
  seconds), the user is marked offline and `last_seen` is stored.
- The grace period stops rapid reconnects from flapping the online status.
- Presence is stored in Redis (`presence:user:<id>`, `last_seen:<id>`). If an instance
  crashes, open sockets drop and the adapter cleans room membership; keys have TTLs so
  stale presence cannot live forever.
- Presence is informational only. It never grants permission.

## 3. Kafka asynchronous events

### 3.1 Topics

The broker is a single-node KRaft broker. A topic is created by a small admin script at
startup or by the first producer with the right settings. All topics use 3 partitions for
the local demo and replication factor 1. Names are constants in one TypeScript file.

| Topic | Key | Producer | Events | Consumers |
| --- | --- | --- | --- | --- |
| `connection.events` | sorted user pair | Connections, Lemon Exchange | `exchange.requested`, `exchange.accepted`, `exchange.declined`, `exchange.cancelled`, `connection.created`, `connection.removed`, `user.blocked`, `user.unblocked` | notifications-worker, cache invalidator |
| `messaging.events` | `conversationId` | Messaging, Groups | `message.created`, `message.deleted`, `group.created`, `group.member_added`, `group.member_removed` | notifications-worker |
| `content.events` | `authorId` | Posts, Stories | `post.created`, `post.updated`, `post.deleted`, `story.created`, `story.expired` | notifications-worker, feed-cache invalidator |
| `community.events` | `communityId` | Communities | `community.membership_requested`, `community.membership_approved`, `community.membership_rejected` | notifications-worker |
| `call.events` | `callId` | Calls | `call.initiated`, `call.answered`, `call.ended`, `call.missed` | notifications-worker (missed call notice), call audit |
| `moderation.events` | `targetType:targetId` | Moderation | `report.created`, `moderation.action_taken` | audit logger (later), notifications-worker if action affects a user |

Each event has a common envelope:

```json
{
  "eventId": "uuid",
  "eventType": "message.created",
  "eventVersion": 1,
  "occurredAt": "2026-12-15T19:00:00Z",
  "producer": "messaging",
  "key": "conversation-uuid",
  "payload": {
    "conversationId": "uuid",
    "messageId": "uuid",
    "senderId": "uuid"
  }
}
```

Rules for payloads:

- Events carry ids and small metadata, not full message bodies or private profile data. A
  consumer reads current data from PostgreSQL when it needs content.
- `eventId` is generated when the outbox row is created and stays stable across retries.
- `eventVersion` lets consumers handle a changed schema later.
- Adding a new consumer group does not change producers.

Dead-letter topics: `<topic>.dlq`. A consumer retries a failed event a limited number of
times with backoff. After that it writes the event to the DLQ and logs an error. A poison
event must not block a partition forever.

### 3.2 Outbox producer

Writing to PostgreSQL and sending to Kafka directly can lose the event if the process crashes
between the two. The project uses a transactional outbox:

1. In the same SQL transaction as the state change (for example accepting an exchange and
   creating the connection), insert a row into `outbox_events` with topic, key, envelope
   JSON, and `published_at = NULL`.
2. A publisher timer (every 1–2 seconds, in every backend instance, coordinated with
   `SELECT ... FOR UPDATE SKIP LOCKED LIMIT 50`) reads unpublished rows, sends each to
   Kafka, then sets `published_at`.
3. If the process crashes after Kafka accepts the event but before the row is marked sent,
   the event is sent again. That is "at least once" delivery. Consumers must be idempotent.
4. Failed sends leave the row unpublished for the next attempt. After many failures, log an
   error; the row is not lost.

The publisher runs in the backend process for this project. A separate worker service is an
option later if publishing becomes heavy.

### 3.3 Consumers and idempotency

- Each consumer group has its own logical name (for example `notifications-worker`). Every
  backend instance starts the same consumers in that group. Kafka assigns partitions so each
  event is processed once by one instance at a time.
- Before applying an event, the consumer inserts `(eventId, consumerGroup)` into
  `processed_events` inside the same transaction as its side effect. If the insert conflicts,
  the event was already handled: skip it and commit the offset.
- If processing throws, the event is not marked processed; the consumer retries with
  backoff according to the KafkaJS retry policy. After the retry limit, it publishes to the
  DLQ and continues.
- Offsets are committed only after the database transaction commits. Consumer lag is
  visible with Kafka's consumer group tool.

### 3.4 Planned consumer groups

| Consumer group | Subscribes to | Work |
| --- | --- | --- |
| `notifications-worker` | connection, messaging, community, call events | Create `notifications` rows for recipients (not the actor, not blocked users), emit `notification:new` over Socket.IO |
| `push-worker` | new notification rows via `notifications` polling or a notification event | Send APNs / UnifiedPush push messages to registered device tokens, retry failures |
| `cache-worker` | connection, content events | Delete affected Redis cache keys (feed, profile cards) |
| `audit-worker` (later) | moderation, call events | Append lightweight audit records for moderation actions and call summaries |

At the start, in-app notification delivery and push can be one consumer (`notifications-worker`
writes the row, emits over Socket.IO, and passes the push job to `push-worker`). This keeps
the first version small.

### 3.5 What is not async

- Login, accepting an exchange, sending a message, creating a post: the database change is
  synchronous so the HTTP response is accurate.
- Only the side effects (notification rows, push, cache invalidation, feed fan-out) are async.
- If Kafka is down, the database action still succeeds and the outbox keeps the events for
  later. The UI should not claim the notification was delivered; the outbox will publish
  when Kafka returns.

## 4. WebRTC one-to-one calls

### 4.1 Scope and rules

- Only audio and video, one-to-one, between accepted connections.
- The server checks the connection and block state when the call is created and when the
  callee accepts. Calls are rejected if either user is suspended or blocked.
- Group calls and recording are not in scope.
- All signaling travels over Socket.IO. The backend never carries audio/video RTP in the
  normal case; only coturn relays media when a direct path fails.

### 4.2 Signaling flow

```mermaid
sequenceDiagram
    participant A as Caller app
    participant S as NestJS gateway (Socket.IO + Redis adapter)
    participant B as Callee app
    participant T as coturn (STUN/TURN)

    A->>S: REST POST /calls {calleeId, type}
    S->>S: check connection + block, create call row (ringing)
    S-->>A: callId + ICE servers (STUN/TURN credentials)
    S-->>B: call:incoming {callId, callerId, type}
    B->>S: call:accepted {callId}
    S-->>A: call:accepted {callId}
    par WebRTC negotiation
        A->>T: gather candidates (STUN) / allocate relay (TURN)
        B->>T: gather candidates
        A->>S: call:offer {callId, sdp}
        S-->>B: call:offer {callId, sdp}
        B->>S: call:answer {callId, sdp}
        S-->>A: call:answer {callId, sdp}
        A->>S: call:ice-candidate {callId, candidate}
        S-->>B: call:ice-candidate {callId, candidate}
        B->>S: call:ice-candidate {callId, candidate}
        S-->>A: call:ice-candidate {callId, candidate}
    end
    Note over A,B: Media flows peer-to-peer, or through TURN relay if direct fails
    A->>S: call:ended {callId}
    S-->>B: call:ended {callId}
    S->>S: update call row + outbox call.ended
```

Rules:

- The callee's app shows an incoming call UI from `call:incoming`. If the callee is offline,
  the server records `missed` after the ring timeout and emits a missed-call notification
  event.
- Ring timeout: 30 seconds (configurable). If no accept/decline arrives, the call becomes
  `missed` and both sides receive `call:ended` with reason `timeout`.
- Decline sends `call:declined` → state `declined`. Busy (callee already in an active call)
  sends `call:busy`.
- ICE candidates can arrive before the offer/answer; the client buffers them.
- The server does not inspect SDP contents. It only relays between the two call
  participants and rate-limits the messages. It checks that the sender's socket belongs to
  a participant of that active call.
- Both phones must have camera and microphone permissions (declared later in
  `AndroidManifest.xml` and `Info.plist`).

### 4.3 Call state machine

`ringing` → `accepted` → `ended`
`ringing` → `declined`
`ringing` → `missed` (timeout or callee offline)
`ringing` → `cancelled` (caller hangs up before answer)
`accepted` → `failed` (WebRTC connection error reported by either side)

Only the caller or callee can move the state. Transitions are validated server-side and
written in `calls`.

### 4.4 STUN and TURN requirements

- **STUN** lets each device learn its public address and port, so two devices can try a
  direct peer-to-peer path. It is not enough behind symmetric NAT or some mobile carrier
  networks.
- **TURN** relays encrypted media through a server when a direct path fails. Without TURN,
  calls fail for a significant share of users on mobile data. The project therefore needs
  self-hosted TURN (coturn), not only a public STUN server.
- **Deployment:** coturn runs as a Compose service in the calls milestone:
  - Listening ports: 3478 (STUN/TURN UDP and TCP), 5349 (TURNS/TLS, optional at first),
    relay UDP range (for example 49160–49200).
  - `use-auth-secret` mode: the backend creates short-lived credentials with HMAC-SHA1 over
    `expiry:userId` using `TURN_SECRET`. Credentials expire (for example 1 hour), so leaked
    credentials have limited value.
  - On Linux hosts, TURN needs host networking or a wide UDP port mapping. Docker Desktop
    on Windows/macOS can make relay candidates unreachable from outside; this must be
    tested on the actual demo network before claiming calls work.
  - The realm and external IP must be configured for the network where the demo runs.
- **ICE server list** returned by `GET /api/v1/calls/turn-credentials` includes:
  - `stun:turn.lemonlink.local:3478`
  - `turn:turn.lemonlink.local:3478?transport=udp` (and TCP fallback)
  with the temporary username and credential.

### 4.5 Limits and privacy notes

- Calls need both clients online at the same moment. Signaling state lives in Redis with a
  short TTL, and the durable call record is in PostgreSQL.
- No call audio or video is recorded. No transcript is created.
- Call events sent to Kafka contain call ids and user ids only, not media or SDP.
- TURN relays encrypted media; the relay cannot read the media content, but it can see
  metadata such as source/destination addresses and traffic volume. Document this in privacy
  notes.
