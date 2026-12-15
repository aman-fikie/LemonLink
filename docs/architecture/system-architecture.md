# LEMONLINK System Architecture

Status: Phase 2 design document. This document describes the planned system. It does not
mean that the features are implemented. Milestone 1 (`docs/architecture.md`) covers the
infrastructure that already exists.

## 1. Purpose and scope

LEMONLINK is a mobile social application for Android and iOS. Users connect, share posts
and 24-hour stories, message their connections, join communities, and make one-to-one audio
and video calls. The app supports Amharic and English. The minimum age is 13+.

This document describes the full path from the Flutter app to the NestJS API, the data
services, and the edge proxy. It also explains how Docker Compose organizes the stack.

Related documents:

- `backend-modules.md` — the feature modules and their responsibilities.
- `scaling-strategy.md` — horizontal scaling, PostgreSQL replication, Redis, and Compose.
- `realtime-communication.md` — Socket.IO, Kafka, and WebRTC signaling.
- `../database/database-design.md` — entities, relationships, and constraints.
- `security-architecture.md` — authentication, authorization, privacy, and safety.
- `technology-decisions.md` — decisions with reasons and alternatives.

## 2. Architecture principles

1. **The approved stack is fixed.** Flutter, NestJS, PostgreSQL, Redis, Kafka, Nginx,
   Docker, Docker Compose, WebRTC. No component is replaced.
2. **The backend is stateless.** A backend instance keeps no user session or uploaded file in
   its own memory. Shared state lives in PostgreSQL (durable data) and Redis (short-lived
   data). Any instance can serve any request.
3. **PostgreSQL is the source of truth.** Cache and events never replace the database.
4. **Modular monolith.** One NestJS application with clear module boundaries. It is simple
   to run and test, and it can scale horizontally as copies of the same image.
5. **Asynchronous work uses Kafka.** Slow or retryable work goes through Kafka events, not
   inside the HTTP request where possible.
6. **No RAG, no Firebase.** No component uses them.
7. **One entry point.** Clients talk only to Nginx. Backend instances are not published to
   the host in Docker Compose.
8. **Honest scope.** Docker containers starting is not the same as production readiness.
   Failover, backups, monitoring, and hardening are separate work and are listed as limits
   or open questions.

## 3. High-level view

```mermaid
flowchart TB
    subgraph Client["Flutter app (Android / iOS)"]
        UI["Screens (Riverpod state, GoRouter)"]
        REST["REST client"]
        RT["Socket.IO client"]
        RTC["WebRTC engine"]
    end

    subgraph Edge["Nginx :8080 (host)"]
        PROXY["Reverse proxy + least_conn"]
    end

    subgraph API["NestJS API (stateless instances)"]
        B1["backend-1 :3000"]
        B2["backend-2 :3000"]
        MOD["Feature modules + shared services"]
    end

    subgraph Data["Data and services"]
        PG[("PostgreSQL primary (read/write)")]
        PGR[("PostgreSQL replica (hot standby)")]
        RD[("Redis (cache, presence, Socket.IO adapter)")]
        KF[("Kafka (topics, consumers)")]
        MED["Shared media volume"]
        TURN["coturn STUN/TURN (calls milestone)"]
    end

    UI --> REST --> PROXY
    UI --> RT --> PROXY
    RTC -.->|"signaling over Socket.IO"| RT
    RTC -.->|"media (P2P or relay)"| TURN
    PROXY --> B1
    PROXY --> B2
    B1 --- MOD
    B2 --- MOD
    MOD --> PG
    PG -.->|"WAL streaming"| PGR
    MOD --> RD
    MOD --> KF
    MOD --> MED
    MOD -.->|"time-limited TURN credentials"| TURN
```

## 4. Client: Flutter application

| Concern | Planned choice |
| --- | --- |
| UI framework | Flutter (Android + iOS) |
| State management | Riverpod providers for auth state, feeds, conversations, presence |
| Navigation | GoRouter with route guards that redirect unauthenticated users |
| REST calls | HTTP client with JSON, access token in the `Authorization` header |
| Real-time | `socket_io_client` connected to Nginx at `/socket.io/` |
| Call media | WebRTC (`flutter_webrtc`), signaling over Socket.IO |
| Token storage | Platform secure storage (`flutter_secure_storage`) |
| Localization | ARB files, `flutter gen-l10n`, English (`en`) and Amharic (`am`) |

