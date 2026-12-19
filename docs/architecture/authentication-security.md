# Authentication Security

Status: implemented in the authentication milestone (FR-01 to FR-05). This document
describes the controls that exist in code and the decisions that remain open. It is not a
claim that the system is fully secure.

## 1. Password storage

- Argon2id via the `argon2` package, with a random salt per password.
- Parameters: 19 MiB memory, 2 iterations, 1 lane (`backend/src/auth/password.service.ts`).
  These follow the OWASP Password Storage Cheat Sheet minimum.
- Plain passwords are never stored, logged, returned, or put in events.
- Login verifies against a dummy hash when the account does not exist, so unknown-account
  and wrong-password requests take similar time.
- Common passwords from a small built-in list are rejected at registration
  (`400 WEAK_PASSWORD`). There is no forced password expiry.

## 2. Tokens and sessions

| Token | Format | Lifetime | Storage |
| --- | --- | --- | --- |
| Access token | JWT, HS256, claims `sub`, `sid`, `role`, `iat`, `exp` | `JWT_ACCESS_TTL_SECONDS` (default 900 s) | Client secure storage |
| Refresh token | Opaque 256-bit random value (base64url) | `JWT_REFRESH_TTL_SECONDS` (default 30 days) | Client secure storage; SHA-256 hash in `sessions` |

- `JWT_ACCESS_SECRET` is required at startup (no default; at least 32 characters) and comes
  from the environment. Startup fails if it is missing or short.
- Refresh tokens are never stored in plaintext in PostgreSQL; only their SHA-256 hash is
  kept. Refresh tokens are not JWTs and cannot be used as access tokens.
- Every refresh rotates the token: the old session row is revoked and a new row is
  inserted in the same `family_id`. Reuse of an already revoked token revokes every active
  row in that family and returns `401 REFRESH_TOKEN_REUSED`.
- `sessions.user_agent` and `sessions.ip` are stored (truncated user agent, request IP) for
  optional session listing later. They are never returned to other users.

## 3. Cross-instance authentication and immediate logout

- Access token verification uses only the shared secret, so any instance can verify it.
- The guard (`backend/src/auth/guards/jwt-auth.guard.ts`) also checks the session row by
  `sid` in PostgreSQL on every protected request: session not revoked, not expired, user
  `active`.
- Result: logout, logout-all, refresh rotation, and account suspension apply immediately on
  every backend instance. No instance-local session state is used.
- Live check in this milestone: token issued on port 3100 accepted on port 3101; logout on
  3100 made the same token return `401 SESSION_REVOKED` on 3101.

## 4. Authorization and input validation

- Protected routes use `JwtAuthGuard`; the acting user and session id come from the verified
  token, never from the request body.
- Global `ValidationPipe` rejects unknown fields, wrong types, bad formats, and oversized
  values with `400 VALIDATION_ERROR`.
- All SQL uses parameterized queries through `pg`.
- Registration always sets `role = 'user'` and `status = 'active'`. There is no endpoint
  to set roles or status.
- Account updates only touch the authenticated user's own row (`/auth/me`). Profile
  updates and credential-adjacent fields (email, phone) are applied in one transaction.

## 5. Account enumeration and error responses

- Login returns the same `401 INVALID_CREDENTIALS` message for unknown accounts and wrong
  passwords.
- Registration conflicts return a generic `409 ACCOUNT_EXISTS` message that does not name
  the conflicting field or reveal existing values.
- Suspended accounts return `403 ACCOUNT_INACTIVE` only after the correct password is
  checked.
- Unexpected errors return `500 INTERNAL_ERROR` with `Internal server error`. Stack traces
  and SQL errors stay in server logs.
- Request logging records method, path, status, duration, request id, and instance; it never
  logs request bodies, headers, passwords, tokens, or cookies.

## 6. Age safety (13+)

- `dateOfBirth` is validated as a real calendar date, not in the future, and the server
  calculates age on the server date. Ages under 13 get `400 AGE_RESTRICTED`; no account is
  created.
- The response exposes `ageBand` (`13-17` or `18+`) for age-appropriate defaults, not the
  exact date of birth.
- The exact date of birth, email, and phone are never returned in public-style payloads;
  they appear only in the owner's own account response.
- Messaging, calls, and content features that also apply age rules are later milestones.
- Limitation: age is self-declared. There is no identity verification service.

## 7. Mobile client

- Tokens are stored with `flutter_secure_storage` (Android Keystore / iOS Keychain).
  They are not kept in plain preferences.
- Riverpod holds authentication state; GoRouter protects `/home` and `/profile-setup` and
  redirects signed-out users to `/login`.
- On a session error the client refreshes once; if refresh fails, it clears tokens and
  returns to login with a localized session-expired message.
- Logout clears local tokens even when the API is unreachable; the server session then
  expires or is revoked on a later request.
- Error codes are mapped to localized English and Amharic messages.
- The app uses HTTP for local development. Release builds must use HTTPS.

## 8. Configuration and secrets

- New environment variables (validated at startup):
  - `JWT_ACCESS_SECRET` — required, 32–512 characters, no default.
  - `JWT_ACCESS_TTL_SECONDS` — integer 60–86400, default 900.
  - `JWT_REFRESH_TTL_SECONDS` — integer 300–31536000, default 2592000.
- `.env` files are git-ignored. `.env.example` files contain local development values only.
- Docker Compose passes `JWT_ACCESS_SECRET` from the root `.env` (template default is a
  local development value only).

## 9. Open decisions and not implemented

These are deliberately not invented in this milestone:

1. **Email/SMS ownership verification:** not implemented. No email or SMS provider is
   included (no paid mandatory services). Accounts are active immediately with unverified
   email/phone. The mock verification screen was removed from the app flow.
2. **Phone uniqueness without verification:** a phone number can be registered by someone
   who does not control it until a verification channel is approved.
3. **Password reset:** not implemented; it needs a safe delivery channel.
4. **Rate limiting / failed-login backoff:** Redis-backed fixed-window limits are now
   implemented for login, register, refresh, and related auth endpoints. The design in
   security-architecture.md section 7 is the source of truth.
5. **MFA for moderators, session listing/device management, account deletion/data export:**
   not implemented.
6. **TLS/HSTS:** local Compose is HTTP only.
7. **The existing Docker backend images were not rebuilt** with the auth code in this
   milestone; the live checks used the built `dist/` app run directly against the Compose
   PostgreSQL.
