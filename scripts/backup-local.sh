#!/usr/bin/env bash
# Snapshot the LOCAL development databases (.wrangler/state) into backups/local/<timestamp>/.
# Runs automatically before `npm run dev`, local migrations and tests. Never deletes anything;
# old snapshots stay until you remove them yourself. Restore: stop `npm run dev`, then copy a snapshot
# file back over the file of the same name in .wrangler/state/v3/d1/miniflare-D1DatabaseObject/.
set -euo pipefail
cd "$(dirname "$0")/.."
src=".wrangler/state/v3/d1/miniflare-D1DatabaseObject"
[ -d "$src" ] || { echo "backup-local: no local database yet, nothing to back up"; exit 0; }
dest="backups/local/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$dest"
n=0
for f in "$src"/*.sqlite; do
  [ -e "$f" ] || continue
  name=$(basename "$f")
  [ "$name" = metadata.sqlite ] && continue
  tables=$(sqlite3 "$f" "SELECT COUNT(*) FROM sqlite_master WHERE type='table'" 2>/dev/null || echo 0)
  [ "$tables" -gt 0 ] || continue                      # skip empty files
  sqlite3 "$f" ".backup '$dest/$name'"                 # consistent copy, includes the WAL
  [ "$(sqlite3 "$dest/$name" 'PRAGMA integrity_check')" = ok ] || { echo "backup-local: copy of $name failed its check"; exit 1; }
  n=$((n+1))
done
if [ $n -eq 0 ]; then rmdir "$dest"; echo "backup-local: no data to back up"; else chmod -R go-rwx backups; echo "backup-local: $n database(s) saved to $dest"; fi
