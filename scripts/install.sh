#!/bin/sh
# Maru one-line installer: the desktop app (default) or Maru Server (--server).
# Usage: curl -fsSL https://maru.chaeyn.com/install.sh | sh
#        curl -fsSL https://maru.chaeyn.com/install.sh | sh -s -- --server
# The landing page serves this file; downloads come from the public R2 host
# https://releases.maru.chaeyn.com (repo can stay private).
#
# Env:
#   MARU_VERSION         release tag or "latest" (default: latest). Accepts v0.2.1 or 0.2.1
#   MARU_CHANNEL         stable (default), beta, nightly, or legacy dev — when MARU_VERSION=latest
#   MARU_INSTALL_DIR     override install directory
#   MARU_RELEASES_BASE   release root (default: https://releases.maru.chaeyn.com/desktop)
# Env (--server only; MARU_CHANNEL, MARU_INSTALL_DIR and MARU_RELEASES_BASE are not used):
#   MARU_SERVER_DIR      server install directory (default: ${XDG_DATA_HOME:-~/.local/share}/maru-server)
#   MARU_BIN_DIR         directory that gets the maru command (default: ~/.local/bin)
#   MARU_SOURCE_BASE     source repository URL (default: https://github.com/chaeyn/maru)
#   MARU_SERVER_SOURCE   build from this local source directory instead of a release tag
#   MARU_SERVER_SHA256   expected SHA-256 of the source archive (optional pin)
# Flags:
#   --dry-run            print the plan; do not download or install
#   --no-deps            skip host tool installs (tmux, libfuse2, …)
#   --server             install Maru Server (built from the release source) instead of the desktop app
#   --service            with --server: run "maru service install" after the install

set -eu

MARU_VERSION="${MARU_VERSION:-latest}"
MARU_CHANNEL="${MARU_CHANNEL:-stable}"
MARU_INSTALL_DIR="${MARU_INSTALL_DIR:-}"
MARU_RELEASES_BASE="${MARU_RELEASES_BASE:-https://releases.maru.chaeyn.com/desktop}"
MARU_SERVER_DIR="${MARU_SERVER_DIR:-${XDG_DATA_HOME:-${HOME}/.local/share}/maru-server}"
MARU_BIN_DIR="${MARU_BIN_DIR:-${HOME}/.local/bin}"
MARU_SOURCE_BASE="${MARU_SOURCE_BASE:-https://github.com/chaeyn/maru}"
MARU_SERVER_SOURCE="${MARU_SERVER_SOURCE:-}"
MARU_SERVER_SHA256="${MARU_SERVER_SHA256:-}"
DRY_RUN=0
NO_DEPS=0
INSTALL_TARGET="desktop"
RUN_SERVICE_INSTALL=0
LINUX_INSTALL_MODE=""

# First line after the shebang of the maru command that --server writes. Both
# installs use it to tell the server command from the desktop launcher.
SERVER_LAUNCHER_MARK="# maru-server-launcher"
SERVER_NODE_MAJOR=24
SERVER_WORKSPACE="@chaeyn/maru-server"

# Keep package commands in sync with apps/desktop/src/shared/required-tools.ts (spec 0022).
# Literal $() for the printed Homebrew bootstrap; never evaluate it here.
# shellcheck disable=SC2016
HOMEBREW_INSTALL_COMMAND='/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"'

usage() {
  cat <<'EOF'
Usage: install.sh [--dry-run] [--no-deps] [--server [--service]]

Env:
  MARU_VERSION         release tag or "latest" (default: latest)
  MARU_CHANNEL         stable (default), beta, nightly, or legacy dev — feed under desktop/ when MARU_VERSION=latest
  MARU_INSTALL_DIR     install directory override
  MARU_RELEASES_BASE   release root (default: https://releases.maru.chaeyn.com/desktop)

Env (--server only):
  MARU_SERVER_DIR      server install directory (default: ~/.local/share/maru-server)
  MARU_BIN_DIR         directory that gets the maru command (default: ~/.local/bin)
  MARU_SOURCE_BASE     source repository URL (default: https://github.com/chaeyn/maru)
  MARU_SERVER_SOURCE   build from this local source directory instead of a release tag
  MARU_SERVER_SHA256   expected SHA-256 of the source archive (optional pin)

Flags:
  --dry-run            print the plan; do not download, install, or change packages
  --no-deps            skip installing host tools (tmux, libfuse2 on Linux, …)
  --server             install Maru Server instead of the desktop app (needs Node 24+ and npm)
  --service            with --server: run "maru service install" after the install
EOF
}

for arg in "$@"; do
  case "${arg}" in
    --dry-run) DRY_RUN=1 ;;
    --no-deps) NO_DEPS=1 ;;
    --server) INSTALL_TARGET="server" ;;
    --service) RUN_SERVICE_INSTALL=1 ;;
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

