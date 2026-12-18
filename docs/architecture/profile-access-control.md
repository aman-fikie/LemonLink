# Profile Access Control

## Rules enforced on the backend

- Every profile endpoint requires a valid Bearer access token (`JwtAuthGuard`).
- The user id always comes from the access token (`@CurrentUser()`), never from the request body or URL.
- `PATCH /profiles/me` rejects unknown fields, including `userId`, `username`, `email`, `phone`, `role`, and `status`.
- Only the owner can create or update their profile.
- Public profile responses contain only `id`, `username`, `displayName`, `bio`, `avatarUrl`, and `coverUrl`.
- Own profile responses add `locale`, `createdAt`, and `updatedAt`, but never email, phone, date of birth, password data, role, or status.
- Suspended, deleted, and unknown profiles return `404 PROFILE_NOT_FOUND`.
- Blocking is full and symmetric: if either user blocked the other, the blocked user receives `404 PROFILE_NOT_FOUND` for the blocker's profile.
- The owner can still read their own profile while blocked.
- Avatar uploads validate type by magic bytes and size by server-side limits.

## Flutter behavior

Flutter hides and disables actions based on auth state, but all enforcement is server-side. Direct API requests cannot bypass these rules.
