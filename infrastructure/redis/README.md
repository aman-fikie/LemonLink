# Redis infrastructure

Redis is started by `infrastructure/docker/docker-compose.yml` with these settings:

- Image: `redis:7-alpine`
- Password: `REDIS_PASSWORD` (passed as `--requirepass`)
- Persistence: AOF enabled (`--appendonly yes`) on the `redis_data` volume
- Host port: `6379`

Planned uses (see `docs/architecture/scaling-strategy.md` and
`docs/architecture/realtime-communication.md`):

- Cache for hot reads (profiles, feeds, stories, unread counts)
- Shared online presence across backend instances
- Socket.IO Redis adapter for cross-instance room delivery

A custom `redis.conf` is not needed while all settings fit in Compose command arguments.
If the configuration grows, move it to this folder and mount it read-only in Compose.
