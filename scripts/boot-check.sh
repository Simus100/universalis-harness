#!/usr/bin/env bash
# Verifica, DOPO il riavvio della macchina, che TUTTI i servizi dell'harness siano ripartiti.
#
# Perché esiste: dopo un riavvio (per esempio deciso dal provider) l'agente non è sveglio nell'istante
# del boot e i servizi possono restare giù senza che nessuno se ne accorga fino al primo uso. Questa
# unità parte da sola al boot (pi-boot-check.service), aspetta che le porte si aprano e scrive un
# esito leggibile in media/boot-check-<data>.md, oltre che nel journal.
#
# Non riavvia e non modifica niente: misura e riferisce. Se un servizio risulta giù, il comando di
# ripristino è sempre `systemctl start <unità>` (per openclaw-gateway, l'unità utente di admin:
# `su - admin -c 'systemctl --user start openclaw-gateway.service'`).
#
# Uso:
#   scripts/boot-check.sh            # attende fino a 120 s che i servizi compaiano
#   scripts/boot-check.sh 240        # attesa maggiore (secondi)
# Esito: media/boot-check-<data>.md · exit 0 se tutto è a posto, 1 se qualcosa no.
set -uo pipefail

RADICE="${PI_HARNESS_ROOT:-/root/pi-harness}"
ATTESA="${1:-120}"          # tetto complessivo di attesa dall'avvio del controllo
cd "$RADICE" || exit 1
ESITO="media/boot-check-$(date '+%Y%m%d-%H%M').md"

PASS=0
FAIL=0
nota() { printf '%s\n' "$*" >>"$ESITO"; }
ok()   { PASS=$((PASS + 1)); nota "  ✔ $1"; echo "ok  $1"; }
ko()   { FAIL=$((FAIL + 1)); nota "  ✘ $1"; echo "KO  $1"; }

nota "# Controllo dei servizi dopo il riavvio — $(date '+%d/%m/%Y alle %H:%M:%S')"
nota ""
nota "Macchina su da $(uptime -p 2>/dev/null || echo '?') · avvio: $(uptime -s 2>/dev/null || echo '?')"
nota ""

# Nome dell'unità systemd | porta TCP | cosa è
SERVIZI=(
  "pi-dashboard.service|8420|dashboard principale"
  "pi-tester01.service|8421|istanza tester 01"
  "pi-tester07.service|8422|istanza tester 07"
  "pi-tester08.service|8423|istanza tester 08"
  "timestral.service|8018|Timestral, previsioni su serie temporali"
  "cliproxyapi.service|8317|CLIProxyAPI, gateway multi-provider"
  "cpa-usage-keeper.service|8318|CPA Usage Keeper, consumi del gateway"
  "jupyter.service|8899|JupyterLab (dietro Caddy)"
  "caddy.service|443|Caddy, ingresso HTTPS/HTTP"
  "docker.service|5678|Docker (n8n e SearXNG, contenitori unless-stopped)"
)
TIMER=(memoria-versiona.timer nexus-post.timer pi-backup.timer)

porta_aperta() { ss -lnt "( sport = :$1 )" 2>/dev/null | grep -q LISTEN; }

# attesa: le porte si aprono piano piano dopo il boot (i servizi hanno Restart=always e timer di avvio)
scadenza=$((SECONDS + ATTESA))
while :; do
  mancanti=0
  for riga in "${SERVIZI[@]}"; do
    IFS='|' read -r _ porta _ _ <<<"$riga"
    porta_aperta "$porta" || mancanti=$((mancanti + 1))
  done
  [ "$mancanti" -eq 0 ] && break
  [ "$SECONDS" -ge "$scadenza" ] && break
  sleep 3
done

nota "## Servizi e porte (attesa fino a ${ATTESA} s)"
for riga in "${SERVIZI[@]}"; do
  IFS='|' read -r unita porta desc <<<"$riga"
  stato="$(systemctl is-active "$unita" 2>/dev/null | head -1)"
  abilitato="$(systemctl is-enabled "$unita" 2>/dev/null | head -1)"
  if [ "$stato" = "active" ] && porta_aperta "$porta"; then
    ok "$unita — attivo e in ascolto su :$porta ($desc) · enabled=$abilitato"
  else
    ko "$unita — stato=$stato, porta :$porta $(porta_aperta "$porta" && echo aperta || echo CHIUSA) ($desc) · enabled=$abilitato · ripristino: systemctl start $unita"
  fi
done

