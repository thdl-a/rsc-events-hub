#!/usr/bin/env bash
# Regression runner. Usage: tests/run.sh [unit|e2e|browser|gate|all]   (default: all except gate)
#
# Runs against a throwaway local database in .test-state/ (never your dev data) and a server on port 8788.
# First run copies the Contracts sheet ID and tier order from your local dev database
# (run `npm run db:migrate:local` and set them up once, as for `npm run dev`), or set
# CONTRACTS_SHEET_ID and TIER_ORDER_JSON (e.g. '["Legend","Premier"]') in the environment.
# Needs .dev.vars (SESSION_SECRET), network access to the Contracts sheet, and for browser tests:
# `npm install` (puppeteer-core) and Chrome (set CHROME_PATH if it isn't in the macOS default location).
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ST="$ROOT/.test-state"
PORT=8788
WHAT="${1:-all}"
cd "$ROOT"
scripts/backup-local.sh || { echo "Local backup failed; not running tests."; exit 1; }
d1() { npx wrangler d1 execute events --local --persist-to "$ST" --json --command "$1" 2>/dev/null; }

seed() {
  mkdir -p "$ST"
  npx wrangler d1 migrations apply events --local --persist-to "$ST" >/dev/null 2>&1 || { echo "migrations failed"; exit 1; }
  local sheet="${CONTRACTS_SHEET_ID:-}" tiers="${TIER_ORDER_JSON:-}"
  if [ -z "$sheet" ] || [ -z "$tiers" ]; then
    local row; row=$(npx wrangler d1 execute events --local --json --command "SELECT contracts_sheet_id AS s, tier_order AS t FROM settings WHERE id = 1" 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s).at(-1).results[0]||{};console.log(JSON.stringify(r))})')
    sheet="${sheet:-$(echo "$row" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).s||""))')}"
    tiers="${tiers:-$(echo "$row" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).t||"[]"))')}"
  fi
  [ -n "$sheet" ] || { echo "No Contracts sheet ID: set it in your local dev database or CONTRACTS_SHEET_ID."; exit 1; }
  [[ "$sheet" =~ ^[A-Za-z0-9_-]+$ ]] || { echo "Bad sheet ID"; exit 1; }
  d1 "UPDATE settings SET contracts_sheet_id = '$sheet', tier_order = '$(echo "$tiers" | sed "s/'/''/g")' WHERE id = 1" >/dev/null
  # The test Admin account (a made-up Discord ID).
  d1 "INSERT OR IGNORE INTO admins (discord_id, label, role, protected) VALUES ('998000000000000001', 'test admin', 'admin', 1); UPDATE admins SET role = 'admin', protected = 1 WHERE discord_id = '998000000000000001'" >/dev/null
}

reset() {
  d1 "DELETE FROM reports; DELETE FROM series; DELETE FROM lobbies; DELETE FROM team_members; DELETE FROM teams; DELETE FROM brackets; DELETE FROM signups; DELETE FROM team_leaves; DELETE FROM team_subs; DELETE FROM test_players; DELETE FROM tournament; DELETE FROM upcoming_events; UPDATE settings SET announce_role_id = NULL, announce_roles = '[]', announce_everyone_ok = 0; DELETE FROM links WHERE discord_id != '998000000000000001'; DELETE FROM admins WHERE discord_id != '998000000000000001'; UPDATE settings SET maintenance_on = 0, maintenance_message = NULL, discord_guild_id = NULL, discord_guild_pending = NULL, discord_guild_pending_by = NULL;" >/dev/null
}

PASS=0; FAILED=()
run() { # name cmd...
  local name=$1; shift
  reset
  local out; out=$("$@" 2>&1); local code=$?
  local p f; p=$(echo "$out" | grep -ac '^PASS'); f=$(echo "$out" | grep -ac '^FAIL')
  if [ $code -eq 0 ] && [ "$f" -eq 0 ]; then echo "ok   $name ($p checks)"; PASS=$((PASS+1)); else echo "FAIL $name (exit $code, $f failed)"; echo "$out" | grep -a '^FAIL' | head -5 | cut -c1-300; FAILED+=("$name"); fi
}

