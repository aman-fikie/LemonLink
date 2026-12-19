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
INSTANCES=""
for _ in $(seq 1 12); do
  INSTANCE="$(curl -fsS -D - -o /dev/null "$BASE/api/v1/health/live" \
    | tr -d '\r' \
    | awk -F': ' 'tolower($1)=="x-lemonlink-instance" { print $2 }')"
  echo "$INSTANCE"
  INSTANCES="$INSTANCES $INSTANCE"
done
DISTINCT="$(echo "$INSTANCES" | tr ' ' '\n' | sed '/^$/d' | sort -u)"
[ "$(echo "$DISTINCT" | wc -l)" -ge 2 ] \
  || fail "Nginx did not route to at least two backend instances"
echo "Instances seen: $(echo "$DISTINCT" | tr '\n' ' ')"

echo "== 3. PostgreSQL streaming replication and lag =="
docker exec lemonlink-postgres-primary psql -U lemonlink -d lemonlink \
  -c "SELECT application_name, client_addr, state, sync_state, pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn)) AS lag FROM pg_stat_replication;"
REPL="$(docker exec lemonlink-postgres-primary psql -U lemonlink -d lemonlink \
  -tAc "SELECT count(*) FROM pg_stat_replication WHERE state = 'streaming';")"
[ "$REPL" -ge 1 ] || fail "no streaming replica found"
LAG_BYTES="$(docker exec lemonlink-postgres-primary psql -U lemonlink -d lemonlink \
  -tAc "SELECT COALESCE(MAX(GREATEST(0, pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn))), 0)::bigint FROM pg_stat_replication WHERE state = 'streaming';")"
[ "$LAG_BYTES" -le 16777216 ] || fail "replication lag is too high: ${LAG_BYTES} bytes"
echo "Streaming replication lag: ${LAG_BYTES} bytes (limit 16777216)"

echo "== 4. Replica is in recovery and streaming =="
docker exec lemonlink-postgres-replica psql -U lemonlink -d lemonlink \
  -c "SELECT pg_is_in_recovery(), status FROM pg_stat_wal_receiver;"
RECOVERY="$(docker exec lemonlink-postgres-replica psql -U lemonlink -d lemonlink \
  -tAc "SELECT pg_is_in_recovery();")"
[ "$RECOVERY" = "t" ] || fail "replica is not in recovery"
WAL_RECEIVER="$(docker exec lemonlink-postgres-replica psql -U lemonlink -d lemonlink \
  -tAc "SELECT status FROM pg_stat_wal_receiver LIMIT 1;")"
[ "$WAL_RECEIVER" = "streaming" ] || fail "replica WAL receiver is not streaming (${WAL_RECEIVER:-none})"

echo "== 5. Redis =="
docker exec lemonlink-redis redis-cli -a lemonlink_redis_dev ping 2>/dev/null | grep -q PONG \
  || fail "Redis did not answer PONG"

echo "== 6. Kafka =="
MSYS_NO_PATHCONV=1 docker exec lemonlink-kafka /opt/kafka/bin/kafka-topics.sh \
  --bootstrap-server localhost:9092 --list >/dev/null \
  || fail "Kafka broker did not answer"

echo "== 7. Replication monitoring endpoint =="
REPLICATION_JSON="$(curl -fsS "$BASE/api/v1/health/replication")" \
  || fail "replication health endpoint did not return 200"
echo "$REPLICATION_JSON"
echo "$REPLICATION_JSON" | grep -q '"status":"ok"' \
  || fail "replication health status is not ok"

echo "== 8. Data consistency (primary vs replica) =="
for table in users profiles posts stories messages notifications; do
  matched=0
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    PRIMARY_COUNT="$(docker exec lemonlink-postgres-primary psql -U lemonlink -d lemonlink \
      -tAc "SELECT count(*) FROM ${table};" | tr -d '\r')"
    REPLICA_COUNT="$(docker exec lemonlink-postgres-replica psql -U lemonlink -d lemonlink \
      -tAc "SELECT count(*) FROM ${table};" | tr -d '\r')"
    if [ "$PRIMARY_COUNT" = "$REPLICA_COUNT" ]; then
      echo "${table}: primary=${PRIMARY_COUNT} replica=${REPLICA_COUNT}"
      matched=1
      break
    fi
    sleep 1
  done
  [ "$matched" = "1" ] \
    || fail "row count mismatch for ${table}: primary=${PRIMARY_COUNT} replica=${REPLICA_COUNT}"
done

echo "All infrastructure checks passed."
