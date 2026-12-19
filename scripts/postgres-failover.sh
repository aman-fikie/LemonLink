#!/usr/bin/env bash
# Manual planned failover for the local PostgreSQL primary/replica pair.
# NOT automatic: an operator runs this script.
# It waits for zero replication lag, stops (fences) the primary, and promotes
# the standby. The old primary stays stopped until it is rebuilt as a standby.
# See docs/database/postgresql-setup.md for the full procedure.
set -euo pipefail
export MSYS_NO_PATHCONV=1

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PRIMARY_CONTAINER="${PRIMARY_CONTAINER:-lemonlink-postgres-primary}"
STANDBY_CONTAINER="${STANDBY_CONTAINER:-lemonlink-postgres-replica}"
STANDBY_HOST="${STANDBY_HOST:-postgres-replica}"

env_value() {
  local key="$1" default="$2" value=""
  if [ -f "$ROOT/.env" ]; then
    value="$(grep -E "^${key}=" "$ROOT/.env" | tail -1 | cut -d= -f2- | tr -d '\r' || true)"
  fi
  printf '%s' "${value:-$default}"
}

PGUSER="$(env_value POSTGRES_USER lemonlink)"
PGDB="$(env_value POSTGRES_DB lemonlink)"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

psql_primary() {
  docker exec "$PRIMARY_CONTAINER" psql -U "$PGUSER" -d "$PGDB" -tAc "$1" | tr -d '\r'
}

psql_standby() {
  docker exec "$STANDBY_CONTAINER" psql -U "$PGUSER" -d "$PGDB" -tAc "$1" | tr -d '\r'
}

[ "$(docker inspect -f '{{.State.Running}}' "$PRIMARY_CONTAINER" 2>/dev/null || true)" = "true" ] \
  || fail "primary container $PRIMARY_CONTAINER is not running"
[ "$(docker inspect -f '{{.State.Running}}' "$STANDBY_CONTAINER" 2>/dev/null || true)" = "true" ] \
  || fail "standby container $STANDBY_CONTAINER is not running"

[ "$(psql_standby 'SELECT pg_is_in_recovery();')" = "t" ] \
  || fail "standby $STANDBY_CONTAINER is not in recovery; refusing to promote"
STREAMING="$(psql_primary "SELECT count(*) FROM pg_stat_replication WHERE state = 'streaming';")"
[ "$STREAMING" -ge 1 ] || fail "primary has no streaming standby"

echo "Waiting for replication lag to reach zero ..."
LAG=""
for _ in $(seq 1 30); do
  LAG="$(psql_primary "SELECT COALESCE(MAX(GREATEST(0, pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn))), 0)::bigint FROM pg_stat_replication WHERE state = 'streaming';")"
  [ "$LAG" = "0" ] && break
  sleep 1
done
[ "$LAG" = "0" ] \
  || fail "replication lag is still ${LAG} bytes; failover aborted before stopping the primary"

echo "Primary counts before failover:"
psql_primary "SELECT 'users=' || count(*) FROM users; SELECT 'posts=' || count(*) FROM posts; SELECT 'messages=' || count(*) FROM messages;"

echo "Fencing old primary (docker stop $PRIMARY_CONTAINER) ..."
docker stop "$PRIMARY_CONTAINER" >/dev/null

echo "Promoting standby $STANDBY_CONTAINER ..."
docker exec "$STANDBY_CONTAINER" psql -U "$PGUSER" -d "$PGDB" \
  -tAc "SELECT pg_promote(true, 60);" >/dev/null

RECOVERY=""
for _ in $(seq 1 60); do
  RECOVERY="$(psql_standby 'SELECT pg_is_in_recovery();')"
  [ "$RECOVERY" = "f" ] && break
  sleep 1
done
[ "$RECOVERY" = "f" ] || fail "standby did not leave recovery after promotion"

READ_ONLY="$(psql_standby 'SHOW transaction_read_only;')"
[ "$READ_ONLY" = "off" ] || fail "promoted standby is still read-only"

echo "New primary counts:"
psql_standby "SELECT 'users=' || count(*) FROM users; SELECT 'posts=' || count(*) FROM posts; SELECT 'messages=' || count(*) FROM messages;"

echo "Failover complete. New primary: ${STANDBY_HOST}:5432 (container ${STANDBY_CONTAINER})."
echo "Old primary ${PRIMARY_CONTAINER} is stopped and fenced. Do not start it as a primary."
echo "Next steps (manual). Use --no-deps so Compose does not restart the fenced old primary:"
echo "  POSTGRES_PRIMARY_HOST=${STANDBY_HOST} bash scripts/compose.sh up -d --no-deps backend-1 backend-2"
echo "  bash scripts/compose.sh restart nginx"
echo "Never run plain 'compose up' while the old primary is stopped; it restarts it as a dependency."
echo "Then rebuild the old primary as a standby:"
echo "  bash scripts/postgres-rebuild-standby.sh ${PRIMARY_CONTAINER} ${STANDBY_HOST} --yes"
