#!/bin/sh
# Maru desktop one-line installer.
# Usage: curl -fsSL https://maru.chaeyn.com/install.sh | sh
# The landing page serves this file; downloads come from the public R2 host
# https://releases.maru.chaeyn.com (repo can stay private).
#
# Env:
#   MARU_VERSION         release tag or "latest" (default: latest). Accepts v0.2.1 or 0.2.1
#   MARU_CHANNEL         stable (default), beta, nightly, or legacy dev — when MARU_VERSION=latest
#   MARU_INSTALL_DIR     override install directory
#   MARU_RELEASES_BASE   release root (default: https://releases.maru.chaeyn.com/desktop)
# Flags:
#   --dry-run            print the plan; do not download or install
#   --no-deps            skip host tool installs (tmux, libfuse2, …)

set -eu

MARU_VERSION="${MARU_VERSION:-latest}"
MARU_CHANNEL="${MARU_CHANNEL:-stable}"
MARU_INSTALL_DIR="${MARU_INSTALL_DIR:-}"
MARU_RELEASES_BASE="${MARU_RELEASES_BASE:-https://releases.maru.chaeyn.com/desktop}"
DRY_RUN=0
NO_DEPS=0
LINUX_INSTALL_MODE=""

# Keep package commands in sync with apps/desktop/src/shared/required-tools.ts (spec 0022).
# Literal $() for the printed Homebrew bootstrap; never evaluate it here.
# shellcheck disable=SC2016
HOMEBREW_INSTALL_COMMAND='/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"'

usage() {
  cat <<'EOF'
Usage: install.sh [--dry-run] [--no-deps]

Env:
  MARU_VERSION         release tag or "latest" (default: latest)
  MARU_CHANNEL         stable (default), beta, nightly, or legacy dev — feed under desktop/ when MARU_VERSION=latest
  MARU_INSTALL_DIR     install directory override
  MARU_RELEASES_BASE   release root (default: https://releases.maru.chaeyn.com/desktop)

Flags:
  --dry-run            print the plan; do not download, install, or change packages
  --no-deps            skip installing host tools (tmux, libfuse2 on Linux, …)
EOF
}

for arg in "$@"; do
  case "${arg}" in
    --dry-run) DRY_RUN=1 ;;
    --no-deps) NO_DEPS=1 ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      printf 'maru install: unknown argument: %s\n' "${arg}" >&2
      usage >&2
      exit 1
      ;;
  esac
done

die() {
  printf 'maru install: %s\n' "$*" >&2
  exit 1
}

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "required command not found: $1"
}

info() {
  printf 'maru install: %s\n' "$*"
}

os="$(uname -s)"
arch="$(uname -m)"

# Stable asset names published under desktop/<version>/ and desktop/latest/.
case "${os}:${arch}" in
  Darwin:arm64 | Darwin:aarch64)
    PLATFORM="macos-arm64"
    KIND="dmg"
    ASSET_NAME="Maru-mac-arm64.dmg"
    ;;
  Darwin:x86_64 | Darwin:amd64)
    die "unsupported OS/arch: ${os}/${arch} (desktop publishes macOS arm64 DMG/ZIP only)"
    ;;
  Linux:x86_64 | Linux:amd64)
    PLATFORM="linux-x64"
    KIND="appimage"
    ASSET_NAME="Maru-linux-x86_64.AppImage"
    ;;
  Linux:aarch64 | Linux:arm64)
    die "unsupported OS/arch: ${os}/${arch} (desktop publishes Linux x86_64 AppImage only)"
    ;;
  *)
    die "unsupported OS/arch: ${os}/${arch} (supported when published: macOS arm64, Linux x86_64)"
    ;;
esac

need_cmd curl
need_cmd mktemp
need_cmd awk
need_cmd tr

normalize_version_path() {
  # latest stays latest; 0.2.1 -> v0.2.1; v0.2.1 stays.
  case "$1" in
    latest) printf '%s\n' "latest" ;;
    v*) printf '%s\n' "$1" ;;
    *) printf 'v%s\n' "$1" ;;
  esac
}

