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

## Stato: il restyling è stato ANNULLATO (19 dicembre 2026)

Su richiesta dell'utente la dashboard è tornata alla fotografia delle 00:39 del 19/12/2026 —
quella di prima di qualunque modifica grafica. Impronte verificate dopo il ripristino:

```
662c1cf5e3921af681ae0242e737958b28f7813eec3f59800292cdd057a8b20d  dashboard.html
41b6490752f84335f3b3ae71afd13401bcc6eccdce2f032bdce60cf7800a058b  dashboard.mjs
f320ac1ce40e9a4d681f294ceb65ab2dc5392becd08c4956cb6a5fc8754a147a  manifest.webmanifest
a567d69fc67f770121b8b14dc5bd2676d459388ff23c3f12fe89c2e9190863ff  sw.js
```

I tentativi fatti (token del tema 2026, barra misure nuda, icone SVG, header mobile in due righe,
pulsante «Strumenti») sono tutti nel futuro del tag `restyling-pre-20261219-003937` e restano
recuperabili da `git log` e dai tag; la dashboard in esercizio è quella originale.
Le modifiche ai test che erano state necessarie per quei tentativi (`media/test-memoria.mjs`,
`media/test-views.mjs`) sono state riportate anche loro alla versione di prima.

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

## Dopo il ripristino: le due righe dell'header centrate su schermo piccolo

Modifica chiesta dall'utente il 19/12/2026, tenuta minima e sopra il CSS originale:

1. `@media (max-width: 760px)`: `.hrow-1 { justify-content: center }` e
   `.hrow-1 .spacer { display: none }` — la riga con ☰, schede e icona statistiche si centra
   come già faceva la riga 2 (`.hrow-2 { justify-content: center }`, che c'era).
2. `@media (max-width: 420px)`: `.tab` con padding 9 px e icona 16 px, perché a 360 px il
   gruppo delle schede sforava di qualche pixel.
3. `@media (max-width: 380px)`: `#modelSel { max-width: 112px }` e `.hrow-2 .tools { gap: 4px }`,
   perché sotto i 380 px la riga 2 misurava 354 px su 340 disponibili (scorrimento orizzontale
   di 12 px: c'era già prima, misurato con lo spacer in posizione originale).

Misure dopo la modifica (centro del gruppo contro metà schermo, e larghezza del documento):

| Viewport | centro riga 1 | centro riga 2 | metà schermo | scrollWidth |
|---|---|---|---|---|
| 360 | 180 | 180 | 180 | 360 |
| 375 | 187 | 188 | 188 | 375 |
| 390 | 195 | 195 | 195 | 390 |
| 420 | 210 | 210 | 210 | 420 |
| 600 | 300 | 300 | 300 | 600 |

Lo scarto di 1 px a 375 px viene da ☰ (40 px) e dall'icona statistiche (44 px): il gruppo si
centra, ma il centro del contenuto interno cade un pixel prima.
