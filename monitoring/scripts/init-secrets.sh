#!/usr/bin/env bash
# Creates the secret files (never overwrites one that exists) and prints where to put the rest. Run once, from the monitoring/ folder.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
mkdir -p secrets
if [ ! -s secrets/grafana_admin_password ]; then
  head -c 32 /dev/urandom | base64 | tr -d '/+=\n' | head -c 28 > secrets/grafana_admin_password
  echo "Grafana admin password created in secrets/grafana_admin_password (user: admin)."
fi
[ -e secrets/smtp_password ] || { : > secrets/smtp_password; echo "Put your SMTP password in secrets/smtp_password (one line, no quotes)."; }
[ -e secrets/gcp-monitoring-sa.json ] || : > secrets/gcp-monitoring-sa.json
[ -e .env ] || { cp .env.example .env; echo "Created .env from .env.example: fill it only if you use the optional profiles."; }
# The containers run as non-root users, so they must be able to READ the mounted files (the folder itself stays private on the host).
chmod 700 secrets; chmod 644 secrets/* ; chmod 600 .env
echo "Next: edit alertmanager/alertmanager.yml (every CHANGE_ME), then ./scripts/check-config.sh, then: docker compose up -d"
