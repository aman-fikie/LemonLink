# LEMONLINK

**Connect. Communicate. Celebrate Culture.**

LEMONLINK is an Ethiopian culture-inspired social networking and communication app for
Android and iOS. Users connect, share posts and 24-hour stories, message their connections,
join communities, and make one-to-one audio and video calls. The app supports Amharic and
English. Minimum age is 13+.

> **Project status (Phase 3 — Project Setup)**
> This repository is a monorepo setup. The backend has only the health endpoints and
> infrastructure clients from Milestone 1. No authentication or business features are
> implemented yet. The Flutter SDK was **not installed** on the setup machine, so the
> mobile project has not been compiled or tested. See [Current status](#current-status).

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
│   └── src/
│       ├── health/             /api/v1/health, /api/v1/health/live
│       ├── infra/              PostgreSQL pool, Redis, Kafka clients
│       └── common/             Shared helpers
├── infrastructure/
│   ├── docker/                 docker-compose.yml (full local stack)
│   ├── nginx/                  nginx.conf (reverse proxy + least_conn)
│   ├── database/
│   │   ├── primary/            Replication role + pg_hba setup script
│   │   └── replica/            Replica bootstrap (pg_basebackup) script
│   ├── redis/                  Redis placeholder notes
│   └── kafka/                  Kafka Dockerfile + KRaft entrypoint
├── docs/
│   ├── architecture/           System, modules, scaling, realtime, security, decisions
│   ├── database/               Database design
│   ├── api/                    API docs placeholder (Swagger/Postman in later milestone)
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
| Flutter | **missing** — not found on PATH or in common folders |
| Dart | **missing** — comes with the Flutter SDK |
| `psql` / `pg_isready` | **missing** on the host — optional, available inside the containers |

Because Flutter and Dart are missing, `flutter pub get`, `flutter gen-l10n`, `flutter test`,
and `flutter build` could not run. Install the Flutter SDK to complete the mobile setup.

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
| PostgreSQL primary | localhost:5432 |
| PostgreSQL replica | localhost:5433 |
| Redis | localhost:6379 |
| Kafka (external listener) | localhost:9094 |

Runtime verification of the full stack was **not completed** before Phase 3. The Compose
configuration is validated, but treat infrastructure runtime checks as pending until
`scripts/verify-infra.sh` passes.

### 5. Backend local development (optional, without Docker for the API)

The local API expects PostgreSQL on `5432`, Redis on `6379`, and Kafka on `9094`. Start
those containers first:

```bash
bash scripts/compose.sh up -d postgres-primary postgres-replica redis kafka
```

Then:

```bash
cd backend
npm ci
npm run start:dev      # http://localhost:3000/api/v1/health
npm test               # Jest unit tests
npm run lint           # ESLint
npm run format:check   # Prettier check
npm run build          # TypeScript build
```

### 6. Mobile app

The Flutter SDK is **not installed** on this machine. Install Flutter for Windows from the
official Flutter documentation, add `flutter` to PATH, and run `flutter doctor`. Android
Studio (or the Android SDK command-line tools) is needed to build Android; iOS builds need
a Mac with Xcode.

After Flutter is available:

```bash
cd mobile

# One time: generate the missing android/ and ios/ platform folders.
# Check the git diff afterwards and keep the existing lib/ files.
flutter create --platforms=android,ios --org com.lemonlink .

flutter pub get
flutter gen-l10n          # generates lib/l10n/generated from the ARB files
flutter test
flutter build apk --debug
```

The `mobile/` folder currently contains the hand-written Flutter scaffold: brand colors,
dark and light themes (dark is primary), GoRouter routes, Riverpod providers,
English/Amharic ARB resources, and placeholder screens for splash, onboarding, login,
register, and home. It has **not** been compiled or tested because the SDK was missing.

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
- [docs/database/database-design.md](docs/database/database-design.md) — database entities and constraints
- [docs/architecture.md](docs/architecture.md) — Milestone 1 architecture notes
- [docs/api/](docs/api/README.md) — API documentation placeholder (Swagger/Postman later)

## Current status

| Area | Status | Verification |
| --- | --- | --- |
| Monorepo layout, AGENTS.md, scripts, env examples | Done in Phase 3 | Files inspected |
| Backend TypeScript, ESLint, Prettier | Done in Phase 3 | `npm run format:check`, `npm run lint`, `npm test` (8/8), `npm run build` pass |
| Docker Compose configuration | Reorganized under `infrastructure/` | `docker compose ... config --quiet` passes |
| Git repository | Initialized | `git status`, secret scan |
| Infrastructure runtime checks | Pending (Milestone 1) | Not run after the folder move; run `scripts/verify-infra.sh` |
| Flutter/Dart project | Scaffold exists; platform folders and build unverified | Blocked: Flutter SDK is missing |
| Authentication and business features | Not implemented (by design) | — |
