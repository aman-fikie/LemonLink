# LEMONLINK Milestones

Each milestone is verified before the next one starts. A milestone is **done** only when its
checks pass and the result is reported.

## M1 — Foundation and infrastructure (current)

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