resolve_release_path() {
  # Explicit MARU_VERSION pins desktop/<tag>/. Otherwise MARU_CHANNEL picks
  # desktop/latest (stable), desktop/beta, desktop/nightly, or desktop/dev
  # (legacy Nightly mirror for older Development clients).
  case "${MARU_VERSION}" in
    latest)
      case "${MARU_CHANNEL}" in
        stable | latest) printf '%s\n' "latest" ;;
        beta) printf '%s\n' "beta" ;;
        nightly) printf '%s\n' "nightly" ;;
        dev | development) printf '%s\n' "dev" ;;
        *) printf '%s\n' "" ;;
      esac
      ;;
    *)
      normalize_version_path "${MARU_VERSION}"
      ;;
  esac
}

case "${MARU_VERSION}" in
  latest)
    case "${MARU_CHANNEL}" in
      stable | latest | beta | nightly | dev | development) ;;
      *) die "unknown MARU_CHANNEL: ${MARU_CHANNEL} (use stable, beta, nightly, or dev)" ;;
    esac
    ;;
esac

CHANNEL="$(resolve_release_path)"
[ -n "${CHANNEL}" ] || die "unknown MARU_CHANNEL: ${MARU_CHANNEL} (use stable, beta, nightly, or dev)"
BASE="${MARU_RELEASES_BASE%/}/${CHANNEL}"
ASSET_URL="${BASE}/${ASSET_NAME}"
CHECKSUM_URL="${ASSET_URL}.sha256"

info "platform=${PLATFORM} version=${MARU_VERSION} maru-channel=${MARU_CHANNEL} path=${CHANNEL}"
info "releases-base=${MARU_RELEASES_BASE}"
if [ "${DRY_RUN}" -eq 1 ]; then
  info "dry-run: no download or install"
fi

default_install_dir() {
  case "${KIND}" in
    dmg)
      if [ -n "${MARU_INSTALL_DIR}" ]; then
        printf '%s\n' "${MARU_INSTALL_DIR}"
      elif [ -w /Applications ] 2>/dev/null; then
        printf '%s\n' "/Applications"
      else
        printf '%s\n' "${HOME}/Applications"
      fi
      ;;
    appimage)
      if [ -n "${MARU_INSTALL_DIR}" ]; then
        printf '%s\n' "${MARU_INSTALL_DIR}"
      else
        printf '%s\n' "${HOME}/.local/bin"
      fi
      ;;
    *)
      die "internal error: unknown kind ${KIND}"
      ;;
  esac
}

DEST_DIR="$(default_install_dir)"

# AppImage runtime needs libfuse.so.2. libfuse3 alone is not enough.
linux_has_fuse2() {
  if command -v ldconfig >/dev/null 2>&1; then
    if ldconfig -p 2>/dev/null | grep -E 'libfuse\.so\.2($| )' >/dev/null 2>&1; then
      return 0
    fi
  fi
  for libdir in \
    /lib /lib64 /usr/lib /usr/lib64 \
    /lib/x86_64-linux-gnu /usr/lib/x86_64-linux-gnu \
    /lib/aarch64-linux-gnu /usr/lib/aarch64-linux-gnu; do
    if [ -e "${libdir}/libfuse.so.2" ]; then
      return 0
    fi
  done
  return 1
}

fuse_fix_hint="Install libfuse2 (e.g. sudo apt-get install -y libfuse2t64 || sudo apt-get install -y libfuse2) and re-run."

info "asset=${ASSET_URL}"
info "install-dir=${DEST_DIR}"
info "checksum=${CHECKSUM_URL}"

if [ "${KIND}" = "appimage" ]; then
  if linux_has_fuse2; then
    LINUX_INSTALL_MODE="appimage"
  else
    LINUX_INSTALL_MODE="extract"
    info "libfuse.so.2 not found; will extract AppImage and install a launcher"
  fi
fi

detect_linux_pkg() {
  if command -v apt-get >/dev/null 2>&1; then
    printf '%s\n' "apt"
  elif command -v dnf >/dev/null 2>&1; then
    printf '%s\n' "dnf"
  elif command -v yum >/dev/null 2>&1; then
    printf '%s\n' "dnf"
  elif command -v pacman >/dev/null 2>&1; then
    printf '%s\n' "pacman"
  elif command -v zypper >/dev/null 2>&1; then
    printf '%s\n' "zypper"
  else
    printf '%s\n' "none"
  fi
}

