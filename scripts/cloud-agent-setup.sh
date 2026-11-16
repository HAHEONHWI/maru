#!/usr/bin/env bash
# Setup for Cursor Cloud Agents VMs: Node >= 24 (repo engines) + npm ci.
set -euo pipefail
if ! node -v 2>/dev/null | grep -qE '^v(2[4-9]|[3-9][0-9])'; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
node -v
npm ci
