#!/usr/bin/env bash
# Rebuild a stopped PostgreSQL standby container from a running primary.
# This is destructive for the standby container's data volume only.
# Manual/operator-invoked recovery tool; see docs/database/postgresql-setup.md.
# Usage: bash scripts/postgres-rebuild-standby.sh <standby-container> <primary-host> --yes
set -euo pipefail
export MSYS_NO_PATHCONV=1

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

usage() {
  echo "Usage: $0 <standby-container> <primary-host> --yes" >&2
  echo "Example: $0 lemonlink-postgres-replica postgres-primary --yes" >&2
}

[ "$#" -ge 2 ] || { usage; exit 1; }
STANDBY_CONTAINER="$1"
PRIMARY_HOST="$2"
shift 2
CONFIRM="no"
for arg in "$@"; do
  case "$arg" in
    --yes) CONFIRM="yes" ;;
    *) usage; exit 1 ;;
  esac
done
if [ "$CONFIRM" != "yes" ]; then
  echo "Refusing to replace the standby data volume without --yes." >&2
  exit 1
fi

env_value() {
  local key="$1" default="$2" value=""
  if [ -f "$ROOT/.env" ]; then
    value="$(grep -E "^${key}=" "$ROOT/.env" | tail -1 | cut -d= -f2- | tr -d '\r' || true)"
  fi
  printf '%s' "${value:-$default}"
}

PGUSER="$(env_value POSTGRES_USER lemonlink)"
PGPASSWORD_VALUE="$(env_value POSTGRES_PASSWORD lemonlink_dev)"
PGDB="$(env_value POSTGRES_DB lemonlink)"
REPLICATION_USER="$(env_value POSTGRES_REPLICATION_USER replicator)"
REPLICATION_PASSWORD="$(env_value POSTGRES_REPLICATION_PASSWORD lemonlink_repl_dev)"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

STANDBY_VOLUME="$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}' "$STANDBY_CONTAINER" 2>/dev/null || true)"
NETWORK="$(docker inspect -f '{{range $name, $value := .NetworkSettings.Networks}}{{$name}}{{end}}' "$STANDBY_CONTAINER" 2>/dev/null || true)"
[ -n "$STANDBY_VOLUME" ] || fail "cannot find data volume for container $STANDBY_CONTAINER"
[ -n "$NETWORK" ] || fail "cannot find Docker network for container $STANDBY_CONTAINER"

echo "Stopping standby container $STANDBY_CONTAINER ..."
docker stop "$STANDBY_CONTAINER" >/dev/null 2>&1 || true

echo "Checking source primary ${PRIMARY_HOST} ..."
PRIMARY_RECOVERY="$(docker run --rm --network "$NETWORK" \
  -e PGPASSWORD="$PGPASSWORD_VALUE" \
  postgres:16-alpine \
  psql -h "$PRIMARY_HOST" -U "$PGUSER" -d "$PGDB" -tAc 'SELECT pg_is_in_recovery();' \
  | tr -d '\r')"
[ "$PRIMARY_RECOVERY" = "f" ] \
  || fail "source ${PRIMARY_HOST} is not a writable primary"

echo "Replacing data volume ${STANDBY_VOLUME} from ${PRIMARY_HOST} ..."
docker run --rm --user root --entrypoint sh \
  -v "${STANDBY_VOLUME}:/var/lib/postgresql/data" \
  postgres:16-alpine \
  -c 'rm -rf /var/lib/postgresql/data/* /var/lib/postgresql/data/.[!.]* /var/lib/postgresql/data/..?* 2>/dev/null || true; chown -R postgres:postgres /var/lib/postgresql/data'

docker run --rm --network "$NETWORK" --user postgres \
  -e PGPASSWORD="$REPLICATION_PASSWORD" \
  -v "${STANDBY_VOLUME}:/var/lib/postgresql/data" \
  postgres:16-alpine \
  pg_basebackup -h "$PRIMARY_HOST" -p 5432 -U "$REPLICATION_USER" \
  -D /var/lib/postgresql/data -Fp -Xs -R -P

echo "Starting standby container $STANDBY_CONTAINER ..."
docker start "$STANDBY_CONTAINER" >/dev/null

READY="no"
for _ in $(seq 1 60); do
  if docker exec "$STANDBY_CONTAINER" pg_isready -U "$PGUSER" -d "$PGDB" -q >/dev/null 2>&1; then
    READY="yes"
    break
  fi
  sleep 1
done
[ "$READY" = "yes" ] || fail "standby container did not become ready"

RECOVERY="$(docker exec "$STANDBY_CONTAINER" psql -U "$PGUSER" -d "$PGDB" -tAc 'SELECT pg_is_in_recovery();' | tr -d '\r')"
[ "$RECOVERY" = "t" ] || fail "rebuilt container is not in recovery"

STREAMING="no"
for _ in $(seq 1 60); do
  STATUS="$(docker exec "$STANDBY_CONTAINER" psql -U "$PGUSER" -d "$PGDB" -tAc 'SELECT status FROM pg_stat_wal_receiver LIMIT 1;' 2>/dev/null | tr -d '\r' || true)"
  if [ "$STATUS" = "streaming" ]; then
    STREAMING="yes"
    break
  fi
  sleep 1
done
[ "$STREAMING" = "yes" ] || fail "standby WAL receiver is not streaming"

echo "Standby ${STANDBY_CONTAINER} is streaming from ${PRIMARY_HOST}."
