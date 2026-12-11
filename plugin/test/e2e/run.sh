#!/usr/bin/env bash
# Usage: run.sh <label> [MOCK_SCRIPT] [MOCK_FAIL_MODEL]   -- runs Pi + router against the mock server
set -u
E=$(cd "$(dirname "$0")" && pwd)
LABEL=$1; PORT=$((8800 + RANDOM % 100))
rm -f "$E/out-$LABEL".*
MOCK_PORT=$PORT MOCK_LOG="$E/out-$LABEL.requests.jsonl" MOCK_SCRIPT=${2:-} MOCK_FAIL_MODEL=${3:-} node "$E/mock-server.mjs" & SRV=$!
sleep 1
W=$(mktemp -d); for f in app app2 app3 app4 app5; do echo a > "$W/$f.py"; done
( cd "$W" && NO_PROXY=127.0.0.1 no_proxy=127.0.0.1 MOCK_PORT=$PORT ROUTER_POLICY="$E/policy.mock.yaml" ROUTER_LOG="$E/out-$LABEL.decisions.jsonl" \
  ROUTER_OFF=${ROUTER_OFF:-} ROUTER_ENGINE=${ROUTER_ENGINE:-} ROUTER_TAKEOVER=${ROUTER_TAKEOVER:-} ROUTER_SUBTASK_ARGS="-e $E/mock-provider.ts" timeout 200 pi -e "$E/mock-provider.ts" -e "${ROUTER_EXT:-$E/../../router.ts}" --model ${PI_MODEL:-router/auto} -p "Fix the failing test in app.py" ; echo "pi exit $?" ) > "$E/out-$LABEL.pi.txt" 2>&1 < /dev/null
kill $SRV 2>/dev/null
