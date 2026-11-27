#!/usr/bin/env bash
# Export the production D1 database to a dated SQL file (all tables and data) for safekeeping.
# Usage: scripts/backup.sh [output-dir]   (default: ./backups, which is gitignored)
# The file contains player data (RSC IDs, names, Discord IDs): keep it private, never commit or share it.
# Needs you to be logged in to Cloudflare (npx wrangler login).
set -euo pipefail
dir="${1:-backups}"
mkdir -p "$dir"
out="$dir/events-$(date +%Y%m%d-%H%M%S).sql"
npx wrangler d1 export events --remote --output "$out"
chmod 600 "$out"
echo "Saved $out"
echo "To restore into a fresh database: npx wrangler d1 execute <db-name> --remote --file $out"
