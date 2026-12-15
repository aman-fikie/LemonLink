# LEMONLINK Technology Decisions

Status: Phase 2 design record. Each decision lists the alternative options and what the
choice costs. Required stack items are not optional; where this document "decides" something
inside the required stack, it is about how the item is used.

## 1. Decision list

| ID | Decision | Alternatives considered | Main reason | Consequence / risk |
| --- | --- | --- | --- | --- |
| D-01 | Flutter for Android and iOS | React Native, native Kotlin/Swift | Required stack; one codebase and one UI language, strong RTL/Arabic-script-capable text handling for Amharic | Flutter SDK not installed on the build machine yet; mobile code stays unverified until it runs |
| D-02 | Riverpod + GoRouter for state and navigation | Provider + Navigator, BLoC | Required stack; testable providers, declarative routes and guards | Team must follow one provider style; avoid mixing state solutions |
| D-03 | NestJS modular monolith | Separated microservices from day one | Required framework; one deployable with clear module boundaries is easier to build, test, and explain for a university project | Module boundaries must be enforced by review and tests; a badly organized monolith can become coupling |
| D-04 | REST for request/response + Socket.IO for live events | REST only with polling; GraphQL; message broker only for client updates | Required REST and Socket.IO; REST is simple and documented with Swagger/OpenAPI; Socket.IO gives instant delivery and WebRTC signaling | Two interfaces to secure and test; REST and socket handlers must share service logic to avoid duplicated rules |
| D-05 | Stateless API instances behind Nginx `least_conn` | Sticky sessions; single instance; dynamic Nginx DNS service scaling | Required horizontal scaling; any instance can serve any request; explicit `backend-1/2` list is reliable at Nginx startup | Adding an instance requires editing Compose and Nginx config; shared state requires Redis |
| D-06 | PostgreSQL 16 with official image and custom replication scripts | Third-party replication images; managed database | Required database and streaming replication; official image plus visible scripts is explainable and avoids third-party image dependency | Manual failover only; no automatic promotion; scripts must be tested |
| D-07 | Replica is hot standby and **not** used for read queries in the first version | Read/write splitting from day one | Reading from a replica adds lag bugs ("read after write") that are not needed to demonstrate replication | Replica gives durability copy and proof of streaming; read scaling stays a documented next step |
| D-08 | No automatic database failover | Patroni/repmgr/pg_auto_failover now | Not required by the approved stack; automatic failover needs coordination and fencing and must be tested before it can be claimed | Primary outage means downtime until a manual promotion; documentation states this clearly |
| D-09 | Redis 7 for cache, shared presence, and Socket.IO adapter | In-process cache; database-only sessions | Required Redis; low latency shared state is needed by stateless instances | Single Redis node is a dependency and a single point of failure; cache must be safe to lose |
| D-10 | Kafka 3.9 KRaft single broker, built from the official Apache binary release | Confluent images; third-party Kafka images; in-memory queue | Required Kafka; no ZooKeeper; official binary avoids third-party image; Docker Hub auth was blocked on this build network | Single broker with replication factor 1 is not fault tolerant; local broker has no SASL/TLS |
| D-11 | Transactional outbox + idempotent consumers for Kafka | Publish directly after commit; exactly-once transactions | Prevents losing events when the API crashes between the database commit and Kafka send | "At least once" delivery requires `processed_events`; small extra write per event |
| D-12 | One topic per domain area, 3 partitions, key by aggregate id | One topic for all events; topic per event type | Keeps ordering per conversation/user/community and keeps consumer code simple; 3 partitions allow up to 3 consumer instances | Topic count grows slowly; topic creation must be scripted and reviewed |
| D-13 | Raw parameterized SQL with `pg`, no ORM; numbered SQL migrations | TypeORM, Prisma, Kysely | Existing Milestone 1 pool uses `pg`; SQL skills are visible in a university project; no heavy ORM runtime; full control of constraints and indexes | More hand-written SQL and mapping code; migrations must be reviewed carefully; type safety is manual or via a light query wrapper |
| D-14 | JWT access tokens (15 min) + opaque rotating refresh tokens stored hashed in `sessions` | Long-lived JWT only; server-side sessions only | Short access tokens limit theft damage; refresh rotation with reuse detection revokes stolen sessions; database check makes logout immediate | More implementation work than a single token; clock skew and refresh race handling on mobile |
| D-15 | Argon2id password hashing | bcrypt, scrypt, PBKDF2 | Modern memory-hard password hash; recommended default | Tuning needed on the demo machine; hash verification cost is intentional |
| D-16 | Polling/push-free internal notification flow via Kafka consumers inside backend instances | Separate worker containers from day one | Fewer services to run; consumer groups already distribute work across backend instances | Consumers share process resources with the API; a dedicated worker image can be split later without changing topics |
| D-17 | Push via APNs for iOS and UnifiedPush (for example self-hosted ntfy) for Android; **no Firebase** | Firebase Cloud Messaging | Project rule forbids Firebase; UnifiedPush is open source and self-hostable without paid services | More setup for Android push; device reachability depends on the UnifiedPush distributor. **Open question:** confirm this meets the product requirement for push notifications |
| D-18 | WebRTC peer-to-peer calls; self-hosted coturn for STUN/TURN | Public STUN only; paid TURN service | Required WebRTC and STUN/TURN; no paid dependency; TURN relay is necessary on mobile carrier NAT | coturn needs UDP ports/host networking to test on real networks; on Docker Desktop for Windows/macOS relay candidates can fail and must be tested |
| D-19 | Time-limited TURN credentials with shared secret (`use-auth-secret`) | Static TURN username/password | Short-lived credentials reduce abuse of the relay | `TURN_SECRET` must be strong and rotated with coturn; credential TTL must allow call setup |
| D-20 | Uploaded media on a shared Docker volume served by Nginx | MinIO/S3-compatible object storage; database blobs | No paid service, simple for single-host Compose; works for both backend instances because the volume is shared | Not multi-host safe; no S3 lifecycle or signed URL features. MinIO may be introduced later if approved |
| D-21 | UUID primary keys | Bigserial integers | No enumeration of user/post ids; safe in URLs; IDs can be generated by clients/services before insert | Slightly larger indexes; random UUIDv4 order is not sequential (acceptable at project scale) |
| D-22 | Soft delete for posts, stories, and messages; hard delete for sessions/tokens | Hard delete everywhere | Moderation and reports need to reference removed content; sessions have no reason to stay | Queries must filter `deleted_at IS NULL`; data retention/anonymization rules are still open |
| D-23 | `text` + `CHECK` constraints for statuses instead of PostgreSQL enum types | Native enum types | Easier to add values with a migration; simple to read in SQL | Slightly more verbose; validation must match database checks |
| D-24 | Single `conversations` table for direct and group chats | Separate `direct_messages` and `groups` tables | Shared message and membership tables; one Messaging service path; `direct_key` enforces one thread per pair | Nullable group columns; service must enforce exactly two members for direct chats |
| D-25 | Reports use a single polymorphic table (`target_type`, `target_id`) | Separate report tables per target; foreign key per target column | One moderation queue, one status workflow, one table to learn | No FK on `target_id`; integrity checked in the Moderation service and tests |
| D-26 | i18n with ARB files and `flutter gen-l10n`; server returns error codes and notification types/payloads, client localizes text | Server-rendered localized strings; hard-coded strings | English and Amharic from one source; locale change on the device works without refetch; fewer mixed-language strings | Client needs a translation for every server code and notification type; new code must be added to both ARB files and the code list |
| D-27 | Swagger/OpenAPI generated from NestJS decorators, plus a Postman collection | Hand-written API docs only | Required tools; decorators keep the contract near the code; Postman supports manual demos and automated runs | Decorators add noise; docs must be kept accurate by reviewing PRs |
| D-28 | Jest + Supertest for backend, Flutter test for mobile | Manual testing only | Required testing stack; unit tests cover rules and authorization, integration tests cover the Compose stack | Tests need a working database/Redis/Kafka setup for integration scope; written only when the code exists |
| D-29 | Explicit table names for permissions and policies in services (`assertCan...`) | Scattered checks in controllers | One place per rule, easy to test non-owner access | Service layer grows; must avoid calling services in cycles |
| D-30 | Build Kafka image from the Apache 3.9 binary distribution in a local Dockerfile | `apache/kafka` image from a registry | Docker Hub authentication was unreachable on the build network; official binary source keeps control | Larger local image build step; download needs network retries at build time |

