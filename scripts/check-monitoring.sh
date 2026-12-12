#!/bin/sh
set -eu
image=prom/prometheus:v3.17.0
docker run --rm --cap-drop ALL --read-only --tmpfs /tmp --entrypoint /bin/promtool -v "$PWD/infra/monitoring:/etc/prometheus:ro" "$image" check config --syntax-only /etc/prometheus/prometheus.yml
docker run --rm --cap-drop ALL --read-only --tmpfs /tmp --entrypoint /bin/promtool -v "$PWD/infra/monitoring:/etc/prometheus:ro" "$image" check rules /etc/prometheus/alerts.yml
docker run --rm --cap-drop ALL --read-only --tmpfs /tmp --entrypoint /bin/promtool -v "$PWD/infra/monitoring:/etc/prometheus:ro" "$image" test rules /etc/prometheus/alerts.test.yml