Client rules:

- The client never trusts a local role flag for security. All rules are enforced on the
  server. The client only hides controls it knows the user cannot use.
- The client shows server error codes with localized messages. It does not build text from
  raw server strings, so both languages work the same way.
- The client does not store the user's date of birth or email in ordinary preference
  storage. Tokens go in secure storage.
- Screens follow the approved Stitch designs (`docs/design/reference/`). Dark theme is the
  primary direction. UI work must not redesign layouts without a reason.

**Verification note:** Flutter was not installed on the machine that prepared Milestone 1.
The existing mobile shell is unverified. This limitation stays until a Flutter SDK runs
`flutter pub get`, `flutter gen-l10n`, and `flutter test`.

Feature folders in `mobile/lib/features/` will follow the backend domains (auth, profile,
connections, messages, groups, calls, posts, stories, communities, notifications, safety).

## 5. Edge: Nginx reverse proxy

Nginx is the only published HTTP entry point (host port `NGINX_PORT`, default 8080).

- `upstream lemonlink_api` lists backend instances. Current config uses `least_conn` with
  `backend-1:3000` and `backend-2:3000`.
- `/socket.io/` is proxied with WebSocket upgrade headers and a long read timeout.
- All other paths go to the same upstream. NestJS applies the global prefix `/api/v1`.
- `client_max_body_size 25m` limits upload size.
- Nginx sets `X-Forwarded-For` and `X-Forwarded-Proto` so the API can log the real client
  address and know the original scheme.
- If an upstream fails, Nginx retries the next one (`proxy_next_upstream` for REST,
  `max_fails` / `fail_timeout` for servers).

Nginx does not check application rules. It does not authenticate users. It only routes and
buffers traffic. See `scaling-strategy.md` for limits and the third-instance procedure.

## 6. Backend: NestJS API

### 6.1 Structure

NestJS runs as a modular monolith. Planned feature modules:

Authentication, Users, Profiles, Connections, Lemon Exchange, Messaging, Groups, Calls,
Posts, Stories, Communities, Notifications, Moderation.

Shared parts (not feature modules):

- **Config** — environment variables, validation at start.
- **Infra** — PostgreSQL pool (`pg`), Redis client (`ioredis`), Kafka client (`kafkajs`).
- **Common** — guards, decorators, DTO validation, error filter, pagination helpers.
- **Health** — `/api/v1/health` and `/api/v1/health/live`.
- **Realtime** — one Socket.IO gateway for messages, notifications, presence, and calls.
- **Events** — outbox publisher and Kafka consumers.
- **Media** — upload validation and storage on the shared volume.

Details are in `backend-modules.md`.

### 6.2 API conventions

- Base path: `/api/v1`.
- Format: JSON. Errors use a stable error code and HTTP status, for example
  `401 AUTH_TOKEN_EXPIRED` or `403 CONNECTION_REQUIRED`.
- Authentication: Bearer access token (JWT). Refresh token rotates on each use.
- Validation: DTO classes with `class-validator`. Unknown fields are rejected.
- Pagination: cursor based (`?cursor=&limit=`), so feeds and message lists stay stable
  while new items arrive.
- Documentation: Swagger/OpenAPI generated from NestJS decorators, added with the auth
  milestone. A Postman collection mirrors the main flows.
- Instance identity: every response has `X-Lemonlink-Instance` for the load-balancing demo.

### 6.3 Request path (REST)

```mermaid
sequenceDiagram
    participant App as Flutter app
    participant Nginx
    participant API as NestJS instance
    participant PG as PostgreSQL primary
    participant Redis
    participant Kafka

    App->>Nginx: HTTPS/HTTP request with access token
    Nginx->>API: choose backend by least_conn
    API->>API: validate token, check block/connection rules
    API->>PG: read/write data inside a transaction
    PG-->>API: rows / commit
    API->>Redis: update cache or presence when needed
    API->>PG: write outbox event in the same transaction
    API-->>App: JSON response + X-Lemonlink-Instance
    Note over API,Kafka: A publisher sends outbox rows to Kafka, at least once
```

