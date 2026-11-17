#!/usr/bin/env bash
# Prepare a disposable signing workspace under RUNNER_TEMP for mac desktop CI.
# - Snapshots the user keychain search list for later restore
# - Points electron-builder at RUNNER_TEMP (temp keychain + cert material)
# - Writes the App Store Connect .p8 under RUNNER_TEMP when signing
# - Computes the CSC_LINK leaf cert SHA-1 and exports CSC_NAME so codesign
#   signs by hash (avoids ambiguous Developer ID name vs login keychain)
#
# Expects env:
#   RUNNER_TEMP, GITHUB_ENV, GITHUB_OUTPUT
#   SIGNING=true|false
#   APPLE_API_KEY_P8 (when SIGNING=true)
#   CSC_LINK, CSC_KEY_PASSWORD (when SIGNING=true; for CSC_NAME hash)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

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
  echo "Signing disabled; skipped App Store Connect key write and CSC_NAME hash"
  exit 0
fi

if [ -z "${APPLE_API_KEY_P8:-}" ]; then
  echo "SIGNING=true but APPLE_API_KEY_P8 is empty" >&2
  exit 1
fi

if [ -z "${CSC_LINK:-}" ] || [ -z "${CSC_KEY_PASSWORD:-}" ]; then
  echo "SIGNING=true but CSC_LINK or CSC_KEY_PASSWORD is empty" >&2
  exit 1
fi

KEY_PATH="${RUNNER_TEMP}/AuthKey.p8"
printf '%s\n' "${APPLE_API_KEY_P8}" > "${KEY_PATH}"
echo "APPLE_API_KEY=${KEY_PATH}" >> "${GITHUB_ENV}"
echo "APPLE_API_KEY_PATH=${KEY_PATH}" >> "${GITHUB_ENV}"
echo "api_key_path=${KEY_PATH}" >> "${GITHUB_OUTPUT}"
echo "Wrote App Store Connect API key under RUNNER_TEMP"

# Materialize CSC_LINK to a temp .p12, compute SHA-1, export CSC_NAME.
# Do not put the hash into GITHUB_OUTPUT beyond a dry-run log line (no secrets).
P12_PATH="${RUNNER_TEMP}/csc-link.p12"
rm -f "${P12_PATH}"

write_csc_p12() {
  # File path (absolute, ~/…, or relative) — prefer an existing file.
  if [ -f "${CSC_LINK}" ]; then
    cp "${CSC_LINK}" "${P12_PATH}"
    return 0
  fi
  local expanded="${CSC_LINK/#\~/${HOME}}"
  if [ "${expanded}" != "${CSC_LINK}" ] && [ -f "${expanded}" ]; then
    cp "${expanded}" "${P12_PATH}"
    return 0
  fi
  # GitHub Actions secret: base64-encoded PKCS#12 (electron-builder CSC_LINK).
  # openssl base64 -A is portable across macOS and Linux runners.
  if printf '%s' "${CSC_LINK}" | openssl base64 -d -A -out "${P12_PATH}" 2>/dev/null \
    && [ -s "${P12_PATH}" ]; then
    return 0
  fi
  echo "CSC_LINK is neither a readable file nor valid base64 PKCS#12" >&2
  rm -f "${P12_PATH}"
  return 1
}

write_csc_p12

CSC_HASH="$("${SCRIPT_DIR}/ci-mac-signing-cert-hash.sh" "${P12_PATH}" "${CSC_KEY_PASSWORD}")"
rm -f "${P12_PATH}"

echo "CSC_NAME=${CSC_HASH}" >> "${GITHUB_ENV}"
echo "csc_name_hash=${CSC_HASH}" >> "${GITHUB_OUTPUT}"
echo "mac signing identity hash (CSC_NAME dry-run): ${CSC_HASH}"
