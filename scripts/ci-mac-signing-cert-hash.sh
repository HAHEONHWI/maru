#!/usr/bin/env bash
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

extract_pem() {
  openssl pkcs12 -in "${P12_PATH}" -passin "pass:${PASSWORD}" -nokeys -clcerts "$@" 2>/dev/null
}

PEM="$(extract_pem || true)"
if [ -z "${PEM}" ]; then
  PEM="$(extract_pem -legacy || true)"
fi
if [ -z "${PEM}" ]; then
  echo "failed to read certificate from PKCS#12 (wrong password or unsupported bag)" >&2
  exit 1
fi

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