normalize_version_path() {
  # latest stays latest; 0.2.1 -> v0.2.1; v0.2.1 stays.
  case "$1" in
    latest) printf '%s\n' "latest" ;;
    v*) printf '%s\n' "$1" ;;
    *) printf 'v%s\n' "$1" ;;
  esac
}

if [ "${RUN_SERVICE_INSTALL}" -eq 1 ] && [ "${INSTALL_TARGET}" != "server" ]; then
  die "--service needs --server"
fi

os="$(uname -s)"
arch="$(uname -m)"

is_server_command() {
  [ -L "$1" ] && [ -f "$1" ] && grep -Fqx "${SERVER_LAUNCHER_MARK}" "$1" 2>/dev/null
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    die "need sha256sum or shasum to verify download"
  fi
}

server_check_paths() {
  case "${SERVER_DIR}" in
    /*) ;;
    *) die "MARU_SERVER_DIR must be an absolute path: ${SERVER_DIR}" ;;
  esac
  case "${SERVER_DIR}" in
    *\'*) die "MARU_SERVER_DIR must not contain a single quote: ${SERVER_DIR}" ;;
  esac
  case "${SERVER_BIN_DIR}" in
    /*) ;;
    *) die "MARU_BIN_DIR must be an absolute path: ${SERVER_BIN_DIR}" ;;
  esac
  if [ -n "${MARU_SERVER_SOURCE}" ]; then
    [ -f "${MARU_SERVER_SOURCE}/apps/server/package.json" ] \
      || die "MARU_SERVER_SOURCE is not a Maru source directory (no apps/server/package.json): ${MARU_SERVER_SOURCE}"
  fi
}

server_check_node() {
  command -v node >/dev/null 2>&1 \
    || die "Maru Server needs Node ${SERVER_NODE_MAJOR} or newer, and node was not found. Install Node (https://nodejs.org) and re-run."
  SERVER_NODE="$(command -v node)"
  node_version="$(node -p 'process.versions.node' 2>/dev/null || true)"
  node_major="${node_version%%.*}"
  case "${node_major}" in
    '' | *[!0-9]*) die "could not read the Node version from ${SERVER_NODE}" ;;
  esac
  [ "${node_major}" -ge "${SERVER_NODE_MAJOR}" ] \
    || die "Maru Server needs Node ${SERVER_NODE_MAJOR} or newer; ${SERVER_NODE} is ${node_version}. Upgrade Node and re-run."
  command -v npm >/dev/null 2>&1 \
    || die "Maru Server is built with npm, and npm was not found. Install npm with Node and re-run."
  info "node=${SERVER_NODE} (${node_version}) npm=$(command -v npm)"
}

# node-pty has no Linux prebuild, so npm compiles it on the host.
server_check_build_tools() {
  [ "${os}" = "Linux" ] || return 0
  missing=""
  command -v make >/dev/null 2>&1 || missing="${missing} make"
  command -v python3 >/dev/null 2>&1 || missing="${missing} python3"
  if ! command -v "${CXX:-c++}" >/dev/null 2>&1 && ! command -v g++ >/dev/null 2>&1; then
    missing="${missing} g++"
  fi
  [ -z "${missing}" ] \
    || die "Maru Server compiles node-pty on Linux and these build tools are missing:${missing}. Install them (e.g. sudo apt-get install -y build-essential python3) and re-run."
}

server_check_link() {
  if [ -e "${SERVER_LINK}" ] || [ -L "${SERVER_LINK}" ]; then
    is_server_command "${SERVER_LINK}" \
      || die "${SERVER_LINK} exists and is not the Maru Server command (on Linux the desktop app installs there). Move it, or set MARU_BIN_DIR to another directory on PATH."
  fi
}

server_resolve_tag() {
  case "${MARU_VERSION}" in
    latest)
      effective="$(curl -fsSLI -H 'User-Agent: maru-install' -o /dev/null -w '%{url_effective}' "${SOURCE_BASE}/releases/latest" 2>/dev/null || true)"
      case "${effective}" in
        */releases/tag/*) printf '%s\n' "${effective##*/releases/tag/}" ;;
        *) printf '%s\n' "" ;;
      esac
      ;;
    *) normalize_version_path "${MARU_VERSION}" ;;
  esac
}

