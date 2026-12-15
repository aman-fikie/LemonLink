# Self-contained Apache Kafka 3.9 image (KRaft mode, single node).
# Built from the official Apache binary release so the stack does not depend
# on a third-party Kafka image. The base image is the same Node alpine image
# used by the backend; only bash and a headless JRE are added.
FROM node:22-alpine

ARG KAFKA_VERSION=3.9.0
ARG SCALA_VERSION=2.13

RUN apk add --no-cache bash openjdk21-jre-headless curl \
    && curl -fsSL --retry 8 --retry-all-errors --retry-delay 5 --connect-timeout 20 \
         "https://archive.apache.org/dist/kafka/${KAFKA_VERSION}/kafka_${SCALA_VERSION}-${KAFKA_VERSION}.tgz" -o /tmp/kafka.tgz \
    && mkdir -p /opt/kafka \
    && tar -xzf /tmp/kafka.tgz -C /opt/kafka --strip-components=1 \
    && rm -f /tmp/kafka.tgz \
    && adduser -D -u 1001 kafka \
    && mkdir -p /var/lib/kafka/data \
    && chown -R kafka:kafka /opt/kafka /var/lib/kafka

COPY infrastructure/kafka/entrypoint.sh /opt/kafka/bin/lemonlink-entrypoint.sh
RUN chmod +x /opt/kafka/bin/lemonlink-entrypoint.sh

ENV KAFKA_HEAP_OPTS="-Xmx512m -Xms256m"

USER kafka
EXPOSE 9092 9093 9094

ENTRYPOINT ["/opt/kafka/bin/lemonlink-entrypoint.sh"]
