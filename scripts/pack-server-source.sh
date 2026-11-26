#!/bin/sh
# Packs the committed tree of <commit> as <out-dir>/maru-server-<version>.tar.gz, under the top
# folder maru-<version>-<commit>/. install.sh --server builds it (stable and Beta lines).
# git archive takes only committed files, so nothing untracked or git-ignored (.env, keys) gets in.
# Usage: pack-server-source.sh <version> <commit> <out-dir>
set -eu

VERSION="${1:-}"
COMMIT="${2:-}"
OUT_DIR="${3:-}"
if [ -z "${VERSION}" ] || [ -z "${COMMIT}" ] || [ -z "${OUT_DIR}" ]; then
  printf 'usage: %s <version> <commit> <out-dir>\n' "$0" >&2
  exit 2
fi
case "${VERSION}" in
  *[!0-9a-z.-]* | *..*) printf 'not a release version: %s\n' "${VERSION}" >&2; exit 2 ;;
  [0-9]*.[0-9]*.[0-9]*) ;;
  *) printf 'not a release version: %s\n' "${VERSION}" >&2; exit 2 ;;
esac
case "${COMMIT}" in
  *[!0-9a-f]*) printf 'not a commit hash: %s\n' "${COMMIT}" >&2; exit 2 ;;
esac
if [ "${#COMMIT}" -ne 40 ]; then
  printf 'not a commit hash: %s\n' "${COMMIT}" >&2
  exit 2
fi

# A committed secret would be published to everyone, so refuse instead of packing it.
secret="$(git ls-tree -r --name-only "${COMMIT}" \
  | grep -E '(^|/)(\.env($|\.)|id_(rsa|ed25519|ecdsa)($|\.))|\.(pem|key|p12|pfx)$' \
  | grep -vE '(^|/)\.env\.example$' || true)"
if [ -n "${secret}" ]; then
  printf 'commit %s tracks files that look like secrets; not packing:\n%s\n' "${COMMIT}" "${secret}" >&2
  exit 1
fi

mkdir -p "${OUT_DIR}"
archive="${OUT_DIR}/maru-server-${VERSION}.tar.gz"
git archive --format=tar.gz --prefix="maru-${VERSION}-${COMMIT}/" -o "${archive}" "${COMMIT}"
printf '%s\n' "${archive}"
