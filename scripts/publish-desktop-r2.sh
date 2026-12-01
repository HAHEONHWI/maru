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

export AWS_ACCESS_KEY_ID="${R2_ACCESS_KEY_ID}"
export AWS_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY}"
export AWS_DEFAULT_REGION="${AWS_DEFAULT_REGION:-auto}"
ENDPOINT="https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
BUCKET="s3://${R2_BUCKET:-maru-releases}"
RELEASE_DIR="apps/desktop/release"
POINTED_DIR="${RELEASE_DIR}/feed"
VERSION_PREFIX="desktop/${TAG}"
FEED_PREFIX="desktop/0/${CHANNEL}"
ROOT_FILES=(scripts/install.sh llms.txt)
UPLOADED_OBJECTS=0
UPLOADED_BYTES=0
VERSION_FILES=()

count() {
  UPLOADED_OBJECTS=$((UPLOADED_OBJECTS + 1))
  UPLOADED_BYTES=$((UPLOADED_BYTES + $(wc -c <"$1")))
}

put() {
  local src="$1"
  shift
  aws s3 cp "${src}" "$@" --endpoint-url "${ENDPOINT}"
  count "${src}"
}

to_version() {
  local src="$1"
  local listed
  for listed in ${VERSION_FILES[@]+"${VERSION_FILES[@]}"}; do
    if [ "$(basename "${listed}")" = "$(basename "${src}")" ]; then
      return 0
    fi
  done
  VERSION_FILES+=("${src}")
}

upload_version_files() {
  local src pid failed=0
  local pids=()
  for src in "${VERSION_FILES[@]}"; do
    aws s3 cp "${src}" "${BUCKET}/${VERSION_PREFIX}/$(basename "${src}")" --endpoint-url "${ENDPOINT}" &
    pids+=("$!")
    count "${src}"
  done
  for pid in "${pids[@]}"; do
    wait "${pid}" || failed=1
  done
  if [ "${failed}" -ne 0 ]; then
    printf 'an upload to %s/%s/ failed; the feed was not changed\n' "${BUCKET}" "${VERSION_PREFIX}" >&2
    exit 1
  fi
}

to_feed() {
  put "$1" "${BUCKET}/$2/$3" --cache-control "no-cache"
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

feed_files_to_version() {
  local yml="$1"
  local names name
  names="$(feed_names "${yml}")"
  while IFS= read -r name; do
    [ -n "${name}" ] || continue
    to_version "${RELEASE_DIR}/${name}"
  done <<EOF
${names}
EOF
}

point_feed() {
  node "${SCRIPT_DIR}/release-feed-files.mjs" "$1" "${TAG}" >"${POINTED_DIR}/$(basename "$1")"
}

small_files_to_feed() {
  local prefix="$1"
  if [ -n "${SERVER_ARCHIVE}" ]; then
    to_feed "${RELEASE_DIR}/${SERVER_ARCHIVE}" "${prefix}" "${SERVER_ARCHIVE}"
  fi
  if [ -f "${RELEASE_DIR}/support.json" ]; then
    to_feed "${RELEASE_DIR}/support.json" "${prefix}" support.json
  fi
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

test -f "${RELEASE_DIR}/latest-mac.yml"
mkdir -p "${POINTED_DIR}"
FEED_YMLS=("${RELEASE_DIR}/latest-mac.yml")
if [ -f "${RELEASE_DIR}/beta-mac.yml" ]; then
  FEED_YMLS+=("${RELEASE_DIR}/beta-mac.yml")
fi
for yml in "${FEED_YMLS[@]}"; do
  require_feed_files "${yml}"
  point_feed "${yml}"
done
DMGS=("${RELEASE_DIR}"/*.dmg)
if [ "${#DMGS[@]}" -ne 1 ]; then
  printf 'expected exactly one DMG in %s, found %s\n' "${RELEASE_DIR}" "${#DMGS[@]}" >&2
  exit 1
fi
SERVER_ARCHIVE=""
if [ -f "${RELEASE_DIR}/support.json" ]; then
  SERVER_ARCHIVE="$(node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).serverArchive ?? "")' "${RELEASE_DIR}/support.json")"
  if [ -n "${SERVER_ARCHIVE}" ]; then
    test -f "${RELEASE_DIR}/${SERVER_ARCHIVE}"
  fi
fi

for yml in "${FEED_YMLS[@]}"; do
  feed_files_to_version "${yml}"
done
for f in "${RELEASE_DIR}"/*.zip.blockmap; do
  to_version "${f}"
done
to_version "${DMGS[0]}"
if [ -n "${SERVER_ARCHIVE}" ]; then
  to_version "${RELEASE_DIR}/${SERVER_ARCHIVE}"
fi
if [ -f "${RELEASE_DIR}/support.json" ]; then
  to_version "${RELEASE_DIR}/support.json"
fi
for yml in "${FEED_YMLS[@]}"; do
  to_version "${yml}"
done
upload_version_files

small_files_to_feed "${FEED_PREFIX}"
for yml in "${FEED_YMLS[@]}"; do
  to_feed "${POINTED_DIR}/$(basename "${yml}")" "${FEED_PREFIX}" "$(basename "${yml}")"
done
printf 'published %s to %s/%s/ and its feed to %s/%s/\n' \
  "${PLATFORM}" "${BUCKET}" "${VERSION_PREFIX}" "${BUCKET}" "${FEED_PREFIX}"

for channel in ${FALL_THROUGH}; do
  prefix="desktop/0/${channel}"
  small_files_to_feed "${prefix}"
  for name in "${channel}-mac.yml" latest-mac.yml; do
    to_feed "${POINTED_DIR}/latest-mac.yml" "${prefix}" "${name}"
  done
  printf 'stable %s also published to %s/%s/\n' "${TAG}" "${BUCKET}" "${prefix}"
done

if [ "${CHANNEL}" = "latest" ]; then
  for f in "${ROOT_FILES[@]}"; do
    to_root "${f}"
  done
  printf 'published %s to %s/\n' "${ROOT_FILES[*]}" "${BUCKET}"
fi

printf 'uploaded %s objects, %s bytes\n' "${UPLOADED_OBJECTS}" "${UPLOADED_BYTES}"
