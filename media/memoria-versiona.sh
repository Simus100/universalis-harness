#!/usr/bin/env bash
# Versiona la memoria a lungo termine in un repository git SEPARATO dal repository dell'harness.
#
# Cosa si versiona: gli EPISODI (`media/memoria/episodi/`), cioè la parte che l'agente scrive e
# che nessun processo può rigenerare. Indice BM25, grafo, wiki e atlante sono DERIVATI: si
# ricostruiscono con `memoria-build.mjs`, e versionarli (21 MB per l'indice, riscritto a ogni
# ricostruzione) empirebbe la storia senza aggiungere informazione.
#
# Perché un git-dir fuori dal work tree: `media/memoria/` vive dentro il repository
# dell'harness, che è PUBBLICO. Un `.git` annidato lì dentro verrebbe visto come file estraneo;
# tenendolo in `backups/memoria.git` (ignorato) le due storie restano separate.
#
# Uso:
#   bash media/memoria-versiona.sh          # snapshot (se c'è qualcosa di nuovo)
#   MEMORIA_GITDIR=... bash media/...       # repo in un'altra posizione
# Ripristino di un episodio:
#   git --git-dir=backups/memoria.git --work-tree=media/memoria checkout HEAD~1 -- episodi/<file>
# Storia:
#   git --git-dir=backups/memoria.git --work-tree=media/memoria log --oneline
set -euo pipefail

ROOT="${PI_HARNESS_ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
WORK="$ROOT/media/memoria"
GITDIR="${MEMORIA_GITDIR:-$ROOT/backups/memoria.git}"

[ -d "$WORK/episodi" ] || { echo "memoria: episodi assenti in $WORK" >&2; exit 1; }

g() { git --git-dir="$GITDIR" --work-tree="$WORK" -c user.name="harness" -c user.email="harness@localhost" "$@"; }

if [ ! -d "$GITDIR" ]; then
  mkdir -p "$GITDIR"
  git --git-dir="$GITDIR" --work-tree="$WORK" init -q
  # gli unici file che contano sono gli episodi: gli altri non entrano in storia
  printf 'indice.json\ngrafo.json\natlante.html\nwiki/\n*.tmp*\n' > "$GITDIR/info/exclude"
fi

g add -A -- episodi
if g diff --cached --quiet -- episodi; then
  echo "memoria: nessuna modifica"
  exit 0
fi

N=$(g diff --cached --name-only -- episodi | wc -l | tr -d ' ')
g commit -q -m "memoria: ${N} file ($(date +%F\ %H:%M))"
g gc --auto --quiet 2>/dev/null || true
echo "memoria: commit $(g rev-parse --short HEAD) — ${N} file"
