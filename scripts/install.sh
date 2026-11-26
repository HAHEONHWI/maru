#!/bin/sh
# Maru one-line installer: the desktop app (default) or Maru Server (--server).
# Usage: curl -fsSL https://maru.chaeyn.com/install.sh | sh
#        curl -fsSL https://maru.chaeyn.com/install.sh | sh -s -- --server
#
# Env:
#   MARU_VERSION         release tag or "latest" (default: latest). Accepts v0.2.1 or 0.2.1
#   MARU_CHANNEL         stable (default), beta, nightly, or legacy dev — when MARU_VERSION=latest
#                        stable/beta/nightly read desktop/0/<channel>; legacy dev reads desktop/dev
#   MARU_INSTALL_DIR     override install directory
#   MARU_RELEASES_BASE   release root (default: https://releases.maru.chaeyn.com/desktop)
# Env (--server only; MARU_INSTALL_DIR is not used):
#   MARU_CHANNEL         stable (default) builds a release tag from MARU_SOURCE_BASE; beta builds the
#                        source of the newest Beta app, published under MARU_RELEASES_BASE/0/beta/
#   MARU_SERVER_DIR      server install directory (default: ${XDG_DATA_HOME:-~/.local/share}/maru-server)
#   MARU_BIN_DIR         directory that gets the maru command (default: ~/.local/bin)
#   MARU_SOURCE_BASE     source repository URL (default: https://github.com/chaeyn/maru)
#   MARU_SERVER_SOURCE   build from this local source directory instead of a release tag
#   MARU_SERVER_SHA256   expected SHA-256 of the source archive (optional pin)
#   MARU_SERVER_KEEP_PREVIOUS  1 keeps the replaced build as <dir>/app.previous (the server's own update rolls back to it)
# Flags:
#   --dry-run            print the plan; do not download or install
#   --no-deps            skip host tool installs (tmux)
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
MARU_SERVER_KEEP_PREVIOUS="${MARU_SERVER_KEEP_PREVIOUS:-0}"
DRY_RUN=0
NO_DEPS=0
INSTALL_TARGET="desktop"
RUN_SERVICE_INSTALL=0

SERVER_LAUNCHER_MARK="# maru-server-launcher"
SERVER_NODE_MAJOR=24
SERVER_WORKSPACE="@chaeyn/maru-server"

# shellcheck disable=SC2016
HOMEBREW_INSTALL_COMMAND='/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"'

usage() {
  cat <<'EOF'
Usage: install.sh [--dry-run] [--no-deps] [--server [--service]]

Env:
  MARU_VERSION         release tag or "latest" (default: latest)
  MARU_CHANNEL         stable (default), beta, nightly (desktop/0/…), or legacy dev (desktop/dev)
  MARU_INSTALL_DIR     install directory override
  MARU_RELEASES_BASE   release root (default: https://releases.maru.chaeyn.com/desktop)

Env (--server only):
  MARU_CHANNEL         stable (default, a release tag) or beta (the source of the newest Beta app)
  MARU_SERVER_DIR      server install directory (default: ~/.local/share/maru-server)
  MARU_BIN_DIR         directory that gets the maru command (default: ~/.local/bin)
  MARU_SOURCE_BASE     source repository URL (default: https://github.com/chaeyn/maru)
  MARU_SERVER_SOURCE   build from this local source directory instead of a release tag
  MARU_SERVER_SHA256   expected SHA-256 of the source archive (optional pin)
  MARU_SERVER_KEEP_PREVIOUS  1 keeps the replaced build as app.previous

Flags:
  --dry-run            print the plan; do not download, install, or change packages
  --no-deps            skip installing host tools (tmux)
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

beta_field() {
  printf '%s\n' "${beta_json}" | sed -n "s/^[[:space:]]*\"$1\":[[:space:]]*\"\([^\"]*\)\".*/\1/p" | head -n 1
}

# The Beta app's support.json names its version, the commit it was built from, and that commit's
# source archive (published next to it by the Beta build) with its sha256.
server_resolve_beta() {
  beta_base="${MARU_RELEASES_BASE%/}/0/beta"
  beta_feed="${beta_base}/support.json"
  beta_json="$(curl -fsSL -H 'User-Agent: maru-install' "${beta_feed}")" \
    || die "could not read the Beta line at ${beta_feed}"
  SERVER_STAMP="$(beta_field latest)"
  SERVER_COMMIT="$(beta_field commit)"
  beta_archive="$(beta_field serverArchive)"
  SERVER_ARCHIVE_SHA256="$(beta_field serverSha256)"
  case "${SERVER_STAMP}" in
    [0-9]*.[0-9]*.[0-9]*-beta.[0-9]*) ;;
    *) die "${beta_feed} names no Beta version" ;;
  esac
  case "${SERVER_STAMP}" in
    *[!0-9a-z.-]*) die "${beta_feed} names an invalid version: ${SERVER_STAMP}" ;;
  esac
  case "${SERVER_COMMIT}" in
    *[!0-9a-f]*) SERVER_COMMIT="" ;;
  esac
  [ "${#SERVER_COMMIT}" -eq 40 ] \
    || die "Beta ${SERVER_STAMP} names no source commit, so Maru Server cannot be built from it. Wait for the next Beta build."
  case "${MARU_VERSION}" in
    latest | "v${SERVER_STAMP}" | "${SERVER_STAMP}") ;;
    *) die "MARU_VERSION=${MARU_VERSION} is not the newest Beta (${SERVER_STAMP}); only the newest Beta can be installed" ;;
  esac
  [ -n "${beta_archive}" ] \
    || die "Beta ${SERVER_STAMP} has no Maru Server source at ${beta_base}; it was built before Beta builds published one. Wait for the next Beta build."
  [ "${beta_archive}" = "maru-server-${SERVER_STAMP}.tar.gz" ] \
    || die "${beta_feed} names ${beta_archive}, not the source of Beta ${SERVER_STAMP}"
  case "${SERVER_ARCHIVE_SHA256}" in
    *[!0-9a-f]*) SERVER_ARCHIVE_SHA256="" ;;
  esac
  [ "${#SERVER_ARCHIVE_SHA256}" -eq 64 ] || die "${beta_feed} names no sha256 for ${beta_archive}"
  SERVER_ARCHIVE_URL="${beta_base}/${beta_archive}"
}

