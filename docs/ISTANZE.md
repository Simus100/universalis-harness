# Istanze dell'harness — stato al 2026-09-27

Quattro istanze **separate** sullo stesso server (processo, cartelle dati e credenziali distinti):
**principale**, **tester_01**, **tester_07** e — dal 2026-10-05 — **tester_08**, che è un secondo
sottocliente limitato con la stessa configurazione di `tester_07` (vedi la sezione dedicata in
fondo) ma istanza, dati e credenziali propri.
La codebase è una copia per istanza: nessuna condivisione di file, quindi una rottura o un
esperimento su una non tocca le altre — e **una correzione non si propaga da sola**: va portata
istanza per istanza (vedi *Revisione del codice* in fondo).

| | **principale** | **tester_01** | **tester_07** (sottocliente limitato) |
|---|---|---|---|
| scopo | produzione, utente `pi` | prove tecniche | utente esterno con limiti |
| cartella | `/root/pi-harness` | `/root/tester_01` | `/home/tester07` (disco dedicato) |
| utente di sistema | `root` | `root` | **`tester07`** (uid 1002, non privilegiato) |
| utente dashboard | `pi` | `tester_01` | `tester_07` |
| porta locale | 8420 | 8421 | 8422 |
| servizio | `pi-dashboard.service` | `pi-tester01.service` | `pi-tester07.service` |
| host pubblico | `harness.universalisproduzioni.it` | `tester01.89-117-59-173.sslip.io` | `tester07.89-117-59-173.sslip.io`, `htester.universalisproduzioni.it` |
| `DASH_ROOT` (file manager) | `/root` | `/root/tester_01` | `/home/tester07` |

