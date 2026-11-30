#!/usr/bin/env bash
set -euo pipefail

TAG="${1:-}"
PLATFORM="${2:-}"
CHANNEL="${3:-latest}"
if [ -z "${TAG}" ] || [ "${PLATFORM}" != "mac" ]; then
  printf 'usage: %s <tag> mac [latest|beta]\n' "$0" >&2
  exit 2
fi
case "${TAG}" in
  v*) ;;
  *) TAG="v${TAG}" ;;
esac
case "${CHANNEL}" in
  latest | beta) ;;
  *)
    printf 'channel must be latest or beta (got %s)\n' "${CHANNEL}" >&2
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
command -v node >/dev/null 2>&1 || {
  printf 'node is required to read updater feed filenames\n' >&2
  exit 1
}

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
UPLOADED_NAMES="$(mktemp)"
UPLOADED_PATHS="$(mktemp)"
STORED="$(mktemp)"
trap 'rm -f "${UPLOADED_NAMES}" "${UPLOADED_PATHS}" "${STORED}"' EXIT

export AWS_ACCESS_KEY_ID="${R2_ACCESS_KEY_ID}"
export AWS_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY}"
export AWS_DEFAULT_REGION="${AWS_DEFAULT_REGION:-auto}"
ENDPOINT="https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
BUCKET="s3://${R2_BUCKET:-maru-releases}"
RELEASE_DIR="apps/desktop/release"
STABLE_DIR="${RELEASE_DIR}/stable"
VERSION_PREFIX="desktop/${TAG}"
FEED_PREFIX="desktop/0/${CHANNEL}"
ROOT_FILES=(scripts/install.sh llms.txt)
UPLOADED_OBJECTS=0
UPLOADED_BYTES=0
COPIED_OBJECTS=0
STARTED_AT="$(date +%s)"

stored_copy_of() {
  local path key
  while IFS=$'\t' read -r path key; do
    if cmp -s -- "${path}" "$1"; then
      printf '%s' "${key}"
      return 0
    fi
  done <"${STORED}"
}

put() {
  local src="$1"
  local dst="$2"
  shift 2
  local stored
  stored="$(stored_copy_of "${src}")"
  if [ -n "${stored}" ]; then
    aws s3 cp "${stored}" "${dst}" "$@" --metadata-directive REPLACE --endpoint-url "${ENDPOINT}"
    COPIED_OBJECTS=$((COPIED_OBJECTS + 1))
    return 0
  fi
  aws s3 cp "${src}" "${dst}" "$@" --endpoint-url "${ENDPOINT}"
  printf '%s\t%s\n' "${src}" "${dst}" >>"${STORED}"
  UPLOADED_OBJECTS=$((UPLOADED_OBJECTS + 1))
  UPLOADED_BYTES=$((UPLOADED_BYTES + $(wc -c <"${src}")))
}

upload() {
  local src="$1"
  local name
  name="$(basename "${src}")"
  if grep -Fxq -- "${name}" "${UPLOADED_NAMES}"; then
    return 0
  fi
  put "${src}" "${BUCKET}/${VERSION_PREFIX}/${name}"
  to_feed "${src}" "${FEED_PREFIX}" "${name}"
  printf '%s\n' "${name}" >> "${UPLOADED_NAMES}"
  printf '%s\n' "${src}" >> "${UPLOADED_PATHS}"
}

to_feed() {
  put "$1" "${BUCKET}/$2/$3" --cache-control "no-cache"
}

fall_through() {
  local channel="$1"
  local prefix="desktop/0/${channel}"
  local src name
  while IFS= read -r src; do
    case "$(basename "${src}")" in
      *.yml | support.json) ;;
      *) to_feed "${src}" "${prefix}" "$(basename "${src}")" ;;
    esac
  done <"${UPLOADED_PATHS}"
  if [ -f "${RELEASE_DIR}/support.json" ]; then
    to_feed "${RELEASE_DIR}/support.json" "${prefix}" support.json
  fi
  for name in "${channel}-mac.yml" latest-mac.yml; do
    to_feed "${RELEASE_DIR}/latest-mac.yml" "${prefix}" "${name}"
  done
  printf 'stable %s also published to %s/%s/\n' "${TAG}" "${BUCKET}" "${prefix}"
}

