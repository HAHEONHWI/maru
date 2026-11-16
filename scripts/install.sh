#!/bin/sh
# Maru desktop one-line installer.
# Usage: curl -fsSL https://maru.chaeyn.com/install.sh | sh
# The landing page serves this file; downloads come from GitHub Releases (chaeyn/maru).
#
# Env:
#   MARU_VERSION      release tag or "latest" (default: latest). Accepts v0.2.1 or 0.2.1
#   MARU_INSTALL_DIR  override install directory
#   MARU_REPO         GitHub repo (default: chaeyn/maru)
#   GH_TOKEN / GITHUB_TOKEN  optional; used for private-repo API/asset downloads
# Flags:
#   --dry-run         print the plan; do not download or install

set -eu

MARU_VERSION="${MARU_VERSION:-latest}"
MARU_REPO="${MARU_REPO:-chaeyn/maru}"
MARU_INSTALL_DIR="${MARU_INSTALL_DIR:-}"
DRY_RUN=0
LINUX_INSTALL_MODE=""

usage() {
  cat <<'EOF'
Usage: install.sh [--dry-run]

Env:
  MARU_VERSION      release tag or "latest" (default: latest)
  MARU_INSTALL_DIR  install directory override
  MARU_REPO         GitHub repo (default: chaeyn/maru)
  GH_TOKEN          optional GitHub token (or GITHUB_TOKEN) for private repos
EOF
}

for arg in "$@"; do
  case "${arg}" in
    --dry-run) DRY_RUN=1 ;;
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

# Prefer / prefer_alt patterns are matched against release asset basenames.
# kind: dmg | appimage | zip
case "${os}:${arch}" in
  Darwin:arm64 | Darwin:aarch64)
    PLATFORM="macos-arm64"
    KIND="dmg"
    PREFER="Maru-mac-arm64.dmg"
    # electron-builder: Maru-<ver>-arm64.dmg
    MATCH_REGEX='Maru-.*-arm64\.dmg$'
    ;;
  Darwin:x86_64 | Darwin:amd64)
    PLATFORM="macos-x64"
    KIND="dmg"
    PREFER=""
    MATCH_REGEX='Maru-.*(x64|amd64).*\.dmg$'
    UNSUPPORTED_HINT="desktop-build publishes macOS arm64 DMG/ZIP only"
    ;;
  Linux:x86_64 | Linux:amd64)
    PLATFORM="linux-x64"
    KIND="appimage"
    PREFER="Maru-linux-x86_64.AppImage"
    # electron-builder: Maru-<ver>.AppImage
    MATCH_REGEX='Maru-.*\.AppImage$'
    ;;
  Linux:aarch64 | Linux:arm64)
    PLATFORM="linux-arm64"
    KIND="appimage"
    PREFER=""
    MATCH_REGEX='Maru-.*(arm64|aarch64).*\.AppImage$'
    UNSUPPORTED_HINT="desktop-build publishes Linux x86_64 AppImage only"
    ;;
  *)
    die "unsupported OS/arch: ${os}/${arch} (supported when published: macOS arm64, Linux x86_64)"
    ;;
esac

need_cmd curl
need_cmd mktemp
need_cmd sed
need_cmd awk
need_cmd grep
need_cmd tr
need_cmd head

# Optional auth for private repos / higher rate limits. Public installs need none.
GITHUB_AUTH_TOKEN="${GH_TOKEN:-${GITHUB_TOKEN:-}}"

curl_github_api() {
  # GitHub REST JSON (release metadata).
  if [ -n "${GITHUB_AUTH_TOKEN}" ]; then
    curl -fsSL \
      -H 'Accept: application/vnd.github+json' \
      -H 'User-Agent: maru-install' \
      -H "Authorization: Bearer ${GITHUB_AUTH_TOKEN}" \
      "$@"
  else
    curl -fsSL \
      -H 'Accept: application/vnd.github+json' \
      -H 'User-Agent: maru-install' \
      "$@"
  fi
}