> **Nota (2026-10-12).** I valori delle istanze limitate sono cambiati rispetto alle verifiche
datate in questo documento: il disco dedicato è passato da **360 MB a 2 GB** (necessario perché
HyperFrames rifiuta di renderizzare sotto 1 GB libero) e la quota soft da **300 MB a 1700 MB**.
Le cifre di 300/360 MB che compaiono più sotto sono la fotografia di quelle verifiche, non lo
stato attuale. Riferimenti aggiornati: `docs/RICOSTRUZIONE.md` §1bis e §4, `media/skill-istanze.md`.
| modello | scelto dall'utente | scelto dall'utente | **fisso** `deepseek-flash` (`DASH_LOCK_MODEL=1`) |
| thinking | libero | libero | `low`/`high`; `max` mostrato ma non selezionabile |
| quota disco | nessuna | nessuna | **1700 MB** soft su disco loop da 2 GB (dall'11-12/10/2026; prima 300 MB su 360 MB) |
| tool browser | attivo | attivo | presente ma **non attivo** (niente sudo, vedi sotto) |
| sandbox | nessuna | nessuna | `ProtectSystem=strict`, `NoNewPrivileges=true` |
| config agente pi | `/root/.pi/agent` (condivisa) | `/root/.pi/agent` (condivisa) | `/var/lib/tester07/agent` (isolata) |

Accesso: pagina `/login` con cookie di sessione (30 giorni) **oppure** Basic Auth
(`curl -u "$DASH_USER:$DASH_PASSWORD"`). Le password stanno in `.env` di ciascuna istanza.

## Piattaforma

| voce | valore |
|---|---|
| sistema | Ubuntu 24.04.5 LTS, IP 89.117.59.173 |
| Node | v26.8.2 — `/home/linuxbrew/.linuxbrew/bin/node` (linuxbrew) |
| agente pi | `@earendil-works/pi-coding-agent` 0.85.1 in `node_modules/` di ogni istanza |
| pacchetti agente | `pi-observability`, `pi-web-access`, `pi-subagents` (via `DASH_SUBAGENT_EXT`) |
| reverse proxy | Caddy 2.6.2, config `/etc/caddy/Caddyfile`, HTTPS automatico |
| browser | `agent-browser` 0.38.1 globale + wrapper `/usr/local/bin/pbrowser`, utente `pi-browser` |
| backup istanze | `pi-backup.service` + `pi-backup.timer` (04:15, `backup.mjs`, destinazione `DASH_BACKUP_DIR`) |

## Revisione del codice per istanza (2026-09-27)

Le correzioni del 2026-09-27 (crash SSE, zip che usciva dalla root, screenshot del tool browser,
aggiornamento parziale dei goal, rinomina che sovrascriveva, anteprima SVG con fence indentate o
CRLF, `Content-Disposition` non sanificato, `/api/health` non verificabile, selettore modello
cablato, `/tab progetto|agenda|live`, numerazione doppia nei passi dei goal) sono state portate a
**tutte e tre** le istanze. Metodo: fusione a tre vie con base = codice di `HEAD`, così le
personalizzazioni locali restano; verifica per istanza (impronta servita = impronta su disco,
stato leggibile, zip senza file fuori root, rinomina → 409, SSE che non cambia il pid) più un giro
nel browser.

| file | principale | tester_01 | tester_07 |
|---|---|---|---|
| `dashboard.mjs` | `561165ab7df34ace` | `fcd41742ad3d5b3a` | `06e7a084d0a2eb49` |
| `dashboard.html` | `397bb30b` | `397bb30b` (identico) | `a252f611` (ha i blocchi del modello e del thinking) |
| `media/commands.mjs`, `media/zip-write.mjs`, `media/browser-tool.mjs` | **identici nelle tre istanze** | | |

Le differenze di `dashboard.mjs`/`dashboard.html` sono **solo le personalizzazioni**: in
`tester_07` il modello bloccato (`DASH_LOCK_MODEL=1`, la select è nascosta e `POST /api/model`
rifiuta), i livelli di thinking mostrati ma non selezionabili (`DASH_THINKING_DISABLED=max`) e la
quota disco (`DASH_QUOTA_MB=300`). Verificato dopo il riavvio: `locked.model=true`, `thinking.disabled=['max']`,
`quota.enabled=true` (300 MB), modello non cambiabile.

*Impronte:* `curl -s -u "$DASH_USER:$DASH_PASSWORD" http://127.0.0.1:<porta>/api/health | python3 -m json.tool`
(il campo `codeHash` è l'impronta del file di codice **in esecuzione**: se non coincide con
`sha256sum dashboard.mjs`, il processo è fermo a una revisione vecchia).

### Aggiornamento del 2026-09-28 — watcher sulle skill (tutte e tre le istanze)

Cosa è cambiato: la dashboard osserva **`skills/`** e ricarica da sola quando una skill viene
creata o modificata **fuori** dalla dashboard (shell, `git`, un'altra sessione), con un controllo
periodico di sicurezza (ogni 60 s) per i casi in cui il watcher perde un evento, più
`scripts/restart-dashboard.sh` per riavviare l'istanza **da dentro** un turno dell'agente senza che
il riavvio uccida chi l'ha chiesto (il processo vive nel cgroup del servizio).

Metodo, istanza per istanza: **fusione a tre vie** con base = `658e21b` (ultima versione allineata),
`ours` = codice dell'istanza, `theirs` = principale. Esito: **0 conflitti** su `dashboard.mjs` e
`dashboard.html`; le personalizzazioni dell'ospite restano presenti e attive
(`DASH_LOCK_MODEL=1`, `DASH_THINKING_DISABLED=max`, `DASH_QUOTA_MB=300`). Backup dei file
preesistenti dell'ospite in `/root/updates/20260928-205057-tester07/`.

| file | principale | tester_01 | tester_07 |
|---|---|---|---|
| `dashboard.mjs` | `5a2867521770a5f7` | `5a2867521770a5f7` (identico) | `d6dfe46e5a69259d` (personalizzazioni) |
| `dashboard.html` | `397bb30bfaa8296f` | `397bb30bfaa8296f` (identico) | `a252f6115361dbd4` (personalizzazioni) |
| `media/*.mjs` | **identici nelle tre istanze** | | |

Verifiche eseguite il 2026-09-28: impronta in esecuzione = impronta su disco
(`/api/health.codeHash`) in **tutte e tre**; watcher e controllo periodico presenti nel journal di
ciascuna; creazione e rimozione di una skill da shell rilevate **senza riavvio** su principale,
tester_01 e tester_07; nell'ospite i limiti sono intatti (`POST /api/model` → **403**,
`thinking.disabled = ['max']`, quota 300 MB).

Skill presenti (sono **per istanza**, non si propagano: vanno copiate a mano): **le stesse 5 in
tutte e tre** — `bookforge`, `browser`, `visual-representation`, `report-dataviz`, `design-craft`
(copia del 2026-09-28 verso `tester_01` e `tester_07`, con `chown tester07:tester07` sull'ospite;
rilevate dal watcher **senza riavvio** in tutte le istanze). Nell'ospite la cartella `skills/` occupa
poche decine di KB a fronte di ~313 MB liberi.

### Aggiornamento del 2026-09-28 (secondo) — grafica della dashboard, tutte le istanze

Cosa è cambiato (solo presentazione, nessuna funzione tolta): sistema tipografico a token (16 misure
→ 9), spaziature su griglia 4/8/12/16/24/32, contrasti a norma su etichette e autore dei messaggi,
riga di testo limitata a 74 caratteri, barra di stato su una riga con numeri leggibili
(`291k/1M · 29%`, `↑ 255k · ↓ 178k`, `$0,425`), icona disegnate al posto delle emoji, pensiero
collassato con riga di sintesi, card dei tool con nome, esito e durata, bersagli tattili 32-44px,
raggi ridotti a quattro valori, avviso quando il contesto supera l'85%, costo dell'ultimo turno,
densità comoda/compatta ricordata dal browser.

**Metodo e una lezione.** `tester_01` ha ricevuto una copia diretta (era identico alla base).
Per `tester_07` la fusione a tre vie su `dashboard.html` ha prodotto **2 conflitti reali**: le sue
personalizzazioni non sono solo nel `.env`/`.mjs`, ma anche nel markup — la voce **«spazio»** (quota
disco) nella barra, la funzione `applyLocks(st)` che nasconde il selettore del modello, lo stile
`.select option:disabled` e le opzioni di thinking disabilitate. Il file con i marcatori di conflitto
è stato **scartato subito** (ripristino dal backup fatto prima dell'intervento) e le sei
personalizzazioni sono state **riapplicate a mano** sul file nuovo, adattate ai token
(la voce «spazio» ha ora una sua icona SVG `#i-quota`).

| file | principale | tester_01 | tester_07 |
|---|---|---|---|
| `dashboard.html` | `f4fd99451501bb55` | `f4fd99451501bb55` (identico) | `c2e939881e0bba73` (con personalizzazioni) |
| `dashboard.mjs` | `5a2867521770a5f7` | `5a2867521770a5f7` (identico) | `d6dfe46e5a69259d` |
| `scripts/restart-dashboard.sh` | presente | copiato | copiato (`tester07:tester07`) |

**Non** copiato `scripts/sync-fine-lavoro.sh`: pubblicherebbe sul repository partendo da un clone di
prova, con rischio di commit indesiderati.

Verifiche eseguite nel browser su ogni istanza: 9 voci di barra tutte con icona disegnata, nessun
`<use>` senza simbolo, pensieri collassati con intestazione, card dei tool con nome, pulsante densità
presente, bersaglio più piccolo ≥ 32px, nessuno scorrimento orizzontale; in `tester_07` il modello
resta nascosto e non modificabile (`POST /api/model` → 403) e la voce «spazio» mostra la quota
(`1.5 MB / 300 MB`); impronta del codice in esecuzione = impronta su disco in entrambe.

### Nota sui backup

Il timer automatico `pi-backup.timer` (04:15) è **solo della principale**: `tester_01` e `tester_07`
non hanno un timer di backup, quindi i loro archivi vanno creati a mano (`node backup.mjs` nella
loro cartella, con le loro variabili `DASH_*` — attenzione: eseguirlo dalla sessione della
principale eredita `DASH_*` sbagliate).

## Cosa condividono (attenzione)

1. **Configurazione dell'agente pi** — le istanze `root` (principale e tester_01) leggono
   `/root/.pi/agent`: cambiare modello o chiavi lì cambia entrambe. Solo tester_07 è isolata
   (`PI_CODING_AGENT_DIR=/var/lib/tester07/agent`).
2. **Tool browser** — un solo utente `pi-browser` e un profilo Chrome per sessione: due istanze
   che usano il browser insieme si contendono le sessioni. Una per volta.
3. **Processo Node** — ogni istanza è un processo separato: dopo aver modificato il codice serve
   il riavvio dell'unit (il codice viene caricato all'avvio, non a caldo).

## Perché tester_07 non ha il browser

Il tool invoca `sudo -u pi-browser`, ma l'utente `tester07` non ha regole sudoers: l'attivazione
fallirebbe. Per abilitarlo servirebbe una regola mirata in `/etc/sudoers.d/`, con l'utente
`tester07` limitato al solo wrapper `/usr/local/bin/pbrowser` con `-H` (home di `pi-browser`).
Scelta non fatta di proposito: tiene il sottocliente dentro limiti rigidi.

## Limiti accettati di tester_07

Non è una chroot completa: l'agente può **leggere** file pubblici di sistema (`/etc/hostname`,
`ls /`, `df /`) e vede il disco del server. Non può però leggere le altre istanze (le loro
cartelle sono `700`/`drwx------`), non può scrivere fuori da `/home/tester07` e non può eseguire
comandi di sistema (`systemctl`, `su`, `sudo` assenti dai suoi permessi).

