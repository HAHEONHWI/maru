#!/usr/bin/env bash
# Remove App Store Connect key and electron-builder signing material from disk.
# Restore the pre-job user keychain search list when a snapshot exists.
# Safe to run when signing was skipped. Intended for if: always().
set -u

if [ -z "${RUNNER_TEMP:-}" ]; then
  echo "RUNNER_TEMP is unset; nothing to clean" >&2
  exit 0
fi

if [ -n "${APPLE_API_KEY_PATH:-}" ]; then
  rm -f "${APPLE_API_KEY_PATH}"
fi
rm -f "${RUNNER_TEMP}/AuthKey.p8"

EB_TMP="${APP_BUILDER_TMP_DIR:-${RUNNER_TEMP}/electron-builder}"
if [ -d "${EB_TMP}" ]; then
  # Delete any leftover temp keychains electron-builder may have created.
  while IFS= read -r -d '' kc; do
    security delete-keychain "${kc}" >/dev/null 2>&1 || true
    rm -f "${kc}"
  done < <(find "${EB_TMP}" \( -name '*.keychain' -o -name '*.keychain-db' \) -print0 2>/dev/null || true)
  rm -rf "${EB_TMP}"
fi

# Belt-and-suspenders: wipe common secret suffixes still under RUNNER_TEMP.
while IFS= read -r -d '' f; do
  rm -f "${f}"
done < <(find "${RUNNER_TEMP}" -maxdepth 2 \( -name '*.p8' -o -name '*.p12' -o -name '*.keychain' -o -name '*.keychain-db' \) -print0 2>/dev/null || true)

SNAPSHOT="${KEYCHAIN_SNAPSHOT:-${RUNNER_TEMP}/keychain-list-before.txt}"
if [ -f "${SNAPSHOT}" ]; then
  # Bash 3.2 on macOS has no mapfile.
  RESTORE_ARGS=()
  while IFS= read -r line || [ -n "${line}" ]; do
    # `security list-keychains` prints indented, quoted paths: trim first, then unquote.
    path="$(printf '%s' "${line}" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//')"
    path="${path#\"}"
    path="${path%\"}"
    # Only restore real absolute keychain files (never a mangled or temp path).
    case "${path}" in
      /*) [ -f "${path}" ] && RESTORE_ARGS+=("${path}") ;;
    esac
  done < "${SNAPSHOT}"
  if [ "${#RESTORE_ARGS[@]}" -eq 0 ] && [ -f "${HOME}/Library/Keychains/login.keychain-db" ]; then
    RESTORE_ARGS=("${HOME}/Library/Keychains/login.keychain-db")
  fi
  if [ "${#RESTORE_ARGS[@]}" -gt 0 ]; then
    security list-keychains -d user -s "${RESTORE_ARGS[@]}" >/dev/null 2>&1 || true
  fi
  rm -f "${SNAPSHOT}"
fi

echo "mac signing cleanup finished"