### 6.4 Request path (Socket.IO)

1. The app opens a Socket.IO connection to Nginx (`/socket.io/`) with the access token.
2. Nginx forwards the WebSocket upgrade to one backend instance.
3. The backend verifies the token, joins the socket to `user:<id>`, and updates presence
   in Redis.
4. All instances share rooms through the Socket.IO Redis adapter. A publish on instance A
   reaches a socket held by instance B.
5. On disconnect, presence changes after a short grace period. See
   `realtime-communication.md`.

### 6.5 Request path (one-to-one call)

1. Caller sends `POST /api/v1/calls` to create a call record. The server checks that both
   users are connections and neither has blocked the other.
2. The server emits `call:incoming` to the callee's room through the Redis adapter. The
   caller gets short-lived TURN credentials if needed.
3. Answering starts WebRTC negotiation. Offer, answer, and ICE candidates travel over
   Socket.IO only. Audio and video media go peer-to-peer, or through the TURN relay when a
   direct path fails.
4. Call end events produce Kafka events and call history records. The media never passes
   through NestJS in the normal case.

## 7. Data layer

| Store | Role | Why |
| --- | --- | --- |
| PostgreSQL primary | Durable system of record: users, posts, messages, communities, reports, etc. | Relational data with strong consistency and transactions |
| PostgreSQL replica | Hot standby, streaming WAL from the primary; can serve read-only queries | Durability copy and read scaling path; manual failover only |
| Redis | Cache-aside for hot reads, shared online presence, Socket.IO adapter, short-lived call state | Low-latency shared state across stateless instances |
| Kafka | Durable event log for notifications, feeds, moderation, call events and other async work | Events survive restarts and are processed by one consumer group member at a time |
| Shared Docker volume | Uploaded images (avatars, post/story media) for the single-host Compose deployment | No paid object storage needed for the demo |
| PostgreSQL tables | `outbox_events` and `processed_events` | Reliable publish after commit and idempotent consumers |

The replica is **not** used for writes. The API currently connects to the primary only. Read
routing to the replica is a later step and needs its own connection pool and replication-lag
check. There is no automatic failover. See `scaling-strategy.md`.

Cache rules:

- PostgreSQL stays authoritative. A cache miss reads PostgreSQL and fills Redis.
- Writes update PostgreSQL first, then delete affected cache keys.
- Safe TTLs (for example 60 seconds for feeds) limit stale data if deletion fails.
- Visibility and block rules are checked before cached results are returned to a different
  user. A cached post is never served to a user who may not see it.

## 8. Asynchronous processing with Kafka

- Every important state change also writes an event to `outbox_events` in the same database
  transaction. A publisher process reads new outbox rows, sends them to Kafka, and marks
  them sent. This prevents losing an event when the API crashes after commit.
- Consumers run inside backend instances in named consumer groups. Kafka gives each event
  to one member of a group, so adding an instance adds a consumer without double handling.
- Consumers are idempotent: they record `event_id` in `processed_events` before applying
  the side effect. A redelivered event is ignored.
- User-visible notifications are written to PostgreSQL and then pushed to the user's
  Socket.IO room and to the device push provider.

Topic list, producers, and consumers are in `realtime-communication.md`.

## 9. WebRTC and STUN/TURN

- One-to-one audio/video calls between connections only.
- Signaling over authenticated Socket.IO.
- Self-hosted coturn provides STUN and TURN. STUN finds a direct network path. TURN relays
  media when both users sit behind restrictive network address translation (NAT).
- TURN credentials are time-limited and created by the backend with a shared secret. They
  are not static environment credentials sent to clients.
- TURN is added as a Compose service in the calls milestone, not before it is tested.

Details are in `realtime-communication.md`.

## 10. Docker Compose organization

Docker Compose is how the local and demo environment starts. Each service runs in its own
container on the bridge network `lemonlink_net`.