## Propagazione del 2026-10-04 (restyling, progetto, live view, fix diagrammi)

Alle due istanze è stato portato l'aggiornamento della principale: sfondo nero e restyling,
vista 📦 progetto con le cartelle scelte (l'agente le riceve nel contesto), live view fruibile da
telefono (ingrandimento 1:1 e 2×, schermo intero, log che parte chiuso), correzione del
caricamento del sanitizzatore SVG, passi/checklist dei goal accettati anche come testo semplice,
messaggi d'errore più chiari su percorsi e pianificazioni, avvisi sulle regole Agent Skills nella
vista 🧩.

**Cosa è stato copiato**: `dashboard.html`, `dashboard.mjs`, `manifest.webmanifest`, `sw.js`,
tutti i `media/*.mjs` (servono anche `media/svg-sanitize.mjs`, servito al browser, e i moduli
`decision-m-*` che il nuovo `dashboard.mjs` importa all'avvio: senza, il servizio non parte) e le
skill in `skills/` (aggiornata `bookforge`, che ora dice anche *quando* usarla).

**Metodo.** Backup datato in `backups/propagazione-<timestamp>/` di ciascuna istanza (dashboard,
manifest, sw, `.env`, skills) con `IMPRONTE.sha256`. Dal 2026-11-05 i backup hanno un'unica sede,
`/root/pi-harness/backups/` (una sottocartella per tipo, vedi `backups/LEGGIMI.md`): gli storici
delle istanze dei tester stanno in `backups/tester/<utente>/storico-istanza/`, quelli
pre-intervento dell'istanza principale in `backups/per-funzione/`.
- `tester_01`: **copia diretta** — ha una sola riga propria, che è la versione precedente del
  codice, non una personalizzazione.
- `tester_07`: **fusione a tre vie** (`git merge-file` con base `093cd59`, i file nuovi della
  principale come "ours" e i suoi come "theirs"). 8 conflitti nell'HTML e 10 nel `.mjs`, tutti
  risolti prendendo il codice nuovo e conservando le sue personalizzazioni, che il merge aveva per
  il resto già unito da sé: la voce **«spazio»** con l'icona `i-quota`, `option:disabled`,
  `applyLocks(st)` (modello e thinking bloccati), il blocco **quota** nel `.mjs` (`refreshQuota`,
  `quotaInfo`, `ensureQuota`, `quotaChanged`) e la sua variante del prompt che **non** contiene la
  sezione sulla pubblicazione GitHub. Va notato che i due file toccano gli stessi punti
  (`SYSTEM_MEDIA_NOTE`, campo dello stato): è lì che la fusione va guardata con attenzione.

**Scelta per l'ospite.** A `tester_07` è stato aggiunto `DASH_DECISION_M=off` nel suo `.env`: il
codice è allineato, ma la feature che accende il modello locale da ~5,7 GB resta spenta, e la riga
corrispondente **sparisce** dal menu *features* (nel codice: una feature disattivata all'avvio non
mostra un interruttore inerte). La skill `decision-m` non è stata copiata: senza i tool non serve.

**Verifiche**: `/api/state`, `/api/progetto` e `/svg-sanitize.mjs` rispondono 200 su entrambe; la
pagina servita è identica a quella su disco; la copia di prova dell'ospite ha mostrato sfondo nero
(`rgb(0,0,0)`, nessun gradiente), nessun pulsante densità, voce «spazio» (`12.1 MB / 300 MB`),
modello e riga Decision_M nascosti, vista progetto e live view con ingrandimento e schermo intero.
Riavvio: `systemctl restart pi-tester01 pi-tester07` (tester_07 impiega ~25 s ad aprire la porta:
il suo disco dedicato è più lento).

## 2026-10-05 — memoria a lungo termine portata alle due istanze

Portata la memoria (indice BM25, grafo, wiki, atlante) e la scheda **Memoria** dalla principale a
`tester_01` e `tester_07`. Prima di questo passaggio le istanze non avevano né i moduli, né il tool,
né gli hook: erano ferme al codice del 4 ottobre.

**Cosa è stato copiato** (per entrambe): i 9 moduli `media/memoria/*.mjs`, `dashboard.mjs`,
`dashboard.html`, la skill `skills/memoria/SKILL.md`, e una regola di esclusione `.gitignore`
(vedi sotto). Poi la prima ricostruzione **dentro l'istanza** e l'import delle sessioni già su
disco in episodi (`aggiornaDopoSessione`, nessun token speso: sono dati).

**La memoria è per istanza, e non per convenzione**: `ROOT` in `memoria-core.mjs` è ricavato dal
percorso del modulo, quindi ogni istanza indicizza i **propri** file. Nessun dato attraversa le
istanze.

**Metodo.**
- `tester_01`: **copia diretta** (una sola riga propria, la versione vecchia del codice). Risultato:
  186 file, 1139 frammenti, 2 episodi importati, grafo 4 nodi.
- `tester_07`: **fusione a tre vie** con base `64f1975` (l'antenato più vicino, trovato confrontando
  i commit con il suo file: 147 righe di differenza, tutte sue). `git merge-file` ha prodotto
  **1 solo conflitto** — la sezione del prompt — perché le sue personalizzazioni non toccano le zone
  nuove della memoria. Risoluzione: sezione memoria **tenuta** (riscritta senza il riferimento a
  `scripts/sync-fine-lavoro.sh`, che l'ospite non ha) e sezione GitHub **non** ripristinata.
  Conservate e verificate per conteggio: `LOCK_MODEL` 5, `THINKING_DISABLED` 8, `QUOTA_MB` 5,
  `quotaInfo` 2, `ensureQuota` 4, `quotaChanged` 5, `refreshQuota` 5, `fmtBytes` 4 (identiche al
  file precedente). Le uniche righe della principale assenti nel file finale sono la sezione GitHub
  e le 7 righe che le sue personalizzazioni **sostituiscono** di proposito.
- **Esclusioni**: nessuna delle due istanze aveva un `.gitignore`. Poiché è quello il meccanismo che
  tiene fuori dall'indice i file dichiarati, ne è stato creato uno minimo in ciascuna
  (`sessions/`, `backups/`, `node_modules/`, `download/`, `media/uploads/`, `*.log`, i dati della
  memoria) con la stessa eccezione del codice: `media/memoria/episodi/` resta indicizzata.
- **Permessi**: su `tester_07` i file sono di proprietà `tester07` (il servizio gira con quell'utente)
  e la ricostruzione è stata eseguita con `sudo -u tester07`, non come root.

**Verifiche**: `/api/memoria` e `/memoria` rispondono su 8421 e 8422; la ricerca usa il formato
nuovo (ambito dichiarato per frammento); `locked.model = true`, `quota 300 MB / 15,6 MB usati` e
`thinking.max disabilitato` sono ancora attivi sull'ospite; vista Memoria aperta a schermo su
entrambe (screenshot: gli episodi mostrati sono i LORO).
Backup pre-intervento: `backups/propagazione-20261005-201614/` con `IMPRONTE.sha256` (148 file);
dal 2026-11-05 il percorso è `backups/per-funzione/propagazione-20261005-201614/`.

## 2026-10-05 (secondo) — nuova istanza `tester_08`

Creata **tester_08**: identica a `tester_07` per configurazione (codice, skill, limiti, sandbox,
config agente con la **stessa chiave API**) ma **istanza separata**: utente di sistema proprio,
disco proprio, porta propria, credenziali proprie e **dati vuoti** (scelta esplicita: le sessioni,
i media e la memoria della 07 non passano alla 08).

| | **tester_07** | **tester_08** |
|---|---|---|
| cartella | `/home/tester07` | `/home/tester08` |
| utente di sistema | `tester07` (uid 1002) | **`tester08`** (uid 1003) |
| utente dashboard | `tester_07` | `tester_08` |
| porta locale | 8422 | **8423** |
| servizio | `pi-tester07.service` | `pi-tester08.service` |
| host pubblico | `tester07.89-117-59-173.sslip.io`, `htester.universalisproduzioni.it` | `tester08.89-117-59-173.sslip.io` |
| disco | `/var/lib/tester07/disk.img` (360 MB, `LABEL=tester07`) | `/var/lib/tester08/disk.img` (360 MB, `LABEL=tester08`) |
| quota soft | 300 MB | 300 MB |
| config agente | `/var/lib/tester07/agent` | `/var/lib/tester08/agent` (92 MB) |
| `dashboard.mjs` | `0605a50db4bc7b16` | `0605a50db4bc7b16` (identico) |

**Stessa chiave API**: `auth.json` della config agente è stato copiato dalla 07 — stesso contenuto
(impronta `dc31a9ff…d42c9` in entrambe). Nessuna chiave nuova, nessun consumo separato.

**Dati puliti**: `sessions/` e `backups/` vuote, `media/uploads/` vuota, memoria ricostruita sui
propri file (145 file, 879 frammenti, **0 episodi**) e nessuno dei file-dato della 07
(`ask-log.jsonl`, `media/*-prefs.json`, `goals.json`, wiki, `features-tester07.md`).

**Limiti attivi** (identici alla 07): `DASH_LOCK_MODEL=1` → `POST /api/model` risponde **403** e il
selettore del modello è nascosto; `DASH_THINKING_DISABLED=max`; `DASH_QUOTA_MB=300`; sandbox
`ProtectSystem=strict` + `NoNewPrivileges` + `ProtectHome=read-only` con `ReadWritePaths=/home/tester08
/var/lib/tester08/agent`; `DASH_DECISION_M=off` (la riga Decision_M non compare nel menu features).
Come la 07, **non** ha il tool browser (nessuna regola sudoers) né un timer di backup.

**Verifiche eseguite**: `/api/health.codeHash` = impronta su disco (`0605a50db4bc7b16`) e byte
identici alla 07; pagina servita = `dashboard.html` su disco; `locked.model=true`,
`thinking.disabled=['max']`, quota `4,8 MB / 300 MB`; `POST /api/model` → 403; `/api/state`,
`/api/progetto`, `/api/memoria`, `/memoria`, `/svg-sanitize.mjs`, `/login` rispondono; pagina
raggiungibile via HTTPS su `tester08.89-117-59-173.sslip.io` (200); principale, tester_01 e tester_07
non toccate (8420/8421/8422 → 200).

### Isolamento fra le due istanze limitate: due permessi da stringere (fatto)

Trovato e chiuso durante la creazione: gli home e le cartelle di lavoro erano **leggibili fra le due
istanze**. Con `/home/tester07` a `755` e i file `644`, l'utente `tester08` leggeva davvero le
**sessioni della 07** (verificato: `cat` di un `.jsonl` riuscito); allo stesso modo `/var/lib/tester07`
(755) lasciava elencare la config agente dell'altra. Applicato:

| percorso | permessi | perché |
|---|---|---|
| `/home/tester07`, `/home/tester08` | `700 owner` | nessuno attraversa l'home dell'altro |
| `/var/lib/tester07`, `/var/lib/tester08` | `770 root:<utente>` | l'istanza scrive la sua config agente, gli altri non entrano |
| `disk.img` (entrambe) | `600 root` | l'immagine del disco non è leggibile dagli utenti |

Dopo il cambio: `sudo -u tester08 ls /home/tester07` → *Permission denied* (e viceversa), i servizi
`pi-tester07` e `pi-tester08` riavviati e attivi, 8422 e 8423 → 200. **La lezione vale per ogni
istanza futura sotto `/home`**: crearla non basta, i permessi di default di `adduser` non isolano.

## 2026-10-14 — il codice delle due istanze limitate è tornato pari alla principale

**Perché.** Le dashboard di `tester_07` e `tester_08` erano ferme al **5 ottobre** (`dashboard.mjs`
226.466 B, `codeHash 0605a50db4bc7b16`), mentre la principale era dell'11. Le **skill** però erano
state allineate il 12 ottobre: le istanze limitate avevano `immagini` e `video`, che documentano
blocchi e route (```` ```pdf ````, ```` ```video ````, `GET /api/pdf`, `/api/video`, la voce TTS)
**che il loro codice non aveva**. Chiesto «leggi questo PDF» o «mostra il video», l'agente tentava
chiamate inesistenti. È emerso nel controllo chiesto prima di una prova con un potenziale cliente.

**Cosa è stato portato** (identico nelle due istanze): `dashboard.mjs`, `dashboard.html`,
`manifest.webmanifest`, `sw.js`, tutti i `media/*.mjs` (**90 moduli**, 14 dei quali mancavano:
`tts.mjs`, `decision-m-portiere/valuta/paragone-generativo.mjs` e i test nuovi) e i
`media/memoria/*.mjs` (9).

**Metodo — fusione a tre vie, 0 conflitti.** La base è stata trovata confrontando i commit della
principale con i file dell'ospite (quello con la differenza minima, cioè le sole personalizzazioni):
`55b20cb` per `dashboard.mjs` (149 righe di differenza) e `5d005cd` per `dashboard.html` (61).
`git merge-file -p <principale> <base> <ospite>`: **zero marcatori di conflitto** in entrambi i file.
Le personalizzazioni sono conservate con gli stessi conteggi di prima (`LOCK_MODEL` 5,
`THINKING_DISABLED` 8, `QUOTA_MB` 5, `quotaInfo` 2, `ensureQuota` 4, `quotaChanged` 5,
`refreshQuota` 5, `fmtBytes` 4; nell'HTML la voce **«spazio»** con l'icona `i-quota`,
`applyLocks(st)` e `option:disabled`). La **sezione GitHub del prompt non è stata ripristinata**
(le istanze limitate non pubblicano sul repository) e la sezione Decision_M resta com'era, con la
feature spenta (`DASH_DECISION_M=off`).

**Backup.** `/root/updates/20261014-133707-tester07/` e `…-tester08/` (22 MB ciascuno, 665 e 654
file, con `IMPRONTE.sha256`) più una copia essenziale in `backups/propagazione-20261014-133707/`
dentro ogni istanza (dal 2026-11-05 gli storici stanno in
`backups/tester/tester07/storico-istanza/` e `backups/tester/tester08/storico-istanza/`).

| file | prima (entrambe) | dopo (entrambe) |
|---|---|---|
| `dashboard.mjs` | 226.466 B, `0605a50db4bc7b16` | **267.794 B, `493e68bc81a02fad`** |
| `dashboard.html` | 395.466 B | **452.122 B, `4b608e9ac2214a41`** |
| moduli `media/*.mjs` | 76 | **90** (pari alla principale) |

**Verifiche eseguite dopo il riavvio** (su 8422 e 8423): impronta in esecuzione = impronta su disco
(`493e68bc81a02fad`); `/`, `/api/state`, `/api/progetto`, `/api/memoria`, `/memoria`,
`/svg-sanitize.mjs`, `/sw.js`, `/manifest.webmanifest` → 200; `/login` → 303 con cookie di sessione
e 401 con credenziali sbagliate; `POST /api/model` → **403**; `locked.model=true`,
`thinking.disabled=['max']`, quota `24,8 MB` e `23,8 MB` su 1700 MB; `node --check` sul `.mjs` e sui
blocchi `<script>` dell'HTML; **route nuove provate con file veri**: `GET /api/pdf?meta=1` → 200,
`GET /api/pdf?testo=1` → testo estratto con `pdftotext`, `GET /api/video` con `Range: bytes=0-99` →
**206** con `Content-Range`; un turno reale dell'agente su entrambe che legge il PDF e risponde col
blocco ```` ```pdf ````; isolamento incrociato fra le due home ancora chiuso; HTTPS pubblico 401
(TLS valido) su `tester07.89-117-59-173.sslip.io`, `tester08.89-117-59-173.sslip.io` e
`htester.universalisproduzioni.it`; journal senza errori. Lo script di controllo è
`media/verifica-istanze-tester.sh`.

**Ripulito** quanto creato dal collaudo: `prova-lettura.pdf`, `prova-video.mp4`, le sessioni di
prova (nuova sessione **vuota** pronta all'uso) e l'episodio di memoria nato da quei turni; memoria
ricostruita (07: 432 file/3390 frammenti, 08: 430/3376).

**La lezione, per la prossima volta.** La propagazione **non è automatica**: se cambia il codice
della principale, le istanze limitate restano indietro, mentre `scripts/skills-sync-istanze.sh`
continua ad allineare le *skill*. È così che skill e codice possono divergere, ed è un difetto che
si nota solo quando il cliente chiede la funzione promessa dalla skill.

## 2026-11-05 — tre skill nuove (documenti, obiettivi, creare-skill) e il prompt dei goal corretto

**Cosa è stato aggiunto** alla principale e — dove possibile — alle istanze limitate:

| Skill | A cosa serve | Dipendenze |
|---|---|---|
| `documenti` | crea, modifica ed estrae Word/Excel/PowerPoint/PDF | `python-docx`, `openpyxl`, `python-pptx`, `pypdf`, `reportlab`, `pdfplumber` + LibreOffice |
| `obiettivi` | scrive ed esegue i goal della scheda Goal via API (`skills/obiettivi/scripts/goal.sh`) | nessuna (usa l'API della dashboard) |
| `creare-skill` | come si scrive e si verifica una skill in questo harness | nessuna |

Le dipendenze Python sono state installate **a livello di sistema** (`/usr/local/lib/python3.12`,
77 MB) e LibreOffice in `/usr/lib/libreoffice` (313 MB): occupano **zero** nelle home dei tester e
sono leggibili da tutti e quattro le istanze. Le librerie e `soffice` sono state provate **dentro
il sandbox** dei servizi limitati (`ProtectSystem=strict`, `ProtectHome=read-only`, `PrivateTmp`):
la conversione `.docx`/`.pptx` → PDF funziona (resta un warning su Java, irrilevante per l'export).

**Perché non le skill documenti di Anthropic.** `docx`, `pptx`, `xlsx` e `pdf` di
`anthropics/skills` sono «all rights reserved» con divieto di estrazione: `skills/` finisce in un
repository pubblico, quindi non si copiano. `skill-creator` (Apache 2.0) non è stato importato
così com'è perché metà dei suoi script invoca `claude -p`, che qui non esiste: il metodo è stato
riscritto in `creare-skill`.

**Il difetto corretto.** Il prompt di sistema diceva all'agente di «leggere (e se serve riscrivere)»
`media/goals.json`, ma la dashboard tiene i goal in RAM e `saveGoals()` riscrive il file intero:
una scrittura a mano veniva sovrascritta in silenzio alla prima azione dalla UI. Ora il prompt
manda all'API (`POST /api/goals`, con creazione/aggiornamento, `delete` ed `execute`), e lascia il
file alla sola consultazione.

**Propagazione.** `scripts/skills-sync-istanze.sh` ha una nuova opzione `--solo nome[,nome]`:
serve a copiare **una** skill senza allineare per forza le altre divergenze (che possono essere
varianti volute). Con `--solo obiettivi,documenti,creare-skill` le tre skill sono arrivate a
`tester_07` e `tester_08` (proprietario `testerXX:testerXX`, symlink delle globali rifatti, zero
collisioni). A `tester_01`, che condivide la `HOME` di root, sono arrivati i tre symlink in
`/root/.agents/skills`. Il prompt corretto è stato applicato con la stessa patch ai quattro
`dashboard.mjs` (il blocco era identico, `md5 c871cfdbb7b32761e939358e3c4dba9f`): niente fusione a
tre vie.

**Lasciato di proposito com'era**: `social-connect` e `social-publish` mancano ancora sui tester
(non hanno credenziali Meta, sarebbero due voci di menu in più) e `timestral` resta la loro
variante. Non è una dimenticanza: si allineano quando servirà.

**Verifiche eseguite.** `check-skills` 96 ok / 0 falliti (32 skill); `test-skill-collisioni` senza
problemi introdotti (restano i 7 preesistenti nelle globali di root); `test-functions` 76 ok;
`test-hardening` 35 ok; `goal.sh` provato end-to-end (creato, completato, archiviato, eliminato, e
`goals.json` tornato `[]`); i quattro formati generati e riaperti con `verifica.py`; conversioni
`soffice` da `.docx` e `.pptx`; `goal.sh`, `verifica.py` e la generazione dei documenti provati
**come utente `tester07`** nella sua `media/`; `codeHash` di `/api/health` uguale alla sha256 del
file in esecuzione su entrambe le istanze limitate.

**Resta da fare**: `pi-dashboard` non è stata riavviata (avrebbe interrotto la sessione che stava
facendo il lavoro): il prompt nuovo è su disco ma entra in vigore al
`bash scripts/restart-dashboard.sh`.

## 2026-11-05 (secondo) — intestazioni di sicurezza, collisioni allineate, `media/` riordinata, guardia sullo spazio

Chiusura delle quattro raccomandazioni dell'audit dello stesso giorno (`media/audit-2026-11-05.md`).

**1. Intestazioni di sicurezza su Caddy** — applicate con uno snippet `(sicurezza_harness)` importato
nei sei blocchi dell'agente (non in `cpa`, che ha le sue). Presenti e verificate dal dominio
pubblico: `Strict-Transport-Security` (6 mesi, senza preload), `X-Content-Type-Options: nosniff`,
`X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`,
`Permissions-Policy` (camera/microfono/geolocalizzazione/USB/pagamenti, nessuna usata dalla pagina),
via `Server`, `Content-Security-Policy` tarata sulle risorse che la pagina usa davvero: script e
stili inline (la dashboard ne ha), `img-src 'self' data: blob:` (le anteprime passano da Blob URL e
da `/api/image`), `media-src` idem, `connect-src 'self'` (tutti i `fetch` sono relativi, l'unico
`EventSource` è `/events`), `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`,
`form-action 'self'`. Applicate in **due fasi** (prima le intestazioni innocue, poi la CSP) con
`caddy validate` e reload graduale prima di ogni passaggio; dopo ognuna provate dal dominio
pubblico: `/`, `/api/health`, `/api/state`, `/api/image`, `/api/download` (36 KB), `/svg-sanitize.mjs`,
`/sw.js`, `/manifest.webmanifest`, SSE `/events`. Backup: `/etc/caddy/Caddyfile.bak-audit-<data>`,
per tornare indietro basta ripristinarlo e ricaricare.
**Limite dichiarato**: la verifica è statica (inventario delle risorse) più test degli endpoint, non
con un browser reale — l'agente di questa sessione non ha il tool `browser`.

**2. Collisioni fra globali e `skills/`** — erano 7. Le copie globali erano **più nuove** (13–14 ott
contro 11–12) e contenevano correzioni reali (nuove opzioni `snapshot --frames/--range`, il carve
della voiceover in `product-launch-video`, percorsi e test aggiornati): `scripts/skills-globali-ripulisci.sh --allinea`
le ha portate in `skills/` (backup in `/root/skills-globali-backup-<data>`) e ha sostituito ogni
copia reale con un symlink. Le 6 skill aggiornate sono state propagate a `tester_07` e `tester_08`
con `skills-sync-istanze.sh --applica --solo …`. `test-skill-collisioni` ora dice *nessuna
collisione*.

**3. `media/` riordinata** — 22 script una-tantum (`apply-*`, `spike-*`, `probe-*`,
`update-goal-*`, `create-goal-*`, `build-goal`, `fix-progress`) spostati in `media/archivio/` con
`git mv` e un `LEGGIMI.md` che spiega cosa sono. **Non** sono stati toccati i file usati davvero:
`ui-proxy-test.mjs` (lo lancia `checkup-live-view`), `make-test-pdf.mjs`, `svg-demo-*` e
`create-goal-opt`/`probe-stream` (citati in `docs/MANUALE.md`). Gate verde dopo lo spostamento.

**4. Spazio su disco** — sulla principale non esisteva alcun tetto (la quota è una funzione
dell'ospite). Aggiunta una guardia che, **prima** di accettare un file (`/api/upload`,
`/api/chat/upload`, `/api/skills/upload`, `/api/skills/upload-zip`, `POST /api/file`), controlla lo
spazio libero e risponde `507` sotto `DASH_MIN_FREE_MB` (default 1024 MB); il valore è esposto da
`/api/health` come `spazioLiberoMB`. Verificata nei due versi: con la soglia normale gli upload
restano `200`, con una soglia artificialmente alta diventano `507` e il file non viene creato.
**Test di durata**: invece di aggiungere carico sintetico, `media/sorveglia-risorse.mjs` legge ogni
minuto RSS/CPU/file descriptor delle quattro istanze, lo spazio libero, la dimensione di `media/` e
l'impronta del codice, e rileva i riavvii inattesi (PID o `codeHash` cambiati). Avviato come unità
transitoria per 24 ore (`sorveglia-risorse`, `RuntimeMaxSec=1d`), CSV in `/root/risorse-<data>.csv`.
