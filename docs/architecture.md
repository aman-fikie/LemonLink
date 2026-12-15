# LEMONLINK Architecture

This document describes the system architecture, the flows between components, and the
reasons for the main technical decisions. Milestone 1 covers the foundation: backend base,
data infrastructure, edge proxy, and mobile shell.

## 1. Goals and constraints

- Android and iOS clients built with Flutter.
- Stateless NestJS backend that can run as multiple horizontal instances.
- PostgreSQL as the system of record, with streaming replication to a standby.
- Redis for caching and shared online presence.
- Kafka for asynchronous event processing (notifications, feeds, moderation, analytics events).
- Nginx as single entry point: reverse proxy, load balancing, WebSocket upgrade.
- WebRTC one-to-one calls; STUN/TURN infrastructure (TURN added in the calls milestone).
- No paid services are required. All components are open source and run in Docker.
- RAG is excluded. No component in this project uses it.

## 2. System diagram

```mermaid
flowchart LR
    App["Flutter app (Android / iOS)"]

    subgraph Edge["Nginx :8080"]
        LB["Reverse proxy + least_conn"]
    end

    subgraph API["NestJS API (stateless)"]
        B1["backend-1 :3000"]
        B2["backend-2 :3000"]
    end

    subgraph Data["Data infrastructure"]
        PG[("PostgreSQL primary :5432")]
        PGREP[("PostgreSQL replica :5433 (hot standby)")]
        R[("Redis :6379")]
        K[("Kafka :9092 (KRaft)")]
    end

    App -->|HTTP + Socket.IO| LB
    LB --> B1
    LB --> B2
    B1 --> PG
    B2 --> PG
    PG -.->|"streaming replication (WAL)"| PGREP
    B1 --> R
    B2 --> R
    B1 --> K
    B2 --> K
```

## 3. Components

### 3.1 Flutter mobile client

- **Riverpod** for state management. Providers keep state testable and separate from widgets.
- **GoRouter** for navigation. Routes are declared in one place (`mobile/lib/core/router/app_router.dart`).
- **Themes**: brand palette in `app_colors.dart`, dark theme is the primary visual direction,
  light theme is provided for accessibility and outdoor use.
- **Localization**: ARB resources (`app_en.arb`, `app_am.arb`) generate typed localization
  classes. Amharic is the `am` locale, English is `en`.
- Calls use WebRTC. Signaling messages travel over Socket.IO to the backend.

### 3.2 NestJS backend

- **Modular monolith**: one deployable, split into feature modules (health, auth, users,
  connections, posts, stories, messaging, groups, notifications, calls, moderation).
  This keeps the codebase maintainable for a university project while remaining easy to
  scale horizontally.
- **Stateless instances**: no session or file state is kept in process memory. Shared state
  lives in PostgreSQL (durable) and Redis (ephemeral, shared).
- **Instance identity**: each instance exposes its `INSTANCE_ID` in the response header
  `X-Lemonlink-Instance` so load balancing is observable.
- **Health endpoint**: `GET /api/v1/health` checks PostgreSQL, Redis, and Kafka with short
  timeouts and returns `200` only when all three are up. `GET /api/v1/health/live` is a
  dependency-free liveness probe.
- **API documentation**: Swagger/OpenAPI is added with the first feature module (auth).
- **Real-time**: Socket.IO on the same HTTP server. When scaling to multiple instances, the
  Socket.IO Redis adapter shares rooms and broadcasts across instances.

### 3.3 Nginx reverse proxy

- Listens on port 80 in the Compose network; published on host port `NGINX_PORT` (default 8080).
- `upstream lemonlink_api` lists `backend-1` and `backend-2` with `least_conn` balancing.
- `/socket.io/` location forwards WebSocket upgrade headers and uses a long read timeout.
- All other paths are proxied to the same upstream. The backend applies the `/api/v1` prefix.
- If an upstream fails, Nginx retries the next one (`proxy_next_upstream`).

**Scaling note**: `least_conn` spreads requests across instances. Adding a third instance is
one service block plus one upstream line; the pattern is intentionally explicit for the demo.

### 3.4 PostgreSQL with streaming replication

