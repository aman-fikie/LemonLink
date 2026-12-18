# Group Messaging Architecture

## Backend

- `GroupsModule` provides `GroupsController` and `GroupsService`.
- `GroupsRepository` handles group conversations, membership, and member roles.
- `MessagingService` and `MessagingRepository` handle group message history,
  sending, read markers, and deletion using the shared conversation id.
- `RealtimeGateway` enforces membership on `conversation:join` and delivers
  group events to active members through Socket.IO rooms.
- `RealtimeBus` publishes `message.created`, `message.deleted`,
  `conversation.updated`, `group.member_added`, and `group.member_removed`.
- Kafka outbox records `group.created`, `group.member_added`, and
  `group.member_removed` for asynchronous consumers.
- Redis backs presence and the Socket.IO adapter for multi-instance delivery.

## Flutter

- `GroupsApi` and `HttpGroupsApi` call `/api/v1/groups`.
- `GroupListController` and `GroupChatController` manage group list and chat
  state.
- `MessagesScreen` tabs combine direct conversations and groups.
- `GroupChatScreen` reuses the shared message UI and loads group details.
- `GroupDetailsScreen` manages members, roles, and leaving.

## Unresolved decisions

- Ownership transfer and group deletion are not implemented. The owner cannot
  leave or be removed until those are approved.
- Whether a block between members removes group membership or only hides
  messages remains open per the SRS. The current implementation keeps membership
  and hides blocked members' messages from the blocker.