server_fetch_archive() {
  archive_path="${SERVER_WORK}/source.tar.gz"
  info "downloading ${SERVER_ARCHIVE_URL}"
  curl -fsSL -H 'User-Agent: maru-install' -o "${archive_path}" "${SERVER_ARCHIVE_URL}" \
    || die "source download failed: ${SERVER_ARCHIVE_URL}. ${SERVER_FETCH_HINT}"

  actual="$(sha256_of "${archive_path}")"
  info "source sha256=${actual}"
  for expected in "${SERVER_ARCHIVE_SHA256}" "${MARU_SERVER_SHA256}"; do
    [ -n "${expected}" ] || continue
    [ "${expected}" = "${actual}" ] \
      || die "checksum mismatch for the source archive (expected ${expected}, got ${actual})"
    info "checksum ok"
  done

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

  if [ -n "${SERVER_COMMIT}" ]; then
    top="$(awk -F/ 'NR == 1 { print $1; exit }' "${listing}")"
    [ "${top}" = "maru-${SERVER_STAMP}-${SERVER_COMMIT}" ] \
      || die "the source archive is ${top}, not Beta ${SERVER_STAMP} at commit ${SERVER_COMMIT}"
    return 0
  fi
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

# Keeps a copy of this installer beside the install, so a move of the main
# device can send it over ssh to a computer that has no Maru yet (spec 0038).
server_keep_installer() {
  for candidate in "${SERVER_APP}/scripts/install.sh" "$0"; do
    if [ -f "${candidate}" ] && grep -q 'Maru one-line installer' "${candidate}"; then
      cp "${candidate}" "${SERVER_DIR}/install.sh.new" || die "failed to keep the installer in ${SERVER_DIR}"
      chmod 0755 "${SERVER_DIR}/install.sh.new" || die "failed to keep the installer in ${SERVER_DIR}"
      mv -f "${SERVER_DIR}/install.sh.new" "${SERVER_DIR}/install.sh" || die "failed to keep the installer in ${SERVER_DIR}"
      return 0
    fi
  done
  info "note: no installer copy kept; a move of the main device cannot install Maru on another computer from here"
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
  if [ "${MARU_SERVER_KEEP_PREVIOUS}" = "1" ] && [ -d "${SERVER_APP}.old" ]; then
    rm -rf "${SERVER_APP}.previous"
    mv "${SERVER_APP}.old" "${SERVER_APP}.previous" || die "failed to keep the previous install"
  fi
  rm -rf "${SERVER_APP}.old"
  printf '%s\n' "${SERVER_LABEL}" >"${SERVER_DIR}/version"
  server_keep_installer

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

  SERVER_COMMIT=""
  SERVER_STAMP=""
  SERVER_ARCHIVE_SHA256=""
  SERVER_FETCH_HINT="The repository must be readable without sign-in. With a checkout of the release, set MARU_SERVER_SOURCE to its directory."
  if [ -n "${MARU_SERVER_SOURCE}" ]; then
    SERVER_TAG=""
    SERVER_LABEL="local source ${MARU_SERVER_SOURCE}"
    SERVER_ARCHIVE_URL=""
  else
    need_cmd curl
    case "${MARU_CHANNEL}" in
      stable | latest)
        SERVER_TAG="$(server_resolve_tag)"
        case "${SERVER_TAG}" in
          *[!A-Za-z0-9._-]*) die "invalid release tag: ${SERVER_TAG}" ;;
        esac
        if [ -z "${SERVER_TAG}" ] && [ "${DRY_RUN}" -eq 0 ]; then
          die "could not find the latest release at ${SOURCE_BASE}/releases/latest. The repository must be readable without sign-in. Set MARU_VERSION to a tag, or MARU_SERVER_SOURCE to a checkout."
        fi
        SERVER_STAMP="${SERVER_TAG#v}"
        SERVER_LABEL="release ${SERVER_TAG:-latest (not resolved)}"
        SERVER_ARCHIVE_URL="${SOURCE_BASE}/archive/refs/tags/${SERVER_TAG:-<tag>}.tar.gz"
        ;;
      beta)
        server_resolve_beta
        SERVER_TAG="v${SERVER_STAMP}"
        SERVER_LABEL="beta ${SERVER_STAMP} (commit ${SERVER_COMMIT})"
        SERVER_FETCH_HINT="Check that ${MARU_RELEASES_BASE%/} is reachable."
        ;;
      *) die "Maru Server installs a release tag or the Beta line; MARU_CHANNEL=${MARU_CHANNEL} is not supported with --server" ;;
    esac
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
  if [ -n "${SERVER_STAMP}" ]; then
    printf '%s\n' "${SERVER_STAMP}" >"${SERVER_SRC}/apps/server/release-version" \
      || die "failed to stamp the server version"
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

