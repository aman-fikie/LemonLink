# LEMONLINK Security Architecture

Status: Phase 2 design document. These controls are planned. Only the Milestone 1
infrastructure baseline exists. Do not treat this design as proof that the system is secure.
Each control must be implemented and tested in its milestone.

## 1. Security goals and assets

Protect:

- Account credentials and sessions.
- Private messages, calls, and connections.
- Personal data: email, phone, date of birth, location/device information.
- Posts, stories, and community data, including their visibility rules.
- The ability of users to block, report, and feel safe, especially users aged 13–17.
- Infrastructure secrets and service availability.

Main threats considered:

- Account takeover (weak passwords, token theft, credential stuffing).
- Broken object-level authorization (a user reading another user's messages or private
  posts by guessing ids).
- Harassment and stalking through discovery, requests, messaging, or calls.
- Spam and abusive automation.
- Data exposure through logs, error messages, cache, events, or public profile responses.
- Malicious uploads and injection.
- Insider or moderator abuse.
- Denial of service against login, socket events, and uploads.

## 2. Authentication

| Control | Plan |
| --- | --- |
| Password storage | Argon2id with a per-password salt; tuned memory/time cost documented in the auth module. Never MD5/SHA-1/plain. |
| Password policy | Minimum 8 characters (or a strong passphrase check); reject the most common compromised passwords from a small built-in list; no forced expiry |
| Registration identifiers | Username required; email or phone required. Normalize email to lowercase and trim spaces. Unique constraints prevent duplicates |
| Account enumeration | `register` conflict errors must not list other users' private data; `login` returns the same error body for unknown user and wrong password; timing should be close (verify a dummy hash for unknown users) |
| Access token | JWT, HS256 with a strong secret from the environment (or RS256 if keys are introduced), 15-minute TTL. Claims: `sub`, `sid`, `role`, `iat`, `exp` |
| Refresh token | Opaque random token (at least 256 bits), stored only as a SHA-256 hash in `sessions`; 30-day TTL; rotated on every refresh |
| Reuse detection | If a refresh token that was already rotated is used again, revoke the whole `family_id` and return `401` |
| Logout | Revoke the session row. Access tokens are short-lived; the auth guard can also check the session (`sid`) against PostgreSQL/Redis denylist for immediate revocation |
| Session revocation | Logout-all marks all sessions revoked. Suspending a user revokes all sessions immediately |
| Mobile storage | Access and refresh tokens only in platform secure storage (Keychain / Android Keystore via `flutter_secure_storage`), never in plain preferences |
| Socket.IO auth | JWT in the handshake; same verification as REST; disconnect on token expiry or suspension. Rooms joined only after membership checks |
| Rate limiting | Login and register limits per IP and per identifier; refresh limits per session; failed-login backoff in Redis |
| Password reset | Not designed yet (needs an email/SMS channel; see open questions). Do not add a reset endpoint without a safe delivery channel |

**Passwords are never logged, stored in plain text, or sent in Kafka events.**

## 3. Authorization model

Authorization is checked on the server for every request. The Flutter UI hides what a user
cannot use, but hiding is not security.

### 3.1 Roles

- **Platform role** on `users.role`: `user` or `moderator`. Moderators can list and resolve
  reports and suspend accounts. Every moderator action is recorded with `reviewed_by`.
- **Community role** in `community_members.role`: `owner`, `admin`, `member`. Scoped to one
  community. A community admin is not a platform moderator.
- **Group role** in `conversation_members.role`: `owner`, `admin`, `member`. Scoped to one
  group.

New users always get `role = 'user'`. There is no public endpoint that sets roles. The
first moderator is seeded by an operator script, not by self-promotion.

### 3.2 Rules enforced in services and tests

| Action | Required rule |
| --- | --- |
| Read or edit profile | Public profile hides private fields; block-aware; edit only own profile |
| Send Lemon Exchange | Target exists, not self, not blocked, not already connected, no pending request between the pair |
| Accept or decline request | Only the recipient; status must still be `pending`; accept creates connection once |
| Cancel request | Only the sender; status pending |
| List/send private message | Sender and recipient are active members; for direct messages both users are still connected and not blocked |
| Read conversation history | Active member (or history visible to a member who left before `left_at`) |
| Create group / add member | Actor is an active member with role owner/admin (for create: owner); added users must be the actor's accepted connections |
| Remove member / change role | Owner for role changes and owner removal; owner/admin for removing members; cannot remove the last owner |
| Create call | Caller and callee are connections, not blocked, both active; not already in a call |
| Join a call / send signaling | Call participant only; call still active |
| Create post / story | Author is the current user; visibility value must be `public` or `connections`; media URL belongs to the uploader's media namespace |
| Read post / story | Visibility allows it: public -> any active user not blocked; connections -> author or accepted connection; never a blocked pair |
| Read feed | Only posts/stories visible to the viewer; blocked users filtered |
| Delete/edit post or message | Owner/author only (within edit rules); moderator removal through moderation path with audit |
| Create community | Any active user becomes owner/admin |
| Request to join community | Any active user who is not already a member and has no pending request; community exists |
| Approve/reject request | Community admin/owner of that community; status pending |
| Promote/demote community admin | Community owner |
| Block user | Any active user blocks another user (not self); full-blocking rules run immediately |
| Report content/user | Any active user; target exists and is visible or reachable by the reporter (or at least not fabricated); one open report per target per reporter |
| List/resolve reports, suspend accounts | Platform moderator only |
| Read/delete notifications | Recipient only |

