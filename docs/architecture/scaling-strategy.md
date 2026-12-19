# LEMONLINK Scaling Strategy

Status: implemented in the local Docker Compose stack and verified with scripts. Two
backend instances run behind Nginx with Redis shared state, Kafka outbox processing, and a
PostgreSQL streaming replica. Failover is manual and scripted; automatic failover is not
implemented. This remains a single-host development/demo stack.

## 1. Horizontal scaling of the NestJS API

The API is stateless. Each instance is the same Docker image with a different `INSTANCE_ID`.
Nginx spreads requests across instances. A user does not have to stay on one instance for a
request; the next request can go to any other instance.

### 1.1 Rules that keep instances interchangeable

1. No user data, session, pending request, or Socket.IO room list is stored only in process
   memory. Durable state is in PostgreSQL. Shared short-lived state is in Redis.
2. Access tokens are self-contained JWTs. Any instance can verify them with the shared
   secret. Logout revocation is checked against PostgreSQL `sessions` (or a Redis denylist
   keyed by session id) so every instance sees it.
3. Uploaded files go to the shared Docker volume (single host). No instance keeps files in
   its own writable layer.
4. Scheduled jobs that must run once (story expiry cleanup) use a Redis lock (`SET NX PX`
   with a short renewal), so two instances do not both run the same job.
5. Kafka consumers use named consumer groups. Kafka assigns each partition to one consumer
   instance. More instances = more consumers in the same group, not duplicate handling.
6. Instance-specific values are limited to `INSTANCE_ID` and the listen port.

A checklist for every new feature: "If Nginx sends the next request to another instance,
does the feature still work?" If not, move that state to PostgreSQL or Redis.

### 1.2 Nginx load balancing

Current upstream (`infrastructure/nginx/nginx.conf`):

```nginx
upstream lemonlink_api {
    least_conn;
    server backend-1:3000 max_fails=3 fail_timeout=10s;
    server backend-2:3000 max_fails=3 fail_timeout=10s;
    keepalive 32;
}
```

- `least_conn` sends a new request to the instance with the fewest active connections. This
  suits REST requests and long-lived Socket.IO connections.
- If an instance fails three times in ten seconds, Nginx stops sending new requests to it
  for ten seconds, then tries again.
- For REST, `proxy_next_upstream` retries the next instance on connection errors and
  502/503/504 responses. Requests must be safe to retry (GET) or protected by idempotency
  (accept request cannot create two connections because of the unique constraint).
- `/socket.io/` is a WebSocket upgrade. Nginx keeps one long connection to one instance.
  Cross-instance messaging is handled by the Socket.IO Redis adapter, not by sticky
  sessions. Sticky sessions are not needed and are not configured.

### 1.3 Adding a third backend instance

For the explicit demo setup, adding `backend-3` takes three edits:

1. Copy the `backend-2` block in `infrastructure/docker/docker-compose.yml`, name it `backend-3`, and set
   `INSTANCE_ID: backend-3`.
2. Add `server backend-3:3000 max_fails=3 fail_timeout=10s;` to the Nginx upstream.
3. Run `docker compose up -d --build nginx backend-3` and verify that responses show the
   new instance header.

Why explicit service blocks instead of `docker compose up --scale`? Compose would create
the same service name with numbered containers, but Nginx resolves the fixed names
`backend-1` and `backend-2` at startup. A scaled service is not reachable under those names,
and the explicit blocks make the list of instances visible and reliable. The cost is manual
editing when the number of instances changes. That is acceptable for a university demo and
easy to explain.

**Alternative for later:** resolve a Docker DNS service name dynamically in Nginx with
`resolver 127.0.0.11 valid=10s;` and a variable `proxy_pass`, so one service scales with
`--scale backend=3`. It adds DNS caching behavior to debug. It is not needed for this
project.

### 1.4 Limits of this scaling approach

- Vertical resources are shared on one host: CPU, memory, and disk. Three instances on one
  laptop demonstrate the pattern, not high throughput.
- Every instance has a PostgreSQL pool (default max 10). With N instances the primary can
  have up to `10 * N` connections. Keep this under PostgreSQL `max_connections` (default
  100) or add PgBouncer in a later phase. The pool size must be a configuration value.
- A single Redis node and a single Kafka broker are bottlenecks and single points of
  failure. They are sufficient for the demo only.
- WebSocket connections stay open on one instance. A dead instance drops its sockets; the
  client reconnects through Nginx to another instance and re-joins rooms. Presence cleans
  up with TTLs after the disconnect.
- Nginx is itself a single entry point in Compose. A second Nginx or a managed load
  balancer is outside the project scope.

