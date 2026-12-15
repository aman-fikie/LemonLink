#!/bin/sh
# Starts a single-node Kafka broker in KRaft mode (combined broker + controller).
# Two listeners are exposed:
#   PLAINTEXT :9092  internal, for containers (advertised as kafka:9092)
#   EXTERNAL  :9094  host tools such as a locally running backend (localhost:9094)
set -eu

KAFKA_HOME=/opt/kafka
# Fixed cluster id for local development. It is a valid base64 UUID; change it
# (or run kafka-storage.sh random-uuid) before using a fresh data directory.
KAFKA_CLUSTER_ID="${KAFKA_CLUSTER_ID:-MkU3OEVBNTcwNTJENDM2Qk}"
DATA_DIR="${KAFKA_LOG_DIRS:-/var/lib/kafka/data}"
CONF=/tmp/server.properties

cat > "$CONF" <<EOF
process.roles=broker,controller
node.id=1
controller.quorum.voters=1@localhost:9093
listeners=PLAINTEXT://:9092,CONTROLLER://:9093,EXTERNAL://:9094
advertised.listeners=PLAINTEXT://kafka:9092,EXTERNAL://localhost:9094
listener.security.protocol.map=CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT,EXTERNAL:PLAINTEXT
inter.broker.listener.name=PLAINTEXT
controller.listener.names=CONTROLLER
log.dirs=$DATA_DIR
num.partitions=3
offsets.topic.replication.factor=1
transaction.state.log.replication.factor=1
transaction.state.log.min.isr=1
group.initial.rebalance.delay.ms=0
EOF

# Format the KRaft storage directory only once (first start).
if [ ! -f "$DATA_DIR/meta.properties" ]; then
  echo "[kafka] formatting storage directory $DATA_DIR ..."
  "$KAFKA_HOME/bin/kafka-storage.sh" format -t "$KAFKA_CLUSTER_ID" -c "$CONF"
fi

exec "$KAFKA_HOME/bin/kafka-server-start.sh" "$CONF"
