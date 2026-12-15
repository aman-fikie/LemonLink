#!/bin/sh
# Entrypoint for the PostgreSQL streaming replica.
# On first start it clones the primary with pg_basebackup -R, which also
# writes primary_conninfo into postgresql.auto.conf so PostgreSQL streams WAL
# records from the primary in hot standby mode.
set -eu

PGDATA="${PGDATA:-/var/lib/postgresql/data}"
PRIMARY_HOST="${POSTGRES_PRIMARY_HOST:-postgres-primary}"
PRIMARY_PORT="${POSTGRES_PRIMARY_PORT:-5432}"
REPLICATION_USER="${POSTGRES_REPLICATION_USER:-replicator}"

if [ "$(id -u)" = "0" ]; then
  mkdir -p "$PGDATA" /var/run/postgresql
  chown -R postgres:postgres "$PGDATA" /var/run/postgresql
fi

run_as_postgres() {
  if [ "$(id -u)" = "0" ]; then
    su-exec postgres "$@"
  else
    "$@"
  fi
}

if [ ! -s "$PGDATA/PG_VERSION" ]; then
  echo "[replica] waiting for primary at ${PRIMARY_HOST}:${PRIMARY_PORT} ..."
  attempts=0
  until run_as_postgres pg_isready -h "$PRIMARY_HOST" -p "$PRIMARY_PORT" -q; do
    attempts=$((attempts + 1))
    if [ "$attempts" -ge 60 ]; then
      echo "[replica] primary is not reachable" >&2
      exit 1
    fi
    sleep 1
  done

  echo "[replica] cloning primary with pg_basebackup ..."
  run_as_postgres pg_basebackup \
    -h "$PRIMARY_HOST" \
    -p "$PRIMARY_PORT" \
    -U "$REPLICATION_USER" \
    -D "$PGDATA" \
    -Fp -Xs -R -P
fi

# Hand over to the official PostgreSQL entrypoint, which starts the server.
exec docker-entrypoint.sh postgres