feed_names() {
  node "${SCRIPT_DIR}/release-feed-files.mjs" "$1"
}

require_feed_files() {
  local yml="$1"
  local names name
  names="$(feed_names "${yml}")"
  while IFS= read -r name; do
    [ -n "${name}" ] || continue
    if [ ! -f "${RELEASE_DIR}/${name}" ]; then
      printf 'updater feed %s names %s, which was not built\n' "$(basename "${yml}")" "${name}" >&2
      return 1
    fi
  done <<EOF
${names}
EOF
}

upload_feed_files() {
  local yml="$1"
  local names name
  names="$(feed_names "${yml}")"
  while IFS= read -r name; do
    [ -n "${name}" ] || continue
    upload "${RELEASE_DIR}/${name}"
  done <<EOF
${names}
EOF
}

to_root() {
  put "$1" "${BUCKET}/$(basename "$1")" \
    --content-type "text/plain; charset=utf-8" --cache-control "public, max-age=300"
}

FALL_THROUGH=""
if [ "${CHANNEL}" = "latest" ]; then
  for f in "${ROOT_FILES[@]}"; do
    test -f "${f}" || {
      printf 'stable release needs %s; run from the repository root\n' "${f}" >&2
      exit 1
    }
  done
  FALL_THROUGH="$(node "${SCRIPT_DIR}/desktop-channel-version.mjs" behind "${TAG#v}")"
fi

shopt -s nullglob

case "${PLATFORM}" in
  mac)
    test -f "${RELEASE_DIR}/latest-mac.yml"
    test -f "${STABLE_DIR}/Maru-mac-arm64.dmg"
    test -f "${STABLE_DIR}/Maru-mac-arm64.dmg.sha256"
    FEED_YMLS=("${RELEASE_DIR}/latest-mac.yml")
    if [ -f "${RELEASE_DIR}/beta-mac.yml" ]; then
      FEED_YMLS+=("${RELEASE_DIR}/beta-mac.yml")
    fi
    for yml in "${FEED_YMLS[@]}"; do
      require_feed_files "${yml}"
    done
    upload "${STABLE_DIR}/Maru-mac-arm64.dmg"
    upload "${STABLE_DIR}/Maru-mac-arm64.dmg.sha256"
    for yml in "${FEED_YMLS[@]}"; do
      upload "${yml}"
    done
    if [ -f "${RELEASE_DIR}/support.json" ]; then
      SERVER_ARCHIVE="$(node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).serverArchive ?? "")' "${RELEASE_DIR}/support.json")"
      if [ -n "${SERVER_ARCHIVE}" ]; then
        test -f "${RELEASE_DIR}/${SERVER_ARCHIVE}"
        upload "${RELEASE_DIR}/${SERVER_ARCHIVE}"
      fi
      upload "${RELEASE_DIR}/support.json"
    fi
    for yml in "${FEED_YMLS[@]}"; do
      upload_feed_files "${yml}"
    done
    for f in "${RELEASE_DIR}"/*.zip "${RELEASE_DIR}"/*.zip.blockmap; do
      upload "${f}"
    done
    ;;
esac

printf 'published %s artifacts to %s/{%s,0/%s}/\n' \
  "${PLATFORM}" "${BUCKET}/desktop" "${TAG}" "${CHANNEL}"

for channel in ${FALL_THROUGH}; do
  fall_through "${channel}"
done

if [ "${CHANNEL}" = "latest" ]; then
  for f in "${ROOT_FILES[@]}"; do
    to_root "${f}"
  done
  printf 'published %s to %s/\n' "${ROOT_FILES[*]}" "${BUCKET}"
fi

SUMMARY="$(printf 'uploaded %s objects, %s bytes, copied %s objects in R2, %s s' \
  "${UPLOADED_OBJECTS}" "${UPLOADED_BYTES}" "${COPIED_OBJECTS}" "$(($(date +%s) - STARTED_AT))")"
printf '%s\n' "${SUMMARY}"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  printf '\n### R2 publish\n\n%s\n' "${SUMMARY}" >>"${GITHUB_STEP_SUMMARY}"
fi
