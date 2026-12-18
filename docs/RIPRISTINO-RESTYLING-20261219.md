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

## Che cosa comprende il restyling (per sapere cosa si perde tornando indietro)

1. `<style id="tema-2026">` in fondo al `<style>` di `dashboard.html`: token (superfici a
   gradini, accento unico senza gradiente, hairline, radius), `giro 2` (barra delle misure
   senza schede, righe dei comandi piatte, autore tenue, bolle con spigolo, `accent-color`),
   `giro 3` (via le strisce colorate a sinistra di pensiero/nota) e `giro 4` (slider e cifre
   del pannello Memoria all'accento).
2. Uno sprite SVG in linea subito dopo `<body>` (`#ic-mappa`, `#ic-globo`, `#ic-isole`,
   `#ic-nuvola`, `#ic-rete`, `#ic-misure`, `#ic-graffetta`) e la funzione `ico(nome)`:
   sostituiscono le emoji dei pulsanti di vista, delle statistiche e dell'allegato.
3. Nessuna regola originaria è stata modificata: i test che ispezionano il CSS (`test-memoria.mjs`,
   `test-views.mjs`) passano invariati.

Tornare indietro con lo script o con git riporta `dashboard.html` alla versione con le emoji e
senza blocco tema: è una fotografia, non una serie di modifiche da annullare a mano.