Every endpoint with an object id must verify ownership or membership. "Logged in" is not
"allowed". Tests for each module must include an attempt by a non-owner to access the
resource and expect `403` or `404`.

### 3.3 Common authorization mistakes to avoid

- Returning `403` when `404` hides existence better for blocked or private resources
  (for example, a blocked profile returns `404`). Use `403` when the requester already
  knows the resource exists, such as a pending exchange they are not part of.
- Trusting `userId`, `role`, `visibility`, or `senderId` from the request body. The server
  takes the actor from the verified token.
- Checking only one direction of a block or connection, or checking only in the controller
  but not in the Socket.IO handler.

## 4. Full blocking

Blocking uses full-blocking behavior and is enforced across all modules through
`BlocksService` and `ConnectionsService`:

1. Creating a block:
   - Removes any `connections` row between the pair.
   - Cancels any pending `lemon_exchanges` between the pair.
   - Ends any active call signaling between them and prevents new calls.
   - Invalidates Redis cache entries that contain either user's data for the other.
   - Emits `user.blocked` through the outbox.
2. After a block, in both directions:
   - Profiles and user cards are hidden (`404`).
   - Search results exclude the pair.
   - Posts and stories are filtered out (including from cached feeds; cache keys are
     deleted).
   - Lemon Exchange requests are rejected.
   - Direct messages and calls are rejected by the server. Existing conversation content is
     hidden from the other user's API responses.
   - Group messages: the blocked user's messages are hidden in the shared group UI, and
     direct contact remains blocked. Whether group membership is changed is an open
     product question (see database design).
   - Notifications caused by the blocked actor are not delivered.
3. Unblocking removes the block row. It does **not** restore the old connection; a new
   Lemon Exchange acceptance is required.
4. Block lists are visible only to the blocker. The blocked user is not told.

## 5. Visibility and privacy

- **Posts and stories** are `public` or `connections`. Every query applies visibility for the
  current viewer. A viewer who is not a connection never receives a connections-only post
  from a profile, feed, search, notification, or cache.
- **Profiles** are discoverable by username for active users, with a minimal public card.
  Email, phone, and date of birth are never in public payloads.
- **Messages and calls** are private to participants. Logs and Kafka events do not contain
  message bodies, SDP, ICE candidates, or media URLs with tokens.
- **Logging:** structured logs include request id, route, status, and instance; they redact
  `Authorization`, passwords, tokens, cookies, and request bodies of auth endpoints. Query
  logging in lower environments must not dump personal data.
- **Errors:** production error responses use stable codes and generic messages. Stack
  traces and SQL errors stay in server logs. Request validation errors do not echo secrets.
- **Caching:** cache only data the viewer is allowed to see. No cross-user cache of
  visibility-limited content without re-checking the rules. Cache keys include the viewer
  where needed.
- **Media:** uploads accept only image types by content check (not just file extension),
  with a size limit (25 MB at Nginx, stricter for avatars). Randomized stored file names.
  Strip EXIF metadata (including GPS location) before storing if the image library allows
  it; at minimum do not display EXIF. Access to uploads is through Nginx; no directory
  listing.
- **Data minimization:** do not collect location, contacts, or device identifiers unless a
  later approved feature needs them. No advertising identifiers.
- **Kafka:** events carry ids, not message content. Outbox rows follow the same rule.

## 6. Age-appropriate safeguards (13+)

- **Minimum age:** registration requires a date of birth. The server computes age and
  rejects under-13 with a clear localized message. Do not trust a client-computed age flag.
- **Younger teens (13–17):** conservative defaults when identified by date of birth:
  - Discovery is limited to username/display name search; no "people near you" or contact
    upload feature is planned.
  - All messaging and calls require an accepted connection (the platform rule applies to
    everyone, which also protects minors).
  - Story and post visibility default to `connections` for younger users; the client warns
    before a public post.
  - The date of birth is never shown to other users. No exact age is displayed.
- **Safety controls:** every profile, post, story, message, and community exposes report and
  block actions in the UI. Reports involving a minor can be prioritized by moderators
  (priority field is an optional later addition; the report reason is enough for the first
  version).
- **Moderation:** platform moderators can suspend accounts and act on reports. Suspended
  users cannot log in, use sockets, or send requests.
