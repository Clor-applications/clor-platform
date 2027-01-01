#!/usr/bin/env bash
# Reuse generated clients ONLY for this unchanged-schema release pair.
set -euo pipefail
cd "$(dirname "$0")/../.."
root=$PWD
base=713592aadb580b49f16af01194d15316afe7f2e6
node -e 'const url = new URL(process.env.PGADMIN_URL || "about:blank")
if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.pathname !== "/postgres") {
  console.error("Set PGADMIN_URL to a local test PostgreSQL /postgres database."); process.exit(1)
}'
unset TEST_DATABASE_URL TEST_PLATFORM_DATABASE_URL TEST_PAYROLL_DATABASE_URL TEST_PEOPLE_DATABASE_URL
git diff --quiet "$base" HEAD -- server/prisma server/package*.json package*.json 'packages/**/package*.json' || {
  echo "Schema or dependencies changed. Recheck compatibility first." >&2
  exit 1
}
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
for dir in baseline candidate; do
  ref=$base
  if [[ $dir == candidate ]]; then ref=HEAD; fi
  mkdir "$scratch/$dir"
  # Use each revision's shared code, including the baseline during rollback.
  git archive "$ref" packages server/src server/package.json server/tsconfig.json server/vitest.config.ts server/prisma | tar -xf - -C "$scratch/$dir"
  for path in node_modules server/node_modules server/src/generated; do
    ln -s "$root/$path" "$scratch/$dir/$path"
  done
done
# Optionally exercise the real standalone client libraries. Keep their code
# in the temporary tree and use the same two commits throughout the drill.
if [[ -n ${BOOKS_CHECKOUT:-} ]]; then
  books=$(cd "$BOOKS_CHECKOUT" && pwd)
  echo "Testing Books $(git -C "$books" rev-parse HEAD) against d51a7ea"
  mkdir "$scratch/new-ui" "$scratch/old-ui"
  git -C "$books" archive d51a7ea src/api/{posCheckout,http}.js | tar -xf - -C "$scratch/old-ui"
  git -C "$books" archive HEAD src/api/{posCheckout,http,gstSnapshot}.js src/utils/{gstr1Excel,gstrExport}.js \
    src/platform/shared/utils/{gstStates,gstrExport}.js src/components/ui/notify.js | tar -xf - -C "$scratch/new-ui"
  for dir in old-ui new-ui; do
    echo "export * from './src/api/posCheckout.js';" > "$scratch/$dir/index.js"
    if [[ $dir == new-ui ]]; then
      cat >> "$scratch/$dir/index.js" <<'JS'
export { apiFetch } from './src/api/http.js';
export * from './src/api/gstSnapshot.js';
export { buildGstr1Json, buildGstr3bJson } from './src/utils/gstrExport.js';
export { buildGstr1ExcelModel } from './src/utils/gstr1Excel.js';
JS
    fi
    server/node_modules/.bin/esbuild "$scratch/$dir/index.js" --bundle --format=esm --external:write-excel-file/browser \
      --define:import.meta.env.VITE_API_BASE='"/api"' --outfile="$scratch/$dir.mjs"
  done
fi
cd "$scratch/candidate/server"
cp "$root/scripts/qa/books-rollback.ts.fixture" src/__tests__/releaseDrill.test.ts
node_modules/.bin/vitest run src/__tests__/releaseDrill.test.ts
