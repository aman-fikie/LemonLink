# Discovery Privacy

## Rules enforced on the backend

- Discovery endpoints require authentication.
- Search returns only basic public profile fields: `id`, `username`, `displayName`, `bio`, `avatarUrl`, `coverUrl`.
- Search excludes the current user.
- Search excludes suspended and deleted users.
- Search excludes blocked users in both directions.
- Public profile lookup excludes blocked users in both directions and returns `404 PROFILE_NOT_FOUND`.
- Private account fields are never returned.
- QR payloads contain only a safe profile URL.

## Client behavior

Flutter can hide actions and show empty states, but all privacy and blocking rules are enforced by the backend. Direct API requests cannot bypass them.
