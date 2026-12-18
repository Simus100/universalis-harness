---
name: memoria
description: >-
  Usa la memoria a lungo termine dell'harness: episodi passati, decisioni, artefatti e obiettivi, con
  grafo (struttura), ricerca (frammenti) e wiki (una pagina per nodo). Usala quando l'utente dice
  «ricordati che», «ti ricordi di», «cosa avevamo deciso su X», quando devi ricostruire la storia di un
  file o di una feature, quando ti orienti prima di lavorare su qualcosa di già toccato, o quando registri
  una decisione perché resti. Non serve per leggere un file che conosci già (lì basta `read`) né per
  riassumere la conversazione corrente.
---

# Memoria a lungo termine

La memoria vive in `media/memoria/`: **episodi** (cosa è successo in ogni sessione), **decisioni**
(il perché), **artefatti** (i file toccati) e **obiettivi** (i goal della dashboard). È esclusa dal
versionamento: non si pubblica.

## I tre accessi, in ordine di costo

| Tool | Risponde a | Costo | Cosa torna |
|---|---|---|---|
| `memoria_grafo` | «cosa c'è intorno a X?» | ~200-400 token | nomi di nodi e relazioni, **nessun testo** |
| `memoria_wiki` | «dammi il dettaglio di questo nodo» | ~300-600 token | una pagina, con i collegamenti nei due versi |
| `memoria_cerca` | «dove se ne parla?» | ~800-1200 token | frammenti di testo + confidenza + **fonte** |

L'indice cerca anche le **schede del codice**: per ogni file di codice c'è un frammento con percorso,
righe, lo scopo dichiarato nell'intestazione e i nomi definiti (etichettato `[codice]`). Serve a
rispondere a «dove sta la logica di X» senza aprire quindici file; il contenuto del codice, invece,
si legge col tool `read`.

**L'ordine non è un consiglio, è l'economia del sistema.** Il grafo costa un quarto di una ricerca e
spesso basta: se dice che l'episodio giusto esiste ed è collegato a tre file, non serve aprire nulla.
Apri una pagina **dopo** che il grafo ha detto quale nodo serve. Usa la ricerca testuale quando la
domanda è semantica («come era stato risolto…») o quando non conosci i nomi.

```
memoria_grafo  "sync fine lavoro"          → 20 nodi, 300 token: vedi la catena episodio → file
memoria_wiki   "dashboard.mjs"             → in quali episodi è stato toccato e da chi è citato
memoria_cerca  "come si costruisce l'indice" → frammenti di docs e codice, con confidenza
```

## La confidenza: leggila prima di rispondere

`memoria_cerca` restituisce un giudizio (`alta` / `media` / `bassa` / `nessuna`) e la **fonte**:
`memoria` o `documentazione`.

- **bassa o nessuna**: la memoria non ha quella conoscenza. Dillo a chi ha chiesto, non dedurre una
  risposta plausibile. La misura è la **copertura lessicale dei termini**, non la correttezza: una
  confidenza alta significa che se ne parla, non che quello che c'è scritto sia vero o aggiornato.
- **fonte `documentazione`** (frammenti etichettati `[skill]` o `[harness]`): hai in mano un manuale
  che spiega l'argomento, non un fatto registrato. Va citato come documentazione, e se la domanda
  era «cosa è successo / cosa si è deciso», la risposta vera è «la memoria non ha un episodio su
  questo» — la ricerca lo dice già nel primo rigo.
- La fonte va sempre guardata: se il frammento è un documento vecchio, la data conta.

## Registrare una decisione

`memoria_episodio` è l'unica cosa che i file non contengono: **la decisione e il perché**. Il resto
dell'episodio (date, richieste, file toccati, comandi, costo, esito tecnico) è già registrato
automaticamente a fine turno, alla compattazione del contesto e alla chiusura della chat (una
nuova chat archivia la precedente: episodio + indice + grafo + wiki + atlante).

Quando chiamarlo:

- quando una scelta di progetto viene presa e vale la pena ricordarla;
- quando si scopre un vincolo (una cosa che non si può fare, e perché);
- quando una strada si rivela inutile → `esito: "vicolo-cieco"`: risparmia il tentativo a chi verrà
  dopo, ed è il valore più alto che una memoria può dare;
- **prima di chiudere il lavoro**, cioè prima di `scripts/sync-fine-lavoro.sh`: se te ne dimentichi,
  lo script te lo ricorda a fine pubblicazione (avvisa, non blocca — la decisione è tua).
  Il motivo è misurato: senza questo passo la memoria resta piena di «cosa è successo» e vuota di
  «perché», e le decisioni non si ritrovano più.

Quando **non** chiamarlo: a ogni turno, per riassumere la conversazione (lo fa la compattazione),
o per registrare cose già deducibili dai file (`git log` non ha bisogno di aiuto).

```json
{
  "decisione": "la memoria non si pubblica: indice, grafo e atlante restano fuori dal repo",
  "perche": "il repository è pubblico e l'indice concentra gli estratti di tutto il lavoro in un file solo",
  "esito": "confermato",
  "obiettivo": "06b453ea3fa32634"
}
```