case "${os}:${arch}" in
  Darwin:arm64 | Darwin:aarch64)
    PLATFORM="macos-arm64"
    KIND="dmg"
    ASSET_NAME="Maru-mac-arm64.dmg"
    ;;
  Darwin:x86_64 | Darwin:amd64)
    die "unsupported OS/arch: ${os}/${arch} (desktop publishes macOS arm64 DMG/ZIP only)"
    ;;
  Linux:*)
    die "the desktop app is macOS arm64 only. On Linux, install Maru Server with: sh install.sh --server"
    ;;
  *)
    die "unsupported OS/arch: ${os}/${arch} (desktop publishes macOS arm64 only)"
    ;;
esac

need_cmd curl
need_cmd mktemp
need_cmd awk
need_cmd tr

resolve_release_path() {
  case "${MARU_VERSION}" in
    latest)
      case "${MARU_CHANNEL}" in
        stable | latest) printf '%s\n' "0/latest" ;;
        beta) printf '%s\n' "0/beta" ;;
        nightly) printf '%s\n' "0/nightly" ;;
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
    *)
      die "internal error: unknown kind ${KIND}"
      ;;
  esac
}

DEST_DIR="$(default_install_dir)"

info "asset=${ASSET_URL}"
info "install-dir=${DEST_DIR}"
info "checksum=${CHECKSUM_URL}"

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
      sh -c "${cmd}" || info "host tool install failed; run: ${cmd}"
      ;;
    *)
      sh -c "${cmd}" || info "host tool install failed; run: ${cmd}"
      ;;
  esac
}

install_host_deps() {
  if [ "${NO_DEPS}" -eq 1 ]; then
    info "skipping host tool installs (--no-deps)"
    return 0
  fi

  need_tmux=0
  if ! command -v tmux >/dev/null 2>&1; then
    need_tmux=1
  fi

  if [ "${need_tmux}" -eq 0 ]; then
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
          run_dep_cmd "sudo apt-get install -y tmux"
          ;;
        dnf)
          run_dep_cmd "sudo dnf install -y tmux"
          ;;
        pacman)
          run_dep_cmd "sudo pacman -S --noconfirm tmux"
          ;;
        zypper)
          run_dep_cmd "sudo zypper install -y tmux"
          ;;
        *)
          info "tmux is missing; install it with your package manager"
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
  info "dry-run: would install into ${DEST_DIR}"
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

case "${KIND}" in
  dmg) install_macos_dmg ;;
  *) die "internal error: unknown kind ${KIND}" ;;
esac

install_host_deps

info "done (channel=${CHANNEL})"
