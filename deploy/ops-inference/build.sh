#!/bin/bash
# Bundle the standalone worker with the server's pinned development tools.
set -euo pipefail
cd "$(dirname "$0")/../../server"
exec ./node_modules/.bin/esbuild src/scripts/serveOpsInference.ts --bundle --platform=node --target=node22 --format=esm --outfile=dist/ops-inference.mjs
