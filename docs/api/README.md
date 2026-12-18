# API Documentation

This folder holds LEMONLINK API documentation.

Implemented endpoints:

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/health` | Full check: PostgreSQL, Redis, Kafka (200 or 503) |
| GET | `/api/v1/health/live` | Liveness: no dependencies |
| GET | `/api/v1/health/ready` | Readiness: PostgreSQL only (200 or 503) |
| POST | `/api/v1/auth/register` | Create account; returns user and tokens |
| POST | `/api/v1/auth/login` | Log in with username, email, or phone |
| POST | `/api/v1/auth/refresh` | Rotate refresh token |
| POST | `/api/v1/auth/logout` | Revoke current session (Bearer token) |
| POST | `/api/v1/auth/logout-all` | Revoke all sessions (Bearer token) |
| GET | `/api/v1/auth/me` | Current account (Bearer token) |
| PATCH | `/api/v1/auth/me` | Update account/profile (Bearer token) |
| GET | `/api/v1/profiles/me` | Own profile (Bearer token) |
| POST | `/api/v1/profiles/me` | Create own profile (Bearer token) |
| PATCH | `/api/v1/profiles/me` | Update own profile (Bearer token) |
| POST | `/api/v1/profiles/me/avatar` | Upload avatar (Bearer token) |
| GET | `/api/v1/profiles/:username` | Basic public profile (Bearer token) |
| GET | `/api/v1/discovery/search` | Search users (Bearer token) |
| GET | `/api/v1/discovery/qr/me` | Own QR payload (Bearer token) |
| POST | `/api/v1/lemon-exchanges` | Send a digital lemon (Bearer token) |
| GET | `/api/v1/lemon-exchanges` | List incoming/outgoing exchanges and history (Bearer token) |
| GET | `/api/v1/lemon-exchanges/:id` | Get one exchange and its status (Bearer token) |
| POST | `/api/v1/lemon-exchanges/:id/accept` | Recipient accepts; creates connection (Bearer token) |
| POST | `/api/v1/lemon-exchanges/:id/decline` | Recipient declines (Bearer token) |
| POST | `/api/v1/lemon-exchanges/:id/cancel` | Sender cancels pending request (Bearer token) |
| GET | `/api/v1/connections` | List established connections (Bearer token) |
| DELETE | `/api/v1/connections/:userId` | Remove a connection (Bearer token) |
| POST | `/api/v1/conversations/direct` | Open or retrieve a private conversation with a connection (Bearer token) |
| GET | `/api/v1/conversations` | List my conversations (Bearer token) |
| GET | `/api/v1/conversations/:id` | Get one conversation (Bearer token) |
| GET | `/api/v1/conversations/:id/messages` | Conversation history, cursor paginated (Bearer token) |
| POST | `/api/v1/conversations/:id/messages` | Send a text message (Bearer token) |
| PATCH | `/api/v1/conversations/:id/read` | Mark incoming messages read (Bearer token) |
| DELETE | `/api/v1/messages/:id` | Delete my own message as a tombstone (Bearer token) |
| POST | `/api/v1/stories` | Create a 24-hour story (Bearer token) |
| GET | `/api/v1/stories` | Visible active stories grouped by author (Bearer token) |
| POST | `/api/v1/stories/media` | Upload story media (Bearer token) |
| DELETE | `/api/v1/stories/:id` | Delete an own story early (Bearer token) |
| POST | `/api/v1/communities` | Create a community; creator becomes owner (Bearer token) |
| GET | `/api/v1/communities` | List/search communities (Bearer token) |
| GET | `/api/v1/communities/:id` | Community details and my membership state (Bearer token) |
| PATCH | `/api/v1/communities/:id` | Update community details (owner/admin, Bearer token) |
| GET | `/api/v1/communities/:id/members` | Approved member list (members only, Bearer token) |
| POST | `/api/v1/communities/:id/join-requests` | Request membership (Bearer token) |
| GET | `/api/v1/communities/:id/join-requests` | List join requests by status (owner/admin, Bearer token) |
| POST | `/api/v1/communities/join-requests/:id/approve` | Approve request (owner/admin, Bearer token) |
| POST | `/api/v1/communities/join-requests/:id/reject` | Reject request (owner/admin, Bearer token) |
| DELETE | `/api/v1/communities/:id/members/:userId` | Leave or remove a member (Bearer token) |
| PATCH | `/api/v1/communities/:id/members/:userId/role` | Promote/demote admin (owner, Bearer token) |
| GET | `/api/v1/notifications` | List notifications, cursor paginated (Bearer token) |
| GET | `/api/v1/notifications/unread-count` | Unread notification count (Bearer token) |
| POST | `/api/v1/notifications/:id/read` | Mark one notification read (Bearer token) |
| POST | `/api/v1/notifications/read-all` | Mark all notifications read (Bearer token) |
| POST | `/api/v1/notifications/devices` | Register a push endpoint (Bearer token) |
| DELETE | `/api/v1/notifications/devices/:id` | Remove a push endpoint (Bearer token) |

- Foundation details, response examples, error format, and conventions:
  [backend-foundation.md](backend-foundation.md)
- Authentication endpoints, examples, and error codes: [authentication.md](authentication.md)
- Authentication security decisions: [../architecture/authentication-security.md](../architecture/authentication-security.md)
- Authentication schema: [../database/authentication-schema.md](../database/authentication-schema.md)
- Swagger UI: `/api/docs`; OpenAPI JSON: `/api/docs-json` (generated from NestJS
  decorators).
- PostgreSQL and migration steps: [../database/postgresql-setup.md](../database/postgresql-setup.md)
- Configuration details: [../architecture/backend-configuration.md](../architecture/backend-configuration.md)

Not implemented yet:

- Email/SMS verification and password reset (open SRS/security decisions).
- Rate limiting on auth endpoints.
- Postman collection.
- Group messaging, message media, typing indicators, and socket rate limiting.
- Profile details: [profiles.md](profiles.md)
- User discovery details: [user-discovery.md](user-discovery.md)
- Lemon Exchange and connections details: [lemon-exchange.md](lemon-exchange.md)
- Lemon Exchange workflow: [../architecture/lemon-exchange-workflow.md](../architecture/lemon-exchange-workflow.md)
- Lemon Exchange and connections schema: [../database/connections-schema.md](../database/connections-schema.md)
- Private messaging API details: [private-messaging.md](private-messaging.md)
- Realtime messaging architecture and Socket.IO events:
  [../architecture/realtime-messaging.md](../architecture/realtime-messaging.md)
- Messaging schema: [../database/messaging-schema.md](../database/messaging-schema.md)
- Stories API details: [stories.md](stories.md)
- Stories schema: [../database/stories-schema.md](../database/stories-schema.md)
- Stories lifecycle architecture: [../architecture/stories-lifecycle.md](../architecture/stories-lifecycle.md)
- Communities API details: [communities.md](communities.md)
- Communities schema: [../database/communities-schema.md](../database/communities-schema.md)
- Community membership architecture: [../architecture/community-membership.md](../architecture/community-membership.md)

Planned API contracts for all modules are described in
`../architecture/backend-modules.md`.
