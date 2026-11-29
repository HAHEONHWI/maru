#!/usr/bin/env bash
set -uo pipefail

: "${REPO:?REPO is required}"
: "${SHA:?SHA is required}"
OUT="${GITHUB_OUTPUT:-/dev/stdout}"

answer() {
  printf 'skip=%s\n' "$1" >>"${OUT}"
  printf '%s\n' "$2"
  exit 0
}

commit="$(gh api "repos/${REPO}/git/commits/${SHA}" --jq '.tree.sha + " " + ([.parents[].sha] | join(" "))')" ||
  answer false "could not read commit ${SHA}; running the full check"
read -r tree _ second extra <<EOF
${commit}
EOF
if [ -z "${second:-}" ] || [ -n "${extra:-}" ]; then
  answer false "${SHA} is not a two-parent merge commit; running the full check"
fi

runs="$(gh api "repos/${REPO}/actions/artifacts?name=ci-tested-tree-${tree}&per_page=100" \
  --jq '.artifacts[] | select(.expired | not) | "\(.workflow_run.id) \(.workflow_run.head_sha)"')" ||
  answer false "could not list tested trees; running the full check"

while read -r run head; do
  if [ -z "${run}" ] || [ "${head}" != "${second}" ]; then
    continue
  fi
  state="$(gh api "repos/${REPO}/actions/runs/${run}" --jq '"\(.event) \(.conclusion) \(.path)"')" || continue
  if [ "${state}" = "pull_request success .github/workflows/ci.yml" ]; then
    answer true "tree ${tree} of ${SHA} passed in pull request run ${run} on head ${second}; skipping the check"
  fi
done <<EOF
${runs}
EOF

answer false "no successful pull request run tested tree ${tree} on head ${second}; running the full check"
