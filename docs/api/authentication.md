# Authentication API

Status: implemented in the authentication milestone (SRS FR-01 to FR-05). All endpoints
are under `/api/v1` and return JSON. Errors use the shared shape in
`docs/api/backend-foundation.md`.

Swagger UI: `/api/docs` — filter by the **Auth** tag.

## Endpoints

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| POST | `/api/v1/auth/register` | Public | Create account; returns user and tokens |
| POST | `/api/v1/auth/login` | Public | Log in with username, email, or phone |
| POST | `/api/v1/auth/refresh` | Refresh token | Rotate refresh token; returns new tokens |
| POST | `/api/v1/auth/logout` | Bearer access token | Revoke the current session |
| POST | `/api/v1/auth/logout-all` | Bearer access token | Revoke every session of the user |
| GET | `/api/v1/auth/me` | Bearer access token | Current account and profile fields |
| PATCH | `/api/v1/auth/me` | Bearer access token | Update profile fields, email, or phone |

Protected endpoints require `Authorization: Bearer <accessToken>`. The token is verified
and its session is checked in PostgreSQL on every request.

## Account fields

Registration requires:

- `username`: 3–30 letters, digits, underscore. Stored lower-case. Unique.
- `email` or `phone` (at least one): email is trimmed and lower-cased; phone is normalized
  by removing spaces and hyphens and must be 7–15 digits with an optional leading `+`.
  Both are unique. Both may be sent.
- `password`: 8–128 characters. Common passwords from a small built-in list are rejected.
- `dateOfBirth`: strict `YYYY-MM-DD`. The server checks the 13+ minimum on the server
  date and rejects future dates.
- `displayName` (optional): 1–80 characters. Defaults to the username.
- `locale` (optional): `en` or `am`. Defaults to `en`.

Responses never include `password_hash` or `dateOfBirth`. Email and phone are returned
only in the authenticated owner's account payload. `ageBand` is `13-17` or `18+`.

## POST /auth/register

Request:

```json
{
  "username": "abebe_addis",
  "email": "abebe@example.com",
  "password": "correct horse battery staple",
  "dateOfBirth": "2000-05-20",
  "displayName": "Abebe Bikila",
  "locale": "en"
}
```

Response `201 Created`:

```json
{
  "user": {
    "id": "e9e9d0c7-feb3-4f7e-b884-c32326f9dd38",
    "username": "abebe_addis",
    "email": "abebe@example.com",
    "phone": null,
    "displayName": "Abebe Bikila",
    "bio": null,
    "locale": "en",
    "role": "user",
    "status": "active",
    "ageBand": "18+",
    "createdAt": "2026-12-16T12:35:52.497Z"
  },
  "tokens": {
    "accessToken": "<JWT>",
    "refreshToken": "<opaque random token>",
    "tokenType": "Bearer",
    "expiresIn": 900
  }
}
```

Errors:

- `400 VALIDATION_ERROR` — invalid field, unknown field, or missing email/phone.
- `400 AGE_RESTRICTED` — user is under 13.
- `400 WEAK_PASSWORD` — password is on the common-password list.
- `409 ACCOUNT_EXISTS` — username, email, or phone is taken. The message is generic and
  does not say which value matched.

Registration creates the user, profile, and first session in one transaction. It returns
tokens immediately: **email/SMS verification is not implemented** because the verification
method is an unresolved SRS decision.

## POST /auth/login

Request:

```json
{
  "identifier": "abebe@example.com",
  "password": "correct horse battery staple"
}
```

`identifier` can be a username, email address, or phone number.

Response `200 OK`: same `{ user, tokens }` shape as registration.

Errors:

- `401 INVALID_CREDENTIALS` — the same status, code, and message for an unknown account
  and a wrong password. A dummy Argon2id verification runs for unknown accounts to reduce
  timing differences.
- `403 ACCOUNT_INACTIVE` — correct password but account is suspended or deleted.

## POST /auth/refresh

Request:

```json
{ "refreshToken": "<opaque random token>" }
```

Response `200 OK`: same `{ user, tokens }` shape with a new access token and a new refresh
token. The previous session row is revoked, so the previous access token also stops
working.

Errors:

- `401 REFRESH_TOKEN_INVALID` — unknown or expired token.
- `401 REFRESH_TOKEN_REUSED` — an already rotated or logged-out refresh token was used
  again. The whole session family is revoked.
- `403 ACCOUNT_INACTIVE` — the account is not active.

## POST /auth/logout

Requires `Authorization: Bearer <accessToken>`.

Response `200 OK`:

```json
{ "success": true }
```

The current session row is marked revoked. Its access token and refresh token stop
working immediately on every backend instance.

## POST /auth/logout-all

Requires `Authorization: Bearer <accessToken>`.

Response `200 OK`:

```json
{ "success": true, "revokedSessions": 2 }
```

## GET /auth/me

Requires `Authorization: Bearer <accessToken>`.

Response `200 OK`: the `user` object shown above.

## PATCH /auth/me

Requires `Authorization: Bearer <accessToken>`. Send any of:

```json
{
  "displayName": "Abebe B.",
  "bio": "Sharing culture, one lemon at a time.",
  "locale": "am",
  "email": "new@example.com",
  "phone": "+251911234567"
}
```

Response `200 OK`: the updated `user` object. Empty `bio` clears the bio. Unknown fields
are rejected. A duplicate new email or phone returns `409 ACCOUNT_EXISTS`.

## Error codes used by Auth

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | Invalid or unknown request fields |
| 400 | `AGE_RESTRICTED` | Under 13 |
| 400 | `WEAK_PASSWORD` | Common password rejected |
| 401 | `INVALID_CREDENTIALS` | Wrong identifier or password (login) |
| 401 | `UNAUTHORIZED` | Missing or malformed Authorization header |
| 401 | `INVALID_TOKEN` | Access token failed verification |
| 401 | `TOKEN_EXPIRED` | Access token expired |
| 401 | `SESSION_REVOKED` | Session revoked, expired, or user not active |
| 401 | `REFRESH_TOKEN_INVALID` | Refresh token unknown or expired |
| 401 | `REFRESH_TOKEN_REUSED` | Old refresh token reused; family revoked |
| 403 | `ACCOUNT_INACTIVE` | Suspended or deleted account |
| 409 | `ACCOUNT_EXISTS` | Username, email, or phone already taken |

## Flutter client integration

- API base URL: `--dart-define=API_BASE_URL=http://<host>:3000/api/v1`. The default is
  `http://localhost:3000/api/v1`. Use `http://10.0.2.2:3000/api/v1` for the Android
  emulator.
- Tokens are stored with `flutter_secure_storage` (Android Keystore / iOS Keychain).
- `AuthController` restores a saved session at splash, refreshes an expired access token
  once on a session error, and clears local state on logout or an invalid refresh token.
- GoRouter redirects `/home` and `/profile-setup` to `/login` when signed out.
- Registration goes directly to profile setup (PATCH `/auth/me`). There is no account
  verification screen in the flow.
