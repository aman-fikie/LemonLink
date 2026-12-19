# LEMONLINK Milestones

Each milestone is verified before the next one starts. A milestone is **done** only when its
checks pass and the result is reported.

## Authentication and account management (current, awaiting review)

**Scope (done)**
- NestJS `auth` module: `POST /api/v1/auth/register`, `/auth/login`, `/auth/refresh`,
  `/auth/logout`, `/auth/logout-all`, `GET /auth/me`, `PATCH /auth/me`.
- Argon2id password hashing; HS256 access JWTs; opaque rotating refresh tokens hashed in
  `sessions` with reuse detection and session-family revocation; PostgreSQL-backed
  `JwtAuthGuard` so logout works across instances.
- Server-side 13+ age gate, strict DTO validation, generic account-enumeration-safe errors,
  and `JWT_ACCESS_SECRET`/TTL environment validation.
- Flutter: real API client (`HttpAuthApi`), secure token storage, Riverpod auth state with
  session restore and one refresh retry, GoRouter protection for `/home` and
  `/profile-setup`, login/register/profile-setup/logout wired. Mock auth and mock
  verification screen removed; verification is not in the flow.
- Docs: `docs/api/authentication.md`, `docs/architecture/authentication-security.md`,
  `docs/database/authentication-schema.md`.

**Not in scope / open decisions**
- Email/SMS verification, password reset, MFA, session listing, account deletion.
  Auth rate limiting was added in a later milestone. Phone/email are stored unverified until a channel is approved.
- Profiles, discovery, Lemon Exchange, messaging, and later milestones.

**Verification**
- Backend: `npm test` 68/68, build, lint, format pass; live checks on two built instances
  against Compose PostgreSQL passed.
- Flutter: `flutter analyze` clean, `flutter test` 47/47 with a fake API. Not visually
  checked on a device/browser and not run against the live server from the app.

## Backend foundation and PostgreSQL integration (done, approved)

**Scope (done)**
- Environment validation, PostgreSQL pool and numbered SQL migrations
  (`backend/migrations/001_auth_foundation.sql`).
- Global validation pipe, centralized error filter with stable codes, request logging with
  request ids, CORS, URI API versioning (`/api/v1`).
- Health endpoints: `/api/v1/health`, `/api/v1/health/live`, `/api/v1/health/ready`.
- Swagger/OpenAPI at `/api/docs`.
- Jest tests for startup, health, database connectivity/failure, config validation,
  migrations, validation, errors, and Swagger.
- Docs: `docs/api/backend-foundation.md`, `docs/database/postgresql-setup.md`,
  `docs/architecture/backend-configuration.md`.

**Not in scope (by design)**
- Registration, login, tokens, verification methods, user management endpoints.

**Verification**
- `npm test` 47/47 pass, `npm run build`, `npm run lint`, `npm run format:check` pass.
- Migration applied to the live Compose PostgreSQL; health, readiness, swagger, and
  database-down checks run against the built app.

## M1 — Foundation and infrastructure (done, runtime checks pending)

**Scope**
- Repository layout, architecture and milestone documentation.
- NestJS backend base: configuration, PostgreSQL pool, Redis client, Kafka admin client,
  health endpoint (`/api/v1/health`, `/api/v1/health/live`), Jest unit tests, Dockerfile.
- Docker Compose stack: PostgreSQL primary + streaming replica, Redis, Kafka (KRaft),
  two backend instances, Nginx reverse proxy with least-connection load balancing.
- Flutter shell: brand theme (dark + light), GoRouter routes, Riverpod, English/Amharic
  localization resources, placeholder screens for splash, onboarding, login, register, home.

**Verification**
- Backend: `npm test`, `npm run build`.
- Infrastructure: `docker compose config`, `docker compose up -d --build`, health through
  Nginx returns `200`, repeated requests rotate instances, replication is streaming,
  Redis and Kafka respond.
- Mobile: requires a Flutter SDK. Not verified yet (Flutter not installed on the build machine).

## M2 — Authentication and users

- Register (username, email or phone, password, date of birth), login, JWT access + refresh
  tokens, logout, password hashing (argon2 or bcrypt).
- Age gate: minimum 13+. Age-appropriate defaults for younger users.
- Profile: full name, username, bio, profile photo, privacy settings.
- Swagger/OpenAPI setup; Postman collection created.
- Amharic/English validation messages.

## M3 — Lemon Exchange and connections

- Send a Lemon Exchange request; connection is created only after the recipient accepts.
- Pending, accepted, declined states.
- Full blocking: blocked users disappear from feeds, search, messages, and cannot send requests.
- Kafka event: `connection.created`.

## M4 — Posts and stories

- Posts with Public and Connections-only visibility.
- Stories with 24-hour expiry (scheduled cleanup job; Redis + DB).
- Media upload handling.
- Feed reads with Redis caching; Kafka events for fan-out and notifications.

## M5 — Private messaging

- One-to-one messaging restricted to connected users.
- Socket.IO gateway with JWT auth, Redis adapter for multi-instance delivery.
- Online presence shared in Redis.
- Kafka events for message notifications.

## M6 — Groups and communities

- Group creators add only their existing connections.
- Community creation and membership with administrator approval.
- Roles: owner, admin, member.

## M7 — Notifications

- In-app notifications stored in PostgreSQL and pushed via Socket.IO.
- Push delivery (FCM/APNs) through Kafka consumers.

## M8 — Audio and video calls

- WebRTC one-to-one calls restricted to connected users.
- Signaling over Socket.IO; STUN/TURN (self-hosted coturn) in Compose.
- Call state events through Kafka.

## M9 — Localization, safety, and polish

- Complete Amharic and English strings across all screens.
- Reporting, moderation, privacy controls, 13+ safety protections.
- UI fidelity pass against the approved Stitch reference designs (dark mode primary).

## M10 — Scaling demo and final verification

- Demonstrate all six required concepts: multiple backend instances, Nginx load balancing,
  PostgreSQL streaming replication, Redis shared presence/cache, Kafka event processing,
  Docker-based infrastructure.
- End-to-end test script, Postman collection, final report material.