## 2. Explicitly rejected items

| Item | Reason |
| --- | --- |
| RAG, vector database, LLM features | Excluded by project rules. No component in this design uses retrieval-augmented generation. |
| Firebase (Auth, Firestore, Realtime Database, Cloud Messaging) | Rule forbids Firebase. Push uses APNs + UnifiedPush instead. |
| Replacing PostgreSQL with Firebase or another database | Required database is PostgreSQL. |
| Replacing Kafka with an in-memory queue | Required event backbone is Kafka; in-memory queues lose events on restart and cannot be shared across instances. |
| Replacing NestJS/Flutter with another framework | Required stack. |
| Paid services as mandatory dependencies | Project rule; everything used is open source or free to self-host. |
| Automatic failover claim by adding a replica container | Not implemented or tested; would misrepresent the system. |

## 3. Stack-to-design traceability

| Required concept | Where it is designed |
| --- | --- |
| Multiple backend instances | `system-architecture.md` section 10, `scaling-strategy.md` section 1 |
| Nginx reverse proxy and load balancing | `system-architecture.md` section 5, `scaling-strategy.md` section 1.2 |
| PostgreSQL streaming replication | `scaling-strategy.md` section 2, `database-design.md` |
| Redis caching and shared presence | `scaling-strategy.md` section 3, `realtime-communication.md` section 2.2 |
| Kafka asynchronous event processing | `realtime-communication.md` section 3 |
| Docker-based infrastructure | `system-architecture.md` section 10, `infrastructure/docker/docker-compose.yml` |
| WebRTC + STUN/TURN | `realtime-communication.md` section 4 |
| Flutter + Riverpod + GoRouter | `system-architecture.md` section 4 |
| NestJS modules | `backend-modules.md` |
| Security, privacy, age safeguards | `security-architecture.md` |
| No RAG, no Firebase | This document section 2 |

## 4. Open technical questions

1. **ORM / query layer:** the decision is raw `pg` + SQL migrations. If the team later
   prefers TypeORM or Kysely, decide before M2 writes many repositories. Changing later is a
   cross-cutting change.
2. **Android push:** is UnifiedPush/self-hosted ntfy acceptable for "push notifications", or
   does the product require a different non-Firebase Android push approach? This is a
   product/architecture decision needed before M7.
3. **Media storage:** confirm the shared Docker volume is enough for the demo, or add
   self-hosted MinIO (still free and open source) for multi-host compatibility.
4. **Failover:** is manual failover documentation and a tested script enough for the
   course, or is an automatic failover tool expected? Adding one changes the approved
   infra list and should not be silent.
5. **Read routing:** which read endpoints should use the replica, and what lag is
   acceptable? Needed only if the project wants to demonstrate read scaling.
6. **TLS and certificate management:** local Compose uses HTTP. Verify whether the demo
   needs HTTPS with a self-signed certificate for mobile device testing on a local network.
