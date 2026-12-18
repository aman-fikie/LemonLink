# Group Messaging API

Group conversations share the `conversations`, `conversation_members`, and
`messages` tables with direct chats. Group-specific REST endpoints live under
`/api/v1/groups`. Group message history, sending, read markers, and deletion use
the existing messaging endpoints with the group conversation id.

## REST endpoints

- `POST /api/v1/groups` - create a group. Body: `{ title, memberIds[], avatarUrl? }`.
  Returns `201` with the group detail. Every `memberIds` entry must be an
  accepted connection of the creator.
- `GET /api/v1/groups?limit=&cursor=` - list active groups for the signed-in user.
- `GET /api/v1/groups/:id` - group details and active member list.
- `PATCH /api/v1/groups/:id` - update title or avatar. Owner or admin only.
- `POST /api/v1/groups/:id/members` - add members. Body: `{ userIds[] }`.
  Actor must be owner or admin; each user must be an accepted connection of the
  actor.
- `DELETE /api/v1/groups/:id/members/:userId` - remove a member or leave the
  group. The owner cannot leave or be removed until ownership transfer is
  approved.
- `PATCH /api/v1/groups/:id/members/:userId/role` - promote or demote an admin.
  Owner only.

Shared messaging endpoints:

- `GET /api/v1/conversations/:id/messages?limit=&cursor=` - group history.
- `POST /api/v1/conversations/:id/messages` - send a group message.
- `POST /api/v1/conversations/:id/read` - mark the group as read.
- `DELETE /api/v1/messages/:id` - delete the sender's own message.

## Socket.IO events

Client to server:

- `conversation:join` with `{ conversationId }`
- `conversation:leave` with `{ conversationId }`

Server to client:

- `message:new` with `{ conversationId, message, senderId, conversationType: 'group' }`
- `message:deleted` with `{ conversationId, messageId, senderId, conversationType: 'group' }`
- `conversation:updated` with `{ conversationId, userIds }`
- `group:member_added` with `{ conversationId, member, memberIds }`
- `group:member_removed` with `{ conversationId, userId, memberIds }`

## Business rules

- Group membership does not create connections or private messaging permission.
- Blocks between members do not remove membership or block group sending. The
  current implementation hides a blocked member's messages from the blocker in
  the shared group UI. Changing membership after a block is an open SRS decision.
- The owner cannot leave or be removed until ownership transfer or group deletion
  is approved. Ownership transfer is not implemented yet.
- Roles: `owner`, `admin`, `member`. Only the owner changes roles. Admins manage
  regular members; the owner manages admins and members.