#!/usr/bin/env bash
# One-command install: checks the tools, installs the plugin's build dependencies,
# builds plugin/dist/router.js and runs the unit tests.
#
#   scripts/install.sh
#
# Needs: Node 22+, Pi 1.8.0 (npm i -g @earendil-works/pi-coding-agent@1.8.0),
# and for evaluation runs Harbor 0.28.0 and Docker.
set -euo pipefail
REPO=$(cd "$(dirname "$0")/.." && pwd)

need() { command -v "$1" >/dev/null 2>&1 || { echo "missing: $1 ($2)"; exit 1; }; }
need node "Node 22 or newer"
need npm  "comes with Node"
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
[ "$NODE_MAJOR" -ge 22 ] || { echo "Node $NODE_MAJOR found; Node 22 or newer is needed"; exit 1; }

if command -v pi >/dev/null 2>&1; then
  echo "pi: $(pi --version 2>/dev/null | head -1)"
else
  echo "note: pi not found. Install it with: npm i -g @earendil-works/pi-coding-agent@1.8.0"
fi
command -v harbor >/dev/null 2>&1 && echo "harbor: $(harbor --version 2>/dev/null | head -1)" \
  || echo "note: harbor not found (only needed for evaluation runs)"
command -v docker >/dev/null 2>&1 || echo "note: docker not found (only needed for evaluation runs)"

cd "$REPO/plugin"
npm ci --no-audit --no-fund
npm run build
npm test
echo
echo "installed: $REPO/plugin/dist/router.js"
echo "use it:    pi -e $REPO/plugin/dist/router.js --model router/auto"