confirm_dep_sudo() {
  cmd="$1"
  if [ ! -t 0 ]; then
    info "no TTY for sudo; run: ${cmd}"
    return 1
  fi
  printf 'maru install: install missing host tool with sudo? [y/N]\n  %s\n' "${cmd}" >&2
  read -r answer || return 1
  case "${answer}" in
    y | Y | yes | YES) ;;
    *)
      info "skipped (refusing sudo). run: ${cmd}"
      return 1
      ;;
  esac
  need_cmd sudo
  return 0
}

run_dep_cmd() {
  cmd="$1"
  if [ "${DRY_RUN}" -eq 1 ]; then
    info "dry-run: would run: ${cmd}"
    return 0
  fi
  case "${cmd}" in
    sudo\ *)
      if ! confirm_dep_sudo "${cmd}"; then
        return 0
      fi
      # shellcheck disable=SC2086
      sh -c "${cmd}" || info "host tool install failed; run: ${cmd}"
      ;;
    *)
      # shellcheck disable=SC2086
      sh -c "${cmd}" || info "host tool install failed; run: ${cmd}"
      ;;
  esac
}

# Install required host tools after the app (tmux; libfuse2 on Linux when missing).
# Catalog: apps/desktop/src/shared/required-tools.ts
install_host_deps() {
  if [ "${NO_DEPS}" -eq 1 ]; then
    info "skipping host tool installs (--no-deps)"
    return 0
  fi

  need_tmux=0
  if ! command -v tmux >/dev/null 2>&1; then
    need_tmux=1
  fi

  need_fuse=0
  if [ "${os}" = "Linux" ] && ! linux_has_fuse2; then
    need_fuse=1
  fi

  if [ "${need_tmux}" -eq 0 ] && [ "${need_fuse}" -eq 0 ]; then
    info "host tools: required tools already present"
    return 0
  fi

  case "${os}" in
    Darwin)
      if ! command -v brew >/dev/null 2>&1; then
        info "Homebrew is not installed. Install it with:"
        info "  ${HOMEBREW_INSTALL_COMMAND}"
        info "Then run: brew install tmux"
        return 0
      fi
      if [ "${need_tmux}" -eq 1 ]; then
        run_dep_cmd "brew install tmux"
      fi
      ;;
    Linux)
      pkg="$(detect_linux_pkg)"
      case "${pkg}" in
        apt)
          if [ "${need_tmux}" -eq 1 ]; then
            run_dep_cmd "sudo apt-get install -y tmux"
          fi
          if [ "${need_fuse}" -eq 1 ]; then
            run_dep_cmd "sudo apt-get install -y libfuse2t64 || sudo apt-get install -y libfuse2"
          fi
          ;;
        dnf)
          if [ "${need_tmux}" -eq 1 ]; then
            run_dep_cmd "sudo dnf install -y tmux"
          fi
          if [ "${need_fuse}" -eq 1 ]; then
            run_dep_cmd "sudo dnf install -y fuse"
          fi
          ;;
        pacman)
          if [ "${need_tmux}" -eq 1 ]; then
            run_dep_cmd "sudo pacman -S --noconfirm tmux"
          fi
          if [ "${need_fuse}" -eq 1 ]; then
            run_dep_cmd "sudo pacman -S --noconfirm fuse2"
          fi
          ;;
        zypper)
          if [ "${need_tmux}" -eq 1 ]; then
            run_dep_cmd "sudo zypper install -y tmux"
          fi
          if [ "${need_fuse}" -eq 1 ]; then
            run_dep_cmd "sudo zypper install -y libfuse2"
          fi
          ;;
        *)
          if [ "${need_tmux}" -eq 1 ]; then
            info "tmux is missing; install it with your package manager"
          fi
          if [ "${need_fuse}" -eq 1 ]; then
            info "libfuse.so.2 is missing; ${fuse_fix_hint}"
          fi
          ;;
      esac
      ;;
    *)
      info "host tool installs are not automated on ${os}"
      ;;
  esac
}

