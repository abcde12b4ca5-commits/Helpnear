#!/usr/bin/env bash
# Refuses to go on while a CHANGE_ME is left, then validates every config with the official tools (run inside the same images the stack uses).
set -euo pipefail
cd "$(dirname "$0")/.."
if grep -rn "CHANGE_ME" alertmanager/alertmanager.yml; then echo "ERROR: replace the CHANGE_ME values above."; exit 1; fi
[ -s secrets/smtp_password ] || { echo "ERROR: secrets/smtp_password is empty (run scripts/init-secrets.sh, then put the SMTP password in it)."; exit 1; }
docker compose config -q && echo "compose file: OK"
img() { docker compose config --images | grep -m1 "$1"; }
docker run --rm --entrypoint promtool -v "$PWD/prometheus:/etc/prometheus:ro" "$(img prom/prometheus)" check config /etc/prometheus/prometheus.yml
docker run --rm --entrypoint amtool -v "$PWD/alertmanager:/etc/alertmanager:ro" -v "$PWD/secrets/smtp_password:/run/secrets/smtp_password:ro" "$(img prom/alertmanager)" check-config /etc/alertmanager/alertmanager.yml
docker run --rm -v "$PWD/loki:/etc/loki:ro" "$(img grafana/loki)" -config.file=/etc/loki/loki-config.yml -verify-config
docker run --rm -v "$PWD/alloy:/etc/alloy:ro" "$(img grafana/alloy)" validate /etc/alloy/config.alloy
echo "All configs are valid."