server_fetch_archive() {
  archive_path="${SERVER_WORK}/source.tar.gz"
  info "downloading ${SERVER_ARCHIVE_URL}"
  curl -fsSL -H 'User-Agent: maru-install' -o "${archive_path}" "${SERVER_ARCHIVE_URL}" \
    || die "source download failed: ${SERVER_ARCHIVE_URL}. The repository must be readable without sign-in. With a checkout of the release, set MARU_SERVER_SOURCE to its directory."

  actual="$(sha256_of "${archive_path}")"
  info "source sha256=${actual}"
  if [ -n "${MARU_SERVER_SHA256}" ]; then
    [ "${MARU_SERVER_SHA256}" = "${actual}" ] \
      || die "checksum mismatch for the source archive (expected ${MARU_SERVER_SHA256}, got ${actual})"
    info "checksum ok"
  fi

  listing="${SERVER_WORK}/source.list"
  tar -tzf "${archive_path}" >"${listing}" || die "the source archive is not a readable tar.gz"
  bad_entry="$(awk -F/ '
    NR == 1 { top = $1 }
    $1 != top || top == "" || top == "." || top == ".." { print; exit }
    { for (i = 2; i <= NF; i++) if ($i == "..") { print; exit } }
  ' "${listing}")"
  [ -z "${bad_entry}" ] || die "the source archive has an entry outside its top directory: ${bad_entry}"

  mkdir "${SERVER_SRC}"
  tar -xzf "${archive_path}" -C "${SERVER_SRC}" --strip-components 1 \
    || die "failed to extract the source archive"

  manifest="${SERVER_SRC}/.release-please-manifest.json"
  [ -f "${manifest}" ] || die "release ${SERVER_TAG} has no .release-please-manifest.json; this is not a Maru release source"
  source_version="$(awk -F'"' '$2 == "." { print $4; exit }' "${manifest}")"
  [ "v${source_version}" = "${SERVER_TAG}" ] \
    || die "the source archive is release v${source_version:-unknown}, not ${SERVER_TAG}"
}

server_copy_local_source() {
  info "copying source from ${MARU_SERVER_SOURCE} (local source; not verified)"
  mkdir "${SERVER_SRC}"
  (cd "${MARU_SERVER_SOURCE}" && tar -cf - --exclude node_modules --exclude .git .) \
    | (cd "${SERVER_SRC}" && tar -xf -) \
    || die "failed to copy ${MARU_SERVER_SOURCE}"
}

server_build() {
  [ -f "${SERVER_SRC}/apps/server/package.json" ] \
    || die "${SERVER_LABEL} does not contain Maru Server (no apps/server). Pick a newer release with MARU_VERSION."
  info "installing build dependencies (npm ci)"
  (cd "${SERVER_SRC}" && npm ci --workspace "${SERVER_WORKSPACE}" --no-audit --no-fund) \
    || die "npm ci failed. node-pty compiles native code: it needs a C++20 compiler, make and python3."
  info "building Maru Server"
  (cd "${SERVER_SRC}" && npm run build --workspace "${SERVER_WORKSPACE}") \
    || die "the Maru Server build failed"
  info "dropping build-only dependencies"
  (cd "${SERVER_SRC}" && npm ci --workspace "${SERVER_WORKSPACE}" --omit=dev --no-audit --no-fund) \
    || die "npm ci --omit=dev failed"
  [ -f "${SERVER_SRC}/apps/server/dist/cli/bin.js" ] \
    || die "the build produced no apps/server/dist/cli/bin.js"
  "${SERVER_NODE}" "${SERVER_SRC}/apps/server/dist/cli/bin.js" --help >/dev/null \
    || die "the built maru command does not start"
}

