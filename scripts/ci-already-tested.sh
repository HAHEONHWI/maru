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
read -r tree _ head extra <<EOF
${commit}
EOF
if [ -z "${head:-}" ] || [ -n "${extra:-}" ]; then
  answer false "${SHA} is not a two-parent merge commit; running the full check"
fi

run="$(gh api "repos/${REPO}/actions/workflows/ci.yml/runs?event=pull_request&status=success&head_sha=${head}&per_page=1" \
  --jq '.workflow_runs[0].id // empty')" ||
  answer false "could not list pull request runs; running the full check"
[ -n "${run}" ] || answer false "no successful pull request run on head ${head}; running the full check"

job="$(gh api "repos/${REPO}/actions/runs/${run}/jobs" --jq '[.jobs[] | select(.name == "check" and .conclusion == "success") | .id][0] // empty')" ||
  answer false "could not read the jobs of run ${run}; running the full check"
[ -n "${job}" ] || answer false "run ${run} has no successful check job; running the full check"

log="$(gh api "repos/${REPO}/actions/jobs/${job}/logs")" ||
  answer false "could not read the log of job ${job}; running the full check"
if printf '%s\n' "${log}" | tr -d '\r' | grep -Eq "^[^ ]+ ci-tested-tree ${tree}\$"; then
  answer true "tree ${tree} of ${SHA} passed in pull request run ${run} on head ${head}; skipping the check"
fi
answer false "the last successful pull request run ${run} tested another tree than ${tree}; running the full check"