- **Primary** (`postgres-primary`): the read/write database. Configured with
  `wal_level=replica`, `max_wal_senders=10`, `wal_keep_size=256MB`.
- On first start, `infrastructure/database/primary/init-replication.sh` creates the `replicator`
  role with `REPLICATION` privilege and allows replication connections in `pg_hba.conf`.
- **Replica** (`postgres-replica`): on first start, `infrastructure/database/replica/entrypoint.sh`
  runs `pg_basebackup -R` to clone the primary and write `primary_conninfo` into
  `postgresql.auto.conf`. PostgreSQL then starts in hot standby (`pg_is_in_recovery() = true`).
- Replication is asynchronous streaming: the primary ships WAL records to the replica as they
  are generated. A replica can serve read-only queries.
- **Why**: durability and read scaling. If the primary fails, the replica holds a current copy
  of the data. For the university demo, `pg_stat_replication` on the primary and
  `pg_is_in_recovery()` on the replica are the proof of streaming replication.
- The API connects to the primary for writes and reads in this milestone. Routing selected
  read-only queries to the replica is a later optimization; it needs a separate data source
  in the backend.

### 3.5 Redis

- Shared online presence (user -> instance / last seen) and caching of hot reads
  (profiles, feeds, session lookups).
- Socket.IO adapter backend so broadcasts reach users connected to any instance.
- Password-protected with `requirepass`; AOF persistence enabled in Compose.
- **Why Redis**: low-latency shared memory across stateless backend instances. An in-memory
  cache would not be shared and would break under horizontal scaling.

### 3.6 Apache Kafka

- Single-node KRaft broker (no ZooKeeper) for local development: Apache Kafka 3.9.0,
  built into a local image from the official Apache binary release (`infrastructure/kafka/Dockerfile`).
  No third-party Kafka image is used.
- Internal listener `kafka:9092` for containers; external listener `localhost:9094` for host
  tools (backend dev, Postman).
- Planned event topics (owned by the feature milestones): notifications, feed fan-out,
  moderation, call events.
- **Why Kafka**: durable, ordered, replayable events decouple request handling from slow or
  retryable work. A simple in-memory queue would lose events on restart and cannot be shared
  by multiple backend instances.

### 3.7 WebRTC and STUN/TURN

- One-to-one audio/video calls between connected users only.
- Signaling over Socket.IO (authenticated, connection-checked).
- STUN for public address discovery; TURN (self-hosted coturn, free and open source) for
  relay when direct connectivity fails. The coturn container and TURN credentials are added
  in the calls milestone.

## 4. Environment and configuration

- All secrets and environment-specific values come from environment variables.
- Compose reads `.env` (from `.env.example`). Local backend runs read `backend/.env`.
- Defaults in `infrastructure/docker/docker-compose.yml` exist only for local development.

## 5. Ports and network

| Service | Container port | Host port |
| --- | --- | --- |
| Nginx | 80 | 8080 |
| backend-1, backend-2 | 3000 | not published (behind Nginx) |
| PostgreSQL primary | 5432 | 5432 |
| PostgreSQL replica | 5432 | 5433 |
| Redis | 6379 | 6379 |
| Kafka | 9094 (external listener) | 9094 |

All containers share the bridge network `lemonlink_net`.

## 6. Milestone 1 decisions summary

| Decision | Reason |
| --- | --- |
| Official `postgres:16-alpine` + custom scripts for replication | No third-party image dependency; the replication setup is visible and explainable |
| Local Kafka image built from the official Apache 3.9.0 binary release | No ZooKeeper (KRaft); no third-party Kafka image; works on networks where Docker Hub is unreachable |
| Explicit `backend-1` / `backend-2` services | Reliable Nginx startup resolution; load balancing is easy to demonstrate |
| Health endpoint requires DB, Redis, and Kafka | Compose readiness reflects real availability |
| No ORM yet | Milestone 1 has no domain tables. The data access layer is chosen with the auth/user module and will use parameterized SQL through `pg` or TypeORM, decided and documented then |
| Hand-written ARB localization | Typed strings, plural support later, and easy translator handoff |
