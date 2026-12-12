#!/bin/sh
set -eu
image=prom/prometheus:v3.17.0@sha256:a6f2ddb4d32d78318cb4b13444db5bc15121785be19b74599ae1067a9a20761c
docker run --rm --cap-drop ALL --read-only --tmpfs /tmp --entrypoint /bin/promtool -v "$PWD/infra/monitoring:/etc/prometheus:ro" "$image" check config --syntax-only /etc/prometheus/prometheus.yml
docker run --rm --cap-drop ALL --read-only --tmpfs /tmp --entrypoint /bin/promtool -v "$PWD/infra/monitoring:/etc/prometheus:ro" "$image" check rules /etc/prometheus/alerts.yml
docker run --rm --cap-drop ALL --read-only --tmpfs /tmp --entrypoint /bin/promtool -v "$PWD/infra/monitoring:/etc/prometheus:ro" "$image" test rules /etc/prometheus/alerts.test.yml
