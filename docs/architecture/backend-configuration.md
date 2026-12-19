# Backend Configuration and Foundation Architecture

Status: backend foundation milestone, extended by the authentication milestone. This
document describes how the NestJS backend is configured and how the foundation pieces fit
together. Authentication endpoints live in `backend/src/auth/` and are documented in
`../api/authentication.md` and `authentication-security.md`. No business features are
implemented yet.

## 1. Layers and files

```text
backend/
├── migrations/
│   └── 001_auth_foundation.sql       Users, profiles, sessions foundation tables
├── src/
│   ├── main.ts                       Process entry point
│   ├── bootstrap.ts                  Shared HTTP setup (used by main.ts and tests)
│   ├── swagger.ts                    OpenAPI document at /api/docs
│   ├── app.module.ts                 Root module: Config, Infra, Health
│   ├── auth/                         Auth controller, service, repository, guard, DTOs
│   ├── config/
│   │   ├── env.validation.ts         Startup environment validation
│   │   └── database.config.ts        Pool options from validated environment
│   ├── common/
│   │   ├── dto/api-error.dto.ts      Error response schema for Swagger
│   │   ├── filters/api-exception.filter.ts   Central error handling
│   │   ├── middleware/request-logger.middleware.ts  Request id and access log
│   │   └── with-timeout.ts           Timeout helper for health checks
│   ├── database/
│   │   ├── migration-runner.ts       SQL migration engine
│   │   └── migrate.ts                CLI: npm run migrate
│   ├── health/                       Health endpoints and DTOs
│   └── infra/
│       ├── database.service.ts       PostgreSQL pool and transaction helper
│       ├── redis.service.ts          Redis client (existing)
│       └── kafka.service.ts          Kafka admin client (existing)
├── .env.example                      Host development template (no real secrets)
└── Dockerfile                        Builds the API, includes migrations/
```

## 2. Startup sequence

1. `main.ts` creates the Nest application from `AppModule`.
2. `ConfigModule.forRoot` loads environment variables (`backend/.env` when present, plus
   the process environment) and runs `validateEnv` from `config/env.validation.ts`.
3. If any variable is invalid, startup stops with a clear error listing every bad variable.
4. Validated defaults are available through `ConfigService`.
5. `InfraModule` creates the PostgreSQL pool, Redis client, and Kafka client.
   `DatabaseService.onModuleInit` pings PostgreSQL and logs a warning if it is unreachable;
   the process still starts so health endpoints can report the outage.
6. `configureApp(app)` applies the global HTTP configuration (section 4).
7. `setupSwagger(app)` registers `/api/docs` and `/api/docs-json`.
8. The process listens on `PORT` (default `3000`) on `0.0.0.0`.
9. `app.enableShutdownHooks()` closes clients on shutdown (pool `end()`, Redis quit, Kafka
   disconnect).

`configureApp` is shared by `main.ts` and the tests, so tests exercise the same global
prefix, versioning, validation pipe, error filter, CORS, and headers as production.

## 3. Environment configuration

Validation uses `class-validator` in `backend/src/config/env.validation.ts`.

