#!/usr/bin/env bash
# Probe GitHub Actions runners and choose macOS runs-on for desktop CI.
# Writes GITHUB_OUTPUT keys:
#   runs_on     — JSON for fromJSON (array of self-hosted labels, or "macos-latest")
#   runner_kind — "self-hosted" or "hosted"
#
# Never fails the job because of a probe problem: missing secret, API error,
# offline/busy runner, or pull_request all fall back to macos-latest.
set -u

HOSTED_JSON='"macos-latest"'
SELF_HOSTED_JSON='["self-hosted","macOS","ARM64","maru-mac"]'
LABEL="maru-mac"

write_outputs() {
  local runs_on="$1"
  local kind="$2"
  {
    echo "runs_on=${runs_on}"
    echo "runner_kind=${kind}"
  } >> "${GITHUB_OUTPUT}"
}

use_hosted() {
  local reason="$1"
  echo "pick-mac-runner: ${reason}; using macos-latest" >&2
  write_outputs "${HOSTED_JSON}" "hosted"
  exit 0
}

if [ -z "${GITHUB_OUTPUT:-}" ]; then
  echo "GITHUB_OUTPUT is unset" >&2
  exit 1
fi

# Never place untrusted pull_request (especially forks) on a persistent Mac.
if [ "${GITHUB_EVENT_NAME:-}" = "pull_request" ] || [ "${GITHUB_EVENT_NAME:-}" = "pull_request_target" ]; then
  use_hosted "event ${GITHUB_EVENT_NAME} must not use self-hosted"
fi

if [ -z "${MAC_RUNNER_STATUS_TOKEN:-}" ]; then
  use_hosted "MAC_RUNNER_STATUS_TOKEN absent"
fi

if [ -z "${GITHUB_REPOSITORY:-}" ]; then
  use_hosted "GITHUB_REPOSITORY unset"
fi

API_URL="https://api.github.com/repos/${GITHUB_REPOSITORY}/actions/runners?per_page=100"
TMP_JSON="$(mktemp)"
trap 'rm -f "${TMP_JSON}"' EXIT

HTTP_CODE="$(
  curl --silent --show-error --location \
    --output "${TMP_JSON}" \
    --write-out "%{http_code}" \
    --header "Authorization: Bearer ${MAC_RUNNER_STATUS_TOKEN}" \
    --header "Accept: application/vnd.github+json" \
    --header "X-GitHub-Api-Version: 2022-11-28" \
    "${API_URL}" || true
)"

if [ "${HTTP_CODE}" != "200" ]; then
  use_hosted "runners API HTTP ${HTTP_CODE:-curl-failed}"
fi

PICK="$(
  python3 - "${TMP_JSON}" "${LABEL}" <<'PY'
import json
import sys

path, want = sys.argv[1], sys.argv[2]
with open(path, encoding="utf-8") as f:
    data = json.load(f)

for runner in data.get("runners") or []:
    labels = {item.get("name") for item in (runner.get("labels") or []) if isinstance(item, dict)}
    if want not in labels:
        continue
    if runner.get("status") != "online":
        continue
    if runner.get("busy"):
        continue
    print("self-hosted")
    sys.exit(0)

print("hosted")
PY
)"

if [ "${PICK}" = "self-hosted" ]; then
  echo "pick-mac-runner: found online idle runner with label ${LABEL}" >&2
  write_outputs "${SELF_HOSTED_JSON}" "self-hosted"
  exit 0
fi

use_hosted "no online idle runner with label ${LABEL}"
