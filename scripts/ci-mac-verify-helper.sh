#!/bin/sh
set -eu

APP="${1:?usage: ci-mac-verify-helper.sh <Maru.app>}"
HELPER="${APP}/Contents/Resources/Maru Server.app"
REQUIREMENT='identifier "com.chaeyn.maru.server" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] and certificate leaf[field.1.2.840.113635.100.6.1.13]'

[ -d "${HELPER}" ] || { echo "Expected ${HELPER}" >&2; exit 1; }

team() {
  codesign -dv "$1" 2>&1 | sed -n 's/^TeamIdentifier=//p'
}

echo "== helper: codesign --verify --deep --strict =="
codesign --verify --deep --strict "${HELPER}"
echo "== helper: Developer ID requirement =="
codesign --verify --strict "--test-requirement==${REQUIREMENT}" "${HELPER}"
app_team="$(team "${APP}")"
helper_team="$(team "${HELPER}")"
if [ -z "${helper_team}" ] || [ "${app_team}" != "${helper_team}" ]; then
  echo "Helper team '${helper_team}' differs from the app team '${app_team}'" >&2
  exit 1
fi
echo "== helper: entitlements =="
codesign -d --entitlements - "${HELPER}" 2>/dev/null | grep -q 'com.apple.security.cs.disable-library-validation'
echo "== helper: pinned node runs =="
version="$("${HELPER}/Contents/MacOS/Maru Server" --version)"
pinned="v$(node -p "require('./apps/desktop/build/server-helper-node.json').version")"
if [ "${version}" != "${pinned}" ]; then
  echo "Helper node is ${version}, pinned ${pinned}" >&2
  exit 1
fi
echo "helper: ok (${helper_team}, node ${version})"
