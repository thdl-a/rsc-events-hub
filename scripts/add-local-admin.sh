#!/usr/bin/env bash
# Dev helper: add an admin to the LOCAL D1 database. Use --remote for production (see README once written).
# Usage: scripts/add-local-admin.sh <DISCORD_ID> [label]
set -euo pipefail
id="${1:?usage: $0 <DISCORD_ID> [label]}"
[[ "$id" =~ ^[0-9]{15,25}$ ]] || { echo "Invalid Discord ID" >&2; exit 1; }
npx wrangler d1 execute events --local --command "INSERT OR IGNORE INTO admins (discord_id, label) VALUES ('$id', 'seed')"
