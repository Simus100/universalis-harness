# Memoria a lungo termine

Come l'harness ricorda il lavoro fatto — e perché non deve rileggere tutto per farlo.

## Cos'è

La memoria è il **contesto storico** dell'harness: episodi (cosa è successo in ogni sessione),
decisioni (il perché), artefatti (i file toccati), obiettivi (i goal della dashboard). Vive in
`media/memoria/` e **non si pubblica mai** (vedi *Privacy*, sotto).

**È per istanza.** Le istanze dell'harness sono copie separate del codice (`docs/ISTANZE.md`) e
ognuna indicizza i **propri** file: `ROOT` si ricava dal percorso del modulo
(`memoria-core.mjs`), non da una costante, quindi nessun dato attraversa le istanze. Il rovescio
della medaglia: un aggiornamento della memoria **non si propaga da solo**, va portato istanza per
istanza — l'ultima propagazione (5 ottobre 2026, tester_01 e tester_07) è documentata in
`docs/ISTANZE.md` con metodo, file copiati e verifiche.

Si consulta in tre modi, con costi diversi — è la scelta che rende utile il sistema:

| Modo | Risponde a | Costo | Forma |
|---|---|---|---|
| **grafo** | «cosa c'è intorno a X?» | ~200-400 token | struttura: nomi e relazioni, nessun testo |
| **wiki** | «dammi il dettaglio di questo nodo» | ~300-600 token | una pagina, con i collegamenti nei due versi |
| **ricerca** | «dove se ne parla?» | ~800-1200 token | frammenti di testo + giudizio di confidenza |

La regola d'uso: **grafo → wiki → ricerca**, dal più economico al più ricco. Il grafo spesso basta:
se dice che l'episodio giusto esiste ed è collegato a tre file, non serve aprire nulla.

## Come si usa dall'agente

Quattro tool, registrati dall'estensione `media/memoria/memoria-tool.mjs`:

- `memoria_grafo` — `azione: cerca | nodo | stato | ricostruisci`. Il primo da provare.
- `memoria_wiki` — la pagina di un nodo (episodio o artefatto).
- `memoria_cerca` — frammenti pertinenti con `alta|media|bassa|nessuna` di confidenza e la fonte
  (`memoria` o `documentazione`).
