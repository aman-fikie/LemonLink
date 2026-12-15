#!/bin/sh
# Runs once on first initialization of the PostgreSQL primary
# (mounted into /docker-entrypoint-initdb.d/ by infrastructure/docker/docker-compose.yml).
# Creates the replication role and allows streaming replication connections.
set -eu

if [ -z "${POSTGRES_REPLICATION_PASSWORD:-}" ]; then
  echo "[init-replication] POSTGRES_REPLICATION_PASSWORD is not set" >&2
  exit 1
fi

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<EOSQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'replicator') THEN
    CREATE ROLE replicator WITH REPLICATION LOGIN PASSWORD '${POSTGRES_REPLICATION_PASSWORD}';
  END IF;
END
\$\$;
EOSQL

# Allow the replica container (any address inside the Docker network) to open
# a replication connection. Application connections use the image defaults.
grep -q "host replication replicator" "$PGDATA/pg_hba.conf" || \
  echo "host replication replicator 0.0.0.0/0 scram-sha-256" >> "$PGDATA/pg_hba.conf"

echo "[init-replication] replication role and pg_hba.conf entry are ready"