if [ "${DRY_RUN}" -eq 1 ]; then
  HTTP_CODE="$(curl -fsSIL -o /dev/null -w '%{http_code}' "${ASSET_URL}" || true)"
  if [ "${HTTP_CODE}" = "200" ]; then
    info "dry-run: asset is reachable (HTTP ${HTTP_CODE})"
  else
    info "dry-run: asset probe returned HTTP ${HTTP_CODE:-000} (publish may not have run yet)"
  fi
  info "dry-run: would download ${ASSET_URL}"
  if [ "${KIND}" = "appimage" ] && [ "${LINUX_INSTALL_MODE}" = "extract" ]; then
    info "dry-run: would extract AppImage to ${DEST_DIR}/maru.AppDir and write launcher ${DEST_DIR}/maru"
  else
    info "dry-run: would install into ${DEST_DIR}"
  fi
  install_host_deps
  info "done (dry-run)"
  exit 0
fi

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/maru-install.XXXXXX")"
cleanup() {
  rm -rf "${WORK_DIR}"
}
trap cleanup EXIT INT TERM HUP

ARTIFACT_PATH="${WORK_DIR}/${ASSET_NAME}"

info "downloading ${ASSET_URL}"
curl -fsSL -L -H 'User-Agent: maru-install' -o "${ARTIFACT_PATH}" "${ASSET_URL}" \
  || die "download failed: ${ASSET_URL}. Publish desktop assets to ${BASE}/ (desktop-build on a release tag)."

CHECKSUM_PATH="${WORK_DIR}/${ASSET_NAME}.sha256"
curl -fsSL -L -H 'User-Agent: maru-install' -o "${CHECKSUM_PATH}" "${CHECKSUM_URL}" \
  || die "checksum download failed: ${CHECKSUM_URL}"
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
  || die "checksum mismatch for ${ASSET_NAME} (expected ${EXPECTED}, got ${ACTUAL})"
info "checksum ok"

confirm_sudo() {
  # Never escalate silently. Ask only when a previous non-sudo attempt failed.
  if [ ! -t 0 ]; then
    die "install directory ${DEST_DIR} is not writable and no TTY to ask for sudo. Set MARU_INSTALL_DIR to a writable path (e.g. ~/Applications or ~/.local/bin)."
  fi
  printf 'maru install: %s is not writable. Use sudo for this install? [y/N] ' "${DEST_DIR}" >&2
  read -r answer || die "aborted (no answer for sudo prompt)"
  case "${answer}" in
    y | Y | yes | YES) ;;
    *) die "aborted (refusing sudo). Set MARU_INSTALL_DIR to a writable path." ;;
  esac
  need_cmd sudo
}

install_macos_dmg() {
  need_cmd hdiutil
  MOUNT_POINT="${WORK_DIR}/mnt"
  mkdir -p "${MOUNT_POINT}"

  hdiutil attach -nobrowse -readonly -mountpoint "${MOUNT_POINT}" "${ARTIFACT_PATH}" \
    >/dev/null || die "failed to attach DMG"
  detach_dmg() {
    hdiutil detach "${MOUNT_POINT}" >/dev/null 2>&1 || true
  }
  trap 'detach_dmg; cleanup' EXIT INT TERM HUP

  APP_SRC="${MOUNT_POINT}/Maru.app"
  [ -d "${APP_SRC}" ] || die "Maru.app not found inside DMG"

  DEST_APP="${DEST_DIR}/Maru.app"
  if mkdir -p "${DEST_DIR}" 2>/dev/null \
    && rm -rf "${DEST_APP}" \
    && cp -R "${APP_SRC}" "${DEST_APP}"; then
    :
  else
    confirm_sudo
    sudo mkdir -p "${DEST_DIR}"
    sudo rm -rf "${DEST_APP}"
    sudo cp -R "${APP_SRC}" "${DEST_APP}" || die "failed to copy Maru.app to ${DEST_DIR}"
  fi

  detach_dmg
  trap cleanup EXIT INT TERM HUP

  info "installed ${DEST_APP}"
  info "open with: open -a Maru"
}