| Service | Image | Job | Depends on |
| --- | --- | --- | --- |
| `postgres-primary` | `postgres:16-alpine` | Read/write database, WAL source for replication | — |
| `postgres-replica` | `postgres:16-alpine` | Hot standby; `pg_basebackup` on first start, then streams WAL | postgres-primary healthy |
| `redis` | `redis:7-alpine` | Cache, presence, Socket.IO adapter | — |
| `kafka` | Local build (`infrastructure/kafka`, Apache Kafka 3.9 KRaft) | Event broker | — |
| `backend-1`, `backend-2` | Local build (`backend/Dockerfile`) | Identical API instances, different `INSTANCE_ID` | primary, Redis, Kafka healthy |
| `nginx` | `nginx:1.27-alpine` | Single HTTP entry point and load balancer | both backends healthy |

Compose details:

- **Configuration:** secrets and tunables come from `.env` (template `.env.example`).
  Defaults in the file exist only for local development and must not be used in a real
  deployment.
- **Health checks:** every service has a health check. `depends_on` uses
  `condition: service_healthy` so startup order reflects real readiness.
- **Named volumes:** `pg_primary_data`, `pg_replica_data`, `redis_data`, `kafka_data`, and
  later `media_uploads` (mounted into backend instances and Nginx for read-only serving).
- **No host ports for backends:** only Nginx, the databases, Redis, and Kafka's external
  listener are published for development tools.
- **Scaling:** adding a third backend is a new service block plus an upstream line. Do not
  use `docker compose up --scale backend-1=3` for the demo, because Nginx lists fixed
  service names and the container name would conflict. `scaling-strategy.md` explains the
  explicit method and the dynamic DNS alternative.
- **Future services (later milestones):** `coturn` for STUN/TURN. A dedicated worker
  container is optional; consumers start with the backend instances.
- **What Compose does not provide:** automatic database failover, backups, TLS certificates,
  or a multi-host cluster. It is a single-host development and demo stack.

## 11. Environment and configuration

| Variable group | Examples | Used by |
| --- | --- | --- |
| Database | `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_POOL_MAX` | Backend |
| Replication | `POSTGRES_REPLICATION_PASSWORD` | Primary init script, replica bootstrap |
| Redis | `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD` | Backend, Socket.IO adapter |
| Kafka | `KAFKA_BROKERS`, `KAFKA_CLIENT_ID` | Backend producers and consumers |
| Auth | `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_TTL` | Auth module (planned names) |
| Edge | `NGINX_PORT`, `CORS_ORIGINS` | Nginx, backend |
| Push | APNs key/topic; UnifiedPush endpoint settings | Notification module (planned) |
| Calls | `TURN_SECRET`, `TURN_URLS` | Calls module, coturn |

Secrets never go into source control. `.env` is ignored by Git; `.env.example` documents
names only.

## 12. Out of scope and honest limits

- No RAG, no Firebase, no paid service is required.
- No automatic database failover. The replica is a standby copy, not a tested failover
  mechanism.
- No distributed transactions across PostgreSQL, Redis, and Kafka. The outbox removes the
  main loss case; consumers are idempotent.
- Single Kafka broker in Compose, replication factor 1. This is for local demonstration, not
  fault tolerance.
- Single Redis node. Redis data loss is acceptable for cache and presence, not for durable
  records.
- Media volume works on one Docker host only. Multiple hosts would need a shared object
  store such as MinIO, which is not required for the demo and must not be added silently.
- This design is not production-ready just because containers start. Production needs TLS,
  secrets management, monitoring, backups, failover testing, and load testing.

## 13. Summary

Flutter handles the user interface, local state, REST, Socket.IO, and WebRTC. Nginx is the
only entry point and balances traffic across identical stateless NestJS instances. NestJS
organizes features as modules, writes durable data to the PostgreSQL primary, uses Redis for
shared cache and presence, and publishes domain events through Kafka using an outbox.
PostgreSQL streams WAL to a hot-standby replica for durability and future read scaling.
One-to-one calls use WebRTC with Socket.IO signaling and self-hosted STUN/TURN. Docker
Compose connects these pieces on one host for development and demonstration.
