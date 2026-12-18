# Ripristino: dashboard prima del restyling grafico del 2026-12-19

Guida per tornare allo stato **precedente** all'ammodernamento grafico della dashboard
(tema, tipografia, superfici, spaziature, responsive).

## Dove sta la copia di sicurezza

Copia esatta in `/root/pi-harness/backups/per-funzione/restyling-pre-20261219-003937/` (cartella esclusa dal versionamento):

```
backups/per-funzione/restyling-pre-20261219-003937/
├── dashboard.html          pagina intera (CSS e JS dentro)
├── dashboard.mjs           server
├── manifest.webmanifest
├── sw.js
├── IMPRONTE.sha256         impronte dei file, per verificarne l'integrità
```

Secondo punto di ripristino: il tag git `restyling-pre-20261219-003937`.

## Ripristino in un comando

```bash
cd /root/pi-harness
bash scripts/torna-pre-restyling-20261219.sh          # ripristina (verifica le impronte prima)
bash scripts/restart-dashboard.sh                     # riavvia la dashboard
```

Solo controllo, senza modificare nulla:

```bash
bash scripts/torna-pre-restyling-20261219.sh --prova
```

## Ripristino da git (se la copia non ci fosse più)

```bash
cd /root/pi-harness
git checkout restyling-pre-20261219-003937 -- dashboard.html dashboard.mjs manifest.webmanifest sw.js
```
