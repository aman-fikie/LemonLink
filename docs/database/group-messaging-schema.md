# Group Messaging Schema

No new tables are required. Direct and group conversations share:

- `conversations`
- `conversation_members`
- `messages`

## Migration 005

`migrations/005_group_messaging.sql` adds group-specific integrity rules:

- `conversations_group_title_check`: a group conversation must have a non-empty
  title with 1 to 100 characters.
- `conversations_group_updated_idx`: partial index for listing groups ordered by
  `updated_at DESC, id DESC`.

## Columns used by groups

- `conversations.type` is `group`.
- `conversations.title` is required for groups.
- `conversations.avatar_url` is optional for groups.
- `conversations.direct_key` is `NULL` for groups.
- `conversation_members.role` is `owner`, `admin`, or `member`.
- `conversation_members.left_at` marks former members.

## Membership

- The creator is inserted with role `owner`.
- Invited users are inserted with role `member`.
- Removing a member sets `left_at`; the row is retained for history.
- Only rows with `left_at IS NULL` count as active members.