## Guardare il grafo (per te, non per il modello)

La scheda **Memoria** della dashboard (accanto a Chat e File) disegna il grafo in 3D: altezza = livello (episodio →
decisione → obiettivo → artefatto), angolo = progetto, raggio = centralità. Serve a **vedere i buchi**:

- **strato Decisione vuoto** → si lavora ma non si registra il perché (chiama `memoria_episodio`);
- **spicchio di un progetto vuoto** → quel progetto non produce memoria (gli episodi nascono dalle
  sessioni: se ci si lavora, manca lo `switchSession` o il path non è nella root);
- **nodi isolati** → artefatti citati senza contesto: o manca l'episodio, o il file è comparso in
  una sessione senza essere stato scritto;
- `memoria_grafo` con `azione: "stato"` dà gli stessi numeri in forma testuale, ed è gratuito.

## Guardare la PROIEZIONE: la somiglianza, non le relazioni

Il grafo dice **chi tocca cosa** (relazioni esplicite). Non dice che due episodi parlano della stessa
cosa con parole diverse: per quello c'è la **proiezione** (scheda Memoria → pulsante «proiezione»,
stile TensorFlow Projector).

Ogni punto è un frammento dell'indice; la distanza sullo schermo è la somiglianza di significato
(embedding → PCA → t-SNE), il colore è l'ambito (episodio, skill, media, codice, harness).

- **isole separate** = gruppi di contenuto coerente; un'isola **impura** (colori mescolati) = quell'ambito
  parla di cose diverse da sé stesso;
- **isola tutta di un colore solo** e molto densa = un tema che occupa la memoria (oggi: le skill);
- cliccando un punto si leggono i **vicini per significato** (coseno fra embedding) — è il modo più
diretto per rispondere a «cos'altro abbiamo scritto su questo»;
- il pannello mostra anche **testo**, **parole** e **firma del vettore** (le 256 dimensioni in
  barre); la navigazione ha una cronologia (`←`/`→`), `g` = genera catena, `c` = centra, `Esc` =
  deseleziona; ogni voce di una lista porta a quel frammento;
- la proiezione si **ricalcola** dal pulsante (o con `node media/memoria/memoria-proiezione-cli.mjs`):
  costa ~1 minuto ed è derivata (non si versiona). Se è vecchia compare «da ricalcolare».

Per l'agente la stessa somiglianza è servita da `GET /api/memoria/simili?id=<frammento>&k=12`
(per domanda: `?q=...`), che degrada a vuoto senza chiave Gemini come la ricerca semantica.

## Il DECODER: dal frammento al «prossimo ricordo»

La proiezione dice quanto due frammenti sono simili; il **decoder** fa un passo in più, come un LLM
che genera: dallo stato (l'embedding del frammento scelto) calcola una **distribuzione su tutti i
frammenti** e ne campiona una **catena** — con **temperatura** (bassa = quasi sempre il più simile,
alta = anche i lontani), **top-k** (quanti candidati), **top-p** (quanta probabilità coprire),
penalità di ripetizione e un **seed** che rende la catena riproducibile.

- Nel pannello: scegli un punto → vedi le **parole che contano** (termini del frammento pesati con
  l'idf dell'indice) e i vicini con la loro percentuale → premi «genera dalla memoria».
- La catena si legge come una sequenza con la **probabilità di ogni passo**; cliccando un passo si va
  a quel frammento (e le altre scelte restano evidenziate sulla nuvola).
- **La catena si aggiorna in tempo reale** muovendo gli slider (top-k, top-p, temperatura, passi,
  deriva, ripetizione, seed): parte da sola appena scegli un frammento.
- Per l'agente: `GET /api/memoria/genera?id=<frammento>&topk=8&topp=0.9&temp=0.7&passi=6&seed=7`
  (oppure `?q=<domanda>`); le parole: `GET /api/memoria/parole?id=<frammento>&k=12`.
- **È un'analogia, non un modello**: il decoder conosce la geometria degli embedding, non la
  grammatica né la verità. Una catena di frammenti simili **non** è una deduzione: verificare.

La stessa lettura è disponibile come pagina autonoma: `/memoria/proiezione` (dati e codice
incorporati: si apre offline).

## Cosa non fare

- Non indicizzare `sessions/`, `backups/`, `.env`: la memoria non contiene segreti, e i percorsi
  riservati sono esclusi per costruzione (`media/memoria/memoria-index.mjs`).
- Non ricopiare il contenuto della memoria in chat: si cita, non si incolla. Il pacchetto si paga
  quando lo si chiede e quando lo si scrive nella risposta.
- Non chiedere il pacchetto «per sicurezza» a ogni turno: il guadagno si trasforma in un pedaggio.
- Non piegare un fatto per far quadrare la risposta: se la memoria non ha la decisione, la risposta
  è «non risulta registrata».
