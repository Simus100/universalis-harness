#!/usr/bin/env bash
#
# Torna alla dashboard di PRIMA del restyling grafico del 19/12/2026.
#
# Non cancella nulla: rimette i file originali (copia esatta in backups/per-funzione/restyling-pre-20261219-003937)
# dopo averne verificato le impronte sha256. Il tag git restyling-pre-20261219-003937 è
# il secondo punto di ripristino, se le copie sparissero.
#
# Uso:
#   bash scripts/torna-pre-restyling-20261219.sh            # ripristina e dice come riavviare
#   bash scripts/torna-pre-restyling-20261219.sh --prova    # controlla soltanto la copia
set -euo pipefail
cd "$(dirname "$0")/.."
COPIA="backups/per-funzione/restyling-pre-20261219-003937"
if [ ! -d "$COPIA" ]; then
  echo "manca la copia $COPIA" >&2
  exit 1
fi
echo "== verifica della copia =="
( cd "$COPIA" && sha256sum -c IMPRONTE.sha256 )
if [ "${1:-}" = "--prova" ]; then
  echo "copia integra: nessuna modifica fatta"
  exit 0
fi
for f in dashboard.html dashboard.mjs manifest.webmanifest sw.js; do
  [ -f "$COPIA/$f" ] && cp -p "$COPIA/$f" "$f"
done
echo "== ripristinato =="
echo "per riavviare: bash scripts/restart-dashboard.sh"
