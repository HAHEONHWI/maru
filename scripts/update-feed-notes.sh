#!/usr/bin/env bash
set -euo pipefail

TAG="${1:?usage: update-feed-notes.sh <tag>}"
: "${R2_ACCOUNT_ID:?R2_ACCOUNT_ID is required}"
: "${R2_ACCESS_KEY_ID:?R2_ACCESS_KEY_ID is required}"
: "${R2_SECRET_ACCESS_KEY:?R2_SECRET_ACCESS_KEY is required}"

export AWS_ACCESS_KEY_ID="${R2_ACCESS_KEY_ID}"
export AWS_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY}"
export AWS_DEFAULT_REGION="${AWS_DEFAULT_REGION:-auto}"
ENDPOINT="https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
BUCKET="s3://${R2_BUCKET:-maru-releases}"
WORK="$(mktemp -d)"
trap 'rm -rf "${WORK}"' EXIT

for prefix in "desktop/${TAG}" desktop/0/latest desktop/0/beta; do
  file="${WORK}/support.json"
  rm -f "${file}"
  if ! aws s3 cp "${BUCKET}/${prefix}/support.json" "${file}" --endpoint-url "${ENDPOINT}" --only-show-errors; then
    echo "no support.json in ${prefix}"
    continue
  fi
  out="$(node scripts/update-feed-notes.mjs "${TAG}" "${file}")"
  echo "${prefix}: ${out}"
  case "${out}" in
    skip*) continue ;;
  esac
  aws s3 cp "${file}" "${BUCKET}/${prefix}/support.json" --endpoint-url "${ENDPOINT}" \
    --content-type application/json --cache-control no-cache --only-show-errors
done
