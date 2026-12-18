# Communities API

Communities use approval-based membership (FR-58 to FR-65). All endpoints are
under `/api/v1/communities`, require a Bearer access token, and return the
standard error format (`{ code, message }`). The signed-in user is always taken
from the verified access token; request bodies never choose the actor.

## REST endpoints

| Method | Path | Purpose | Access |
| --- | --- | --- | --- |
| POST | `/api/v1/communities` | Create a community. Body: `{ name, description, category, avatarUrl? }`. The creator becomes `owner` and first approved member. | Any active user |
| GET | `/api/v1/communities?q=&category=&limit=&cursor=` | List and search communities newest first. `q` matches name, description, or category (case-insensitive). `category` is an exact case-insensitive filter. Keyset cursor pagination. | Any active user |
| GET | `/api/v1/communities/:id` | Public details plus the viewer membership state. `members` is present only for approved members. `pendingRequestCount` is present only for owners and admins. | Any active user |
| PATCH | `/api/v1/communities/:id` | Update `name`, `description`, `category`, or `avatarUrl` (null clears avatar). | Community owner or admin |
| GET | `/api/v1/communities/:id/members` | Approved member list. Blocked pairs are hidden from each other. Member-only endpoint. | Approved members only |
| POST | `/api/v1/communities/:id/join-requests` | Create a pending join request. No self-join. | Active non-member with no pending request |
| GET | `/api/v1/communities/:id/join-requests?status=pending&limit=` | List membership requests by status (`pending` default, or `approved`, `rejected`, `cancelled`). Requests from users blocked with the viewer are hidden. | Community owner or admin |
| POST | `/api/v1/communities/join-requests/:id/approve` | Approve a pending request and add the user as `member` in one transaction. | Owner or admin of that community |
| POST | `/api/v1/communities/join-requests/:id/reject` | Reject a pending request. | Owner or admin of that community |
| DELETE | `/api/v1/communities/:id/members/:userId` | With `userId` equal to the signed-in user, leave the community. Otherwise remove a member. | Self (owner blocked) or owner/admin |
| PATCH | `/api/v1/communities/:id/members/:userId/role` | Promote a member to `admin` or demote an admin to `member`. | Community owner only |

There is no Socket.IO channel for communities in this milestone. The SRS
lists community events as Kafka input for the future notifications worker
(`community.events`). No in-app push or Socket.IO notification exists yet.

## Validation rules

- `name`: trimmed, 3 to 80 characters, unique case-insensitively.
- `description`: trimmed, 1 to 500 characters.
- `category`: trimmed, 1 to 50 characters.
- `avatarUrl`: optional, up to 500 characters; `null` clears it on update.
- `role`: `admin` or `member`; `owner` is not assignable.
- `status` query: `pending`, `approved`, `rejected`, or `cancelled`.
- `limit`: 1 to 50 for community listing, 1 to 100 for request listing.
- All object ids are UUIDs. Invalid UUIDs get `400 VALIDATION_ERROR`.

## Response shapes

`CommunityDto` (list items omit `members` and `pendingRequestCount`):

```json
{
  "id": "b2c3d4e5-0000-4000-8000-000000000002",
  "name": "Addis Coffee Lovers",
  "description": "A community for people who love Ethiopian coffee.",
  "category": "Culture",
  "avatarUrl": null,
  "ownerId": "11111111-1111-4111-8111-111111111111",
  "memberCount": 3,
  "myRole": "member",
  "myRequestStatus": null,
  "members": [
    {
      "id": "11111111-1111-4111-8111-111111111111",
      "username": "mekdes_alemu",
      "displayName": "Mekdes Alemu",
      "avatarUrl": null,
      "role": "owner",
      "joinedAt": "2026-12-18T09:00:00.000Z"
    }
  ],
  "pendingRequestCount": null,
  "createdAt": "2026-12-18T09:00:00.000Z",
  "updatedAt": "2026-12-18T09:00:00.000Z"
}
```

