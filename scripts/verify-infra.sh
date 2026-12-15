#!/usr/bin/env bash
# Check the running LEMONLINK infrastructure stack.
# Run after: bash scripts/compose.sh up -d --build
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${NGINX_PORT:-8080}"
if [ -f "$ROOT/.env" ]; then
  PORT="$(grep -E '^NGINX_PORT=' "$ROOT/.env" | tail -1 | cut -d= -f2 | tr -d '\r' || true)"
  PORT="${PORT:-8080}"
fi
BASE="http://localhost:${PORT}"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

echo "== 1. Health through Nginx =="
HEALTH="$(curl -fsS "$BASE/api/v1/health")" || fail "health endpoint not reachable at $BASE"
echo "$HEALTH"
echo "$HEALTH" | grep -q '"status":"ok"' || fail "health status is not ok"

echo "== 2. Load balancing (X-Lemonlink-Instance) =="
for _ in 1 2 3 4; do
  curl -fsS -D - -o /dev/null "$BASE/api/v1/health/live" | grep -i '^x-lemonlink-instance:' || true
done

echo "== 3. PostgreSQL streaming replication =="
docker exec lemonlink-postgres-primary psql -U lemonlink -d lemonlink \
  -c "SELECT application_name, client_addr, state, sync_state FROM pg_stat_replication;"
REPL="$(docker exec lemonlink-postgres-primary psql -U lemonlink -d lemonlink \
  -tAc "SELECT count(*) FROM pg_stat_replication WHERE state = 'streaming';")"
[ "$REPL" -ge 1 ] || fail "no streaming replica found"

echo "== 4. Replica is in recovery =="
docker exec lemonlink-postgres-replica psql -U lemonlink -d lemonlink \
  -c "SELECT pg_is_in_recovery();"
RECOVERY="$(docker exec lemonlink-postgres-replica psql -U lemonlink -d lemonlink \
  -tAc "SELECT pg_is_in_recovery();")"
[ "$RECOVERY" = "t" ] || fail "replica is not in recovery"

echo "== 5. Redis =="
docker exec lemonlink-redis redis-cli -a lemonlink_redis_dev ping 2>/dev/null | grep -q PONG \
  || fail "Redis did not answer PONG"

echo "== 6. Kafka =="
docker exec lemonlink-kafka /opt/kafka/bin/kafka-topics.sh \
  --bootstrap-server localhost:9092 --list >/dev/null \
  || fail "Kafka broker did not answer"

echo "All infrastructure checks passed."