server_write_launcher() {
  launcher_node="${SERVER_NODE}"
  case "${launcher_node}" in
    *\'*) launcher_node="node" ;;
  esac
  launcher_tmp="${SERVER_LAUNCHER}.new.$$"
  mkdir -p "${SERVER_DIR}/bin"
  # shellcheck disable=SC2016
  printf '%s\n' \
    '#!/bin/sh' \
    "${SERVER_LAUNCHER_MARK}" \
    'set -eu' \
    "NODE='${launcher_node}'" \
    'if [ ! -x "${NODE}" ]; then' \
    '  NODE=node' \
    'fi' \
    "exec \"\${NODE}\" '${SERVER_APP}/apps/server/dist/cli/bin.js' \"\$@\"" >"${launcher_tmp}" \
    || die "failed to write ${SERVER_LAUNCHER}"
  chmod +x "${launcher_tmp}" || die "failed to chmod ${SERVER_LAUNCHER}"
  mv -f "${launcher_tmp}" "${SERVER_LAUNCHER}" || die "failed to install ${SERVER_LAUNCHER}"
}

server_place() {
  rm -rf "${SERVER_APP}.old"
  if [ -d "${SERVER_APP}" ]; then
    mv "${SERVER_APP}" "${SERVER_APP}.old" || die "failed to move the previous install aside"
  fi
  if ! mv "${SERVER_SRC}" "${SERVER_APP}"; then
    if [ -d "${SERVER_APP}.old" ]; then
      mv "${SERVER_APP}.old" "${SERVER_APP}" || true
    fi
    die "failed to place the build in ${SERVER_APP}"
  fi
  rm -rf "${SERVER_APP}.old"
  printf '%s\n' "${SERVER_LABEL}" >"${SERVER_DIR}/version"

  server_write_launcher

  mkdir -p "${SERVER_BIN_DIR}" || die "failed to create ${SERVER_BIN_DIR}"
  link_tmp="${SERVER_BIN_DIR}/.maru.new.$$"
  rm -f "${link_tmp}"
  ln -s "${SERVER_LAUNCHER}" "${link_tmp}" || die "failed to link ${SERVER_LINK}"
  mv -f "${link_tmp}" "${SERVER_LINK}" || die "failed to link ${SERVER_LINK}"
}

server_path_notes() {
  case ":${PATH}:" in
    *":${SERVER_BIN_DIR}:"*) ;;
    *) info "note: add ${SERVER_BIN_DIR} to PATH to run maru from any shell" ;;
  esac
  first_maru="$(command -v maru 2>/dev/null || true)"
  if [ -n "${first_maru}" ] && [ "${first_maru}" != "${SERVER_LINK}" ]; then
    info "note: another maru comes first on PATH: ${first_maru}. Remove it, or put ${SERVER_BIN_DIR} before it."
  fi
}

server_service_step() {
  if [ "${SERVER_UPGRADE}" -eq 1 ]; then
    case "${os}" in
      Linux) info "a running service keeps the old code until restarted: systemctl --user restart maru.service" ;;
      Darwin) info "a running service keeps the old code until restarted: launchctl kickstart -k gui/\$(id -u)/com.maru.server" ;;
    esac
  fi
  if [ "${RUN_SERVICE_INSTALL}" -eq 1 ]; then
    info "running: ${SERVER_LINK} service install"
    "${SERVER_LINK}" service install || die "maru service install failed; fix the cause above and run: maru service install"
    return 0
  fi
  info "next: maru service install   (writes and starts the user service; never as root)"
}

server_cleanup() {
  rm -rf "${SERVER_WORK}"
}

