#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ "${F0_NEW_DB_CONFIRMED:-}" != "YES" ]]; then
  echo "STOP: F0_NEW_DB_CONFIRMED=YES is required. Use a NEW EMPTY development DB, never production." >&2
  exit 2
fi
if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "STOP: export DATABASE_URL for a dedicated, empty development/test PostgreSQL database." >&2
  exit 2
fi
case "$DATABASE_URL" in
  *"127.0.0.1"*|*"localhost"*) ;;
  *) echo "STOP: database must be local for F0 verification." >&2; exit 2;;
esac

echo "Node: $(node --version)"
echo "npm:  $(npm --version)"
npm install --no-audit --no-fund
npm exec --workspace @nobet/api -- prisma generate
npm exec --workspace @nobet/api -- prisma validate
npm exec --workspace @nobet/api -- prisma migrate deploy
npm exec --workspace @nobet/api -- prisma migrate status
npm run check:boundaries
npm run typecheck
npm run build
npm run test:unit
npm run test:integration --workspace @nobet/api
echo "F0 local tests passed. Check GitHub Actions and migration parity separately before merge."