nota ""
nota "## Persistenza al boot"
for riga in "${SERVIZI[@]}"; do
  IFS='|' read -r unita _ _ _ <<<"$riga"
  abilitato="$(systemctl is-enabled "$unita" 2>/dev/null | head -1)"
  case "$abilitato" in
    enabled|static) ok "$unita: $abilitato" ;;
    *) ko "$unita: $abilitato — NON riparte da solo: systemctl enable $unita" ;;
  esac
done
for t in "${TIMER[@]}"; do
  abilitato="$(systemctl is-enabled "$t" 2>/dev/null | head -1)"
  prossimo="$(systemctl list-timers "$t" --no-pager --no-legend 2>/dev/null | awk '{print $1, $2, $3}')"
  if [ "$abilitato" = "enabled" ]; then
    ok "$t: enabled · prossima esecuzione: ${prossimo:-?}"
  else
    ko "$t: $abilitato — non riparte da solo: systemctl enable --now $t"
  fi
done

# Servizio dell'utente admin (gateway del provider): parte al boot solo con linger attivo
LINGER="$(loginctl show-user admin -p Linger --value 2>/dev/null || echo '?')"
if [ "$LINGER" = "yes" ]; then ok "admin: linger=yes (il bus utente parte anche senza login)"; else ko "admin: linger=$LINGER — senza linger il servizio utente non parte al boot: loginctl enable-linger admin"; fi
if pgrep -f 'openclaw.*gateway' >/dev/null 2>&1 && porta_aperta 18789; then
  ok "openclaw-gateway (utente admin) in ascolto su :18789"
else
  ko "openclaw-gateway (utente admin) NON in ascolto su :18789 — ripristino: su - admin -c 'systemctl --user start openclaw-gateway.service'"
fi

nota ""
nota "## Contenitori Docker"
if command -v docker >/dev/null 2>&1; then
  in_piedi=0
  senza_policy=()
  fermi_policy=()
  fermi_one_shot=()
  while read -r id; do
    [ -z "$id" ] && continue
    nome="$(docker inspect -f '{{.Name}}' "$id" 2>/dev/null | sed 's#^/##')"
    pol="$(docker inspect -f '{{.HostConfig.RestartPolicy.Name}}' "$id" 2>/dev/null)"
    st="$(docker inspect -f '{{.State.Status}}' "$id" 2>/dev/null)"
    if [ "$st" = "running" ]; then
      in_piedi=$((in_piedi + 1))
      case "$pol" in
        unless-stopped|always) ;;
        *) senza_policy+=("$nome") ;;
      esac
    else
      case "$pol" in
        unless-stopped|always) fermi_policy+=("$nome") ;;
        *) fermi_one_shot+=("$nome") ;;
      esac
    fi
  done < <(docker ps -aq 2>/dev/null)
  if [ ${#senza_policy[@]} -eq 0 ]; then
    ok "$in_piedi contenitori in piedi, tutti con politica di riavvio (unless-stopped/always)"
  else
    ko "contenitori in piedi SENZA politica di riavvio: ${senza_policy[*]} — docker update --restart=unless-stopped <nome>"
  fi
  if [ ${#fermi_policy[@]} -eq 0 ]; then
    ok "nessun contenitore con politica di riavvio è fermo"
  else
    nota "  ! con politica di riavvio ma fermi (se fermati a mano è normale): ${fermi_policy[*]} — per riavviarli: docker start <nome>"
  fi
  [ ${#fermi_one_shot[@]} -gt 0 ] && nota "  (contenitori a vita breve, fermi per costruzione: ${fermi_one_shot[*]})"
else
  ko "docker non installato o non raggiungibile (docker.service è fra i servizi attesi)"
fi

nota ""
nota "## Unità in stato failed"
FALLITE="$(systemctl --failed --no-pager --no-legend 2>/dev/null | awk '$2=="loaded" && $3=="failed" {print $1}')"
if [ -z "$FALLITE" ]; then ok "nessuna unità in failed"; else
  for u in $FALLITE; do ko "unità failed: $u (journalctl -u $u -n 60)"; done
fi
# systemd-networkd-wait-online è atteso in errore su questa macchina: la rete arriva dopo il boot
nota "(nota: \`systemd-networkd-wait-online.service\` fallisce per costruzione su questa VM e non riguarda i servizi)"

nota ""
if [ "$FAIL" -eq 0 ]; then
  nota "## Esito: TUTTO A POSTO — $PASS controlli passati"
  printf 'boot-check: tutto a posto (%s controlli) → %s\n' "$PASS" "$ESITO"
  exit 0
fi
nota "## Esito: $FAIL controlli FALLITI, $PASS passati — da guardare"
printf 'boot-check: %s controlli FALLITI su %s → %s\n' "$FAIL" "$((PASS + FAIL))" "$ESITO"
exit 1