## 2. PostgreSQL primary and replica

### 2.1 Architecture

```mermaid
flowchart LR
    API1["backend-1 pool"] --> P[("postgres-primary :5432 read + write")]
    API2["backend-2 pool"] --> P
    P -.->|"WAL streaming (async)"| R[("postgres-replica :5432 hot standby, read-only")]
    R -.->|"optional future read pool (lag-checked)"| API1
    MON["monitoring query"] --> P
```

- Both API instances connect to the **primary** for reads and writes in this phase.
- Primary settings: `wal_level=replica`, `max_wal_senders=10`, `wal_keep_size=256MB`,
  `hot_standby=on`.
- Replica bootstrap: `pg_basebackup -R` copies the primary on first start and writes
  `primary_conninfo`. The replica starts in recovery and applies streamed WAL.
- Replication is **asynchronous**: the primary commits without waiting for the replica. A
  crash can lose the last few transactions that had not reached the replica.

### 2.2 Why a replica

- **Durability copy:** a second copy of the data on another container volume (on the same
  host in Compose) that can be checked for consistency.
- **Read scaling path:** read-only queries (public profiles, feed reads) can be sent to the
  replica later, which removes read load from the primary.
- **University requirement:** demonstrates streaming replication and is inspectable with SQL.

### 2.3 Replication monitoring

Monitoring is a set of queries and checks, not a dashboard in this phase:

On the primary:

```sql
SELECT application_name, client_addr, state, sync_state,
       sent_lsn, replay_lsn,
       pg_wal_lsn_diff(sent_lsn, replay_lsn) AS replay_lag_bytes,
       write_lag, flush_lag, replay_lag
FROM pg_stat_replication;
```

Expected: one row with `state = streaming`, `sync_state = async`.

On the replica:

```sql
SELECT pg_is_in_recovery();                       -- must be true
SELECT now() - pg_last_xact_replay_timestamp() AS replay_delay;  -- roughly the lag
SELECT status, sender_host, sender_port, slot_name FROM pg_stat_wal_receiver;
```

Operational signals to add later:

- `/api/v1/health` checks the primary only. A separate readiness detail should report
  replication lag and alert when `replay_lag` grows beyond a threshold or when the row
  disappears.
- A scheduled check can run the monitoring query through the backend admin connection and
  log an error when no streaming standbys exist.
- Replica health check already requires `pg_is_in_recovery() = true`.

### 2.4 Read routing (future)

Reads may go to the replica only when the feature tolerates small staleness:

- Safe early candidates: other users' public profiles, community lists.
- Risky: "read after write" (a user creates a post then refreshes their feed). Those reads
  must go to the primary or wait for a replay LSN.
- Before enabling, the backend needs a second pool (`DB_REPLICA_*` environment variables),
  a lag check (skip replica when lag is above a threshold), and tests. It is not enabled now.

### 2.5 Failover limitations

**There is no automatic failover.** If the primary stops:

1. Writes fail. The API returns errors; it does not silently write to the replica (the
   replica is read-only and would reject writes anyway).
2. The replica holds almost all committed data, but the last asynchronous transactions may
   be missing.
3. Recovery is a **manual, tested-operator procedure**: stop the API, promote the replica
   (`pg_ctl promote` or `SELECT pg_promote();`), point `DB_HOST` at the new primary, possibly
   rebuild the old primary as a new replica with `pg_basebackup`, then start the API.
4. Promoting means the old primary must not come back as a second writable primary. A
   split-brain situation would corrupt the data. Operators must fence the old primary first.
5. Until that procedure is implemented as a script and tested in this project, the honest
   statement is: "the replica is a standby copy; failover is manual and not yet verified."

No failover tool (Patroni, repmgr, pg_auto_failover) is added in this phase. They are open
to consideration later if the project needs automatic failover, but they add a coordinator
and are outside the approved core stack. Do not claim automatic failover because a replica
container starts.

### 2.6 Backups

Replication is not a backup. A deleted row is replicated too. The repository now includes:

- `scripts/backup-postgres.sh`: creates a custom-format `pg_dump` backup of the primary.
- `scripts/verify-backup-restore.sh`: restores the latest dump into a temporary database and
  compares row counts for users, profiles, sessions, posts, stories, messages, and notifications.

Backups are written under `backups/` (git-ignored). Schedule `backup-postgres.sh` outside
the application process and copy dumps off the host. Automatic scheduling and off-site storage
remain release-hardening work.

## 3. Redis

Redis is shared by all backend instances. It holds three kinds of data.

### 3.1 Cache

