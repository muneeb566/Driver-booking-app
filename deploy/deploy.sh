#!/usr/bin/env bash
# Deploy the latest code from GitHub. Run on the VPS as root:
#   bash /opt/driver-booking/app/deploy/deploy.sh
set -euo pipefail
cd /opt/driver-booking/app
as_app() { sudo -u driverbooking HOME=/opt/driver-booking "$@"; }

as_app git pull --ff-only
as_app npm ci --no-audit --no-fund --loglevel=error
as_app npm run build --silent
cp deploy/driver-booking.service /etc/systemd/system/
systemctl daemon-reload
systemctl restart driver-booking
sleep 3
curl -fsS http://127.0.0.1:4000/api/health >/dev/null && echo "Deployed $(as_app git log --oneline -1) and the API is healthy."
