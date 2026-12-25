#!/usr/bin/env bash
# Verifica, DOPO un riavvio della dashboard, che il foglio di stile esterno (dashboard.css) sia
# servito davvero e che la pagina lo chieda. Nasce il 25/12/2026 con l'estrazione del CSS da
# dashboard.html: la rotta nuova vive in dashboard.mjs, quindi si può provare solo su un processo
# riavviato, e chi chiede il riavvio (l'agente) muore prima di poter verificare.
#
# Non riavvia e non modifica nulla: misura e scrive l'esito. Se serve tornare indietro:
#   cd /root/pi-harness && git revert --no-edit <commit> && bash scripts/restart-dashboard.sh
#
# Uso:
#   scripts/verifica-css-dopo-riavvio.sh                  # verifica subito (servizio già su)
#   systemd-run --collect --quiet --unit=verifica-css --on-active=100s \
#     /root/pi-harness/scripts/verifica-css-dopo-riavvio.sh   # programmata dopo un riavvio
#
# Esito: a schermo e in media/verifica-css-<data>.md. Exit 0 se tutto è a posto.
set -uo pipefail

RADICE="${PI_HARNESS_ROOT:-/root/pi-harness}"
PORTA=8420
if [ -f "$RADICE/.env" ]; then
  # solo le due variabili che servono: il resto del .env non si carica
  DASH_USER="$(grep -E '^DASH_USER=' "$RADICE/.env" | head -1 | cut -d= -f2-)"
  DASH_PASSWORD="$(grep -E '^DASH_PASSWORD=' "$RADICE/.env" | head -1 | cut -d= -f2-)"
fi
BASE="http://127.0.0.1:${PORTA}"
LOG="$RADICE/media/verifica-css-$(date '+%Y%m%d-%H%M').md"
PASS=0
FAIL=0
RIGHE=()

riga() { RIGHE+=("$*"); echo "$*"; }
ok() { PASS=$((PASS + 1)); riga "  ✔ $1"; }
ko() { FAIL=$((FAIL + 1)); riga "  ✘ $1"; }

riga "# Verifica foglio di stile dopo il riavvio — $(date '+%d/%m/%Y alle %H:%M:%S')"
riga ""

# 1) il servizio risponde? (pagina pubblica di accesso: fino a 120 s dopo il riavvio)
pronto=0
for i in $(seq 1 60); do
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$BASE/login" 2>/dev/null || true)"
  if [ "$code" = "200" ]; then pronto=1; break; fi
  sleep 2
done
if [ "$pronto" = "1" ]; then ok "la dashboard risponde su :$PORTA"; else ko "la dashboard NON risponde su :$PORTA dopo 120 s"; fi

if [ -z "${DASH_USER:-}" ] || [ -z "${DASH_PASSWORD:-}" ]; then
  ko "credenziali non trovate in $RADICE/.env: DASH_USER / DASH_PASSWORD (senza, non posso verificare le rotte autenticate)"
else
  # 2) la pagina chiede il foglio di stile
  home="$(mktemp)"
  code_home="$(curl -s -o "$home" -w '%{http_code}' --max-time 10 -u "$DASH_USER:$DASH_PASSWORD" "$BASE/" 2>/dev/null || true)"
  if [ "$code_home" = "200" ]; then
    ok "GET / risponde 200"
    if grep -q 'rel="stylesheet" href="/dashboard.css"' "$home"; then
      ok "la pagina chiede /dashboard.css"
    else
      ko "la pagina NON chiede /dashboard.css (manca il <link>)"
    fi
    if grep -qE '<style[ >]' "$home"; then
      ko "la pagina contiene ancora un blocco <style> inline"
    else
      ok "la pagina non ha più blocchi <style> inline"
    fi
  else
    ko "GET / ha risposto $code_home invece di 200"
  fi
  rm -f "$home"

  # 3) il foglio di stile è servito, con il tipo giusto e i byte del file su disco
  css="$(mktemp)"
  testa="$(mktemp)"
  code_css="$(curl -s -D "$testa" -o "$css" -w '%{http_code}' --max-time 10 -u "$DASH_USER:$DASH_PASSWORD" "$BASE/dashboard.css" 2>/dev/null || true)"
  if [ "$code_css" = "200" ]; then
    ok "GET /dashboard.css risponde 200"
    if grep -qi '^content-type: *text/css' "$testa"; then
      ok "Content-Type text/css"
    else
      ko "Content-Type sbagliato: $(grep -i '^content-type' "$testa" | tr -d '\r')"
    fi
    if grep -qi '^cache-control: *no-store' "$testa"; then
      ok "Cache-Control: no-store (una modifica al CSS non resta in cache)"
    else
      ko "Cache-Control: $(grep -i '^cache-control' "$testa" | tr -d '\r') (atteso no-store)"
    fi
    if grep -qi '^x-content-type-options: *nosniff' "$testa"; then
      ok "X-Content-Type-Options: nosniff"
    else
      ko "manca X-Content-Type-Options: nosniff"
    fi
    a="$(sha256sum "$RADICE/dashboard.css" | cut -d' ' -f1)"
    b="$(sha256sum "$css" | cut -d' ' -f1)"
    if [ "$a" = "$b" ]; then
      ok "i byte serviti sono quelli di dashboard.css ($(wc -c < "$RADICE/dashboard.css") byte)"
    else
      ko "il CSS servito NON è quello su disco (sha256 $b invece di $a): processo vecchio o file diverso"
    fi
  else
    ko "GET /dashboard.css ha risposto $code_css invece di 200 (rotta assente? processo non riavviato?)"
  fi
  rm -f "$css" "$testa"

  # 4) senza credenziali il foglio NON si scarica (sta dentro il controllo di autenticazione)
  code_nudo="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$BASE/dashboard.css" 2>/dev/null || true)"
  if [ "$code_nudo" = "401" ] || [ "$code_nudo" = "302" ] || [ "$code_nudo" = "303" ]; then
    ok "senza credenziali /dashboard.css non si scarica ($code_nudo)"
  else
    ko "senza credenziali /dashboard.css ha risposto $code_nudo (atteso 401/302)"
  fi

  # 5) il resto della dashboard è vivo (modello, stato)
  salute="$(curl -s --max-time 10 -u "$DASH_USER:$DASH_PASSWORD" "$BASE/api/health" 2>/dev/null || true)"
  if echo "$salute" | grep -q '"ok":true'; then
    ok "/api/health dice ok"
  else
    ko "/api/health non dice ok: $(echo "$salute" | head -c 120)"
  fi
fi

riga ""
riga "esito: $PASS ok, $FAIL problemi"
riga ""
if [ "$FAIL" -gt 0 ]; then
  riga "PER TORNARE INDIETRO: cd $RADICE && git revert --no-edit HEAD && bash scripts/restart-dashboard.sh"
fi

printf '%s\n' "${RIGHE[@]}" > "$LOG" 2>/dev/null || true
echo "esito scritto in $LOG"
[ "$FAIL" -eq 0 ]
