#!/usr/bin/env bash
set -euo pipefail

MIB="${PROBE_MIB:-64}"
FEED_URL="${PROBE_FEED_URL:-https://releases.maru.chaeyn.com/desktop/0/beta/support.json}"
APPLE_URL="${PROBE_APPLE_URL:-https://appstoreconnect.apple.com/notary/v2/submissions}"
UPLOAD_URL="${PROBE_UPLOAD_URL:-https://speed.cloudflare.com/__up}"
TRACE_URL="${PROBE_TRACE_URL:-https://www.cloudflare.com/cdn-cgi/trace}"

usage() {
  printf 'usage: %s [interface ...]\n' "$0" >&2
  printf 'Measures each route: the default route, then one per interface (curl --interface).\n' >&2
}

case "${1:-}" in
  -h | --help)
    usage
    exit 0
    ;;
esac

PAYLOAD="$(mktemp)"
trap 'rm -f "${PAYLOAD}"' EXIT
head -c "$((MIB * 1024 * 1024))" /dev/urandom >"${PAYLOAD}"

fetch() {
  local route="$1"
  shift
  if [ "${route}" = default ]; then
    curl -sS "$@"
  else
    curl -sS --interface "${route}" "$@"
  fi
}

exit_id() {
  local trace="$1"
  local ip
  ip="$(printf '%s\n' "${trace}" | sed -n 's/^ip=//p')"
  if [ -z "${ip}" ]; then
    printf 'none'
    return
  fi
  printf '%s' "${ip}" | shasum -a 256 2>/dev/null | cut -c1-8 || printf '%s' "${ip}" | sha256sum | cut -c1-8
}

timing() {
  local route="$1" url="$2"
  fetch "${route}" -o /dev/null --max-time 20 -w '%{time_connect} %{time_appconnect} %{time_starttransfer}\n' "${url}" 2>/dev/null ||
    printf 'fail fail fail\n'
}

now() {
  perl -MTime::HiRes=time -e 'printf "%.3f", time'
}

parallel_upload() {
  local route="$1" streams="$2" started ended i failed=0
  local pids=()
  started="$(now)"
  for i in $(seq "${streams}"); do
    fetch "${route}" -o /dev/null --max-time 300 --data-binary @"${PAYLOAD}" "${UPLOAD_URL}?stream=${i}" 2>/dev/null &
    pids+=("$!")
  done
  for i in "${pids[@]}"; do
    wait "${i}" || failed=1
  done
  ended="$(now)"
  if [ "${failed}" -ne 0 ]; then
    printf 'fail'
    return
  fi
  awk -v b="$((MIB * 1024 * 1024 * streams))" -v s="${started}" -v e="${ended}" 'BEGIN { printf "%.1f MB/s (%.1f s)", b / (e - s) / 1e6, e - s }'
}

ms() {
  case "$1" in
    fail) printf 'fail' ;;
    *) awk -v s="$1" 'BEGIN { printf "%.0f", s * 1000 }' ;;
  esac
}

STREAMS="${PROBE_STREAMS:-4}"
printf '| Route | Exit | Edge | Upload %s MiB to Cloudflare | %s uploads at once | Feed connect / TLS / first byte (ms) | Apple notary connect / TLS / first byte (ms) |\n' "${MIB}" "${STREAMS}"
printf '|---|---|---|---|---|---|---|\n'
for route in default "$@"; do
  trace="$(fetch "${route}" --max-time 10 "${TRACE_URL}" 2>/dev/null || true)"
  edge="$(printf '%s\n' "${trace}" | sed -n 's/^colo=//p')"
  read -r speed total < <(
    fetch "${route}" -o /dev/null --max-time 300 -w '%{speed_upload} %{time_total}\n' \
      --data-binary @"${PAYLOAD}" "${UPLOAD_URL}" 2>/dev/null || printf '0 0\n'
  )
  upload="$(awk -v b="${speed}" -v t="${total}" 'BEGIN { if (b > 0) printf "%.1f MB/s (%.1f s)", b / 1e6, t; else printf "fail" }')"
  together="$(parallel_upload "${route}" "${STREAMS}")"
  read -r fc ft fb < <(timing "${route}" "${FEED_URL}")
  read -r ac at ab < <(timing "${route}" "${APPLE_URL}")
  printf '| %s | %s | %s | %s | %s | %s / %s / %s | %s / %s / %s |\n' \
    "${route}" "$(exit_id "${trace}")" "${edge:-none}" "${upload}" "${together}" \
    "$(ms "${fc}")" "$(ms "${ft}")" "$(ms "${fb}")" \
    "$(ms "${ac}")" "$(ms "${at}")" "$(ms "${ab}")"
done
