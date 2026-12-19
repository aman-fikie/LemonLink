# PostgreSQL Setup and Migrations

Status: backend foundation milestone. PostgreSQL 16 runs in Docker Compose. The first
migration creates only the authentication/user-management foundation tables described in
`database-design.md` sections 3.1 to 3.3. No registration or login code exists yet.

## 1. Choice: raw `pg` + numbered SQL migrations

The approved architecture selects raw parameterized SQL with the `pg` driver and numbered
SQL migration files (technology decision D-13). No ORM is added.

- Connection pool: `backend/src/infra/database.service.ts` (`DatabaseService`).
- Configuration: `backend/src/config/env.validation.ts` and
  `backend/src/config/database.config.ts`.
- Migrations: `backend/migrations/*.sql`, applied by
  `backend/src/database/migration-runner.ts` through the CLI in
  `backend/src/database/migrate.ts`.
- Applied files are tracked in the `schema_migrations` table (`version` = file name,
  `applied_at` = time applied).

## 2. Environment variables

Set these in `backend/.env` (host development) or in Compose environment variables.

| Variable | Default | Notes |
| --- | --- | --- |
| `DB_HOST` | `localhost` | `postgres-primary` inside Compose |
| `DB_PORT` | `5432` | Host port of the primary |
| `DB_USER` | `lemonlink` | Must match `POSTGRES_USER` |
| `DB_PASSWORD` | **required** | No default; the app fails at startup if missing or blank |
| `DB_NAME` | `lemonlink` | Must match `POSTGRES_DB` |
| `DB_POOL_MAX` | `10` | 1–100 |
| `DB_CONNECTION_TIMEOUT_MS` | `2000` | 100–60000 |
| `DB_SSL` | `false` | `true` enables TLS to PostgreSQL |
| `DB_SSL_REJECT_UNAUTHORIZED` | `true` | Only used when `DB_SSL=true` |

The root `.env` configures Compose (`POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`,
`POSTGRES_REPLICATION_PASSWORD`, `REDIS_PASSWORD`, `NGINX_PORT`). `.env` files are ignored
by Git. Templates are `.env.example` and `backend/.env.example`.

## 3. Start PostgreSQL with Docker Compose

Start Docker Desktop first.

### Git Bash (from the repository root)

```bash
cp .env.example .env
cp backend/.env.example backend/.env
bash scripts/compose.sh up -d postgres-primary
bash scripts/compose.sh ps
```

### Windows PowerShell (from the repository root)

```powershell
Copy-Item -Path .env.example -Destination .env -ErrorAction SilentlyContinue
Copy-Item -Path backend\.env.example -Destination backend\.env -ErrorAction SilentlyContinue

docker compose --env-file .env -f infrastructure/docker/docker-compose.yml up -d postgres-primary
docker compose --env-file .env -f infrastructure/docker/docker-compose.yml ps
```

Wait until `lemonlink-postgres-primary` shows `healthy`. Check it:

```powershell
docker exec lemonlink-postgres-primary pg_isready -U lemonlink -d lemonlink
docker ps --filter "name=lemonlink-postgres" --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
```

| Service | Host address | Purpose |
| --- | --- | --- |
| `postgres-primary` | `localhost:5432` | Read/write database |
| `postgres-replica` | `localhost:5433` | Hot standby (streaming replica) |

Only the primary is used by the API. Read routing to the replica is not implemented.

### Stop PostgreSQL

Git Bash:

```bash
bash scripts/compose.sh stop postgres-primary
# or remove the container (data volume is kept):
bash scripts/compose.sh down
```

PowerShell:

```powershell
docker compose --env-file .env -f infrastructure/docker/docker-compose.yml stop postgres-primary
docker compose --env-file .env -f infrastructure/docker/docker-compose.yml down
```

To also delete local database volumes, run `down -v` in either shell. That removes all
local data.

## 4. Run migrations

Migrations need PostgreSQL running and `backend/.env` present (or the same `DB_*`
variables set in the environment).

### Git Bash

```bash
cd backend
npm ci
npm run migrate
```

### Windows PowerShell

```powershell
cd backend
npm ci
npm run migrate
```

Expected first run:

```text
Applied migration 001_auth_foundation.sql
Migrations complete: 1 applied, 0 already applied.
```

