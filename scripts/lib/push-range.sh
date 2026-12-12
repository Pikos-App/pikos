# What pre-push gates: the range a push sends, and whether it holds only docs and CI files.
# Sourced by .husky/pre-push; scripts/push-range.test.mjs runs both against throwaway repos.

# Prints the range of commits a push sends, or nothing when there's no way to tell.
#
# What is about to leave the machine is the commits no remote branch holds yet, so the range starts
# at the one commit already on GitHub that they sit on. That covers a branch's first push, where a
# branch made from the beta branch gates its own commits rather than everything the beta branch
# holds over main, and a push after a rebase, where @{u}..HEAD would also take in everything the
# rebase brought from the base branch. When the new commits sit on more than one, as after a merge,
# it falls back to @{u}..HEAD, then to where the branch left origin/main: a stale origin/main only
# widens that range, so a skip stays safe.
push_range() {
  base=$(git rev-list --boundary HEAD --not --remotes 2>/dev/null | sed -n 's/^-//p')
  if [ -n "$base" ] && [ "$(printf '%s\n' "$base" | wc -l)" -eq 1 ]; then
    echo "$base..HEAD"
  elif git rev-parse --verify -q '@{u}' >/dev/null 2>&1; then
    echo '@{u}..HEAD'
  elif fork_point=$(git merge-base origin/main HEAD 2>/dev/null); then
    echo "$fork_point..HEAD"
  fi
}

# True when the paths on stdin are all docs or CI files, and there is at least one. No unit test,
# clippy run or e2e spec reads a committed .md or anything under .github/; verify.sh holds the
# checks that read workflows, and still runs.
only_docs_and_ci() {
  paths=$(cat)
  [ -n "$paths" ] && ! printf '%s\n' "$paths" | grep -qvE '(\.md|\.txt|LICENSE)$|^\.github/'
}
