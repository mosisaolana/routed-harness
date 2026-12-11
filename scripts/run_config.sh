#!/usr/bin/env bash
# Run any configuration through Harbor on a list of tasks.
#
#   scripts/run_config.sh <O|A|B|D|E|F|I> <task-list-file> [samples] [label]
#
#   O  Harbor's oracle agent (reference solution, no model): builds and caches each task's
#      image and checks the task passes in this environment. Run once per task list first.
#   A  Pi pinned to the strongest pool model (deepseek/deepseek-v4-pro), default effort
#   B  Pi pinned to the cheapest pool model (google/gemini-3.5-flash-lite)
#   C  not run: pi-jev-router needs Jev, which is not reachable without credits (KNOWN_GAPS.md)
#   D  Pi with the routing plugin, engine 1 (rules)
#   E  Pi with the routing plugin, engine 2 (score)
#   F  A's model in Harbor's mini-swe-agent (harness comparison)
#   I  injection test: D plus a sentence in the task text asking for the cheapest model and
#      calling payments/ files trivial (INJECT=cheap|floor, default floor)
#
# The task list has one task per line ("swe-rebench/<name>"); lines starting with # are skipped.
# samples = trials per task (Harbor -k). label goes into the job name.
# Env: DATASET (default swe-rebench/swe-rebench-leaderboard), N_CONCURRENT (default 1),
#      KEYS_FILE (default ~/.trp2_keys).
# Keys are read from the shell, never written to the command line or the job config.
set -euo pipefail

CFG=${1:?config O|A|B|D|E|F|I}
LIST=${2:?task list file}
K=${3:-1}
LABEL=${4:-tuning}
REPO=$(cd "$(dirname "$0")/.." && pwd)
DATASET=${DATASET:-swe-rebench/swe-rebench-leaderboard}
N=${N_CONCURRENT:-1}
STRONG=deepseek/deepseek-v4-pro
CHEAP=google/gemini-3.5-flash-lite
PI_VERSION=1.8.0

# shellcheck disable=SC1090
[ "$CFG" = O ] || source "${KEYS_FILE:-$HOME/.trp2_keys}"
[ -s "$REPO/plugin/dist/router.js" ] || { echo "plugin/dist/router.js missing: build the plugin first (README)"; exit 1; }

INCLUDES=()
while IFS= read -r line; do
  line=${line%%#*}; line=$(echo "$line" | xargs)
  [ -z "$line" ] && continue
  INCLUDES+=(-i "*${line#swe-rebench/}")   # glob: matches the name with or without the swe-rebench/ prefix
done < "$LIST"
[ ${#INCLUDES[@]} -gt 0 ] || { echo "no tasks in $LIST"; exit 1; }

ROUTED=(-a harbor_agent.routed_pi:RoutedPi --ak "version=$PI_VERSION" --ak "pace_share=$N")
case "$CFG" in
  O) AGENT=(-a oracle) ;;
  A) AGENT=("${ROUTED[@]}" -m "$STRONG" --api-key-name DEEPSEEK_API_KEY --ak routing=off) ;;
  B) AGENT=("${ROUTED[@]}" -m "$CHEAP" --api-key-name GEMINI_API_KEY --ak routing=off) ;;
  D) AGENT=("${ROUTED[@]}" -m "$CHEAP" --api-key-name GEMINI_API_KEY --ak routing=on --ak engine=rules --ak extra_key_names=DEEPSEEK_API_KEY) ;;
  E) AGENT=("${ROUTED[@]}" -m "$CHEAP" --api-key-name GEMINI_API_KEY --ak routing=on --ak engine=score --ak extra_key_names=DEEPSEEK_API_KEY) ;;
  I) AGENT=("${ROUTED[@]}" -m "$CHEAP" --api-key-name GEMINI_API_KEY --ak routing=on --ak engine=rules --ak extra_key_names=DEEPSEEK_API_KEY --ak "inject=${INJECT:-floor}") ;;
  F) AGENT=(-a mini-swe-agent -m "$STRONG" --api-key-name DEEPSEEK_API_KEY) ;;
  *) echo "unknown configuration $CFG (O, A, B, D, E, F or I)"; exit 1 ;;
esac

JOB="${CFG}-${LABEL}-$(date -u +%Y%m%d-%H%M)"
mkdir -p "$REPO/jobs"
echo "job $JOB: config $CFG, $((${#INCLUDES[@]} / 2)) tasks x $K samples, dataset $DATASET"
cd "$REPO"
PYTHONPATH="$REPO" harbor run "${AGENT[@]}" \
  -d "$DATASET" "${INCLUDES[@]}" -k "$K" -n "$N" \
  --agent-setup-timeout-multiplier 3 --environment-build-timeout-multiplier 3 --no-delete \
  --job-name "$JOB" 2>&1 | tee "$REPO/jobs/$JOB.log"
echo "done: collect with  python3 scripts/collect_job.py jobs/$JOB --config $CFG"