write_maru_launcher() {
  # Launcher lives next to maru.AppDir; resolves AppRun relative to the script path.
  launcher_path="$1"
  launcher_tmp="${launcher_path}.new.$$"
  # shellcheck disable=SC2016
  printf '%s\n' \
    '#!/bin/sh' \
    'set -eu' \
    'APPDIR=$(CDPATH= cd -- "$(dirname -- "$0")/maru.AppDir" && pwd)' \
    'exec "${APPDIR}/AppRun" "$@"' >"${launcher_tmp}" \
    || die "failed to write launcher ${launcher_path}"
  chmod +x "${launcher_tmp}" || die "failed to chmod launcher ${launcher_path}"
  mv -f "${launcher_tmp}" "${launcher_path}" || die "failed to install launcher ${launcher_path}"
}

install_linux_appimage_direct() {
  DEST="${DEST_DIR}/maru"
  TMP_DEST="${DEST_DIR}/.maru.new.$$"
  if mkdir -p "${DEST_DIR}" 2>/dev/null \
    && cp "${ARTIFACT_PATH}" "${TMP_DEST}" \
    && chmod +x "${TMP_DEST}" \
    && mv -f "${TMP_DEST}" "${DEST}"; then
    :
  else
    rm -f "${TMP_DEST}" 2>/dev/null || true
    confirm_sudo
    sudo mkdir -p "${DEST_DIR}"
    sudo cp "${ARTIFACT_PATH}" "${TMP_DEST}" || die "failed to copy AppImage"
    sudo chmod +x "${TMP_DEST}" || die "failed to chmod AppImage"
    sudo mv -f "${TMP_DEST}" "${DEST}" || die "failed to install to ${DEST}"
  fi
}

install_linux_appimage_extracted() {
  DEST="${DEST_DIR}/maru"
  APPDIR="${DEST_DIR}/maru.AppDir"
  EXTRACT_ROOT="${WORK_DIR}/extract"
  mkdir -p "${EXTRACT_ROOT}"
  chmod +x "${ARTIFACT_PATH}" || die "failed to chmod AppImage before extract"

  info "extracting AppImage (no libfuse.so.2)"
  (
    cd "${EXTRACT_ROOT}" || exit 1
    # AppImage writes ./squashfs-root relative to cwd.
    "${ARTIFACT_PATH}" --appimage-extract >/dev/null
  ) || die "AppImage extract failed. ${fuse_fix_hint}"

  SQUASH="${EXTRACT_ROOT}/squashfs-root"
  [ -d "${SQUASH}" ] || die "AppImage extract produced no squashfs-root. ${fuse_fix_hint}"
  [ -e "${SQUASH}/AppRun" ] || die "AppImage extract missing AppRun. ${fuse_fix_hint}"

  if mkdir -p "${DEST_DIR}" 2>/dev/null \
    && rm -rf "${APPDIR}" \
    && cp -a "${SQUASH}" "${APPDIR}"; then
    write_maru_launcher "${DEST}"
  else
    confirm_sudo
    sudo mkdir -p "${DEST_DIR}"
    sudo rm -rf "${APPDIR}"
    sudo cp -a "${SQUASH}" "${APPDIR}" || die "failed to copy extracted AppImage to ${APPDIR}"
    LAUNCH_TMP="${WORK_DIR}/maru.launcher"
    # shellcheck disable=SC2016
    printf '%s\n' \
      '#!/bin/sh' \
      'set -eu' \
      'APPDIR=$(CDPATH= cd -- "$(dirname -- "$0")/maru.AppDir" && pwd)' \
      'exec "${APPDIR}/AppRun" "$@"' >"${LAUNCH_TMP}" \
      || die "failed to write launcher"
    chmod +x "${LAUNCH_TMP}"
    sudo mv -f "${LAUNCH_TMP}" "${DEST}" || die "failed to install launcher to ${DEST}"
  fi
}

install_linux_appimage() {
  if [ "${LINUX_INSTALL_MODE}" = "extract" ]; then
    install_linux_appimage_extracted
  else
    install_linux_appimage_direct
  fi

  info "installed ${DEST_DIR}/maru"
  case ":${PATH}:" in
    *":${DEST_DIR}:"*) ;;
    *)
      info "note: add ${DEST_DIR} to PATH to run maru from any shell"
      ;;
  esac
  info "run with: ${DEST_DIR}/maru"
}

case "${KIND}" in
  dmg) install_macos_dmg ;;
  appimage) install_linux_appimage ;;
  *) die "internal error: unknown kind ${KIND}" ;;
esac

install_host_deps

info "done (channel=${CHANNEL})"
