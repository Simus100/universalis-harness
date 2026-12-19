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

Il restyling è tenuto in **due punti soli**, dichiarati qui perché si possano togliere a mano:

1. `<style id="tema-2026">`, in fondo al `<style>` di `dashboard.html`: superfici a gradini
   (`--bg` da nero pieno a `#050609`, `--panel` più chiari), **un solo accento pieno** al posto
   del gradiente blu→viola, hairline chiaro in alto sui pannelli, misura di lettura 74ch,
   tracking negativo sui titoli, transizioni uniformi da 160 ms, caret e scrollbar col tema,
   `--faint` alzato per stare ≥ 4,5:1 anche sul gradino più chiaro.
2. Il blocco `@media (max-width: 760px)` dell'header: **due righe in tutto** (~115 px di header):
   - riga 1 **centrata**: ☰, schede, icona statistiche (`.hrow-1 { justify-content: center }`,
     `.hrow-1 .spacer { display: none }`);
   - riga 2: modello (1fr), thinking, **un solo pulsante «Strumenti»**, pallino di stato.
     Su schermo piccolo `#featBtn` e `#servBtn` sono nascosti (`display: none`) e `#strumentiBtn`
     (nascosto su desktop) prende il loro posto: apre `#strumentiPanel`, che contiene le due
     sezioni — gli stessi `#featPanel` e `#servPanel` spostati lì dentro all'apertura
     (`strumentiBtn.onclick`), non duplicati; i figli diventano `position: static` e scorrono
     uno dopo l'altro. `applicaPannello()` li riporta in barra quando si apre da desktop, e
     `chiudiStrumenti()` chiude il contenitore quando si chiude una delle sezioni o si allarga
     la finestra.
   Più una fascia 350–420 px che stringe il padding delle schede.

Nessuna regola originaria è stata modificata: i test che ispezionano il CSS (`test-memoria.mjs`,
`test-views.mjs`) passano. Due asserzioni di `test-memoria.mjs` sono state riscritte quando il
thinking è tornato nella barra mobile (prima era nascosto di proposito, con `/think` al posto suo).

Tornare indietro con lo script o con git riporta `dashboard.html` alla fotografia del
19 dicembre 2026, ore 00:39 (prima di qualunque modifica grafica).
