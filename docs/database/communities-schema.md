# Communities Schema

Migration `backend/migrations/009_communities.sql` creates the three tables from
`docs/database/database-design.md` section 3.12:

- `communities`
- `community_members`
- `community_membership_requests`

## `communities`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | `DEFAULT gen_random_uuid()` |
| `owner_id` | `uuid` FK -> `users(id)` ON DELETE CASCADE | Creator, also stored as `owner` in `community_members` |
| `name` | `text` NOT NULL | 3 to 80 characters after trim; unique case-insensitively |
| `description` | `text` NOT NULL | 1 to 500 characters after trim |
| `category` | `text` NOT NULL | 1 to 50 characters after trim |
| `avatar_url` | `text` NULL | Up to 500 characters |
| `created_at` | `timestamptz` NOT NULL | Default `now()` |
| `updated_at` | `timestamptz` NOT NULL | Updated by the service on community edits |

Checks: `communities_name_length`, `communities_description_length`,
`communities_category_length`, `communities_avatar_url_length`.

Indexes:

- `communities_name_unique_idx` on `lower(name)` (case-insensitive uniqueness).
- `communities_created_idx` on `(created_at DESC, id DESC)` for keyset listing.
- `communities_owner_idx` on `(owner_id)`.

## `community_members`

Approved members only. A pending request is not a member row.

| Column | Type | Notes |
| --- | --- | --- |
| `community_id` | `uuid` FK -> `communities(id)` ON DELETE CASCADE | Part of PK |
| `user_id` | `uuid` FK -> `users(id)` ON DELETE CASCADE | Part of PK |
| `role` | `text` NOT NULL | `owner`, `admin`, or `member`; default `member` |
| `joined_at` | `timestamptz` NOT NULL | Default `now()` |

- Primary key `(community_id, user_id)` prevents duplicate membership.
- Check `community_members_role_check` limits roles.
- Index `community_members_user_idx` on `(user_id)`.
- Removing a member or leaving deletes the member row. The request history stays.
- The owner row is inserted in the same transaction as the community. The
  database cannot enforce "at least one owner" because the owner cannot be
  removed by the service; ownership transfer is not implemented yet.

## `community_membership_requests`

Keeps the full request history.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | `DEFAULT gen_random_uuid()` |
| `community_id` | `uuid` FK -> `communities(id)` ON DELETE CASCADE | |
| `user_id` | `uuid` FK -> `users(id)` ON DELETE CASCADE | |
| `status` | `text` NOT NULL | `pending`, `approved`, `rejected`, `cancelled`; default `pending` |
| `reviewed_by` | `uuid` FK -> `users(id)` ON DELETE SET NULL | Admin who approved or rejected |
| `created_at` | `timestamptz` NOT NULL | Default `now()` |
| `reviewed_at` | `timestamptz` NULL | Set when reviewed |

Indexes:

- `community_membership_requests_pending_unique` partial unique index on
  `(community_id, user_id) WHERE status = 'pending'`. One pending request per
  user per community. Rejected/approved/cancelled history rows do not block a
  later request.
- `community_membership_requests_admin_idx` on
  `(community_id, status, created_at DESC, id DESC)` for the admin request list.
- `community_membership_requests_user_idx` on `(user_id, status)` for "my
  requests" lookups.

## Concurrency and transaction rules

- **Request creation:** the service locks the community row and checks member
  and pending request rows, then inserts. The partial unique index catches a
  race and returns `409 COMMUNITY_REQUEST_PENDING`.
- **Approval/rejection:** the service locks the request row with
  `SELECT ... FOR UPDATE` and re-checks that status is `pending`. Approval
  inserts the member row and updates the request and writes the outbox event
  in one transaction. A second concurrent reviewer gets
  `409 COMMUNITY_REQUEST_NOT_PENDING`. The member primary key also stops a
  duplicate member row.
- **Leaving/removing/roles:** the service locks the community row before reading
  roles and changing membership.
- **Outbox:** `community.membership_requested`, `community.membership_approved`,
  and `community.membership_rejected` are written in the same transaction via
  `OutboxService`. Payloads carry ids only.

## Migrations order

Migration 009 depends on `users` from `001_auth_foundation.sql`. The `citext`
extension is already created there; this migration uses a lower-case unique
index instead of a new column type.

## Moderation and appeals

There are no community moderation, ban, report, or appeal tables or columns in
this migration. Those rules are unresolved in the SRS. Reports remain planned
for the Moderation milestone (`reports.target_type` already includes
`community` in the design).