if [ "$WHAT" = unit ] || [ "$WHAT" = all ]; then
  mkdir -p "$ROOT/.test-state/unit"
  for f in tests/unit/*.test.ts; do
    n=$(basename "$f" .test.ts)
    npx esbuild "$f" --bundle --platform=node --format=cjs --log-level=error --outfile=".test-state/unit/$n.cjs" \
      && out=$(node ".test-state/unit/$n.cjs" 2>&1) ; code=$?
    f=$(echo "$out" | grep -ac 'FAIL')
    if [ $code -eq 0 ] && [ "$f" -eq 0 ]; then echo "ok   unit/$n"; PASS=$((PASS+1)); else echo "FAIL unit/$n"; echo "$out" | grep -a 'FAIL' | head -3; FAILED+=("unit/$n"); fi
  done
fi

if [ "$WHAT" = e2e ] || [ "$WHAT" = browser ] || [ "$WHAT" = all ]; then
  seed
  node -e 'fetch("http://localhost:'$PORT'/api/me").then(()=>process.exit(0),()=>process.exit(1))' 2>/dev/null && { echo "Port $PORT is busy: stop whatever is using it."; exit 1; }
  npx wrangler dev --port $PORT --persist-to "$ST" --var DISCORD_ANNOUNCE_WEBHOOK:http://localhost:8797/api/webhooks/123456789012345678/testtoken_abcdefghijklmnop > "$ST/server.log" 2>&1 &
  SERVER=$!
  trap 'kill $SERVER 2>/dev/null; pkill -P $SERVER 2>/dev/null; true' EXIT
  for i in $(seq 1 60); do node -e 'fetch("http://localhost:'$PORT'/api/me").then(()=>process.exit(0),()=>process.exit(1))' 2>/dev/null && break; sleep 1; done
  if [ "$WHAT" != browser ]; then
    for f in tests/e2e/*.e2e.mjs; do n=$(basename "$f" .e2e.mjs)
      [ "$n" = tracker ] && continue # runs last, right before tracker_ui, which reads the events it archives
      case $n in export) run "e2e/$n" node "$f" "$ROOT" "$ST" "$ST";; bo) run "e2e/$n" node "$f" "$ROOT";; *) run "e2e/$n" node "$f" "$ROOT" "$ST";; esac
    done
  fi
  if [ "$WHAT" != e2e ]; then
    mkdir -p "$ST/shots"
    for f in tests/browser/*.mjs; do n=$(basename "$f" .mjs)
      [ "$n" = tracker_ui ] && continue
      case $n in test_ui|sub_ui) run "browser/$n" node "$f" "$ROOT" "$ST" "$ST/shots/$n.png";; split_ui) run "browser/$n" node "$f" "$ROOT" "$ST" x "$ST/shots";; csp_ui) run "browser/$n" node "$f" "$ROOT";; sched_ui) run "browser/$n" node "$f" "$ROOT" "$ST";; *) run "browser/$n" node "$f" "$ROOT" "$ST" "$ST/shots";; esac
    done
  fi
  if [ "$WHAT" != browser ]; then run "e2e/tracker" node tests/e2e/tracker.e2e.mjs "$ROOT" "$ST"; fi
  if [ "$WHAT" != e2e ]; then
    if [ "$WHAT" = browser ]; then run "e2e/tracker (setup for tracker_ui)" node tests/e2e/tracker.e2e.mjs "$ROOT" "$ST"; fi
    reset # clears players/teams but keeps the archived events tracker_ui reads
    out=$(node tests/browser/tracker_ui.mjs "$ROOT" "$ST" "$ST/shots" 2>&1); code=$?; f=$(echo "$out" | grep -ac '^FAIL'); p=$(echo "$out" | grep -ac '^PASS')
    if [ $code -eq 0 ] && [ "$f" -eq 0 ]; then echo "ok   browser/tracker_ui ($p checks)"; PASS=$((PASS+1)); else echo "FAIL browser/tracker_ui"; echo "$out" | grep -a '^FAIL' | head -3; FAILED+=("browser/tracker_ui"); fi
  fi
  reset
fi

echo; echo "$PASS passed, ${#FAILED[@]} failed${FAILED:+: ${FAILED[*]}}"
[ ${#FAILED[@]} -eq 0 ]