- **No profiling or targeted advertising**, no data sale, no third-party analytics that
  identify users. These are not required features.
- **Local language safety:** safety messages and report reasons are localized in English
  and Amharic, so users can understand and use them.
- **Limits of age control:** self-declared date of birth can be false; the project has no
  identity verification service. State this limitation honestly in documentation.

## 7. Input, upload, and abuse protection

- DTO validation with `class-validator` and whitelist mode: reject unknown fields, enforce
  string length limits, enum values, UUID formats, and pagination limits.
- Parameterized SQL only. No string interpolation of user input in queries.
- Rate limits in Redis:
  - Auth endpoints per IP and per identifier.
  - Lemon Exchange requests per sender per hour (spam control).
  - Messages per user per conversation per second and per minute (Socket.IO events also
    counted).
  - Reports per user per hour.
  - Media uploads per user per hour.
  - Socket connections per user/IP.
- Nginx limits request body size and slow-loris timeouts (WebSocket has long timeouts by
  design; limit connections per IP if needed later).
- CORS: only allowed origins from `CORS_ORIGINS`. Mobile apps do not need CORS, but
  Swagger and portable clients do. Never combine `*` with credentials.
- Security headers at Nginx/backend: `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: DENY`, a basic `Content-Security-Policy` for `/api/docs`, and HSTS when
  TLS is enabled.
- Never expose stack traces in production.

## 8. Infrastructure and secrets

- **Secrets:** all secrets come from environment variables. `.env` is git-ignored;
  `.env.example` contains names and local-only defaults. Real deployment secrets are
  different from dev defaults (`lemonlink_dev` must never be used in a real deployment).
- **Docker network:** only Nginx, PostgreSQL, Redis, and Kafka external ports are published
  for development. Backend ports stay internal. In a real deployment the database, Redis,
  and Kafka ports are not published publicly.
- **Redis:** password protected. Used for cache/presence, so it must not hold long-term
  secrets. Key names must not contain raw tokens.
- **PostgreSQL:** the dev user is convenient but owns the database. For any real deployment,
  the API should use a limited role (`SELECT, INSERT, UPDATE, DELETE` on app tables, no
  SUPERUSER, no DDL), and migrations run with a separate role. Note this as an implementation
  task for M2.
- **Kafka:** the local broker has no SASL/TLS. It is a development setup. Production would
  need authentication and TLS; do not present the local broker as secure.
- **Transport:** local HTTP is fine for development. Production must terminate TLS at Nginx
  and redirect HTTP to HTTPS. Mobile apps must use HTTPS in release builds.
- **TURN:** coturn uses `use-auth-secret` with time-limited HMAC credentials from
  `TURN_SECRET`. The TURN relay keeps media encrypted end-to-end; it can see metadata. TURN
  ports need careful firewall rules so the relay cannot be abused as an open proxy.
- **Push:** APNs keys and UnifiedPush endpoints are secrets/configuration. Device endpoints
  are personal data: never return them to other users, never put them in Kafka payloads.
- **Dependency hygiene:** lock files are committed. `npm audit` and `flutter pub outdated`
  are checked at milestones; critical fixes are applied with tests.

## 9. Logging, monitoring, and incident basics

- Every request logs a correlation id, route, status, duration, and instance. Auth failures
  and authorization denials are logged without the attempted password/token.
- Moderator actions and sanction changes are auditable: who did what, to whom, when, and
  why (report id).
- Health endpoint must not reveal secrets or detailed topology publicly. In a real deployment
  it is reachable only from monitoring, not the public internet.
- Security incidents (leaked token, compromised moderator account) can be handled by
  revoking sessions, suspending accounts, rotating secrets (`JWT_*`, `TURN_SECRET`,
  database/Redis passwords), and redeploying.
- Backups and restore tests are listed in the scaling document; replication is not a
  backup.

## 10. Known gaps and honest statements

These are not solved in this phase and must not be claimed as solved:

1. Email and phone ownership verification is not designed. No SMS/email provider is
   included because paid services are not mandatory dependencies. Registration can
   therefore accept an unverified email or phone; phone login could allow registering
   someone else's number. Decide before building Auth (open question).
2. There is no password reset flow with a safe delivery channel yet.
3. TLS, HSTS, and production firewall rules are not configured in the local Compose stack.
4. Local Kafka and local PostgreSQL use development credentials and no transport encryption.
5. There is no multi-factor authentication for moderators; high-privilege accounts should
   use it in a real deployment. The project does not implement MFA unless approved.
6. There is no automated security scanner or penetration test. Jest tests cover authorization
   rules when the modules are built.
7. Self-declared age is not verified by an identity service.
8. The shared media volume has no antivirus scanning; upload type and size checks are the
   current protection.
9. Automatic PostgreSQL failover and monitoring are not implemented. Manual failover and
   backup/restore verification scripts exist; replication is not a backup. Availability
   controls remain a release-readiness item.
