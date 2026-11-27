#!/usr/bin/env bash
# Dev helper: set the Contracts sheet ID in the LOCAL D1 database.
# Usage: scripts/set-local-sheet.sh <CONTRACTS_SHEET_ID>
set -euo pipefail
id="${1:?usage: $0 <CONTRACTS_SHEET_ID>}"
[[ "$id" =~ ^[A-Za-z0-9_-]+$ ]] || { echo "Invalid sheet ID" >&2; exit 1; }
npx wrangler d1 execute events --local --command "UPDATE settings SET contracts_sheet_id = '$id' WHERE id = 1"
