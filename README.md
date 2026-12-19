# LEMONLINK

**Connect. Communicate. Celebrate Culture.**

LEMONLINK is an Ethiopian culture-inspired social networking and communication app for
Android and iOS. Users connect, share posts and 24-hour stories, message their connections,
join communities, and make one-to-one audio and video calls. The app supports Amharic and
English. Minimum age is 13+.

> **Project status (authentication milestone)**
> The NestJS backend implements registration, login, refresh, logout, logout-all, and
> current-account read/update under `/api/v1/auth`, with Argon2id password hashing,
> short-lived access JWTs, rotating refresh tokens stored hashed in `sessions`, a
> PostgreSQL-backed auth guard, and a server-side 13+ age gate. The Flutter login,
> registration, profile-setup, and logout flows now call the real API through Riverpod
> state, secure token storage, and GoRouter guards.
> Email/SMS verification and password reset are **not** implemented because the delivery
> method is an unresolved decision. Profiles, discovery, Lemon Exchange, and messaging are
> not started. Android/iOS platform folders and device builds are not generated or
> verified yet. See [Current status](#current-status).

## Required technology stack

| Layer | Technology |
| --- | --- |
| Mobile | Flutter, Dart, Riverpod, GoRouter |
| Backend | Node.js, NestJS, TypeScript, REST API, Socket.IO (planned) |
| Data | PostgreSQL 16 (primary + streaming replica), Redis 7, Apache Kafka 3.9 (KRaft, built from the official Apache release) |
| Edge | Nginx reverse proxy and load balancer |
| Calls | WebRTC one-to-one audio/video with STUN/TURN (planned) |
| Infrastructure | Docker, Docker Compose |
| Testing / API docs | Jest, Supertest, Flutter testing, Swagger/OpenAPI, Postman |
| Version control | Git / GitHub |

RAG and Firebase are not used. No paid service is required.

## Repository layout

```
LEMONLINK/
├── mobile/                     Flutter app (theme, router, l10n, placeholder screens)
├── backend/                    NestJS API (TypeScript)
│   ├── migrations/             Numbered SQL migrations (001_auth_foundation.sql)
│   └── src/
│       ├── auth/               Auth module: controller, service, repository, guards, DTOs
│       ├── config/             Environment validation, database options
│       ├── database/           SQL migration runner and CLI
│       ├── health/             /api/v1/health, /health/live, /health/ready
│       ├── infra/              PostgreSQL pool, Redis, Kafka clients
│       ├── common/             Error filter, request logging, DTOs
│       ├── bootstrap.ts        Shared HTTP setup (prefix, versioning, pipes)
│       └── swagger.ts          OpenAPI document at /api/docs
├── infrastructure/
│   ├── docker/                 docker-compose.yml (full local stack)
│   ├── nginx/                  nginx.conf (reverse proxy + least_conn)
│   ├── database/
│   │   ├── primary/            Replication role + pg_hba setup script
│   │   └── replica/            Replica bootstrap (pg_basebackup) script
│   ├── redis/                  Redis placeholder notes
│   └── kafka/                  Kafka Dockerfile + KRaft entrypoint
├── docs/
│   ├── architecture/           System, modules, config, scaling, realtime, security
│   ├── database/               Database design and PostgreSQL setup guide
│   ├── api/                    Backend foundation API docs (Postman later)
│   ├── design/reference/       Approved Stitch reference image
│   ├── architecture.md         Milestone 1 architecture notes
│   └── milestones.md           Milestone plan and status
├── scripts/
│   ├── compose.sh              Compose wrapper (sets --env-file and -f)
│   └── verify-infra.sh         Checks health, load balancing, replication, Redis, Kafka
├── AGENTS.md                   Rules for developers and coding agents
├── .env.example                Compose environment template (local defaults, no secrets)
├── .gitignore
├── .dockerignore
└── README.md
```

## Prerequisites

Check your tools before you start:

```bash
node --version
npm --version
docker --version
docker compose version
git --version
flutter --version
dart --version
```

Requirements:

| Tool | Needed for | Notes |
| --- | --- | --- |
| Node.js 22+ and npm | Backend development | The Docker backend image uses Node 22 |
| Docker Desktop with Compose v2 | Full stack (PostgreSQL, replica, Redis, Kafka, backends, Nginx) | Start Docker Desktop before using Compose |
| Git (Git for Windows on Windows) | Version control; Git Bash runs the shell scripts | |
| Flutter SDK (includes Dart) | Mobile app | Not required for the backend/infrastructure. See [Mobile app](#mobile-app) |
| PostgreSQL client tools (`psql`, `pg_isready`) | Optional local database access | Not required: the Compose containers include `psql` |

### Tooling check on this setup machine

Checked on 2026-12-15:

| Tool | Result |
| --- | --- |
| Node.js | `v24.13.0` — present |
| npm | `11.6.2` — present |
| Docker | `29.9.2` — present |
| Docker Compose | `v5.6.1` — present |
| Git | `2.51.2.windows.1` — present |
| Flutter | `3.50.3` stable — installed during the UI milestone at `C:/Users/hi/flutter` (not added to the system PATH) |
| Dart | `3.14.3` — included with Flutter |
| `psql` / `pg_isready` | **missing** on the host — optional, available inside the containers |

Flutter was missing during Phase 3. It was installed locally for the UI foundation
milestone, and `flutter analyze` and `flutter test` now pass. The Android SDK (and Xcode on
a Mac for iOS) is still needed for device builds.

## Windows development instructions

These steps use **Git Bash**, which comes with Git for Windows. PowerShell can run the same
`docker compose` commands from the repository root; the shell scripts need Git Bash or WSL.

### 1. Open the repository

```bash
cd LEMONLINK
```

### 2. Create local environment files

`.env` files are ignored by Git. Do not commit them or put real secrets in examples.

```bash
cp .env.example .env
cp backend/.env.example backend/.env
```

The values in the examples are local development defaults only. Change them for any shared
or deployed environment.

### 3. Start the Docker Compose stack

Start Docker Desktop first. Then, from the repository root:

```bash
bash scripts/compose.sh up -d --build
bash scripts/compose.sh ps
```

`scripts/compose.sh` runs:

```bash
docker compose --env-file .env -f infrastructure/docker/docker-compose.yml "$@"
```

Wait until `postgres-primary`, `postgres-replica`, `redis`, `kafka`, `backend-1`,
`backend-2`, and `nginx` show `healthy`.

To stop the stack:

```bash
bash scripts/compose.sh down
```

To remove all local data too (volumes included):

```bash
bash scripts/compose.sh down -v
```

> **Windows note:** the Kafka image is built locally from the official Apache Kafka 3.9
> binary release, so the first build needs internet access to `archive.apache.org`. The
> Docker images for Node, PostgreSQL, Redis, and Nginx are standard tags; this network
> required pulling them through a mirror. If a pull fails, check Docker Desktop network
> access and retry.

### 4. Verify the infrastructure

```bash
bash scripts/verify-infra.sh
```

Or run the checks directly:

```bash
# 1. Health through Nginx (HTTP 200 when PostgreSQL, Redis and Kafka are reachable)
curl -s http://localhost:8080/api/v1/health

# 2. Load balancing: repeated requests rotate between backend-1 and backend-2
for i in 1 2 3 4; do
  curl -s -D - -o /dev/null http://localhost:8080/api/v1/health/live | grep -i x-lemonlink-instance
done

# 3. Streaming replication: the replica must appear as a streaming standby
docker exec lemonlink-postgres-primary psql -U lemonlink -d lemonlink \
  -c "SELECT client_addr, state, sync_state FROM pg_stat_replication;"

# 4. Replica is in recovery
docker exec lemonlink-postgres-replica psql -U lemonlink -d lemonlink \
  -c "SELECT pg_is_in_recovery();"

# 5. Redis
docker exec lemonlink-redis redis-cli -a lemonlink_redis_dev ping

# 6. Kafka broker
docker exec lemonlink-kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --list
```

| Endpoint | URL |
| --- | --- |
| API through Nginx | http://localhost:8080/api/v1 |
| Health (all dependencies) | http://localhost:8080/api/v1/health |
| Liveness | http://localhost:8080/api/v1/health/live |
| Readiness (database) | http://localhost:8080/api/v1/health/ready |
| Replication health and lag | http://localhost:8080/api/v1/health/replication |
| Auth endpoints | http://localhost:8080/api/v1/auth |
| Swagger UI (direct API) | http://localhost:3000/api/docs |
| PostgreSQL primary | localhost:5432 |
| PostgreSQL replica | localhost:5433 |
| Redis | localhost:6379 |
| Kafka (external listener) | localhost:9094 |

`scripts/verify-infra.sh` checks health, load balancing, streaming replication and lag,
replica recovery and WAL streaming, Redis, Kafka, the replication health endpoint, and
primary/replica row-count consistency. Manual failover and replica rebuild commands are in
[docs/database/postgresql-setup.md](docs/database/postgresql-setup.md#8-streaming-replication-monitoring-failover-and-recovery). Automatic failover is not implemented.

### 5. Backend local development (optional, without Docker for the API)

The local API expects PostgreSQL on `5432`, Redis on `6379`, and Kafka on `9094`. Start
those containers first:

```bash
bash scripts/compose.sh up -d postgres-primary postgres-replica redis kafka
```

Then:

```bash
cd backend
cp .env.example .env   # first time only; .env is git-ignored
npm ci
npm run migrate        # apply SQL migrations to PostgreSQL
npm run start:dev      # http://localhost:3000/api/v1/health
npm test               # Jest unit tests
npm run lint           # ESLint
npm run format:check   # Prettier check
npm run build          # TypeScript build
```

With the API running:

| URL | Purpose |
| --- | --- |
| http://localhost:3000/api/v1/health | All dependencies (PostgreSQL, Redis, Kafka) |
| http://localhost:3000/api/v1/health/live | Liveness |
| http://localhost:3000/api/v1/health/ready | Readiness (PostgreSQL) |
| http://localhost:3000/api/docs | Swagger UI |
| http://localhost:3000/api/docs-json | OpenAPI JSON |

Windows PowerShell setup steps for PostgreSQL, migrations, and the API are in
[docs/database/postgresql-setup.md](docs/database/postgresql-setup.md) and
[docs/api/backend-foundation.md](docs/api/backend-foundation.md).

### 6. Mobile app

The Flutter SDK (3.50.3) is available on this machine at `C:/Users/hi/flutter`. It was
added for the current shell session only, not to the system PATH. Add it in Git Bash when
you open a new terminal:

```bash
export PATH="/c/Users/hi/flutter/bin:$PATH"
cd mobile
flutter pub get
flutter gen-l10n          # generates lib/l10n/generated from the ARB files
flutter analyze
flutter test
```

Latest result: `flutter analyze` reports no issues and `flutter test` passes all 47 tests.

API connection for the mobile app: set the base URL at build/run time with
`--dart-define=API_BASE_URL=http://<host>:3000/api/v1`. The default is
`http://localhost:3000/api/v1`; use `http://10.0.2.2:3000/api/v1` for the Android emulator.
Tokens are stored with `flutter_secure_storage`.

Platform folders (`android/`, `ios/`) are still **not generated**. Android Studio (or the
Android SDK command-line tools) is needed for Android; iOS builds need a Mac with Xcode.
To build an app, run:

```bash
flutter create --platforms=android,ios --org com.lemonlink .
flutter build apk --debug
```

Check the git diff after `flutter create` and keep the existing `lib/` files.

The `mobile/` folder contains the shared UI foundation (brand colors, light and dark
themes, typography with a bundled Amharic font, buttons, text fields, cards, loading
indicators, empty states, bottom navigation, page layout components), GoRouter routes with
protected-route redirects, Riverpod auth state, English/Amharic ARB resources, and the
splash, onboarding, welcome, login, register, profile setup, and home screens. Login,
registration, profile setup, and logout call the real NestJS API. Account verification is
not in the flow because the verification method is an unresolved decision. Device builds
have **not** been verified.

To preview the current screens in a browser (the `web/` folder exists for preview only;
the product targets Android and iOS):

```bash
export PATH="/c/Users/hi/flutter/bin:$PATH"
cd mobile
flutter build web --release
cd ..
node scripts/serve-web-preview.mjs
# open http://localhost:8090
```

## Environment variables and secrets

- All configuration comes from environment variables.
- `.env` (root) configures Docker Compose and is passed with `--env-file`.
- `backend/.env` configures a backend process started directly with `npm run start:dev`.
- Templates: `.env.example` and `backend/.env.example`. They contain local-only defaults.
- `.env` and `.env.*` files are ignored by Git. Only `.env.example` files are tracked.
- Never put real passwords, tokens, or keys in a tracked file or in documentation.

## Scripts

| Script | Purpose |
| --- | --- |
| `scripts/compose.sh <args>` | Run Docker Compose with the correct `--env-file` and `-f` paths |
| `scripts/verify-infra.sh` | Check health, load balancing, replication, Redis, and Kafka |
| `scripts/serve-web-preview.mjs` | Serve `mobile/build/web` at http://localhost:8090 for a browser preview |

On Windows, run them with `bash scripts/<name>.sh` from Git Bash.

## Documentation

- [AGENTS.md](AGENTS.md) — rules for developers and coding agents
- [docs/milestones.md](docs/milestones.md) — milestone plan and status
- [docs/architecture/system-architecture.md](docs/architecture/system-architecture.md) — full system architecture and Compose layout
- [docs/architecture/backend-modules.md](docs/architecture/backend-modules.md) — module responsibilities and planned API contracts
- [docs/architecture/scaling-strategy.md](docs/architecture/scaling-strategy.md) — horizontal scaling, PostgreSQL replication, Redis
- [docs/architecture/realtime-communication.md](docs/architecture/realtime-communication.md) — Socket.IO, Kafka, WebRTC, STUN/TURN
- [docs/architecture/security-architecture.md](docs/architecture/security-architecture.md) — auth, authorization, privacy, age safeguards
- [docs/architecture/technology-decisions.md](docs/architecture/technology-decisions.md) — decisions and rejected items
- [docs/architecture/backend-configuration.md](docs/architecture/backend-configuration.md) — backend config, HTTP setup, database foundation
- [docs/database/database-design.md](docs/database/database-design.md) — database entities and constraints
- [docs/database/postgresql-setup.md](docs/database/postgresql-setup.md) — PostgreSQL, Docker Compose, migrations, Windows PowerShell steps
- [docs/api/backend-foundation.md](docs/api/backend-foundation.md) — health endpoints, errors, Swagger, conventions
- [docs/api/authentication.md](docs/api/authentication.md) — auth endpoints, requests, responses, error codes
- [docs/architecture/authentication-security.md](docs/architecture/authentication-security.md) — password, token, session, and age-gate decisions
- [docs/database/authentication-schema.md](docs/database/authentication-schema.md) — users, profiles, sessions schema and auth queries
- [docs/architecture.md](docs/architecture.md) — Milestone 1 architecture notes
- [docs/api/README.md](docs/api/README.md) — API documentation index

## Current status

| Area | Status | Verification |
| --- | --- | --- |
| Monorepo layout, AGENTS.md, scripts, env examples | Done in Phase 3 | Files inspected |
| Backend TypeScript, ESLint, Prettier | Done in Phase 3 | `npm run format:check`, `npm run lint`, `npm test` (68/68), `npm run build` pass |
| Backend foundation (config validation, PostgreSQL migrations, global validation, error format, request logging, health/readiness, Swagger) | Done in the backend foundation milestone | Tests, build, lint, format pass; migration applied to live PostgreSQL; live health/Swagger checks passed |
| Authentication backend (register, login, refresh rotation, logout, logout-all, me, account update, age gate, JWT guard) | Done in the authentication milestone | `npm test` 68/68; build/lint/format pass; live checks against Compose PostgreSQL on two instances (register, duplicate 409, underage 400, login errors, tokens, refresh rotation/reuse, across-instance auth and logout, Argon2id hash stored) passed; Docker backend images not rebuilt |
| Docker Compose configuration | Reorganized under `infrastructure/` | `docker compose ... config --quiet` passes |
| Git repository | Initialized | `git status`, secret scan |
| Infrastructure runtime checks | Done (PostgreSQL replication/Docker infrastructure milestone) | `scripts/verify-infra.sh` passes; streaming lag, replica recovery, restart persistence, and manual failover/restore verified |
| Shared UI foundation (themes, typography, reusable widgets) | Done in the UI foundation milestone | `flutter analyze` no issues; `flutter test` 26/26 pass at that milestone |
| Auth UI screens (splash, onboarding, welcome, login, register, profile setup, home logout) | Wired to the real API with Riverpod, secure token storage, and GoRouter guards | `flutter analyze` no issues; `flutter test` 47/47 pass with a fake API; not visually checked on a device or browser and not run against a live server from the app |
| Flutter/Dart project | Scaffold and shared UI foundation exist; Android/iOS platform folders and device builds unverified | `flutter analyze` and `flutter test` pass; `flutter build` not run (no platform folders / Android SDK) |
| Account verification, password reset, auth rate limiting | Not implemented (open decisions) | — |
| Business features (profiles, discovery, Lemon Exchange, messaging, etc.) | Not implemented (later milestones) | — |
