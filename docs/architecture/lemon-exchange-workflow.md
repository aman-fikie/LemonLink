# Lemon Exchange Workflow

Status: implemented in Prompt 10. Covers FR-17 to FR-22.

## 1. Lifecycle

```mermaid
stateDiagram-v2
    [*] --> pending: POST /lemon-exchanges (sender)
    pending --> accepted: POST /:id/accept (recipient) + connection created
    pending --> declined: POST /:id/decline (recipient)
    pending --> cancelled: POST /:id/cancel (sender)
    accepted --> [*]
    declined --> [*]
    cancelled --> [*]
```

- Sending a lemon creates a `pending` row only. It never creates a connection (FR-17,
  FR-19).
- Only the recipient can accept or decline (FR-18). The sender and other users get
  `403 EXCHANGE_FORBIDDEN`.
- Accepting marks the exchange `accepted`, sets `responded_at`, and creates the connection
  in the **same database transaction** (FR-19).
- Declining creates no connection.
- After a decline or cancel the pair can send a new lemon; history keeps every row.
- A connection can be removed by either participant (FR-21). The pair can exchange lemons
  again later. Exchange history is kept.

## 2. Business rules and where they are enforced

| Rule | Enforcement |
| --- | --- |
| Sending does not create a connection | Service inserts only `lemon_exchanges`; tested |
| Only the recipient can accept or decline | Service checks `recipient_id` under `FOR UPDATE`; `403` |
| Connection only after acceptance | `connections` insert happens only inside `accept` |
| No self-exchange | Service `400 SELF_EXCHANGE_NOT_ALLOWED` + DB `CHECK` |
| No invalid or unauthorized actions | DTO validation, participant checks, UUID params, stable error codes |
| No duplicate or conflicting pending requests | Service pre-check + partial unique index (race-safe) |
| No exchange between users who blocked each other | Block check in both directions on send and on accept (FR-22); DB `blocks` table |
| No exchange when already connected | Connection check on send; `409 ALREADY_CONNECTED` |
| Removing a connection updates the relationship | Single `DELETE` of the normalized pair; both sides lose the connection; `connection.removed` event |
| Accept is idempotent | `SELECT ... FOR UPDATE`; repeat returns accepted row; `ON CONFLICT` on connection; one connection event |
| All permissions on the backend | Controller has `JwtAuthGuard`; user id always from the access token |
| Transaction consistency | `DatabaseService.withTransaction` wraps exchange status, connection, and outbox rows |

All SQL is parameterized. Public responses contain only id, username, display name, bio,
and avatar URL. Email, phone, date of birth, role, and password data are never returned.

## 3. Module layout

| Module | Folder | Owns | Exports |
| --- | --- | --- | --- |
| Lemon Exchange | `backend/src/lemon-exchange/` | `lemon_exchanges` queries, controller, service, DTOs | `LemonExchangeService` |
| Connections | `backend/src/connections/` | `connections` queries, controller, service, DTOs | `ConnectionsService.areConnected`, `listConnections`, `removeConnection`, `createInTransaction` |
| Events | `backend/src/events/` (global) | `outbox_events` writer | `OutboxService.record` |

Dependency direction: `LemonExchangeModule → ConnectionsModule` (allowed by
`docs/architecture/backend-modules.md`). Connections never imports Lemon Exchange.
`ConnectionsService.areConnected` is ready for Messaging, Groups, and Calls to reuse.

Pagination uses an opaque keyset cursor (`created_at DESC, id DESC`) in
`backend/src/common/pagination.ts`, shared by exchange and connection lists.

## 4. Concurrency and consistency

- **Two sends for the same pair at the same time**: one insert wins; the other hits
  `lemon_exchanges_one_pending_pair` and returns `409 EXCHANGE_ALREADY_PENDING`.
- **Two accepts of the same exchange at the same time**: the first `SELECT ... FOR UPDATE`
  holds the row lock; the second waits, then reads `accepted` and returns the same exchange.
  Only one connection row and one `connection.created` event exist.
- **Outbox failure during accept**: the transaction rolls back, so the connection is not
  created and the exchange stays `pending` (covered by a test).
- **Connection uniqueness**: `UNIQUE (user_low_id, user_high_id)` prevents two rows for the
  same pair even if two paths insert at once.
- **Cross-instance consistency**: all state is in PostgreSQL, so logout, accept, and
  remove work the same on every backend instance behind Nginx.

## 5. Notification integration (FR-20)

The confirmed policy is **both in-app and push notifications**. The dedicated
notifications module is planned for a later milestone and is **not** created here, to avoid
duplicating or replacing it.

What Lemon Exchange does now:

- Writes an outbox row in the same transaction as each state change, topic
  `connection.events`, envelope matching `docs/architecture/realtime-communication.md`
  section 3.1:

