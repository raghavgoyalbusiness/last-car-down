#!/bin/bash
# Build, then put only the built game (dist/ plus vercel.json, about 77 MB) on Vercel as a static site, in production.
# It deploys from .deploy/last-car-down so the Vercel project is named last-car-down and stays linked (.vercel/ lives there).
set -euo pipefail
cd "$(dirname "$0")/.."
npm run build
mkdir -p .deploy/last-car-down
rsync -a --delete --exclude .vercel dist/ .deploy/last-car-down/
cp vercel.json .deploy/last-car-down/
npx -y vercel@latest deploy --prod --yes --cwd .deploy/last-car-down