- `memoria_episodio` — registra la decisione e il perché (l'unica cosa che i file non contengono).

La procedura completa, con i casi in cui **non** usarli, sta nella skill `skills/memoria/SKILL.md`.

Lo strato Decisione del grafo è vuoto finché non si registra qualcosa: non è un difetto, è la
misura di quanto lavoro si sta facendo **senza scrivere il perché**.

## Come nasce la memoria (da sé)

La memoria non si costruisce a mano e non dipende dal fatto che qualcuno si ricordi:

1. **Fine turno di lavoro** (`agent_settled`): l'episodio della sessione viene riscritto con i
   dati veri — richieste, file scritti, comandi, errori, durata, costo — e indice/grafo/wiki si
   aggiornano in background (mai durante una risposta, mai due ricostruzioni insieme).
2. **Compattazione del contesto** (`session_compact`): il riassunto che pi ha appena prodotto —
   quindi **già pagato** — entra nell'episodio invece di sparire con la sessione.
3. **Decisione registrata** (tool `memoria_episodio`): una riga di decisione e una di motivo.
   Indice, grafo e wiki si aggiornano subito — la decisione è cercabile nella stessa sessione, e
   senza questo l'annotazione non si trovava fino al turno successivo (verificato dal vivo).
   È l'unico passo non automatico, ed è quello che si dimentica: per questo
   `scripts/sync-fine-lavoro.sh` lo ricorda a fine pubblicazione (avviso, non blocco).
4. **Chiusura di una chat** (nuova chat, passaggio a un'altra, cancellazione di quella attiva):
   la sessione che si chiude viene **archiviata** — episodio riscritto dai dati del suo JSONL — e
   indice/grafo/wiki/**atlante** si ricostruiscono subito, in background, in coda. È il momento in
   cui il contenuto della chat smette di essere «una conversazione» e diventa memoria durevole:
   la dashboard lo annuncia (🗄) e la scheda Memoria, se è aperta, si ridisegna da sé. Le chat mai
   usate non producono episodio (una sessione vuota non è lavoro).
5. **Ogni 20 minuti**, e una volta due minuti dopo l'avvio: la dashboard controlla se c'è
   qualcosa di nuovo (`mtime` + dimensione) e, solo allora, ricostruisce in modo incrementale,
   atlante compreso. Copre i casi in cui nessun hook è scattato — server appena riavviato,
   sessione chiusa in fretta, lavoro fatto da un'altra istanza — che altrimenti lasciano la
   memoria indietro **in silenzio**, il modo peggiore di guastarsi perché sembra aggiornata.
6. **A mano**: `node media/memoria/memoria-build.mjs [--forza] [--atlante]`, o il pulsante
   «ricostruisci» nella scheda **Memoria**.

### L'atlante è uno snapshot: perché non basta scriverlo una volta

`media/memoria/atlante.html` non è una vista che legge i dati: ha **dati e codice incorporati**,
perché deve aprirsi in una scheda, scaricarsi e funzionare offline. Perciò non si aggiorna da
sé, e due cose lo tengono al passo:

- ogni ricostruzione che cambia il grafo (chiusura di chat, giro periodico, «ricostruisci») lo
  riscrive (`atlante: true` in `aggiornaDopoSessione`);
- la rotta `GET /memoria` lo rigenera quando `grafo.json` è **più recente** di lui, invece di
  servirlo solo perché esiste. Era il buco misurato: la pagina mostrava i dati di un'ora prima
  dichiarando una data che nessuno confrontava.

Le 29 sessioni già presenti sul disco sono state importate in episodi **senza spendere un token**:
sono dati, non interpretazioni.

## Cosa c'è dentro, esattamente

```
media/memoria/
  indice.json      frammenti + BM25 (k1=1.5, b=0.75), chiave di validità per file: mtime+size
  grafo.json       nodi {id,s,n,f,a,g,d,t} + archi {a,b,r} + aree + strati + colori
  wiki/            una pagina per nodo + index.md (l'indice che dichiara i buchi)
  episodi/         un file per sessione, riscritto (upsert), non accodato
  atlante.html     la vista autonoma del grafo (dati e codice incorporati, funziona da file://)
  dialogo.jsonl    (facoltativo) domande e risposte della memoria, per la diagnostica
```

**Frammenti, non file**: si indicizza per titolo markdown, da 60 a 1800 caratteri. Un file intero
è un pagliaio — BM25 normalizza sulla lunghezza e i termini rari si diluiscono. Ogni frammento
porta con sé il titolo più vicino, che è il suo contesto.

**Quattro tipi di frammento**, perché cercare ha bisogno diversi:

| Tipo | Cosa contiene | Ambito |
|---|---|---|
| documento | il testo, per titolo markdown | `harness`, `skill`, `media` |
| scheda dell'episodio | data, esito, **decisione, perché**, obiettivo, note | `episodio` |
| scheda di codice | percorso, righe, scopo dichiarato nell'intestazione, nomi definiti | `codice` |
| obiettivo | i goal della dashboard | `obiettivo` |

Due di queste sono nate da difetti osservati, non da un piano:

- **La scheda dell'episodio.** Decisione e perché vivono nel front-matter, che l'indicizzazione
  scarta di proposito (è metadato, non deve inquinare il ranking). Il risultato era paradossale:
  alla domanda «perché la memoria non si pubblica su git» la memoria citava il manuale, mentre la
  decisione registrata — che dice esattamente quella cosa — non veniva trovata. Ora ogni episodio
  ha una scheda in testa, con quello che serve a ritrovarlo.
- **La scheda di codice.** I file di codice non si cercano per prosa, ma il loro commento di testa
  dice PERCHÉ esistono (spesso con il difetto che hanno risolto). Prima non era cercabile da nessuna
  parte: «dove sta la logica del browser» trovava il manuale, non `media/browser-tool.mjs`. Costa
  ~30 KB di indice, meno dell'1%. Il **contenuto** del codice non entra: quello si legge col tool
  `read`.

**Memoria o documentazione?** Ogni frammento ha un ambito, e gli ambiti si dividono in due famiglie:
`episodio`, `obiettivo`, `media`, `codice` sono **memoria** (cose successe); `skill` e `harness` sono
**documentazione** (testi scritti per spiegare). La ricerca dichiara quale delle due ha risposto, e
se ha trovato solo documentazione la confidenza scende a `bassa` con il motivo in chiaro. Serve a un
errore osservato: alla domanda «ricetta della carbonara» la memoria rispondeva con tre frammenti
fuori tema presi dalle skill, con «confidenza media» — i termini c'erano, il fatto no.

**La versione dell'indice invalida il riuso**: se cambia il modo di frammentare, i frammenti vecchi
non valgono più. Senza questo confronto il riuso per `mtime` li avrebbe tenuti per sempre — è
successo, con le schede degli episodi che non comparivano perché il file non era cambiato.

**Archivio escluso**: `sessions/` (26 MB di JSONL: rumore e dati personali), `backups/` (tutte le sue
sottocartelle), `node_modules/`, `media/memoria/wiki` (derivata: indicizzarla sarebbe
duplicazione). E nessun file che corrisponda a `.env`, `secret`, `password`, `token`, `*.key`:
escluso per costruzione, e c'è un test che lo verifica.

## Il grafo e l'atlante

Il grafo ha **solo archi da fatti verificabili**: un file scritto in quella sessione, una decisione
registrata, un percorso citato in un documento. Nessun arco per somiglianza: una memoria che inventa
collegamenti è credibile e falsa.

| Relazione | Da dove nasce |
|---|---|
| `ha-deciso` | episodio → decisione (dal campo `decisione` dell'episodio) |
| `ha-toccato` | episodio → artefatto (i file **scritti**, non quelli letti) |
| `riguarda` | decisione → artefatto |
| `serve` | decisione → obiettivo (dal campo `obiettivo`) |
| `segue` | episodio → episodio, stessa area, in ordine di data |
| `cita` | documento → artefatto (percorso fra backtick) |

L'**atlante** (scheda **Memoria**, accanto a Chat e File; oppure `/memoria` come pagina autonoma)
disegna il grafo in **due letture**, con lo stesso codice e gli stessi dati: canvas 2D, nessuna
libreria, nessuna CDN, e **deterministico** — lo stesso grafo produce sempre lo stesso disegno, in
entrambe.

**Mappa** (predefinita): ortogonale, pensata per leggere e per cercare.

- **righe** = livello della memoria: episodio → decisione → obiettivo → artefatto;
- **colonne** = progetto (le aree, cioè le cartelle dichiarate), con i nomi in testa;
- nessuna rotazione: la posizione di un nodo non cambia fra un'apertura e l'altra (una mappa che
  si ridisegna diversa non si impara);
- pan e zoom come in una mappa geografica (trascina, rotella, pizzico; pulsanti `−`, `＋`,
  «adatta»), e doppio tocco/clic per rivedere tutto;
- i **nomi si leggono**: le etichette che finirebbero una sopra l'altra si arrendono alla più
  rilevante (nodo scelto, suoi vicini, risultati della ricerca, poi il grado);
- con un nodo scelto il resto si attenua e si legge il suo **vicinato**, con la relazione scritta
  accanto al nome («ha toccato», «è citato da»…);
- la ricerca accende un **alone** sui nodi trovati, i filtri di strato/area/relazione si accendono
  e spengono dal pannello (una relazione per volta è il modo per capire una rete).

**Orbita**: la lettura 3D d'insieme — altezza = livello, angolo = progetto, raggio = centralità. Una
vista per guardare la forma della memoria, non per cercarci qualcosa dentro (in prospettiva due nodi
lontani si sovrappongono: è il limite di ogni grafo 3D).

![La scheda Memoria nella dashboard: mappa 2D con livelli, colonne dei progetti, nodo scelto e pannello laterale](images/memoria.jpg)

Tasti, in entrambe: `M` mappa/orbita, `L` lente (solo il vicinato del nodo scelto, 2 passi),
`0` adatta, `R` rotazione automatica dell'orbita.

Serve a **vedere i buchi**: fascia Decisione vuota = si lavora senza registrare il perché; colonna
vuota = un progetto che non produce memoria; nodi isolati = artefatti senza contesto.

## La proiezione: la somiglianza, non le relazioni

Il grafo mostra **chi tocca cosa** (relazioni esplicite, nate da fatti verificabili). Non mostra che
due episodi parlano della stessa cosa con parole diverse. La **proiezione** (nella scheda Memoria, pulsante
«proiezione») porta i frammenti in uno spazio 2D/3D dove **vicino = simile**: come fa TensorFlow
Projector con i propri embedding.

- **Come si calcola**: 256 dimensioni → **PCA** (lineare, deterministica) → **t-SNE** (non lineare, gli
  «isolotti»). L'attrazione è sparsa sui k vicini; la repulsione è Barnes-Hut su quadtree (O(n log n)):
  con la sola repulsione sparsa i vicini preservati erano l'11%, con Barnes-Hut il 91% (sintetico,
misurato). Deterministico: stessi vettori → stessa nuvola.
- **Cosa si vede**: ogni punto è un frammento; il colore è l'ambito (episodio, skill, media, codice,
  harness); la distanza è la somiglianza di significato. Cliccando un punto si leggono i **vicini per
  significato** (coseno fra embedding), con la selezione che accende il vicinato e attenua il resto.
- **Due modi**: «isolotti» (t-SNE 2D) per trovare, «globale» (PCA 3D in orbita) per la forma d'insieme.
- **Costo**: è derivata — `proiezione.json` (~1 MB) e `proiezione.html` (pagina autonoma offline),
  entrambi in `.gitignore` e bloccati dal gate come i dati della memoria. Si ricalcola in ~1 minuto
  dal pulsante o con `node media/memoria/memoria-proiezione-cli.mjs --forza`; resta valida finché la
  firma dei vettori non cambia.
- **API**: `GET /api/memoria/proiezione` (la nuvola dalla cache), `GET /api/memoria/simili?id=…`
  (o `?q=…`) per i vicini per coseno, `POST /api/memoria/proiezione/calcola` per ricalcolarla.

Limite dichiarato: una proiezione 2D/3D distorce. Misurato sui 6.000 frammenti: ~3 dei 10 vicini in
proiezione sono anche i 10 più simili per coseno (la PCA 3D ne tiene ~1; il caso è 0,17%).

Esposizione e navigazione: clic su un punto → testo del frammento (con «leggi tutto»), **firma del
vettore** (le 256 dimensioni in 64 barre, azzurre le positive e rosa le negative, con norma e le tre
dimensioni più forti), parole per idf, vicini con la percentuale. La cronologia (`←`/`→` nella barra
o da tastiera, come un browser), `g` per rigenerare la catena, `c` per centrare il punto, `Esc` per
deselezionare; cliccare una voce di una lista porta lì (e il punto si porta al centro). La catena del
decoder è un **percorso numerato** sul disegno. Il vettore viene da `/api/memoria/frammento?id=`
(testo + vettore + `norma`); è una lettura, non un calcolo. Limitato: non c'è zoom su una regione
selezionata né ricerca su intervallo (il dataset si filtra per ambito e per testo).

## Il decoder: la memoria come spazio interno di un LLM

Una proiezione dice quanto due frammenti sono vicini. Il **decoder** (`memoria-decoder.mjs`) fa il
passo che fa un modello quando genera:

| LLM | qui |
|---|---|
| stato interno (hidden state) | l'embedding del frammento (o della domanda) |
| logits sui token | coseno verso **tutti** i frammenti, × 50 (`SCALA_LOGIT`) |
| softmax con **temperatura** | idem: bassa = quasi sempre il più simile, alta = anche i lontani |
| **top-k** e **top-p** (nucleo) | idem: quanti candidati e quanta massa tenere |
| repetition penalty | i frammenti già scelti tornano possibili ma con il logit diviso per `ripetizione` |
| flusso residuo / stato che avanza | `deriva`: 0 = stato fermo (elenco di vicini), 1 = lo stato diventa il frammento scelto |
| campionamento con seme | `seed` (mulberry32): stessi parametri e stesso seme → stessa catena |

Perché la **scala 50**: i coseni di questo corpus stanno in una banda strettissima — misurato, fra il
1° e l'8° vicino il salto è 0,013–0,041. Senza scalare i logits il softmax è piatto per costruzione
(p1 ≈ 5% con 8 candidati) e temperatura e top-k non cambierebbero nulla.

Il frammento di **partenza** è escluso dalla scelta (il suo coseno è 1 e schiaccerebbe tutto: misurato,
sceglieva sé stesso). Il pannello mostra anche le **parole che contano** del frammento: i termini
pesati con l'idf dell'indice (quanto sono rari nel corpus).

API: `GET /api/memoria/genera?id=<frammento>|q=<domanda>&passi=&topk=&topp=&temp=&rip=&deriva=&seed=`
e `GET /api/memoria/parole?id=<frammento>&k=`; nel pannello della scheda Memoria ci sono i controlli
(top-k, top-p, temperatura, passi, seed), la catena con la probabilità di ogni passo e la
distribuzione del primo passo prima della scelta.

Limite dichiarato: **è un'analogia, non un modello addestrato.** Il decoder conosce la geometria
degli embedding — non la grammatica, non le relazioni causali, non la verità. Una catena di
frammenti simili non è una deduzione: va letta e verificata.

### Prestazioni misurate (18/12/2026, 6.066 frammenti × 256 dimensioni)

| Operazione | Prima | Dopo | Come |
|---|---|---|---|
| `decodifica` 6 passi | 146 ms | ~30 ms | accesso piatto ai vettori (niente 36.000 subarray per riga); selezione parziale dei top-k invece del sort di 6.066 indici |
| `genera` (catena completa) | ~164 ms | ~40–70 ms | vettori normalizzati in cache (chiave `n:dim:aggiornato`) |
| `similiA` (vicini per coseno) | 58–119 ms | **13 ms** | norme delle righe in cache; i vettori non si rileggono più a ogni chiamata (cache su mtime+size: 57 ms risparmiati) |
| `cerca` ripetuta (stessa domanda) | ~400–800 ms | **16 ms** | embedding della domanda in cache LRU (128 voci) |

Scalabilità lineare misurata sulla decodifica (6 passi, 256 dimensioni, vettori sintetici):
6.000 frammenti → 114 ms, 20.000 → 185 ms, **60.000 → 423 ms** (7–9 ms per 1.000 frammenti).
Le stesse misure sono guardate da una **soglia di regressione** in `test-memoria-decoder.mjs`
(«genera sotto 500 ms») e la cache è verificata: due chiamate identiche danno la stessa catena,
bit per bit.

Misure fatte e **scartate**: la deduplica semantica dei pacchetti (`pacchetto` con MMR) — su 6
domande tipiche i frammenti quasi duplicati (coseno > 0,97) sono **0 su 27**. Non c'era spreco da
togliere, quindi non è stata scritta.

## Privacy (la regola non negoziabile)

Il repository è **pubblico** e ogni pubblicazione è permanente. La memoria **non si pubblica mai**:

- `media/memoria/indice.json`, `grafo.json`, `atlante.html`, `wiki/`, `episodi/`, `stato.json`,
  `dialogo.jsonl`, `sorgenti.json`, `proiezione.json`, `proiezione.html` sono in `.gitignore`;
- il gate di `scripts/sync-fine-lavoro.sh` li blocca **anche con `--forza`**;
- il **codice** della memoria (`media/memoria/*.mjs`) si pubblica normalmente: è prodotto.

Il motivo è concreto, non formale: l'indice concentra gli estratti di ogni documento e di ogni
episodio in un file solo, e l'atlante è una mappa del lavoro leggibile a colpo d'occhio. Pubblicarli
sarebbe come pubblicare l'intero archivio in un file.

## Comandi

```bash
node media/memoria/memoria-build.mjs            # indice + grafo + wiki (incrementale)
node media/memoria/memoria-build.mjs --forza --atlante --json
node media/memoria/memoria-embedding-cli.mjs    # embedding (incrementale: solo i testi nuovi/cambiati)
node media/memoria/memoria-proiezione-cli.mjs --forza   # PCA + t-SNE → proiezione.json (~1 min)
node media/test-memoria.mjs                     # tutti i test (unità + sistema + rotte)
node media/test-memoria.mjs --solo-sistema      # salta le unità
node media/test-memoria-audit.mjs               # audit AVVERSARIO in sandbox (file corrotti, input ostili, concorrenza)
```

L'audit avversario non tocca la memoria vera: copia i soli moduli in `<tmp>/media/memoria/`, così
i percorsi calcolati da `import.meta.url` puntano a una memoria usa e getta. Prova un `indice.json`
troncato, un `embedding-meta.json` rotto, vettori con NaN, id inesistenti o scritti come percorsi,
limiti assurdi e 24 scritture concorrenti sullo stesso file.

## Limiti dichiarati

- **Confidenza ≠ correttezza.** `alta` significa che i termini della domanda sono coperti dal
  corpus, non che quello che c'è scritto sia vero o aggiornato: la fonte e la sua data vanno guardate.
- **Il lessicale non è semantico, e il semantico non è infallibile.** BM25 trova i termini
esatti; «come valuto un dato sporco» non trova «controlli di qualità». Il livello semantico
(embedding `gemini-embedding-001`, 256 dimensioni, fusione per posizione RRF col BM25) c'è ed è
chiamato a colmare proprio quello: la domanda è trovata per **significato** anche senza le parole
esatte. Costa però: gli embedding si ricalcolano in modo incrementale — solo i testi nuovi o cambiati,
riconosciuti dall'hash del testo e non dall'id posizionale del frammento (che cambia a ogni
ricostruzione dell'indice: prima 6.018 frammenti su 6.050 risultavano «cambiati» per uno shift di un
chunk, ~0,17 $ a giro). Senza chiave Gemini la ricerca resta il solo BM25.
- **La proiezione (t-SNE) è una mappa, non un oracolo.** «Vicino sullo schermo» non è garanzia di
«vicino nel significato»: misurato, ~3 dei 10 vicini in proiezione sono anche i 10 più simili per coseno.
Il colore è l'ambito, non un giudizio. Vedi la sezione «Proiezione» sotto.
- **Cosa ha trovato l'audit avversario (18/12/2026).** Cinque difetti veri, tutti corretti e
guardati da test: (1) un indice senza `postings` (file di un'altra versione) faceva lanciare
`cercaBM25` con un TypeError a metà ricerca, invece di rispondere «non lo so»; (2) `similiA`
lanciava su `frammenti` non-array o con voci `null`, e un vettore con NaN usciva come
`similarita: null`; (3) `salvaEmbedding` scriveva su un `.tmp` a nome fisso — due aggiornamenti
sovrapposti potevano intrecciare i byte; (4) l'embedding della domanda non aveva tetto di
attesa: una rete appesa teneva ferma la ricerca per sempre (ora `TETTO_QUERY_MS`); (5) le
etichette delle aree aggregate coprivano quelle dei nodi della colonna accanto.
- **La memoria non è onnisciente**: se una decisione non è stata registrata, non c'è. Il sistema lo
  dice (strato vuoto, nodi isolati) invece di riempire il vuoto.
- **Costo fisso dei tool**: ~900 token di descrizioni nel system prompt, per quattro tool.
  È il prezzo perché il modello sappia *quando* usarli e *quando no*.
