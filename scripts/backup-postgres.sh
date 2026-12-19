#!/usr/bin/env bash
# Create a consistent custom-format PostgreSQL backup of the running primary.
# Usage: bash scripts/backup-postgres.sh [output-file.dump]
set -euo pipefail
export MSYS_NO_PATHCONV=1

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONTAINER="${POSTGRES_PRIMARY_CONTAINER:-lemonlink-postgres-primary}"

env_value() {
  local key="$1" default="$2" value=""
  if [ -f "$ROOT/.env" ]; then
    value="$(grep -E "^${key}=" "$ROOT/.env" | tail -1 | cut -d= -f2- | tr -d '\r' || true)"
  fi
  printf '%s' "${value:-$default}"
}

PGUSER="$(env_value POSTGRES_USER lemonlink)"
PGDB="$(env_value POSTGRES_DB lemonlink)"
OUTPUT="${1:-$ROOT/backups/lemonlink-$(date +%Y%m%d-%H%M%S).dump}"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

[ "$(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null || true)" = "true" ] \
  || fail "PostgreSQL container $CONTAINER is not running"

mkdir -p "$(dirname "$OUTPUT")"
CONTAINER_DUMP="/tmp/lemonlink-backup-$$.dump"
cleanup() {
  docker exec "$CONTAINER" rm -f "$CONTAINER_DUMP" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker exec "$CONTAINER" rm -f "$CONTAINER_DUMP"
docker exec "$CONTAINER" pg_dump -U "$PGUSER" -d "$PGDB" -Fc -f "$CONTAINER_DUMP"
HOST_OUTPUT="$(cygpath -w "$OUTPUT" 2>/dev/null || printf '%s' "$OUTPUT")"
docker cp "$CONTAINER:$CONTAINER_DUMP" "$HOST_OUTPUT"
echo "Backup written: $OUTPUT"