curl_github_download() {
  # Release asset bytes. Private repos need the API asset URL + octet-stream.
  if [ -n "${GITHUB_AUTH_TOKEN}" ]; then
    curl -fsSL -L \
      -H 'Accept: application/octet-stream' \
      -H 'User-Agent: maru-install' \
      -H "Authorization: Bearer ${GITHUB_AUTH_TOKEN}" \
      "$@"
  else
    curl -fsSL -L \
      -H 'User-Agent: maru-install' \
      "$@"
  fi
}

normalize_tag() {
  # latest stays latest; 0.2.1 -> v0.2.1; v0.2.1 stays.
  case "$1" in
    latest) printf '%s\n' "latest" ;;
    v*) printf '%s\n' "$1" ;;
    *) printf 'v%s\n' "$1" ;;
  esac
}

TAG="$(normalize_tag "${MARU_VERSION}")"

if [ "${TAG}" = "latest" ]; then
  API_URL="https://api.github.com/repos/${MARU_REPO}/releases/latest"
else
  API_URL="https://api.github.com/repos/${MARU_REPO}/releases/tags/${TAG}"
fi

info "platform=${PLATFORM} version=${MARU_VERSION} repo=${MARU_REPO}"
if [ "${DRY_RUN}" -eq 1 ]; then
  info "dry-run: no download or install"
fi

TMP_JSON="$(mktemp "${TMPDIR:-/tmp}/maru-release.XXXXXX")"
cleanup_json() {
  rm -f "${TMP_JSON}"
}
trap cleanup_json EXIT INT TERM HUP

HTTP_CODE="$(
  curl_github_api -o "${TMP_JSON}" -w '%{http_code}' "${API_URL}" || true
)"

if [ "${HTTP_CODE}" != "200" ]; then
  die "no GitHub release for ${MARU_REPO} (${MARU_VERSION}): HTTP ${HTTP_CODE} from ${API_URL}. Publish a release with desktop assets (desktop-build on release:published), or set MARU_VERSION to an existing release tag."
fi

RELEASE_TAG="$(
  sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "${TMP_JSON}" | head -n 1
)"
[ -n "${RELEASE_TAG}" ] || die "could not parse tag_name from ${API_URL}"

# Collect browser_download_url values (one per line).
ASSET_URLS="$(
  tr ',' '\n' <"${TMP_JSON}" \
    | sed -n 's/.*"browser_download_url"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p'
)"
[ -n "${ASSET_URLS}" ] || die "release ${RELEASE_TAG} has no assets. desktop-build attaches DMG/ZIP/AppImage only when triggered by release:published."

basename_of() {
  # URL path basename
  printf '%s\n' "${1##*/}"
}

pick_asset() {
  prefer="$1"
  regex="$2"
  chosen=""

  if [ -n "${prefer}" ]; then
    while IFS= read -r url; do
      [ -n "${url}" ] || continue
      name="$(basename_of "${url}")"
      if [ "${name}" = "${prefer}" ]; then
        chosen="${url}"
        break
      fi
    done <<EOF
${ASSET_URLS}
EOF
  fi

  if [ -z "${chosen}" ]; then
    while IFS= read -r url; do
      [ -n "${url}" ] || continue
      name="$(basename_of "${url}")"
      case "${name}" in
        *.blockmap | *.sha256 | *.yml | *.yaml) continue ;;
      esac
      if printf '%s\n' "${name}" | grep -E "${regex}" >/dev/null 2>&1; then
        chosen="${url}"
        break
      fi
    done <<EOF
${ASSET_URLS}
EOF
  fi

  printf '%s\n' "${chosen}"
}

ASSET_URL="$(pick_asset "${PREFER}" "${MATCH_REGEX}")"
if [ -z "${ASSET_URL}" ]; then
  hint="${UNSUPPORTED_HINT:-no matching asset on release ${RELEASE_TAG}}"
  die "no installable asset for ${PLATFORM} on ${RELEASE_TAG} (${hint}). Available:
${ASSET_URLS}"
fi

ASSET_NAME="$(basename_of "${ASSET_URL}")"
CHECKSUM_URL=""
# Prefer exact companion "<asset>.sha256", else the stable-name checksum when present.
while IFS= read -r url; do
  [ -n "${url}" ] || continue
  name="$(basename_of "${url}")"
  if [ "${name}" = "${ASSET_NAME}.sha256" ]; then
    CHECKSUM_URL="${url}"
    break
  fi
  if [ -n "${PREFER}" ] && [ "${name}" = "${PREFER}.sha256" ]; then
    CHECKSUM_URL="${url}"
    break
  fi
