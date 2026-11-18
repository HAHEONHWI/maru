#!/usr/bin/env bash
# Upload desktop release artifacts to Cloudflare R2 (public releases host).
# Secrets via env only: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY.
# Usage: publish-desktop-r2.sh <tag> <mac|linux> [latest|nightly|beta|dev]
#   latest (default): desktop/<tag>/ + desktop/latest/  (tagged releases)
#   nightly:          desktop/<tag>/ + desktop/nightly/ (+ desktop/dev/ compat)
#   beta:             desktop/<tag>/ + desktop/beta/
#   dev:              desktop/<tag>/ + desktop/dev/     (legacy alias; prefer nightly)
# Nightly/beta/dev never write desktop/latest/.
set -euo pipefail

TAG="${1:-}"
PLATFORM="${2:-}"
CHANNEL="${3:-latest}"
if [ -z "${TAG}" ] || { [ "${PLATFORM}" != "mac" ] && [ "${PLATFORM}" != "linux" ]; }; then
  printf 'usage: %s <tag> <mac|linux> [latest|nightly|beta|dev]\n' "$0" >&2
  exit 2
fi
case "${CHANNEL}" in
  latest | nightly | beta | dev) ;;
  *)
    printf 'channel must be latest, nightly, beta, or dev (got %s)\n' "${CHANNEL}" >&2
    exit 2
    ;;
esac

: "${R2_ACCOUNT_ID:?R2_ACCOUNT_ID is required}"
: "${R2_ACCESS_KEY_ID:?R2_ACCESS_KEY_ID is required}"
: "${R2_SECRET_ACCESS_KEY:?R2_SECRET_ACCESS_KEY is required}"

command -v aws >/dev/null 2>&1 || {
  printf 'aws CLI is required to publish to R2\n' >&2
  exit 1
}

export AWS_ACCESS_KEY_ID="${R2_ACCESS_KEY_ID}"
export AWS_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY}"
export AWS_DEFAULT_REGION="${AWS_DEFAULT_REGION:-auto}"
ENDPOINT="https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
BUCKET="s3://maru-releases"
RELEASE_DIR="apps/desktop/release"
STABLE_DIR="${RELEASE_DIR}/stable"
VERSION_PREFIX="desktop/${TAG}"
FEED_PREFIX="desktop/${CHANNEL}"
# Keep desktop/dev in sync when publishing Nightly so older Development clients
# still see updates until they upgrade to a Nightly-aware build.
COMPAT_FEED_PREFIX=""
if [ "${CHANNEL}" = "nightly" ]; then
  COMPAT_FEED_PREFIX="desktop/dev"
fi

upload() {
  local src="$1"
  local name
  name="$(basename "${src}")"
  aws s3 cp "${src}" "${BUCKET}/${VERSION_PREFIX}/${name}" --endpoint-url "${ENDPOINT}"
  aws s3 cp "${src}" "${BUCKET}/${FEED_PREFIX}/${name}" --endpoint-url "${ENDPOINT}"
  if [ -n "${COMPAT_FEED_PREFIX}" ]; then
    aws s3 cp "${src}" "${BUCKET}/${COMPAT_FEED_PREFIX}/${name}" --endpoint-url "${ENDPOINT}"
  fi
}

shopt -s nullglob

case "${PLATFORM}" in
  mac)
    test -f "${RELEASE_DIR}/latest-mac.yml"
    test -f "${STABLE_DIR}/Maru-mac-arm64.dmg"
    test -f "${STABLE_DIR}/Maru-mac-arm64.dmg.sha256"
    upload "${STABLE_DIR}/Maru-mac-arm64.dmg"
    upload "${STABLE_DIR}/Maru-mac-arm64.dmg.sha256"
    upload "${RELEASE_DIR}/latest-mac.yml"
    if [ -f "${RELEASE_DIR}/dev-mac.yml" ]; then upload "${RELEASE_DIR}/dev-mac.yml"; fi
    if [ -f "${RELEASE_DIR}/nightly-mac.yml" ]; then upload "${RELEASE_DIR}/nightly-mac.yml"; fi
    if [ -f "${RELEASE_DIR}/beta-mac.yml" ]; then upload "${RELEASE_DIR}/beta-mac.yml"; fi
    for f in "${RELEASE_DIR}"/*.zip "${RELEASE_DIR}"/*.blockmap; do
      upload "${f}"
    done
    ;;
  linux)
    test -f "${RELEASE_DIR}/latest-linux.yml"
    test -f "${STABLE_DIR}/Maru-linux-x86_64.AppImage"
    test -f "${STABLE_DIR}/Maru-linux-x86_64.AppImage.sha256"
    upload "${STABLE_DIR}/Maru-linux-x86_64.AppImage"
    upload "${STABLE_DIR}/Maru-linux-x86_64.AppImage.sha256"
    upload "${RELEASE_DIR}/latest-linux.yml"
    if [ -f "${RELEASE_DIR}/dev-linux.yml" ]; then upload "${RELEASE_DIR}/dev-linux.yml"; fi
    if [ -f "${RELEASE_DIR}/nightly-linux.yml" ]; then upload "${RELEASE_DIR}/nightly-linux.yml"; fi
    if [ -f "${RELEASE_DIR}/beta-linux.yml" ]; then upload "${RELEASE_DIR}/beta-linux.yml"; fi
    # Versioned AppImage name (and blockmap) so latest-linux.yml paths resolve.
    for f in "${RELEASE_DIR}"/*.AppImage "${RELEASE_DIR}"/*.blockmap; do
      upload "${f}"
    done
    ;;
esac

if [ -n "${COMPAT_FEED_PREFIX}" ]; then
  printf 'published %s artifacts to %s/{%s,%s,%s}/\n' \
    "${PLATFORM}" "${BUCKET}/desktop" "${TAG}" "${CHANNEL}" "dev"
else
  printf 'published %s artifacts to %s/{%s,%s}/\n' \
    "${PLATFORM}" "${BUCKET}/desktop" "${TAG}" "${CHANNEL}"
fi