- `myRole` is `owner`, `admin`, `member`, or `null`.
- `myRequestStatus` is the latest request status from `pending`, `rejected`, or
  `cancelled` when the viewer is not a member. It is `null` when the viewer is a
  member, has never requested, or left after an earlier approval (a former
  member may request again).

`CommunityJoinRequestDto`:

```json
{
  "id": "c3d4e5f6-0000-4000-8000-000000000003",
  "communityId": "b2c3d4e5-0000-4000-8000-000000000002",
  "user": {
    "id": "22222222-2222-4222-8222-222222222222",
    "username": "dawit_kebede",
    "displayName": "Dawit Kebede",
    "avatarUrl": null
  },
  "status": "pending",
  "createdAt": "2026-12-18T09:00:00.000Z",
  "reviewedAt": null,
  "reviewedBy": null
}
```

## Error codes

| HTTP | Code | When |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | Invalid body, query, or cursor |
| 401 | Auth error codes | Missing or expired session |
| 403 | `COMMUNITY_FORBIDDEN` | Member lacks permission (non-admin listing or reviewing requests, admin changing roles, admin removing admin/owner, member updating details) |
| 403 | `COMMUNITY_MEMBERSHIP_REQUIRED` | Non-member reads member-only content (`GET /:id/members`) |
| 403 | `COMMUNITY_OWNER_CANNOT_LEAVE` | Owner tries to leave |
| 404 | `COMMUNITY_NOT_FOUND` | Community does not exist, or the actor has no access to a request/community action |
| 404 | `COMMUNITY_MEMBER_NOT_FOUND` | Target user is not an approved member |
| 404 | `COMMUNITY_REQUEST_NOT_FOUND` | Request id does not exist |
| 409 | `COMMUNITY_NAME_TAKEN` | Duplicate name (case-insensitive) on create or update |
| 409 | `COMMUNITY_ALREADY_MEMBER` | Member requests to join |
| 409 | `COMMUNITY_REQUEST_PENDING` | User already has a pending request |
| 409 | `COMMUNITY_REQUEST_NOT_PENDING` | Request was already approved or rejected |

Non-admins who try to approve or reject a request get
`404 COMMUNITY_NOT_FOUND`, so the request status is not leaked. Non-admins who
list requests get `403 COMMUNITY_FORBIDDEN`.

## Kafka events

Events are written to the transactional outbox in the same transaction as the
state change. The topic is `community.events`, keyed by community id, producer
`communities`.

| Event type | Payload ids |
| --- | --- |
| `community.membership_requested` | `communityId`, `requestId`, `userId`, `ownerId` |
| `community.membership_approved` | `communityId`, `requestId`, `userId`, `reviewedBy` |
| `community.membership_rejected` | `communityId`, `requestId`, `userId`, `reviewedBy` |

No message body, profile text, or private data is in the payloads. The
notifications consumer is a later milestone; rows stay in `outbox_events` until
a publisher is added.

## Permission matrix

| Action | Rule enforced on the server |
| --- | --- |
| Create | Any active user becomes owner and approved member |
| List/search/detail | Any active user; public metadata only |
| Request to join | Active non-member; no pending request; community exists |
| List join requests | Owner/admin of that community; block-filtered per viewer |
| Approve/reject | Owner/admin; request still `pending`; row locked |
| Update details | Owner/admin |
| View members | Approved member only; block-filtered per viewer |
| Remove member | Owner removes admins/members; admin removes members only; self leave for non-owner |
| Change role | Owner only; owner role cannot be changed |
| Blocked pairs | Hidden from member lists and request lists in both directions |

## Open SRS decisions

- Community moderation, reporting, and appeals are not defined in the SRS. No
  report, ban, or appeal endpoint exists. Community admins are not platform
  moderators. Reporting is planned in the Moderation milestone.
- Community content, posts, and feeds are not part of the approved requirements.
  "Member-only content" in this milestone is limited to the member list and the
  member-only details. Do not add a community feed without approval.
- Ownership transfer, community deletion, and community visibility levels
  (public/private) are not defined. Community listing is visible to all signed-in
  users for now.
- Removing a member or leaving does not publish a Kafka event because the SRS
  lists only request/approve/reject events.