| Event | Producer | Key | Payload (ids only) | Intended recipient |
| --- | --- | --- | --- | --- |
| `exchange.requested` | `lemon-exchange` | exchange id | `exchangeId`, `senderId`, `recipientId` | recipient |
| `exchange.accepted` | `lemon-exchange` | exchange id | `exchangeId`, `senderId`, `recipientId`, `connectionId` | sender |
| `exchange.declined` | `lemon-exchange` | exchange id | `exchangeId`, `senderId`, `recipientId` | sender |
| `exchange.cancelled` | `lemon-exchange` | exchange id | `exchangeId`, `senderId`, `recipientId` | recipient |
| `connection.created` | `lemon-exchange` | sorted pair | `connectionId`, `userLowId`, `userHighId`, `exchangeId` | both users (cache invalidation) |
| `connection.removed` | `connections` | sorted pair | `connectionId`, `userLowId`, `userHighId`, `actorId` | other user; cache invalidation |

- Message text is never placed in an event. Consumers read current data from PostgreSQL.

What the notifications milestone must complete:

1. **Kafka publisher** for unpublished `outbox_events` rows (`FOR UPDATE SKIP LOCKED`,
   mark `published_at`, increment `attempts` on failure).
2. **`notifications` and `device_tokens` tables** (migration in M7) and the
   `notifications-worker` consumer group subscribed to `connection.events`.
3. **Idempotent consumer** using `processed_events (event_id, consumer_group)`; skip the
   actor, skip blocked pairs, create one `notifications` row per recipient with type
   `exchange_requested`, `exchange_accepted`, `exchange_declined`, `exchange_cancelled`
   and a JSON payload of ids (client renders English/Amharic text).
4. **In-app delivery**: emit `notification:new` to `user:<recipientId>` over Socket.IO.
5. **Push delivery**: APNs (iOS) and UnifiedPush/ntfy (Android; Firebase is forbidden) to
   registered device tokens, with retry. Push failure must not roll back the notification
   row or the exchange action.
6. **Notification endpoints**: list, mark read, unread count, device registration.

Until then, events stay unpublished in `outbox_events` and the mobile app shows no
notification banner. The Lemon Exchange screen shows the state directly.

## 6. Flutter implementation

Folder: `mobile/lib/features/exchange/`.

- `application/exchange_models.dart`: `LemonExchange`, `ExchangeUser`, `UserConnection`,
  status and direction enums, pages.
- `application/exchange_api.dart`: `ExchangeApi` interface and `HttpExchangeApi` calling the
  real backend with the stored access token.
- `application/exchange_controller.dart`: Riverpod `exchangeControllerProvider` with
  incoming/outgoing/connections lists, busy keys per action, and send/accept/decline/cancel/
  remove actions.
- `application/exchange_error_text.dart`: localized messages from backend error codes.
- `lemon_exchange_screen.dart`: route `/exchange` (protected). Three tabs: Incoming,
  Outgoing, Connections. Each has loading, error with retry, empty, and success states.
  Pending incoming cards show Accept and Decline; pending outgoing cards show Cancel
  request; accepted/declined/cancelled cards show a status pill. Tapping a card opens
  `/profile/:username`. Connections show a remove action with a confirmation dialog.
- `widgets/send_lemon_button.dart`: "Send a Lemon" button on `PublicProfileScreen`, with a
  bottom sheet for an optional greeting, error banner, and success snackbar.

Navigation: the center Lemon button in the home bottom navigation opens `/exchange`. The
approved Stitch layouts and the existing neon-green dark/light theme are preserved.
Strings are in `app_en.arb` and `app_am.arb`.

## 7. Testing and limits

- Backend: `src/lemon-exchange/lemon-exchange.http.spec.ts` has 25 HTTP tests using
  in-memory fakes for the repositories, outbox, and auth, plus a serialized fake transaction
  that mimics row-lock ordering and rollback. Covered: send, self-exchange, unknown/inactive
  recipient, block in both directions, duplicate and opposite pending, already connected,
  validation, incoming/outgoing/history/status filters, pagination and bad cursor,
  non-participant read, accept creating exactly one connection, sender/outsider accept
  rejected, idempotent and concurrent accept, blocked accept, outbox failure rollback,
  decline (and double decline, accept after decline, resend after decline), cancel and
  permissions, connection list both sides, remove by either side, 404 cases, and outbox
  event contents.
- Not run against live PostgreSQL or the Compose stack: Docker was not running. The SQL
  constraints and `FOR UPDATE` behavior are verified by review of the migration and
  repository SQL; run `npm run migrate` and a live flow against PostgreSQL before approval.
- Flutter: `test/exchange_test.dart` has 11 widget tests with a fake `ExchangeApi` covering
  incoming/outgoing/connections tabs, accept, decline, cancel, empty states, load error and
  retry, action error message, remove connection with dialog, profile access, send-lemon
  sheet success and error, Amharic labels, and the protected route redirect. Screens were
  not viewed on a device or browser.
