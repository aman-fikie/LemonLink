# Authentication Database Schema

Status: implemented by migration `backend/migrations/001_auth_foundation.sql`
(created in the backend foundation milestone). No new migration was required for the
authentication endpoints: the migration already contains the `users`, `profiles`, and
`sessions` tables described in `docs/database/database-design.md` sections 3.1 to 3.3.

## Migration

| File | Applies | Contents |
| --- | --- | --- |
| `001_auth_foundation.sql` | `schema_migrations` table, `citext` extension, `users`, `profiles`, `sessions` | Auth foundation tables and indexes |

Run migrations from `backend/`:

```bash
npm run migrate        # development (ts-node, loads backend/.env)
npm run migrate:prod   # compiled dist/database/migrate.js
```

The runner logs into `schema_migrations`, takes advisory lock `741852963`, runs each pending
file in one transaction, and skips files already applied. On the development PostgreSQL the
migration was applied and a second run reported `0 applied, 1 already applied`.

## `users`

| Column | Type | Constraints |
| --- | --- | --- |
| `id` | `uuid` | PK, `DEFAULT gen_random_uuid()` |
| `username` | `text` | `NOT NULL`, UNIQUE, lower-case `^[a-z0-9_]{3,30}$` |
| `email` | `citext` | nullable, unique index (case-insensitive) |
| `phone` | `text` | nullable, unique partial index where not null |
| `password_hash` | `text` | `NOT NULL`, Argon2id string |
| `date_of_birth` | `date` | `NOT NULL`, never returned to other users |
| `role` | `text` | `user` or `moderator`, default `user` |
| `status` | `text` | `active`, `suspended`, `deleted`, default `active` |
| `created_at`, `updated_at` | `timestamptz` | default `now()` |

Constraints:

- `users_contact_required`: at least one of `email` or `phone` is present.
- `users_username_format`: username is stored lower-case with the allowed characters.
- `users_email_unique` and `users_phone_unique`: duplicate prevention. The Auth service maps
  PostgreSQL unique violations (`23505`) to the generic `409 ACCOUNT_EXISTS` response.

No verification columns or tables exist because the verification method is an open SRS
decision.

## `profiles`

| Column | Type | Constraints |
| --- | --- | --- |
| `user_id` | `uuid` | PK, FK `users(id)` `ON DELETE CASCADE` |
| `display_name` | `text` | `NOT NULL`, length 1–80 |
| `bio` | `text` | nullable, max 300 characters |
| `avatar_url`, `cover_url` | `text` | nullable (not used by Auth endpoints yet) |
| `locale` | `text` | `en` or `am`, default `en` |
| `created_at`, `updated_at` | `timestamptz` | default `now()` |

A profile row is inserted in the same transaction as the user row at registration.
`PATCH /auth/me` updates `display_name`, `bio`, and `locale` here.

## `sessions`

| Column | Type | Constraints |
| --- | --- | --- |
| `id` | `uuid` | PK, also the JWT `sid` claim |
| `user_id` | `uuid` | FK `users(id)` `ON DELETE CASCADE` |
| `family_id` | `uuid` | same for all tokens rotated from one login |
| `refresh_token_hash` | `text` | `NOT NULL`, UNIQUE (SHA-256 hex of refresh token) |
| `expires_at` | `timestamptz` | refresh expiry, set by database clock `now() + interval` |
| `revoked_at` | `timestamptz` | null while active; set on logout, rotation, reuse, suspension |
| `created_at`, `last_used_at` | `timestamptz` | default `now()` |
| `user_agent` | `text` | nullable, truncated to 500 characters |
| `ip` | `inet` | nullable, request IP |

Index: `sessions_user_active_idx (user_id, revoked_at, expires_at)`.

## How the Auth module uses the tables

- **Register:** one transaction inserts `users`, `profiles`, and the first `sessions` row.
  A unique violation on any of the three contact identifiers rolls back the transaction and
  returns `409 ACCOUNT_EXISTS`.
- **Login:** looks up the user by lower-case username, case-insensitive email, or phone;
  verifies the Argon2id hash; inserts a new session with a new `family_id` and refresh hash.
- **Refresh:** one transaction locks the session row by refresh hash with `FOR UPDATE`.
  - Revoked/rotated token: revokes all active rows in the family (`REFRESH_TOKEN_REUSED`).
  - Expired token: marks it revoked and returns `REFRESH_TOKEN_INVALID`.
  - Inactive user: revokes and returns `ACCOUNT_INACTIVE`.
  - Valid: revokes the old row and inserts a new row in the same family
    (`last_used_at = now()`); the new session id goes into the new access JWT.
- **Protected request:** joins `sessions`, `users`, and `profiles` by `sid`, requiring
  `revoked_at IS NULL`, `expires_at > now()`, and `users.status = 'active'`.
- **Logout:** sets `revoked_at = now()` for the current session. **Logout-all:** sets
  `revoked_at = now()` for every active session of the user.
- **Account update:** updates `users` (email/phone) and/or `profiles`
  (display_name/bio/locale) in one transaction; unique violations return
  `409 ACCOUNT_EXISTS`.

Queries use `to_char(date_of_birth, 'YYYY-MM-DD')` so the date is handled without timezone
shifts. All queries are parameterized.

## Live verification queries

```sql
-- Only Argon2id hashes are stored.
SELECT username, left(password_hash, 10) AS hash_prefix FROM users;

-- Session rows and revoked state for a user.
SELECT count(*) AS sessions,
       count(*) FILTER (WHERE revoked_at IS NOT NULL) AS revoked
FROM sessions s JOIN users u ON u.id = s.user_id
WHERE u.username = 'abebe_addis';
```

Observed during the live check: created user stored `$argon2id$` hash without the plain
password; after rotation/reuse revocation/logout the session rows were marked revoked as
expected.
