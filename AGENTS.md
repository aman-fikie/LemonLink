# AGENTS.md — Guide for coding agents

This file tells any AI coding agent or developer how to work in the LEMONLINK repository.
Read it before you change files. The user's current milestone instruction is always the
highest priority.

## 1. Project

LEMONLINK is an Ethiopian culture-inspired social networking and communication app.
Tagline: **Connect. Communicate. Celebrate Culture.**

- Target: Ethiopia, Android and iOS, ages 13+.
- Languages: Amharic (`am`) and English (`en`).
- Product rules are in section 3. Do not invent features outside approved requirements.
- Design reference: `docs/design/reference/image.png` (approved Stitch screens). Dark mode
  is the primary direction. Preserve layouts; do not redesign without a request.

## 2. Required stack (do not replace)

- Mobile: Flutter, Dart, Riverpod, GoRouter.
- Backend: Node.js, NestJS, TypeScript, REST API, Socket.IO.
- Data/infra: PostgreSQL (with streaming replication), Redis, Apache Kafka, Nginx, Docker,
  Docker Compose.
- Calls: WebRTC one-to-one audio/video, STUN/TURN.
- Tools: Git/GitHub, Swagger/OpenAPI, Postman, Jest, Flutter testing.

Forbidden:

- No RAG or vector database features.
- No Firebase (database, auth, or messaging).
- No paid services as mandatory dependencies.
- Do not silently change the stack.

## 3. Product rules (enforce on the server)

- Lemon Exchange needs recipient acceptance before a connection exists.
- Private messaging only between connections.
- Group creators can add only their existing connections.
- Audio/video calls only between connections.
- Stories expire after 24 hours.
- Posts and stories have `public` and `connections` visibility.
- Community membership needs administrator approval.
- Notifications work in-app and by push.
- Blocking is full blocking, in both directions.
- Age-appropriate safety and privacy safeguards; minimum age 13+.

## 4. Repository layout

```
LEMONLINK/
├── mobile/                     Flutter app
├── backend/                    NestJS API (TypeScript)
├── infrastructure/
│   ├── docker/                 docker-compose.yml
│   ├── nginx/                  nginx.conf
│   ├── database/               primary/ + replica/ scripts
│   ├── redis/                  Redis notes / config
│   └── kafka/                  Kafka Dockerfile + entrypoint
├── docs/
│   ├── architecture/           Phase 2 architecture and decisions
│   ├── database/               Database design
│   ├── api/                    API docs (Swagger/OpenAPI, Postman later)
│   └── design/reference/       Approved Stitch reference image
├── scripts/                    Compose wrapper and infrastructure checks
├── AGENTS.md
├── README.md
└── .env.example
```

Detailed design: `docs/architecture/system-architecture.md`,
`docs/architecture/backend-modules.md`, `docs/database/database-design.md`, and the other
files in `docs/architecture/`.

## 5. Commands

Always run from the correct folder. On Windows, use Git Bash (paths with `/`) or run the
equivalent command in PowerShell.

Backend (`cd backend`):

```bash
npm ci                 # install exact dependencies
npm run start:dev      # local API development
npm run build          # TypeScript compile via Nest CLI
npm test               # Jest unit tests
npm run lint           # ESLint
npm run format:check   # Prettier check
npm run format         # Prettier write
```

Infrastructure (from repository root):

```bash
cp .env.example .env     # first time only; .env is git-ignored
bash scripts/compose.sh config --quiet
bash scripts/compose.sh up -d --build
bash scripts/compose.sh ps
bash scripts/verify-infra.sh
bash scripts/compose.sh down
```

Direct Compose command (same result):

```bash
docker compose --env-file .env -f infrastructure/docker/docker-compose.yml up -d --build
```

Mobile (from the repository root; Flutter 3.50.3 is installed locally at
`C:/Users/hi/flutter` and is not on the system PATH):

```bash
export PATH="/c/Users/hi/flutter/bin:$PATH"
cd mobile
flutter pub get
flutter gen-l10n
flutter analyze
flutter test
# Device build (needs android/ios platform folders and Android SDK / Xcode):
# flutter build apk --debug
```

## 6. Work rules

1. Work in small milestones. Stop after the requested milestone and wait for review.
2. Inspect existing files before you modify them.
3. Do not overwrite existing work without explaining why.
4. Explain new files and important decisions.
5. Keep secrets in environment variables. Never commit `.env`, tokens, passwords, or keys.
   `.env.example` files contain local development defaults only.
6. Run the smallest relevant check (compile, lint, focused test) after a change.
7. Never claim a feature works unless you tested it. If you could not run a check, say so.
8. Report commands executed, files created or changed, and test results.
9. Do not implement features outside the current milestone. For example, UI foundation
   work must not add authentication, backend calls, or business features.
10. Do not present the Docker Compose stack as production-ready. It is a single-host
    development/demo stack. Automatic database failover is not implemented.

## 7. Current implementation status

- **Milestone 1 (existing, runtime checks still pending):** NestJS health endpoints
  (`/api/v1/health`, `/api/v1/health/live`), PostgreSQL primary + streaming replica, Redis,
  Kafka (KRaft, local build), two backend instances, Nginx `least_conn`.
  Backend tests and build pass. Full stack runtime verification is still pending.
