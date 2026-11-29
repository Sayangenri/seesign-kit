#!/usr/bin/env bash
# Copies the backend's TESTNET keys from ../.env into the linked Vercel project's
# Production environment, without printing them, plus the serverless settings.
# Run it yourself from web/, after `npx --yes vercel@latest login` and
# `npx --yes vercel@latest link --yes --project seesign-kit`.
set -euo pipefail
cd "$(dirname "$0")/.."
ENV_FILE=../.env
VERCEL="npx --yes vercel@latest"
[ -f .vercel/project.json ] || { echo "Link the project first: $VERCEL link --yes --project seesign-kit"; exit 1; }

put() { # name value: replace the variable in Production; the value goes through stdin only
  $VERCEL env rm "$1" production --yes >/dev/null 2>&1 || true
  printf '%s' "$2" | $VERCEL env add "$1" production >/dev/null
}

for name in RELAYER_PRIVATE_KEY RELAYER_PQC_RECOVERY_CODE DEMO_PRIVATE_KEY DEMO_PQC_RECOVERY_CODE BAIT_PRIVATE_KEY BAIT_PQC_RECOVERY_CODE; do
  value=$(grep -E "^${name}=" "$ENV_FILE" | head -1 | cut -d= -f2- | tr -d '\r')
  [ -n "$value" ] || { echo "$name is missing from .env"; exit 1; }
  put "$name" "$value"
  echo "set $name (value not shown)"
done

# Short receipt waits keep requests inside the function's time limit; a longer
# relayer window means fewer renewals on a server that sleeps between visits.
put RELAYER_RECEIPT_WAIT_MS 40000 && echo "set RELAYER_RECEIPT_WAIT_MS=40000"
put RELAYER_WINDOW_BLOCKS 2400 && echo "set RELAYER_WINDOW_BLOCKS=2400"
put RELAYER_WINDOW_TXS 40 && echo "set RELAYER_WINDOW_TXS=40"
echo "Done. Next: pnpm vercel-build && $VERCEL deploy --prebuilt --prod"
