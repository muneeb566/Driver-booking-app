#!/usr/bin/env bash
# Run on the VPS from /opt/driver-booking/app to pull the latest code and restart.
set -euo pipefail
cd /opt/driver-booking/app
git pull --ff-only
npm ci
npm run build
sudo systemctl restart driver-booking
sudo systemctl reload caddy
echo "Deployed $(git rev-parse --short HEAD)"