A second run reports `0 applied, 1 already applied.` and changes nothing.

Inside the Docker image, use the compiled script:

```powershell
docker exec lemonlink-backend-1 npm run migrate:prod
```

(The backend image copies `migrations/` into `/app/migrations`.)

### Migration rules

- Files live in `backend/migrations/` and are named `NNN_lowercase_name.sql`, for example
  `001_auth_foundation.sql`.
- Pending files apply in file-name order.
- Each file runs inside its own transaction. A failure rolls back that file, stops the run,
  and exits with code 1. Already applied files stay applied.
- A PostgreSQL advisory lock prevents two instances from running migrations at the same
  time.
- Never edit an applied migration file. Add a new numbered file.

## 5. What migration `001_auth_foundation.sql` creates

These tables follow `database-design.md` sections 3.1 to 3.3:

| Table | Purpose |
| --- | --- |
| `users` | Account identity and credentials: `id`, `username` (lower-case, 3–30 chars), `email` (case-insensitive, optional), `phone` (optional), `password_hash`, `date_of_birth`, `role` (`user`/`moderator`), `status` (`active`/`suspended`/`deleted`), timestamps. A `CHECK` requires at least one of `email` or `phone`. |
| `profiles` | One row per user: `display_name` (1–80 chars), `bio` (max 300), `avatar_url`, `cover_url`, `locale` (`en`/`am`), timestamps. |
| `sessions` | Refresh-token sessions: `id`, `user_id`, `family_id`, unique `refresh_token_hash`, `expires_at`, `revoked_at`, timestamps, optional `user_agent` and `ip`. |

The migration also creates the `citext` extension and records itself in
`schema_migrations`.

Notes:

- No verification columns or verification tables are created. The verification method is an
  open SRS decision.
- No seed users are created.
- No registration or login code exists in this milestone.

Verify the tables and migration state:

```powershell
docker exec lemonlink-postgres-primary psql -U lemonlink -d lemonlink -c "\dt"
docker exec lemonlink-postgres-primary psql -U lemonlink -d lemonlink -c "SELECT version, applied_at FROM schema_migrations;"
```

## 6. Connection handling and failure behavior

- The pool is created at startup from validated environment values.
- At startup, the API pings PostgreSQL once. On success it logs
  `PostgreSQL connection established`. On failure it logs a warning and keeps running, so
  health endpoints can report the problem.
- Idle client errors are logged.
- `GET /api/v1/health` returns `503` with `checks.database.status = "down"` and
  `code = "DATABASE_UNREACHABLE"`.
- `GET /api/v1/health/ready` returns `503` with `status = "not_ready"` and the same code.
- Raw driver errors are logged on the server and are not included in API responses.
- Feature modules can use `DatabaseService.getPool()` for parameterized queries or
  `DatabaseService.withTransaction()` to commit/roll back one transaction and release the
  client.
- On shutdown, the pool is closed (`app.enableShutdownHooks()` in `main.ts`).

## 7. Troubleshooting

| Symptom | Check |
| --- | --- |
| `Invalid environment configuration: DB_PASSWORD …` | Create `backend/.env` from `backend/.env.example`, or set `DB_PASSWORD`. |
| `ECONNREFUSED 127.0.0.1:5432` | Docker Desktop is running and `postgres-primary` is healthy. Check port 5432 is not used by another service. |
| `password authentication failed for user "lemonlink"` | `backend/.env` `DB_USER`/`DB_PASSWORD` must match the root `.env` `POSTGRES_USER`/`POSTGRES_PASSWORD` values used when the volume was created. Changing root `.env` later does not change an existing volume; remove the volume with `down -v` for a fresh local database. |
| `Migration … failed` | Read the message: it names the file. Fix the SQL in a new migration or reset the local volume if the failed file never committed. |
| `schema "public" already exists` or tables missing after `migrate` | Check the command ran from `backend/` so `backend/.env` was loaded, or pass `DB_*` variables explicitly. |

## 8. Streaming replication, monitoring, failover, and recovery

### 8.1 Topology and application connections

