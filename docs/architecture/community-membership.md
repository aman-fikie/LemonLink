# Community Membership Architecture

This document describes the implemented community membership flow for FR-58 to
FR-65. The module is `backend/src/communities/` and the Flutter feature is
`mobile/lib/features/communities/`.

## Scope

Implemented:

- Community creation. The creator becomes `owner` and first approved member.
- Public community discovery with search, category filter, and cursor pagination.
- Public community details with the viewer membership state.
- Approval-based membership: users request to join; owners/admins approve or
  reject pending requests.
- Member-only access control for the member list and member-only details.
- Admin controls: view join requests, approve/reject, remove members, update
  community details, promote/demote admins (owner only).
- Leaving a community for non-owner members.
- Full blocking behavior in member lists and request lists.
- Kafka outbox events for request, approval, and rejection.
- Flutter discovery, creation, details, join request, request status, member-only
  section, admin controls, and leave flow, with English and Amharic strings.

Not part of the approved requirements (see "Open SRS decisions"):

- Community content, posts, or feeds.
- Community visibility beyond public discovery.
- Community moderation, reporting, suspensions, or appeals.
- Community deletion and ownership transfer.
- Notifications delivery (in-app or push). Events stay in the outbox until the
  notifications milestone adds the consumer and publisher.

## Backend flow

`CommunitiesController` exposes REST endpoints under `/api/v1/communities` and
uses `JwtAuthGuard`. `CommunitiesService` enforces every permission rule.
`CommunitiesRepository` runs parameterized SQL on `pg`.

### Creation

1. The service trims and validates name, description, category, and avatar.
2. In one transaction it inserts the community, inserts the creator into
   `community_members` with role `owner`, and returns the detail with the owner
   as the only member.
3. A duplicate name (case-insensitive) returns `409 COMMUNITY_NAME_TAKEN`.

### Join request and review

1. `POST /:id/join-requests` locks the community, verifies the user is active,
   rejects existing members (`409 COMMUNITY_ALREADY_MEMBER`) and existing
   pending requests (`409 COMMUNITY_REQUEST_PENDING`), inserts a `pending`
   request, and writes `community.membership_requested`.
2. `GET /:id/join-requests` is owner/admin only. It filters requests by status
   (default `pending`) and hides users who are blocked with the viewer in either
   direction.
3. `POST /join-requests/:id/approve` and `/reject` lock the request row, verify
   the actor is an owner/admin of the request community, and require status
   `pending`. Approval inserts the member row (`member`), updates the request
   (`approved`, `reviewed_by`, `reviewed_at`), and writes
   `community.membership_approved` in the same transaction. Rejection updates the
   request to `rejected` and writes `community.membership_rejected`.
4. A second reviewer gets `409 COMMUNITY_REQUEST_NOT_PENDING`. The partial unique
   index `(community_id, user_id) WHERE status = 'pending'` prevents duplicate
   pending requests under concurrency.

### Access control

- Public metadata (name, description, category, avatar, member count) is visible
  to any signed-in user.
- `members` in the detail response is present only for approved members.
- `GET /:id/members` returns `403 COMMUNITY_MEMBERSHIP_REQUIRED` for non-members.
- `pendingRequestCount` is returned only to owners and admins.
- A rejected user sees `myRequestStatus: "rejected"` and may request again.
- After leaving, the member row is deleted and member-only access stops at once.

### Roles and member management

- Roles: `owner`, `admin`, `member`.
- Only the owner changes roles (`PATCH /:id/members/:userId/role`). The owner
  role cannot be assigned or changed here.
- Admins remove regular members. The owner removes admins and members. The
  owner cannot be removed or leave; this returns
  `403 COMMUNITY_OWNER_CANNOT_LEAVE` (leave) or `403 COMMUNITY_FORBIDDEN`
  (removal).
- Only the owner or an admin can update community details.
- Removing a member or leaving deletes the member row. The user may request to
  join again later.

### Blocking interactions

- Blocking is bidirectional in read paths: a member list hides blocked pairs in
  both directions, and the request list hides requesters blocked with the viewer.
- Membership itself is not changed by a block. Member counts still include all
  approved members.
