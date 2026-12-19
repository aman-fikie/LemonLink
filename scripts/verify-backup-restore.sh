#!/usr/bin/env bash
# Verify backup and restore without touching application data.
# Creates a backup, restores it into a temporary database on the primary
# container, compares row counts, and drops the temporary database.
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
TEST_DB="lemonlink_restore_check_$$"
TMP_DUMP="$(mktemp "${TMPDIR:-/tmp}/lemonlink-backup-XXXXXX.dump")"
CONTAINER_DUMP="/tmp/lemonlink-verify-$$.dump"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

cleanup() {
  docker exec "$CONTAINER" psql -U "$PGUSER" -d postgres -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE);" >/dev/null 2>&1 || true
  docker exec "$CONTAINER" rm -f "$CONTAINER_DUMP" >/dev/null 2>&1 || true
  rm -f "$TMP_DUMP"
}
trap cleanup EXIT

echo "== 1. Create backup =="
bash "$ROOT/scripts/backup-postgres.sh" "$TMP_DUMP"
[ -s "$TMP_DUMP" ] || fail "backup file is empty"

echo "== 2. Restore into temporary database $TEST_DB =="
HOST_DUMP="$(cygpath -w "$TMP_DUMP" 2>/dev/null || printf '%s' "$TMP_DUMP")"
docker cp "$HOST_DUMP" "$CONTAINER:$CONTAINER_DUMP"
docker exec "$CONTAINER" psql -U "$PGUSER" -d postgres -v ON_ERROR_STOP=1 \
  -c "CREATE DATABASE ${TEST_DB};" >/dev/null
docker exec "$CONTAINER" pg_restore -U "$PGUSER" -d "$TEST_DB" \
  --no-owner --no-privileges "$CONTAINER_DUMP"

echo "== 3. Compare row counts =="
for table in users profiles sessions posts stories messages notifications; do
  SOURCE_COUNT="$(docker exec "$CONTAINER" psql -U "$PGUSER" -d "$PGDB" \
    -tAc "SELECT count(*) FROM ${table};" | tr -d '\r')"
  RESTORED_COUNT="$(docker exec "$CONTAINER" psql -U "$PGUSER" -d "$TEST_DB" \
    -tAc "SELECT count(*) FROM ${table};" | tr -d '\r')"
  echo "${table}: source=${SOURCE_COUNT} restored=${RESTORED_COUNT}"
  [ "$SOURCE_COUNT" = "$RESTORED_COUNT" ] \
    || fail "row count mismatch for ${table}: source=${SOURCE_COUNT} restored=${RESTORED_COUNT}"
done

echo "Backup and restore verification passed."
