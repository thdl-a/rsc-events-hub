#!/usr/bin/env bash
# Dev helper: add an Admin (full access, protected) to the LOCAL D1 database, or make an existing staff member one. Use --remote for production (see README once written).
# Usage: scripts/add-local-admin.sh <DISCORD_ID> [label]
set -euo pipefail
id="${1:?usage: $0 <DISCORD_ID> [label]}"
[[ "$id" =~ ^[0-9]{15,25}$ ]] || { echo "Invalid Discord ID" >&2; exit 1; }
npx wrangler d1 execute events --local --command "INSERT INTO admins (discord_id, label, role, protected) VALUES ('$id', '${2:-seed}', 'admin', 1) ON CONFLICT(discord_id) DO UPDATE SET role = 'admin', protected = 1, paused_at = NULL"
