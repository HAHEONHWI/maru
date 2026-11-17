#!/usr/bin/env bash
# Print the SHA-1 fingerprint of the leaf certificate in a PKCS#12 file.
# Output: uppercase hex, no colons (codesign / CSC_NAME form). No secrets.
#
# Usage: ci-mac-signing-cert-hash.sh <p12-path> <password>
set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "usage: $0 <p12-path> <password>" >&2
  exit 2
fi

P12_PATH=$1
PASSWORD=$2

if [ ! -f "${P12_PATH}" ]; then
  echo "PKCS#12 file not found: ${P12_PATH}" >&2
  exit 1
fi

# Prefer the leaf/client cert. OpenSSL 3 may need -legacy for older bags.
extract_pem() {
  local extra_flag=${1:-}
  # shellcheck disable=SC2086
  openssl pkcs12 -in "${P12_PATH}" -passin "pass:${PASSWORD}" -nokeys -clcerts ${extra_flag} 2>/dev/null
}

PEM="$(extract_pem || true)"
if [ -z "${PEM}" ]; then
  PEM="$(extract_pem -legacy || true)"
fi
if [ -z "${PEM}" ]; then
  echo "failed to read certificate from PKCS#12 (wrong password or unsupported bag)" >&2
  exit 1
fi

# OpenSSL 1.x: "SHA1 Fingerprint=AB:CD:…"; OpenSSL 3: "sha1 Fingerprint=…"
FP_LINE="$(printf '%s\n' "${PEM}" | openssl x509 -noout -fingerprint -sha1)"
HASH="$(
  printf '%s\n' "${FP_LINE}" \
    | sed -E 's/^[^=]+=//' \
    | tr -d '[:space:]:' \
    | tr '[:lower:]' '[:upper:]'
)"

if ! printf '%s\n' "${HASH}" | grep -Eq '^[0-9A-F]{40}$'; then
  echo "unexpected SHA-1 fingerprint from openssl: ${FP_LINE}" >&2
  exit 1
fi

printf '%s\n' "${HASH}"