- A request from a user blocked by one admin is hidden from that admin but stays
  visible to another admin of the same community, who can approve or reject it.
- `pendingRequestCount` still counts all pending requests for managers.

### Kafka and Redis

- Kafka events are written through the transactional outbox to
  `community.events` (key: community id, producer: `communities`). The SRS
  defines `community.membership_requested`, `community.membership_approved`, and
  `community.membership_rejected`. No publisher or notifications consumer exists
  yet; that is the Notifications milestone.
- Redis is not used by this module. Community reads are not cached because
  membership state and block filters change often and the SRS does not require a
  community cache. Shared state needed by other modules (sessions, presence, feed
  cache) remains in Redis.

### Realtime

No Socket.IO room or event is added because the SRS does not require realtime
community updates. The Flutter screens reload on focus/actions. If realtime
updates are wanted later, add a gateway room only after a membership check.

## Flutter

Files:

- `application/community_models.dart` - Community, member, request, and page
  models.
- `application/community_api.dart` - `CommunitiesApi` and `HttpCommunitiesApi`.
- `application/community_controller.dart` - Riverpod list/search controller with
  cursor pagination.
- `application/community_error_text.dart` - localized error codes.
- `communities_screen.dart` - discovery/list with search and create action.
- `create_community_screen.dart` - validated creation form.
- `community_details_screen.dart` - details, join request, pending/rejected
  status, locked member-only card for non-members, member list for approved
  members, join request review for owners/admins, role/member menus, leave flow.

Routes (GoRouter, protected):

- `/communities`
- `/communities/create`
- `/communities/:id`

The Discover tab has a "Communities" button that opens `/communities`. The list
refreshes after returning from details. All visible strings use ARB keys in
`app_en.arb` and `app_am.arb`; colors come from the theme, so light and dark
modes both work.

## Testing

Backend: `backend/src/communities/communities.http.spec.ts` uses HTTP tests with
in-memory fakes that mirror the SQL rules (case-insensitive names, pending
request uniqueness, approved-only members, block filters, and serialized
transactions with rollback). Covered: creation, duplicate names, validation,
auth, listing/search/pagination, details visibility, member-only 403, join
requests, duplicate pending requests, approval/rejection, request status,
non-admin/outsider denial, concurrent join requests, concurrent approve/reject
single-winner behavior, leaving, removal permissions, role changes, detail
updates, blocking in member/request lists, and blocked requester handled by
another admin.

Flutter: `mobile/test/communities_test.dart` covers listing/search/create,
locked member-only content, join request and pending status, rejected status and
retry, member list and leaving, owner approve/promote/owner-leave block, admin
reject/remove, and signed-out route redirects.

The tests do not run against a live PostgreSQL instance. Row locks and unique
indexes in `009_communities.sql` are the production concurrency guarantees;
apply the migration with `npm run migrate` in an environment with a database
before live verification.

## Open SRS decisions (documented, not invented)

1. **Community moderation and appeals:** unresolved in the SRS. No community
   ban, report review, or appeal workflow exists. Community admins are not
   platform moderators. Platform reports are planned for the Moderation
   milestone, and `reports.target_type` already allows `community`.
2. **Community content/feeds:** architecture docs state that community content
   and feeds are not approved requirements. Member-only content is limited to
   the member list and member-only details. A community feed needs a new
   requirement and schema decision.
3. **Community visibility:** the SRS defines no public/private community field.
   All communities are discoverable by signed-in users. Private communities
   would need an explicit visibility rule and schema change.
4. **Owner leaving/removal and ownership transfer:** not approved. The owner
   cannot leave or be removed. Transfer or community deletion needs a product
   decision.
5. **Blocked communities in discovery:** the SRS says blocking hides users from
   search and feeds. It does not say whether a community owned by a blocked user
   should be hidden from community discovery. The current implementation follows
   the specific communities rule (hide blocked pairs in member and request
   lists) and leaves communities visible in search.
6. **Removal/leave events:** only request/approve/reject events are listed in the
   SRS. The module does not emit a removal event. Adding one should be part of
   the notifications design.
7. **Multiple admins and blocked requesters:** the architecture doc states that a
   request from a user blocked by one admin can be handled by another admin. The
   implementation follows that rule.