- **Phase 2:** architecture and database design documents (no feature code).
- **Phase 3:** monorepo layout, tooling configs, scripts, docs. No business features.
- **Backend foundation milestone:** validated environment configuration, PostgreSQL pool
  and numbered SQL migrations (`backend/migrations/001_auth_foundation.sql` creates
  `users`, `profiles`, `sessions`), global validation, centralized error responses with
  stable codes, request logging, `X-Lemonlink-Instance` and `X-Request-Id` headers, health
  endpoints (`/api/v1/health`, `/api/v1/health/live`, `/api/v1/health/ready`), and
  Swagger at `/api/docs`.
- **Authentication milestone:** NestJS auth endpoints under `/api/v1/auth` (register,
  login, refresh, logout, logout-all, GET/PATCH me), Argon2id password hashing, HS256 access
  JWTs, opaque rotating refresh tokens stored hashed in `sessions` with reuse detection,
  PostgreSQL-backed `JwtAuthGuard`, server-side 13+ age gate, env validation for
  `JWT_ACCESS_SECRET` and token lifetimes. Backend tests 68/68 pass; build, lint, and format
  checks pass. Flutter login/register/profile-setup use the real API through
  `HttpAuthApi`, Riverpod auth state, `flutter_secure_storage`, and GoRouter guards for
  `/home` and `/profile-setup`; logout is in the home app bar. Email/SMS verification is
  not implemented (SRS decision pending). `flutter analyze` is clean; `flutter test` passes
  47 tests. No business features (profiles/discovery/messaging) yet.
- **UI foundation milestone:** shared Flutter UI foundation is implemented under
  `mobile/lib/core/theme/` and `mobile/lib/core/widgets/`: brand colors, light and dark
  themes, typography with bundled Noto Sans Ethiopic fallback, buttons, text fields,
  cards, loading indicators, empty states, bottom navigation, and page layout
  components. `flutter analyze` passes with no issues and `flutter test` passes 26 tests.
  No backend calls are implemented.
- **Flutter:** Flutter 3.50.3 / Dart 3.14.3 is installed at `C:/Users/hi/flutter` on the
  build machine (not on the system PATH). Platform folders (`android/`, `ios/`) are **not**
  generated yet, and a device build has not been verified. To add the platform folders,
  run `flutter create --platforms=android,ios --org com.lemonlink .` inside `mobile/`,
  review the diff, then build with the Android SDK or Xcode.

## 8. Conventions

- Backend: one NestJS module per feature under `backend/src/<feature>/`. Keep shared
  infrastructure in `backend/src/infra/` and shared helpers in `backend/src/common/`.
  Modules own their tables and call exported service methods. Use parameterized SQL with
  `pg` (no ORM planned). Use DTO validation. Return stable error codes and JSON errors.
  Read access tokens from the `Authorization` header via `JwtAuthGuard` and the
  `@CurrentUser()` decorator in `src/auth/`.
  Every response includes `X-Lemonlink-Instance`.
- Database: snake_case plural tables, UUID keys (`gen_random_uuid()`), `timestamptz`,
  explicit foreign key delete rules, SQL migrations (planned under the backend). Follow
  `docs/database/database-design.md`.
- Kafka events carry ids, not private message bodies. Use the outbox + `processed_events`
  idempotency pattern from the design.
- Mobile: feature folders by domain; Riverpod for state; GoRouter routes in
  `lib/core/router/app_router.dart`; brand colors in `lib/core/theme/app_colors.dart` and
  semantic colors through `context.appColors` (`lib/core/theme/app_semantic_colors.dart`);
  all visible strings through ARB files (`app_en.arb`, `app_am.arb`) with generated
  localization classes. Use theme colors, not raw hex values, in widgets.
- Mobile UI: Flutter 3.50 deprecates `package:flutter/material.dart`; import
  `package:material_ui/material_ui.dart` instead. Reuse the shared widgets from
  `lib/core/widgets/` (`AppButton`, `AppTextField`, `AppCard`, `AppSpinner`,
  `AppLinearLoader`, `AppLoadingState`, `AppEmptyState`, `AppBottomNavigation`,
  `AppScaffold`, `AppTopBar`, `AppBrandHeader`, `AppHeadline`, `AppSectionHeader`) before
  building new raw Material widgets. Dark mode is the primary theme; light mode must keep
  accessible contrast. Avoid neon glow and unnecessary shadows.
- Code formatting: backend uses Prettier (`.prettierrc`) and ESLint
  (`eslint.config.mjs`). Mobile uses `analysis_options.yaml` and `dart format`.

## 9. Before starting new work

1. Read the user's instructions for the current milestone and this file.
2. Check `git status` and inspect the files you plan to change.
3. Check whether required tools are installed (`node`, `npm`, `docker`, `git`, `flutter`).
   Report missing prerequisites; do not install large tools silently.
4. Use the architecture docs for design details. If the code and the docs disagree, report
   the difference instead of guessing.