done <<EOF
${ASSET_URLS}
EOF

# Private repos: browser_download_url 404s; use the API asset URL instead.
api_asset_url_for_name() {
  want="$1"
  found=""
  # Split JSON objects on "{"; each asset blob carries url + name.
  while IFS= read -r blob; do
    name="$(printf '%s\n' "${blob}" | sed -n 's/.*"name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
    [ "${name}" = "${want}" ] || continue
    found="$(
      printf '%s\n' "${blob}" \
        | sed -n 's|.*"url"[[:space:]]*:[[:space:]]*"\(https://api\.github\.com/repos/[^"]*/releases/assets/[0-9][0-9]*\)".*|\1|p' \
        | head -n 1
    )"
    [ -n "${found}" ] && break
  done <<EOF
$(tr '{' '\n' <"${TMP_JSON}")
EOF
  printf '%s\n' "${found}"
}

DOWNLOAD_URL="${ASSET_URL}"
CHECKSUM_DOWNLOAD_URL="${CHECKSUM_URL}"
if [ -n "${GITHUB_AUTH_TOKEN}" ]; then
  api_main="$(api_asset_url_for_name "${ASSET_NAME}")"
  [ -n "${api_main}" ] || die "could not resolve API asset URL for ${ASSET_NAME} (private download)"
  DOWNLOAD_URL="${api_main}"
  if [ -n "${CHECKSUM_URL}" ]; then
    CHECKSUM_NAME="$(basename_of "${CHECKSUM_URL}")"
    api_sum="$(api_asset_url_for_name "${CHECKSUM_NAME}")"
    [ -n "${api_sum}" ] || die "could not resolve API asset URL for ${CHECKSUM_NAME} (private download)"
    CHECKSUM_DOWNLOAD_URL="${api_sum}"
  fi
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

fuse_fix_hint="Install libfuse2 (e.g. sudo apt install libfuse2t64 || sudo apt install libfuse2) and re-run."

info "release=${RELEASE_TAG} asset=${ASSET_NAME}"
info "install-dir=${DEST_DIR}"
if [ -n "${CHECKSUM_URL}" ]; then
  info "checksum=${CHECKSUM_URL##*/}"
else
  info "checksum: none on this release (skipping verify)"
fi

if [ "${KIND}" = "appimage" ]; then
  if linux_has_fuse2; then
    LINUX_INSTALL_MODE="appimage"
  else
    LINUX_INSTALL_MODE="extract"
    info "libfuse.so.2 not found; will extract AppImage and install a launcher"
  fi
fi

if [ "${DRY_RUN}" -eq 1 ]; then
  info "dry-run: would download ${ASSET_URL}"
  if [ "${KIND}" = "appimage" ] && [ "${LINUX_INSTALL_MODE}" = "extract" ]; then
    info "dry-run: would extract AppImage to ${DEST_DIR}/maru.AppDir and write launcher ${DEST_DIR}/maru"
  else
    info "dry-run: would install into ${DEST_DIR}"
  fi
  info "done (dry-run)"
  exit 0
fi

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/maru-install.XXXXXX")"
cleanup() {
  rm -rf "${WORK_DIR}"
  rm -f "${TMP_JSON}"
}
trap cleanup EXIT INT TERM HUP

ARTIFACT_PATH="${WORK_DIR}/${ASSET_NAME}"

info "downloading ${ASSET_URL}"
curl_github_download -o "${ARTIFACT_PATH}" "${DOWNLOAD_URL}" \
  || die "download failed: ${ASSET_URL}"

if [ -n "${CHECKSUM_URL}" ]; then
  CHECKSUM_PATH="${WORK_DIR}/${ASSET_NAME}.sha256"
  curl_github_download -o "${CHECKSUM_PATH}" "${CHECKSUM_DOWNLOAD_URL}" \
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
fi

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

info "done (version=${RELEASE_TAG})"
