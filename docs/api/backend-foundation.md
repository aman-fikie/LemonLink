# Backend Foundation API

Status: backend foundation milestone (Milestone 2, foundation only). The authentication
milestone later added `/api/v1/auth/*` on top of this foundation; see
[authentication.md](authentication.md). Original scope note: authentication, user
management, registration, and login endpoints are **not** implemented. This document covers
the HTTP foundation that later modules build on.

## Base URL and versioning

- Base path: `/api` with NestJS URI versioning. Version `1` is the default, so every route
  is under `/api/v1`.
- Local direct API: `http://localhost:3000/api/v1`
- Through the Compose Nginx edge: `http://localhost:8080/api/v1`
- Swagger UI: `/api/docs`
- OpenAPI JSON: `/api/docs-json`

## Common response headers

| Header | Value | Purpose |
| --- | --- | --- |
| `X-Lemonlink-Instance` | `INSTANCE_ID` value (for example `backend-1`) | Shows which API instance served the request; used for the load-balancing demo |
| `X-Request-Id` | Client value if sent, otherwise a generated UUID | Correlates a request with server logs and error bodies |

Both headers are sent on every response, including errors.

## Health endpoints

| Method | Path | Purpose | Success | Failure |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/health` | Full dependency check: PostgreSQL, Redis, Kafka | `200` with `status: "ok"` | `503` with `status: "degraded"` |
| GET | `/api/v1/health/live` | Liveness: process is alive, no dependency calls | `200` | — |
| GET | `/api/v1/health/ready` | Readiness: PostgreSQL connectivity | `200` with `status: "ok"` | `503` with `status: "not_ready"` |

Health responses never include raw driver errors, connection strings, or credentials. A
failed check returns a stable `code` (`DATABASE_UNREACHABLE`, `REDIS_UNREACHABLE`,
`KAFKA_UNREACHABLE`). The detailed error stays in the server log.

Each dependency check has a 2500 ms timeout.

### Example: `GET /api/v1/health` (all dependencies up)

```json
{
  "status": "ok",
  "instance": "local-verify",
  "timestamp": "2026-12-16T11:12:38.888Z",
  "uptimeSeconds": 0,
  "checks": {
    "database": { "status": "up", "latencyMs": 50 },
    "redis": { "status": "up", "latencyMs": 14 },
    "kafka": { "status": "up", "latencyMs": 93 }
  }
}
```

### Example: `GET /api/v1/health` (database down)

```json
{
  "status": "degraded",
  "instance": "db-down",
  "timestamp": "2026-12-16T11:13:33.204Z",
  "uptimeSeconds": 1,
  "checks": {
    "database": {
      "status": "down",
      "latencyMs": 39,
      "code": "DATABASE_UNREACHABLE"
    },
    "redis": { "status": "up", "latencyMs": 16 },
    "kafka": { "status": "up", "latencyMs": 70 }
  }
}
```

HTTP status is `503`.

### Example: `GET /api/v1/health/ready` (database down)

```json
{
  "status": "not_ready",
  "instance": "db-down",
  "timestamp": "2026-12-16T11:13:33.000Z",
  "checks": {
    "database": {
      "status": "down",
      "latencyMs": 4,
      "code": "DATABASE_UNREACHABLE"
    }
  }
}
```

HTTP status is `503`.

### Example: `GET /api/v1/health/live`

```json
{ "status": "ok", "instance": "local-verify" }
```

## Error response convention

Every error returns the same JSON shape, produced by `ApiExceptionFilter`:

```json
{
  "statusCode": 404,
  "code": "NOT_FOUND",
  "message": "Cannot GET /api/v1/nope",
  "path": "/api/v1/nope",
  "requestId": "db0f4ab4-d149-49ac-b83a-00db3f90e3ce",
  "timestamp": "2026-12-16T11:12:39.046Z"
}
```

| Field | Meaning |
| --- | --- |
| `statusCode` | HTTP status code |
| `code` | Stable error code; the Flutter client localizes text from this code |
| `message` | Short English message (for `500` it is always `"Internal server error"`) |
| `details` | Optional list of field errors for `400 VALIDATION_ERROR` |
| `path` | Request path |
| `requestId` | Same value as the `X-Request-Id` header |
| `timestamp` | ISO-8601 UTC time |

| HTTP status | Default `code` |
| --- | --- |
| 400 | `VALIDATION_ERROR` |
| 401 | `UNAUTHORIZED` |
| 403 | `FORBIDDEN` |
| 404 | `NOT_FOUND` |
| 405 | `METHOD_NOT_ALLOWED` |
| 409 | `CONFLICT` |
| 413 | `PAYLOAD_TOO_LARGE` |
| 415 | `UNSUPPORTED_MEDIA_TYPE` |
| 429 | `RATE_LIMITED` |
| 500 | `INTERNAL_ERROR` |
| 503 | `SERVICE_UNAVAILABLE` |

Unexpected server errors are logged with a stack trace on the server. The client response
does not contain internal details.

Validation errors (global `ValidationPipe`) reject unknown fields:

```json
{
  "statusCode": 400,
  "code": "VALIDATION_ERROR",
  "message": "Validation failed",
  "details": ["property extra should not exist"],
  "path": "/api/v1/example",
  "requestId": "…",
  "timestamp": "…"
}
```

## Swagger / OpenAPI

- UI: `http://localhost:3000/api/docs` (or `http://localhost:8080/api/docs` through Nginx)
- JSON: `http://localhost:3000/api/docs-json`
- Documented now: `health`, `health/live`, `health/ready`, the health response schemas, and
  the `ApiErrorDto` error schema.
- The document declares a Bearer JWT security scheme named `access-token` for future
  protected endpoints. It is now used by `/api/v1/auth/me`, `/auth/logout`, and
  `/auth/logout-all`; see [authentication.md](authentication.md).

### Conventions for future endpoints

- Use the `/api/v1` base path (automatic through global prefix and URI versioning).
- Document DTOs with `@ApiProperty` and every endpoint with `@ApiOperation`,
  `@ApiOkResponse`/`@ApiCreatedResponse`, and error responses that reference
  `ApiErrorDto` or a module-specific response schema.
- Protected endpoints use `@ApiBearerAuth('access-token')` and `JwtAuthGuard`.
- Error responses must include a stable `code`. Do not expose raw exception messages for
  `500` errors.

## Checking the endpoints

Git Bash:

```bash
curl -s http://localhost:3000/api/v1/health
curl -s http://localhost:3000/api/v1/health/live
curl -s http://localhost:3000/api/v1/health/ready
```

Windows PowerShell:

```powershell
Invoke-RestMethod -Uri "http://localhost:3000/api/v1/health" -Method Get | ConvertTo-Json -Depth 5
Invoke-RestMethod -Uri "http://localhost:3000/api/v1/health/live" -Method Get | ConvertTo-Json
Invoke-RestMethod -Uri "http://localhost:3000/api/v1/health/ready" -Method Get | ConvertTo-Json -Depth 5

# Include headers (instance id and request id)
$response = Invoke-WebRequest -Uri "http://localhost:3000/api/v1/health/live" -Method Get
$response.Headers["X-Lemonlink-Instance"]
$response.Headers["X-Request-Id"]
```

## What is not implemented

- (Foundation scope only; later implemented in the authentication milestone: registration,
  login, refresh, logout, password hashing, JWT guard. Verification remains not implemented.)
- User/profile/session endpoints and business features.
- (Added later: `JwtAuthGuard` and JWT validation.)
