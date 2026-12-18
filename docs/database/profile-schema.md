# Profile Schema

Profiles use the existing `profiles` table from `backend/migrations/001_auth_foundation.sql`.

## `profiles`

| Column | Type | Notes |
| --- | --- | --- |
| `user_id` | `uuid` PK, FK → `users(id)` ON DELETE CASCADE | One profile per user |
| `display_name` | `text` | 1 to 80 characters |
| `bio` | `text` nullable | Up to 300 characters; empty string clears it |
| `avatar_url` | `text` nullable | Relative media URL, e.g. `/media/avatars/<uuid>.png` |
| `cover_url` | `text` nullable` | Reserved; cover upload not implemented |
| `locale` | `text` | `en` or `am` |
| `updated_at` | `timestamptz` | Updated on profile or avatar changes |

## `blocks`

Migration `backend/migrations/002_blocks.sql` creates the `blocks` table:

| Column | Type | Notes |
| --- | --- | --- |
| `blocker_id` | `uuid` FK → `users(id)` ON DELETE CASCADE | Part of PK |
| `blocked_id` | `uuid` FK → `users(id)` ON DELETE CASCADE | Part of PK |
| `created_at` | `timestamptz` | |

Constraints: `PRIMARY KEY (blocker_id, blocked_id)`, `CHECK (blocker_id <> blocked_id)`. Index `blocks_blocked_id_idx` supports reverse lookups. No block management endpoints are implemented yet; blocks can be created by later moderation/connection milestones.

## Media storage

Avatar files are stored on the shared media volume (`MEDIA_DIR/avatars`). In Docker, the volume is mounted into backend and Nginx. Direct runs use `MEDIA_DIR` (default `uploads`).

## Unresolved fields

- Full name is not stored separately; `display_name` is the only name field.
- Privacy settings and profile visibility settings are not implemented.
- Cover image upload is not implemented.
- Username changes are not supported.
- Block management endpoints are not implemented.
