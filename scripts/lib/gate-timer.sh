# How long each step of a gate takes, so the slow ones can be measured before any is cut. Sourced
# by pre-push, verify.sh and full-gate.sh, so it is POSIX sh: husky runs hooks with sh.
#
#   gate_begin pre-push
#   gate_step "unit suite" pnpm exec turbo test || exit 1
#   gate_end 0
#
# Each step prints its time as it finishes, with the part spent queued for kit's build slot, and
# gate_end appends one line per run to gate-times.jsonl in the repo's shared git folder, so every
# worktree writes to one log. `node scripts/gate-times.mjs` reads it.

gate_now_ms() { perl -MTime::HiRes=time -e 'printf "%d", time * 1000'; }

gate_seconds() {  # <ms>; "4.2s", "1m05s"
  perl -e '$s = $ARGV[0] / 1000; printf($s < 60 ? "%.1fs" : "%dm%02ds", $s < 60 ? $s : (int($s / 60), $s % 60))' "$1"
}

gate_begin() {  # <gate name>
  GATE_NAME=$1
  GATE_START=$(gate_now_ms)
  GATE_STEPS=""
  # kit's build slot appends how long each command it ran waited for the slot, in ms, one per line.
  KIT_HEAVY_WAIT_LOG=$(mktemp)
  export KIT_HEAVY_WAIT_LOG
}

gate_waited_since() {  # <line count before>; ms waited by the lines added after it
  tail -n "+$(($1 + 1))" "$KIT_HEAVY_WAIT_LOG" 2>/dev/null | awk '{ n += $1 } END { print n + 0 }'
}

# Records an already-timed step: for a check verify.sh runs in the background.
gate_record() {  # <step name> <ms> <waited ms> <exit code>
  GATE_STEPS="${GATE_STEPS}${GATE_STEPS:+,}{\"step\":\"$1\",\"ms\":$2,\"waited_ms\":$3,\"exit\":$4}"
}

gate_step() {  # <step name> <command...>; returns the command's exit code
  gate_step_name=$1
  shift
  gate_lines=$(wc -l <"$KIT_HEAVY_WAIT_LOG" 2>/dev/null | tr -d ' ')
  gate_step_start=$(gate_now_ms)
  "$@"
  gate_rc=$?
  gate_ms=$(($(gate_now_ms) - gate_step_start))
  gate_waited=$(gate_waited_since "${gate_lines:-0}")
  gate_record "$gate_step_name" "$gate_ms" "$gate_waited" "$gate_rc"
  if [ "$gate_waited" -gt 0 ]; then
    printf '\033[2m⏱ %s took %s, %s of it waiting for the build slot\033[0m\n' "$gate_step_name" "$(gate_seconds "$gate_ms")" "$(gate_seconds "$gate_waited")"
  else
    printf '\033[2m⏱ %s took %s\033[0m\n' "$gate_step_name" "$(gate_seconds "$gate_ms")"
  fi
  return $gate_rc
}

gate_end() {  # <exit code>
  gate_total=$(($(gate_now_ms) - GATE_START))
  printf '\033[2m⏱ %s took %s in all\033[0m\n' "$GATE_NAME" "$(gate_seconds "$gate_total")"
  gate_log="$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)/gate-times.jsonl"
  printf '{"gate":"%s","at":%s,"ms":%s,"exit":%s,"folder":"%s","head":"%s","steps":[%s]}\n' \
    "$GATE_NAME" "$((GATE_START / 1000))" "$gate_total" "$1" "$(pwd)" "$(git rev-parse --short HEAD 2>/dev/null)" "$GATE_STEPS" \
    >>"$gate_log" 2>/dev/null
  rm -f "$KIT_HEAVY_WAIT_LOG"
}