| Key pattern | Value | TTL | Invalidated when |
| --- | --- | --- | --- |
| `user:card:<id>` | Minimal public user/profile card | 300s | Profile update, block, suspension |
| `conn:exists:<low>:<high>` | `1` if connected | 300s | Connection created/removed, block |
| `feed:user:<id>:<cursor>` | Page of post ids + minimal data | 30–60s | User's own post change, connection change, block; also expires by TTL |
| `stories:user:<id>` | Active story ids for a viewer | min(30s, earliest expiry) | Story create/delete/expire, block |
| `unread:<userId>` | Unread counts per conversation | Short | New message, read receipt |
| `presence:user:<id>` | Active socket/presence data | Heartbeat-based | Disconnect, explicit offline |

Rules:

- **Cache-aside:** read cache; on miss, read PostgreSQL and write cache.
- **Visibility is never cached across users without a check.** Feed entries are cached per
  viewer, or re-checked against visibility, block, and connection rules before serving.
- **Invalidation after commit:** update PostgreSQL, then delete cache keys. If deletion fails,
  TTL bounds the staleness. Security-sensitive changes (block, suspend, disconnect,
  visibility change) must delete keys and should not rely on TTL alone.
- Redis data is not authoritative. A flush must only slow the system down, not lose data.

### 3.2 Online presence

- Presence is stored in Redis under keys such as `presence:user:<userId>` with the set of
  socket ids and the backend instance id, plus a heartbeat timestamp. A simplified robust
  design: use the Socket.IO Redis adapter's room membership for `user:<id>` to count live
  sockets, and store `last_seen:<userId>` with a timestamp for offline users.
- A user can be online on several devices or sockets. The user is offline only when the
  last socket closes and the grace period (for example 30 seconds) passes.
- Presence updates are throttled (subscribe/publish on a Redis channel) and broadcast only
  to the user's connections, not to everyone.
- If an instance crashes, its sockets disappear with it. The Redis adapter membership is
  cleaned by Socket.IO's adapter and by keys with TTL. Presence must tolerate a short
  stale window; it is not a source of truth.
- Never use presence to authorize an action. A "delivered" message is stored in PostgreSQL;
  presence only controls whether a live socket event was possible.

### 3.3 Socket.IO adapter

- `@socket.io/redis-adapter` with two Redis connections (one publisher, one subscriber)
  added when the realtime gateway is built.
- `io.to('user:<id>').emit(...)` on instance A reaches the socket on instance B because
  the adapter broadcasts over Redis pub/sub. Rooms are the mechanism for personal
  notifications, conversation events, and incoming call offers.
- Limit: the Redis adapter does not support `fetchSockets()` without extra Redis requests;
  avoid relying on it for hot paths. Presence can be queried with a dedicated Redis key.

## 4. Kafka scaling notes

- One broker in Compose, replication factor 1. This is acceptable for the local demo and
  not fault tolerant.
- Topic partitions should be greater than the number of consumer instances (for example 3
  partitions with 2–3 backend instances), so adding an instance adds a consumer.
- Message key controls ordering: events for the same conversation use `conversationId` as
  key, so they land on one partition and arrive in order. Events for the same user use
  `userId` when per-user ordering matters.
- Two consumers in the same group never process the same partition at the same time.
- The outbox publisher can run in every instance. To avoid publishing the same outbox row
  twice, use `SELECT ... FOR UPDATE SKIP LOCKED`, or a Redis lock; duplicated events are
  also handled by consumer idempotency (`processed_events`).
- Consumer lag is checked with `kafka-consumer-groups.sh --describe --group <group>`.

## 5. Scaling checklist and test plan

For the M10 scaling demo, verify with commands and record results:

1. Start the full Compose stack and wait for all health checks.
2. Send 10 requests to `/api/v1/health/live` through Nginx. The
   `X-Lemonlink-Instance` header shows both (or all) instances.
3. Run a small load test (for example a Node script or `autocannon` if available) against a
   read endpoint and confirm Nginx logs show `upstream=` values on both backends.
4. Open two Socket.IO clients that land on different instances; send an event to one and
   confirm the other receives it through the Redis adapter.
5. Confirm `pg_stat_replication` shows streaming and `pg_is_in_recovery()` is true on the
   replica.
6. Produce a test event to Kafka and confirm one consumer processes it exactly once
   logically (duplicate delivered event is ignored by `processed_events`).
7. Stop one backend container; confirm Nginx retries to the healthy instance and the
   surviving socket clients reconnect.
8. Stop the primary and observe the failure; do **not** present this as a working failover.
   Failover is a separate manual procedure that must be scripted and tested before claiming
   it.
