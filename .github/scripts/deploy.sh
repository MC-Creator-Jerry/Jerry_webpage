#!/usr/bin/env bash
set -euo pipefail

BRANCH="${DEPLOY_BRANCH:-production}"
PROJECT="mc-creator-jerry-webpage"
OUT="_deploy"

rm -rf "$OUT"
mkdir -p "$OUT"
git archive HEAD | tar -x -C "$OUT"
rm -rf "$OUT/.github"

# Optional: restore compiled Pages Functions from the current production deployment.
if [ -f ".github/scripts/restore_worker.mjs" ]; then
  node .github/scripts/restore_worker.mjs "$OUT"
fi

echo "DEPLOY_FILES=$(find "$OUT" -type f | wc -l)"
echo "DEPLOY_BRANCH=$BRANCH"

npx --yes wrangler@4.170.0 pages deploy "$OUT" --project-name "$PROJECT" --branch "$BRANCH"

echo "DEPLOY_DONE branch=$BRANCH project=$PROJECT"
