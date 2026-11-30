#!/usr/bin/env bash
set -euo pipefail

: "${R2_ACCOUNT_ID:?R2_ACCOUNT_ID is required}"
: "${R2_ACCESS_KEY_ID:?R2_ACCESS_KEY_ID is required}"
: "${R2_SECRET_ACCESS_KEY:?R2_SECRET_ACCESS_KEY is required}"

export AWS_ACCESS_KEY_ID="${R2_ACCESS_KEY_ID}"
export AWS_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY}"
export AWS_DEFAULT_REGION="${AWS_DEFAULT_REGION:-auto}"
ENDPOINT="https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
BUCKET="s3://${R2_BUCKET:-maru-releases}"
SRC="${SITE_SRC:-apps/web}"

[ -f "${SRC}/index.html" ] || { echo "no ${SRC}/index.html" >&2; exit 1; }
aws s3 sync "${SRC}" "${BUCKET}/site/" --endpoint-url "${ENDPOINT}" --only-show-errors
echo "synced ${SRC} to ${BUCKET}/site/"
