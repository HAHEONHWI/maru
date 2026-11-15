#!/bin/sh
# Maru desktop one-line installer.
# Usage: curl -fsSL https://maru.chaeyn.com/install.sh | sh
# Env: MARU_BASE_URL (default https://maru.chaeyn.com), MARU_VERSION (default latest)

set -eu

MARU_BASE_URL="${MARU_BASE_URL:-https://maru.chaeyn.com}"
MARU_VERSION="${MARU_VERSION:-latest}"

# Strip trailing slash from base URL.
MARU_BASE_URL="${MARU_BASE_URL%/}"

die() {
  printf 'maru install: %s\n' "$*" >&2
  exit 1
}

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "required command not found: $1"
}

os="$(uname -s)"
arch="$(uname -m)"

case "${os}:${arch}" in
  Darwin:arm64)
    ARTIFACT="Maru-mac-arm64.dmg"
    PLATFORM="macos-arm64"
    ;;
  Linux:x86_64 | Linux:amd64)
    ARTIFACT="Maru-linux-x86_64.AppImage"
    PLATFORM="linux-x86_64"
    ;;
  *)
    die "unsupported OS/arch: ${os}/${arch} (supported: macOS arm64, Linux x86_64)"
    ;;
esac

need_cmd curl
need_cmd mktemp

DOWNLOAD_URL="${MARU_BASE_URL}/download/${MARU_VERSION}/${ARTIFACT}"
CHECKSUM_URL="${DOWNLOAD_URL}.sha256"

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/maru-install.XXXXXX")"
cleanup() {
  rm -rf "${WORK_DIR}"
}
trap cleanup EXIT INT TERM HUP

ARTIFACT_PATH="${WORK_DIR}/${ARTIFACT}"
CHECKSUM_PATH="${WORK_DIR}/${ARTIFACT}.sha256"

printf 'maru install: downloading %s\n' "${DOWNLOAD_URL}"
curl -fsSL "${DOWNLOAD_URL}" -o "${ARTIFACT_PATH}" \
  || die "download failed: ${DOWNLOAD_URL}"
curl -fsSL "${CHECKSUM_URL}" -o "${CHECKSUM_PATH}" \
  || die "checksum download failed: ${CHECKSUM_URL}"

# Expected digest is the first whitespace-separated field.
EXPECTED="$(awk '{print $1; exit}' "${CHECKSUM_PATH}")"
[ -n "${EXPECTED}" ] || die "empty checksum file: ${CHECKSUM_URL}"

if command -v sha256sum >/dev/null 2>&1; then
  ACTUAL="$(sha256sum "${ARTIFACT_PATH}" | awk '{print $1}')"
elif command -v shasum >/dev/null 2>&1; then
  ACTUAL="$(shasum -a 256 "${ARTIFACT_PATH}" | awk '{print $1}')"
else
  die "need sha256sum or shasum to verify download"
fi

[ "${EXPECTED}" = "${ACTUAL}" ] \
  || die "checksum mismatch for ${ARTIFACT} (expected ${EXPECTED}, got ${ACTUAL})"

printf 'maru install: checksum ok\n'

install_macos() {
  need_cmd hdiutil
  MOUNT_POINT="${WORK_DIR}/mnt"
  mkdir -p "${MOUNT_POINT}"

  hdiutil attach -nobrowse -readonly -mountpoint "${MOUNT_POINT}" "${ARTIFACT_PATH}" \
    >/dev/null || die "failed to attach DMG"
  # Ensure detach even if copy fails (nested with outer cleanup).
  detach_dmg() {
    hdiutil detach "${MOUNT_POINT}" >/dev/null 2>&1 || true
  }
  trap 'detach_dmg; cleanup' EXIT INT TERM HUP

  APP_SRC="${MOUNT_POINT}/Maru.app"
  [ -d "${APP_SRC}" ] || die "Maru.app not found inside DMG"

  if [ -w /Applications ]; then
    DEST_DIR="/Applications"
  else
    DEST_DIR="${HOME}/Applications"
    mkdir -p "${DEST_DIR}"
  fi

  DEST_APP="${DEST_DIR}/Maru.app"
  rm -rf "${DEST_APP}"
  cp -R "${APP_SRC}" "${DEST_APP}" || die "failed to copy Maru.app to ${DEST_DIR}"

  detach_dmg
  trap cleanup EXIT INT TERM HUP

  printf 'maru install: installed %s\n' "${DEST_APP}"
  printf 'maru install: open with: open -a Maru\n'
}

install_linux() {
  DEST_DIR="${HOME}/.local/bin"
  mkdir -p "${DEST_DIR}"
  DEST="${DEST_DIR}/maru"
  # Atomic-ish replace: write temp then mv.
  TMP_DEST="${DEST_DIR}/.maru.new.$$"
  cp "${ARTIFACT_PATH}" "${TMP_DEST}" || die "failed to copy AppImage"
  chmod +x "${TMP_DEST}" || die "failed to chmod AppImage"
  mv -f "${TMP_DEST}" "${DEST}" || die "failed to install to ${DEST}"

  printf 'maru install: installed %s\n' "${DEST}"
  case ":${PATH}:" in
    *":${DEST_DIR}:"*) ;;
    *)
      printf 'maru install: note: add %s to PATH to run `maru` from any shell\n' "${DEST_DIR}"
      ;;
  esac
  printf 'maru install: run with: %s\n' "${DEST}"
}

case "${PLATFORM}" in
  macos-arm64) install_macos ;;
  linux-x86_64) install_linux ;;
  *) die "internal error: unknown platform ${PLATFORM}" ;;
esac

printf 'maru install: done (version=%s)\n' "${MARU_VERSION}"
