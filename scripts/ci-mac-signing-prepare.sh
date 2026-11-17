#!/usr/bin/env bash
# Prepare a disposable signing workspace under RUNNER_TEMP for mac desktop CI.
# - Snapshots the user keychain search list for later restore
# - Points electron-builder at RUNNER_TEMP (temp keychain + cert material)
# - Writes the App Store Connect .p8 under RUNNER_TEMP when signing
#
# Expects env:
#   RUNNER_TEMP, GITHUB_ENV, GITHUB_OUTPUT
#   SIGNING=true|false
#   APPLE_API_KEY_P8 (when SIGNING=true)
set -euo pipefail

if [ -z "${RUNNER_TEMP:-}" ]; then
  echo "RUNNER_TEMP is unset" >&2
  exit 1
fi
if [ -z "${GITHUB_ENV:-}" ] || [ -z "${GITHUB_OUTPUT:-}" ]; then
  echo "GITHUB_ENV/GITHUB_OUTPUT unset" >&2
  exit 1
fi

umask 077

EB_TMP="${RUNNER_TEMP}/electron-builder"
mkdir -p "${EB_TMP}"
echo "APP_BUILDER_TMP_DIR=${EB_TMP}" >> "${GITHUB_ENV}"
echo "eb_tmp=${EB_TMP}" >> "${GITHUB_OUTPUT}"

# Snapshot so cleanup can restore after electron-builder prepends a temp keychain.
KEYCHAIN_SNAPSHOT="${RUNNER_TEMP}/keychain-list-before.txt"
security list-keychains -d user > "${KEYCHAIN_SNAPSHOT}"
echo "keychain_snapshot=${KEYCHAIN_SNAPSHOT}" >> "${GITHUB_OUTPUT}"

if [ "${SIGNING:-false}" != "true" ]; then
  echo "Signing disabled; skipped App Store Connect key write"
  exit 0
fi

if [ -z "${APPLE_API_KEY_P8:-}" ]; then
  echo "SIGNING=true but APPLE_API_KEY_P8 is empty" >&2
  exit 1
fi

KEY_PATH="${RUNNER_TEMP}/AuthKey.p8"
printf '%s\n' "${APPLE_API_KEY_P8}" > "${KEY_PATH}"
echo "APPLE_API_KEY=${KEY_PATH}" >> "${GITHUB_ENV}"
echo "APPLE_API_KEY_PATH=${KEY_PATH}" >> "${GITHUB_ENV}"
echo "api_key_path=${KEY_PATH}" >> "${GITHUB_OUTPUT}"
echo "Wrote App Store Connect API key under RUNNER_TEMP"
