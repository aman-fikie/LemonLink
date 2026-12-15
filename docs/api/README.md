# API Documentation

This folder is reserved for LEMONLINK API documentation.

Currently implemented endpoints (Milestone 1):

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/health` | Readiness: checks PostgreSQL, Redis, and Kafka |
| GET | `/api/v1/health/live` | Liveness: no dependencies |

Planned documentation, added with the authentication milestone (M2):

- Swagger/OpenAPI document served by the backend at `/api/docs` (generated from NestJS
  decorators). The machine-readable OpenAPI JSON will also be saved in this folder.
- Postman collection covering register, login, refresh, logout, and the infrastructure
  checks.

Planned API contracts for all modules are described in
`../architecture/backend-modules.md`.