install_server() {
  case "${os}" in
    Darwin | Linux) ;;
    *) die "unsupported OS for Maru Server: ${os} (supported: macOS, Linux)" ;;
  esac

  SERVER_DIR="${MARU_SERVER_DIR%/}"
  SERVER_BIN_DIR="${MARU_BIN_DIR%/}"
  SERVER_APP="${SERVER_DIR}/app"
  SERVER_LAUNCHER="${SERVER_DIR}/bin/maru"
  SERVER_LINK="${SERVER_BIN_DIR}/maru"
  SOURCE_BASE="${MARU_SOURCE_BASE%/}"

  need_cmd tar
  need_cmd awk
  need_cmd mktemp
  need_cmd grep
  server_check_paths

  if [ -n "${MARU_SERVER_SOURCE}" ]; then
    SERVER_TAG=""
    SERVER_LABEL="local source ${MARU_SERVER_SOURCE}"
    SERVER_ARCHIVE_URL=""
  else
    need_cmd curl
    case "${MARU_CHANNEL}" in
      stable | latest) ;;
      *) die "Maru Server installs from a release tag only; MARU_CHANNEL=${MARU_CHANNEL} is not supported with --server" ;;
    esac
    SERVER_TAG="$(server_resolve_tag)"
    case "${SERVER_TAG}" in
      *[!A-Za-z0-9._-]*) die "invalid release tag: ${SERVER_TAG}" ;;
    esac
    if [ -z "${SERVER_TAG}" ] && [ "${DRY_RUN}" -eq 0 ]; then
      die "could not find the latest release at ${SOURCE_BASE}/releases/latest. The repository must be readable without sign-in. Set MARU_VERSION to a tag, or MARU_SERVER_SOURCE to a checkout."
    fi
    SERVER_LABEL="release ${SERVER_TAG:-latest (not resolved)}"
    SERVER_ARCHIVE_URL="${SOURCE_BASE}/archive/refs/tags/${SERVER_TAG:-<tag>}.tar.gz"
  fi

  info "target=server os=${os} arch=${arch} source=${SERVER_LABEL}"
  if [ -n "${SERVER_ARCHIVE_URL}" ]; then
    info "source-archive=${SERVER_ARCHIVE_URL}"
  fi
  info "server-dir=${SERVER_DIR}"
  info "command=${SERVER_LINK} -> ${SERVER_LAUNCHER}"

  server_check_node
  server_check_build_tools
  server_check_link

  SERVER_UPGRADE=0
  if [ -d "${SERVER_APP}" ]; then
    SERVER_UPGRADE=1
    info "replacing the installed $(cat "${SERVER_DIR}/version" 2>/dev/null || printf '%s' 'Maru Server')"
  fi

  if [ "${DRY_RUN}" -eq 1 ]; then
    info "dry-run: no download, build, or install"
    if [ -n "${SERVER_ARCHIVE_URL}" ] && [ -n "${SERVER_TAG}" ]; then
      HTTP_CODE="$(curl -sIL -o /dev/null -w '%{http_code}' "${SERVER_ARCHIVE_URL}" || true)"
      info "dry-run: source archive probe returned HTTP ${HTTP_CODE:-000}"
    fi
    info "dry-run: would build ${SERVER_WORKSPACE} with npm in a temporary directory under ${SERVER_DIR}"
    info "dry-run: would replace ${SERVER_APP} and write ${SERVER_LAUNCHER}"
    info "dry-run: would link ${SERVER_LINK} -> ${SERVER_LAUNCHER}"
    if [ "${RUN_SERVICE_INSTALL}" -eq 1 ]; then
      info "dry-run: would run: ${SERVER_LINK} service install"
    else
      info "dry-run: would print the next step: maru service install"
    fi
    info "done (dry-run)"
    return 0
  fi

  mkdir -p "${SERVER_DIR}" || die "failed to create ${SERVER_DIR}"
  SERVER_WORK="$(mktemp -d "${SERVER_DIR}/.install.XXXXXX")"
  trap server_cleanup EXIT
  trap 'exit 130' INT TERM HUP
  SERVER_SRC="${SERVER_WORK}/src"

  if [ -n "${MARU_SERVER_SOURCE}" ]; then
    server_copy_local_source
  else
    server_fetch_archive
  fi
  server_build
  server_place

  info "installed Maru Server (${SERVER_LABEL}) in ${SERVER_APP}"
  info "installed ${SERVER_LINK}"
  server_path_notes
  server_service_step
  info "done (server)"
}

if [ "${INSTALL_TARGET}" = "server" ]; then
  install_server
  exit 0
fi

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
  if is_server_command "${DEST_DIR}/maru"; then
    die "${DEST_DIR}/maru is the Maru Server command. Set MARU_INSTALL_DIR to another directory for the desktop app."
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