| Variable | Default | Validation |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test`, or `production` |
| `PORT` | `3000` | Integer, 1–65535 |
| `INSTANCE_ID` | `local-dev` | Non-empty string |
| `DB_HOST` | `localhost` | Non-empty string |
| `DB_PORT` | `5432` | Integer, 1–65535 |
| `DB_USER` | `lemonlink` | Non-empty string |
| `DB_PASSWORD` | none | Required, non-blank string |
| `DB_NAME` | `lemonlink` | Non-empty string |
| `DB_POOL_MAX` | `10` | Integer, 1–100 |
| `DB_CONNECTION_TIMEOUT_MS` | `2000` | Integer, 100–60000 |
| `DB_SSL` | `false` | Boolean (`true`/`false`/`1`/`0`) |
| `DB_SSL_REJECT_UNAUTHORIZED` | `true` | Boolean |
| `REDIS_HOST` | `localhost` | Non-empty string |
| `REDIS_PORT` | `6379` | Integer, 1–65535 |
| `REDIS_PASSWORD` | none | Optional string |
| `KAFKA_BROKERS` | `localhost:9092` | Non-empty string |
| `KAFKA_CLIENT_ID` | `lemonlink-api` | Non-empty string |
| `CORS_ORIGINS` | `*` | Non-empty string: comma-separated origins or `*` |
| `JWT_ACCESS_SECRET` | none | Required, non-blank string, 32–512 characters |
| `JWT_ACCESS_TTL_SECONDS` | `900` | Integer, 60–86400 |
| `JWT_REFRESH_TTL_SECONDS` | `2592000` | Integer, 300–31536000 |

Rules:

- Secrets stay in environment variables. `.env` files are git-ignored; only `.env.example`
  templates are tracked, and they contain local development defaults only.
- `DB_PASSWORD` has no default so a missing secret fails fast.
- Invalid boolean strings (for example `DB_SSL=yes`) fail startup instead of silently
  becoming `true`.

Compose sets `DB_HOST=postgres-primary`, `REDIS_HOST=redis`, and `KAFKA_BROKERS=kafka:9092`
for the backend containers. `INSTANCE_ID` is `backend-1` or `backend-2` per service.

## 4. Global HTTP configuration (`bootstrap.ts`)

| Concern | Implementation |
| --- | --- |
| API prefix | `app.setGlobalPrefix('api')` |
| API versioning | Nest URI versioning, default version `1` -> `/api/v1/...` |
| Request validation | `ValidationPipe` with `whitelist: true`, `forbidNonWhitelisted: true`, `transform: true`, implicit conversion. Extra fields and wrong types return `400 VALIDATION_ERROR`. |
| Error handling | `ApiExceptionFilter` for all exceptions -> one error JSON shape (see `docs/api/backend-foundation.md`) |
| CORS | `enableCors`: `*` reflects the request origin; otherwise the comma-separated allow-list from `CORS_ORIGINS` |
| Request logging | `requestLoggerMiddleware`: adds/forwards `X-Request-Id`, logs one line per finished request (method, path, status, duration, request id). Bodies, headers, passwords, and tokens are never logged. |
| Instance identity | Response header `X-Lemonlink-Instance` on every response |

## 5. Database foundation

- ORM decision: none. Raw parameterized SQL with `pg` (D-13).
- `DatabaseService` builds the pool from validated configuration and exposes:
  - `ping()`: used by health checks.
  - `getPool()`: for feature modules later.
  - `withTransaction(work)`: BEGIN/COMMIT/ROLLBACK and client release.
- Migrations: numbered `.sql` files in `backend/migrations/`, applied by
  `src/database/migration-runner.ts` via `npm run migrate` (compiled:
  `npm run migrate:prod`). A PostgreSQL advisory lock serializes migration runs, and each
  file runs in its own transaction.
- First migration `001_auth_foundation.sql` creates only the `users`, `profiles`, and
  `sessions` tables from `docs/database/database-design.md` sections 3.1 to 3.3, plus
  `schema_migrations`. It adds no verification columns or tables because the verification
  method is an open SRS decision. Details are in `docs/database/postgresql-setup.md`.

## 6. Health and readiness

| Endpoint | Checks | Use |
| --- | --- | --- |
| `/api/v1/health` | PostgreSQL, Redis, Kafka | Overall service health; Docker/Nginx check |
| `/api/v1/health/live` | None | Process liveness |
| `/api/v1/health/ready` | PostgreSQL | Database readiness |

Checks time out after 2500 ms. Responses contain status, latency, and a stable code when
down; they do not expose raw driver error text. On the overall report the raw error is also
not returned; the server logs hold details.

## 7. Swagger/OpenAPI conventions

- UI `/api/docs`, JSON `/api/docs-json`, generated by `@nestjs/swagger` from decorators.
- Health endpoints and their DTOs are documented; `ApiErrorDto` is included as a shared
  schema.
- Bearer JWT security scheme is declared as `access-token` and applied to the protected
  `/auth/me` (GET/PATCH), `/auth/logout`, and `/auth/logout-all` routes via
  `JwtAuthGuard`. Auth endpoints have their own requests, responses, and error docs in
  `../api/authentication.md`.
- Future modules document DTOs with `@ApiProperty` and add error responses using the
  common error format.

## 8. Testing strategy

`npm test` runs Jest unit and HTTP tests without needing external services:

- `src/config/env.validation.spec.ts`: defaults, conversions, missing/invalid values.
- `src/database/migration-runner.spec.ts`: apply, skip, rollback, unlock, release on
  connection failure (temporary directory and mocked `pg` client).
- `src/infra/database.service.spec.ts`: pool options, SSL option, ping failure, startup
  warning, transaction commit/rollback, shutdown (mocked `pg`).
- `src/health/health.service.spec.ts`: up/down combinations, stable codes, no raw errors,
  readiness.
- `src/health/health.controller.spec.ts`: 200/503 for health and readiness, liveness.
- `src/app.spec.ts`: full `AppModule` with mocked infrastructure; startup, `/api/v1`
  routing, headers, CORS, validation pipe, error filter, 500 hiding, Swagger document.

Live checks use the real Compose PostgreSQL, Redis, and Kafka; see
`docs/database/postgresql-setup.md` and `docs/api/backend-foundation.md`.

## 9. Milestone limits

- The authentication milestone added registration, login, refresh, logout, logout-all,
  current-account read/update, password hashing, JWTs, sessions, and the auth guard.
- Email/SMS verification and password reset are not implemented. Redis-backed rate
  limiting and the business modules listed in backend-modules.md are implemented.
- No ORM. No business entities beyond the three foundation tables.
- The Docker Compose stack remains a single-host development/demo stack, not a
  production-ready deployment. The backend images were not rebuilt in the authentication
  milestone; live checks used `node dist/main.js` against the Compose PostgreSQL.
