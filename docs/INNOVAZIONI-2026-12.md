# Innovazioni 2026 (15/12/2026) — cosa è stato portato nell'harness

Sei tecnologie che la ricerca sull'«agent harness engineering» di dicembre 2026 indica come
standard, applicate qui. Ogni voce: dove sta, come si governa, come si verifica, e cosa costava.

| # | Cosa | File | Comando d'interruttore |
|---|---|---|---|
| 1 | Context editing + compattazione automatica | `media/context-editing.mjs`, `dashboard.mjs` | `DASH_EDITING=off`, `DASH_COMPATTA_AUTO=off` |
| 2 | Memoria ibrida (BM25 + embedding) | `media/memoria/memoria-embedding.mjs` | senza `GEMINI_API_KEY` resta BM25 |
| 3 | Schema strict dei tool | `media/tool-strict.mjs` (+ 5 file dei tool) | `STRICT_TOOL_NAMES` |
| 4 | Memoria versionata in git | `media/memoria-versiona.sh` + timer `memoria-versiona.timer` | `systemctl list-timers memoria-versiona` |
| 5 | Il modello vede il suo budget | `dashboard.mjs` (`rigaBudget`) + `media/contesto-tool.mjs` | — |
| 6 | Client MCP (stdio) | `media/mcp-client.mjs`, `media/mcp-tool.mjs`, config `media/mcp.json` | nessun `mcp.json` → niente tool |

## 1. Context editing e compattazione automatica

*Evento `context` del SDK* (gira prima di ogni chiamata al modello). Se il contesto è oltre il
50% della finestra E il risparmio supera 20.000 token, i risultati dei tool più vecchi (tutti
tranne gli ultimi 3) vengono sostituiti da un segnaposto; il resto della conversazione resta
intatto. Il limite serve a non invalidare la cache del prefisso per pochi spiccioli (il prefisso
cambia → prezzo pieno 0,30 $/Mtok invece di 0,006).

Soglie: `DASH_EDITING_SOGLIA` (frazione, default 0.5), `DASH_EDITING_MINIMO` (token, 20000).
Compattazione automatica: a fine turno, se il contesto ≥ 300.000 token (o ≥ 60% della finestra,
il più basso dei due) parte `session.compact()` una volta. `DASH_COMPATTA_SOGLIA`,
`DASH_COMPATTA_PERCENTO`, `DASH_COMPATTA_AUTO=off`.

Test: `media/test-context-editing.mjs` (15 casi, soglia, esclusioni, idempotenza).

## 2. Memoria ibrida (semantica + BM25)

`gemini-embedding-001`, 256 dimensioni, `taskType` RETRIEVAL_DOCUMENT per i frammenti e
RETRIEVAL_QUERY per la domanda. Vettori in `embedding-vettori.f32` (5,9 MB, ignorato da git),
metadati in `embedding-meta.json`. Aggiornamento incrementale:

    node media/memoria/memoria-embedding-cli.mjs          # solo i frammenti nuovi/cambiati
    node media/memoria/memoria-embedding-cli.mjs --stato

Ricostruzione completa: 6.006 frammenti in ~5 min (pacing 3.000/min per la quota Google),
~0,17 $. **Se l'indice non c'è, o l'API dice no, la ricerca torna al BM25 senza errori**
(`cercaSemantica` ritorna `[]`).

Come si fonde: se il BM25 non trova nulla → si usa la semantica (è il caso in cui serve); se il
BM25 ha risultati → si aggiungono SOLO i frammenti che il BM25 non vede, con punteggio ≤ metà
del migliore, così la soglia di pertinenza di `pacchetto()` (45% del migliore) resta valida.
Misura di sanità: una query con il testo di un frammento ritrova se stessa (coseno 0,95).

## 3. Schema strict dei tool

`constrainedSampling: { type: "json_schema", strict: "prefer" }` sui tool il cui schema supera
la trasformazione del SDK (`makeStrictJsonSchema`: tutte le proprietà obbligatorie, `null` per
quelle facoltative, `additionalProperties: false`). Elenco in `STRICT_TOOL_NAMES`.
`decision_m` e `gemini_decision` restano fuori: lo schema ha `anyOf` fra oggetti e il SDK
ricade da sé sullo schema normale.
Test: `media/test-tool-strict.mjs` (verifica anche che `resolveJsonSchemaStrictSampling`
dica sì per ognuno).

## 4. Memoria versionata in git

`media/memoria-versiona.sh` → repository separato `backups/memoria.git` (git-dir fuori dal
work tree, così non entra nel repo pubblico dell'harness). Si versiona `media/memoria/episodi/`
(la parte non rigenerabile); indice, grafo e wiki sono derivati e restano fuori.
Timer: `memoria-versiona.timer` alle 03:20 (`OnCalendar=*-*-* 03:20`), `Persistent=true`.

    git --git-dir=backups/memoria.git --work-tree=media/memoria log --oneline
    git --git-dir=backups/memoria.git --work-tree=media/memoria checkout HEAD~1 -- episodi/<file>

## 5. Il metro di budget

In coda al messaggio dell'utente, a ogni turno: `[budget] contesto N token (P% della finestra) ·
ultimo turno X s, Y $`, e sopra il 60% un invito a compattare. Sta in CODA e non nel prefisso
(il prefisso deve restare stabile per la cache).
Tool aggiuntivo `contesto`: `azione=stato` dà i numeri; `azione=compatta` chiama `ctx.compact()`.

## 6. Client MCP

`media/mcp-client.mjs`: JSON-RPC 2.0 su stdio — `initialize`, `notifications/initialized`,
`tools/list`, `tools/call` (niente resources/prompts/sampling/HTTP: sottoinsieme dichiarato).
Configurazione `media/mcp.json`:

    { "servers": { "filesystem": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "/srv"] } } }

I tool entrano come `mcp_<server>_<tool>` (nome sanificato, max 64 caratteri). La factory è
asincrona (il SDK la attende) e un server che non parte non impedisce agli altri di partire.
Nessun `mcp.json` → nessun processo, nessun tool, nessun token speso in descrizioni.
Test: `media/test-mcp-client.mjs` (server MCP finto + server rotto).

## Backup e ripristino (prima di questa modifica)

`backups/pre-innovazioni-20261215-195221.bundle` (git bundle completo) e
`backups/pre-innovazioni-20261215-195221.tar.gz` (working tree, senza .git/node_modules/sessions).
Ripristino: `git bundle verify …bundle` + `git clone`. Il tar si scompatta sopra la root.
