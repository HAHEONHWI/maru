#!/usr/bin/env bash
set -euo pipefail

SUPPORT_URL="${1:-https://releases.maru.chaeyn.com/desktop/0/beta/support.json}"
PATHS=(apps/desktop apps/server packages package.json package-lock.json)

decide() {
  printf 'changed=%s\n' "$1"
  if [ -n "${GITHUB_OUTPUT:-}" ]; then
    printf 'changed=%s\n' "$1" >>"${GITHUB_OUTPUT}"
  fi
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    printf '%s\n' "$2" >>"${GITHUB_STEP_SUMMARY}"
  fi
  printf '%s\n' "$2" >&2
  exit 0
}

COMMIT="$(curl -fsSL --max-time 20 "${SUPPORT_URL}" 2>/dev/null |
  node -e 'let s="";process.stdin.on("data",(d)=>(s+=d)).on("end",()=>{try{process.stdout.write(String(JSON.parse(s).commit??""))}catch{}})' || true)"
if ! printf '%s' "${COMMIT}" | grep -Eq '^[0-9a-f]{7,40}$'; then
  decide true "Build: the Beta feed names no commit."
fi
if ! git cat-file -e "${COMMIT}^{commit}" 2>/dev/null &&
  ! git fetch --quiet --depth=1 origin "${COMMIT}" 2>/dev/null; then
  decide true "Build: the last Beta commit ${COMMIT} is not in this repository."
fi
if git diff --quiet "${COMMIT}" HEAD -- "${PATHS[@]}"; then
  decide false "Skip: nothing under ${PATHS[*]} changed since the last Beta (${COMMIT}). Dispatch with force to build anyway."
fi
CHANGED="$(git diff --name-only "${COMMIT}" HEAD -- "${PATHS[@]}" | wc -l | tr -d ' ')"
decide true "Build: ${CHANGED} files under ${PATHS[*]} changed since the last Beta (${COMMIT})."