- `postgres-primary` is the only read/write database used by the API (`DB_HOST`).
- `postgres-replica` is a hot standby created with `pg_basebackup -R` and streams WAL asynchronously from the primary. It is read-only (`pg_is_in_recovery() = true`).
- Compose sets `DB_HOST` from `${POSTGRES_PRIMARY_HOST:-postgres-primary}`. Keep the default for normal operation. A manual failover can point the backends at `postgres-replica` without editing the Compose file.
- Both backend instances use the same database host. No read routing to the replica is implemented.
- Replication uses `wal_level=replica`, `max_wal_senders=10`, `wal_keep_size=256MB`, and `hot_standby=on`.

### 8.2 Monitoring

- `bash scripts/verify-infra.sh` checks: streaming state, lag in bytes (limit 16 MB), replica recovery and WAL receiver status, the replication endpoint, and row-count consistency between primary and replica.
- `GET /api/v1/health/replication` returns `200` when at least one replica is streaming and lag is within 16 MB. It returns `503` with `status = "degraded"` and a stable code (`NO_STREAMING_REPLICA`, `REPLICATION_LAGGING`, or `DATABASE_UNREACHABLE`) otherwise.
- Direct SQL checks:

```bash
docker exec lemonlink-postgres-primary psql -U lemonlink -d lemonlink -c \
  "SELECT application_name, state, sync_state, pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn)) AS lag FROM pg_stat_replication;"
docker exec lemonlink-postgres-replica psql -U lemonlink -d lemonlink -c \
  "SELECT pg_is_in_recovery(), status FROM pg_stat_wal_receiver;"
```

### 8.3 Replica recovery after downtime or failure

1. Start the replica container again: `docker start lemonlink-postgres-replica`.
2. Wait until `pg_is_in_recovery()` is `t` and `pg_stat_wal_receiver.status` is `streaming`.
3. Run `bash scripts/verify-infra.sh` and confirm row counts match the primary.

If the replica data directory is damaged or WAL needed for catch-up is gone, rebuild only the replica volume from the running primary:

```bash
bash scripts/postgres-rebuild-standby.sh lemonlink-postgres-replica postgres-primary --yes
```

That script is destructive for the standby volume only. It refuses to run unless the source is a writable primary and `--yes` is passed.

### 8.4 Manual failover procedure (not automatic)

There is **no automatic failover**. The primary must be fenced before promotion to prevent split-brain writes. An operator runs these steps:

1. Optional safety backup: `docker exec lemonlink-postgres-primary pg_dump -U lemonlink -d lemonlink -Fc -f /tmp/pre-failover.dump` and copy it out with `docker cp`.
2. Run `bash scripts/postgres-failover.sh`. It waits for zero replication lag, stops `lemonlink-postgres-primary` (fences it), promotes `lemonlink-postgres-replica`, and checks that the new primary is writable. The old primary stays stopped.
3. Point the backends at the new primary and refresh Nginx DNS. Use `--no-deps`; plain `compose up` would restart the stopped old primary because it is a service dependency:
   ```bash
   POSTGRES_PRIMARY_HOST=postgres-replica bash scripts/compose.sh up -d --no-deps backend-1 backend-2
   bash scripts/compose.sh restart nginx
   ```
   Do not run plain `compose up` until the old primary is rebuilt as a standby.
4. Verify requests and database writes through Nginx. Rebuild the old primary as a standby when ready:
   ```bash
   bash scripts/postgres-rebuild-standby.sh lemonlink-postgres-primary postgres-replica --yes
   ```
5. To return to the standard layout (`postgres-primary` primary, `postgres-replica` standby), fence `lemonlink-postgres-replica`, promote `lemonlink-postgres-primary`, recreate the backends without the override, restart Nginx, and rebuild `lemonlink-postgres-replica` from `postgres-primary`:

```bash
docker stop lemonlink-postgres-replica
docker exec lemonlink-postgres-primary psql -U lemonlink -d lemonlink -tAc "SELECT pg_promote(true, 60);"
bash scripts/compose.sh up -d --no-deps backend-1 backend-2
bash scripts/compose.sh restart nginx
bash scripts/postgres-rebuild-standby.sh lemonlink-postgres-replica postgres-primary --yes
```

Limits: replication is asynchronous, so a sudden primary crash can lose the last transactions not yet sent to the replica. Nginx resolves backend names at startup, so restart Nginx after backend containers are recreated. On this single host, both databases share the same disk; the replication pair is not a backup. Take `pg_dump` backups separately.
