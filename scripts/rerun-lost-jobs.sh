#!/usr/bin/env bash
# Asks again for the jobs GitHub never found a machine for. It drops a job that waits 15 minutes
# for a Mac, which turns the run red with nothing wrong in it.
#
#   scripts/rerun-lost-jobs.sh <run id> [--dry-run]
#
# A run where a job really failed is left alone. Once a retried push run passes, the pull request
# run that was waiting on its result is asked again too, since it took the first one.
set -euo pipefail

RUN=${1:?usage: scripts/rerun-lost-jobs.sh <run id> [--dry-run]}
DRY_RUN=${2:-}
REPO=${GITHUB_REPOSITORY:-Pikos-App/pikos}
MOST_ATTEMPTS=3

rerun() {
  if [ "$DRY_RUN" = --dry-run ]; then
    echo "Would re-run $1."
  else
    gh run rerun "$1" --repo "$REPO" --failed
  fi
}

IFS=$'\t' read -r event conclusion attempt sha < <(gh api "repos/$REPO/actions/runs/$RUN" \
  --jq '[.event, .conclusion // "none", .run_attempt, .head_sha] | @tsv')

if [ "$conclusion" = success ] && [ "$event" = push ] && [ "$attempt" -gt 1 ]; then
  waiting=$(gh run list --repo "$REPO" --workflow ci.yml --commit "$sha" --event pull_request \
    --status failure --limit 1 --json databaseId --jq '.[0].databaseId // empty')
  if [ -n "$waiting" ]; then
    echo "Run $RUN passed on attempt $attempt, so pull request run $waiting can take its result."
    rerun "$waiting"
  fi
  exit 0
fi

if [ "$conclusion" != failure ]; then
  echo "Run $RUN ended $conclusion, so there is nothing to ask for again."
  exit 0
fi

# "CI result" only repeats what the other jobs ended with. A job no machine took has no steps.
IFS=$'\t' read -r failed lost < <(gh api --paginate --slurp "repos/$REPO/actions/runs/$RUN/jobs" |
  jq -r '[.[].jobs[]]
    | [([.[] | select(.conclusion == "failure" and .name != "CI result")] | length),
       ([.[] | select(.conclusion == "cancelled" and (.steps | length) == 0)] | length)] | @tsv')

if [ "$failed" -gt 0 ]; then
  echo "Run $RUN has $failed failed jobs to fix first."
elif [ "$lost" -eq 0 ]; then
  echo "Run $RUN lost no job for want of a machine."
elif [ "$attempt" -ge "$MOST_ATTEMPTS" ]; then
  echo "::warning::GitHub found no machine for $lost jobs in $attempt attempts. Re-run $RUN later."
else
  echo "GitHub found no machine for $lost jobs in run $RUN, attempt $attempt. Asking again."
  rerun "$RUN"
fi
