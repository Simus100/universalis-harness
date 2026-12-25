# Chiave personale (Claude / Anthropic)

Una voce in più nel pannello **🔑 chiavi**: chi vuole provare l'harness con il proprio credito
Anthropic incolla lì la sua chiave e nel selettore dei modelli compare **una sola** voce,
`chiave personale!`, che usa **Claude Opus 5.5** (`claude-opus-5-5`, il modello più capace fra
quelli che il gateway serve davvero). Aggiunta il 25/12/2026 su richiesta
dell'utente («provvisoriamente, con il modello più evoluto possibile»).

## Il servizio terzo: VenusAPI

La chiave in uso **non è** della console Anthropic: è emessa da **VenusAPI** (`https://api.venusapi.dev`),
un gateway «New API» che rivende Claude con il protocollo nativo Anthropic (`POST /v1/messages`) e,
sulla stessa host, con quello OpenAI (`/v1/...`). Per questo il `baseUrl` del provider è
`https://api.venusapi.dev` (senza `/v1`: il client ci aggiunge `/v1/messages`) e non
`api.anthropic.com` — con l'id ufficiale la chiave rispondeva 401 (`invalid x-api-key`).

- Modelli esposti: si guarda `GET /v1/models` (i 34 id che il gateway **serve**), non
  `/api/pricing` — quello elenca anche modelli senza canale attivo. Il 25/12/2026 sera
  `claude-opus-5-6` era ancora nel listino ma la chiamata rispondeva `503 model_not_found`
  («No available channel…»), quindi il provider è passato a `claude-opus-5-5`, che risponde 200.
- Prezzi: l'istanza applica un moltiplicatore di gruppo (`group_ratio`: `default` ×1.5, `vip` ×1.2,
  `x6` ×3). La barra dei costi dell'harness usa il listino del gateway ($4/$20, cache 0,20/5 per
  MTok, identico per 5.5 e 5.6) e quindi **sottostima** del moltiplicatore. Il credito vero si
  guarda nella console del servizio.
- Autenticazione: `x-api-key` è valido su `/v1/messages` (protocollo Anthropic) e anche
  `Authorization: Bearer`; `/v1/models` accetta Bearer. La verifica in dashboard prova il primo
  header e, solo se risponde 401/403, il secondo — così una chiave buona non viene rifiutata per
  l'header sbagliato.

## Come si usa

1. Pannello **🔑 chiavi** → card **API key personale (Claude via VenusAPI)** → incolla la chiave
   (dalla console del servizio, https://api.venusapi.dev/) → **verifica e salva**.
2. La chiave viene provata con una chiamata di sola lettura (`GET /v1/models`, header `x-api-key`
   o `Authorization: Bearer`) e salvata in `~/.pi/agent/auth.json` (0600, fuori dal repository)
   sotto l'id del provider `chiave-personale`.
3. Il modello entra subito nel selettore in alto: etichetta `chiave personale!`, provider
   `chiave-personale`, id `claude-opus-5-5`. Non serve riavviare (dopo un cambio di **codice** del
   blocco sì: il runtime legge `models.json` all'avvio).
4. Per spegnerla: **rimuovi dal file** nella stessa card (toglie la voce da `auth.json`; se la
   chiave arriva da `CHIAVE_PERSONALE_API_KEY` nell'ambiente, quella resta).

Da riga di comando:

```bash
node scripts/onboarding-provider.mjs              # stato: la chiave c'è? il provider è in models.json?
node scripts/onboarding-provider.mjs --personale  # scrive il blocco in ~/.pi/agent/models.json
node scripts/onboarding-provider.mjs --verifica   # la chiave risponde e il modello è fra i serviti?
```

## Perché così

- **Un provider con un id suo** (`chiave-personale`, non `anthropic`): la chiave non si mescola con
  un eventuale account Anthropic del runtime e nel selettore non compaiono i modelli built-in di
  quel provider (opus 4.5, sonnet, haiku). Una voce sola, quella voluta.
- **Una voce sola, il modello più caro**: è quello che l'utente ha chiesto («automaticamente il
  modello più costoso»). Chi vuole un Claude più economico oggi deve aggiungerlo a
  `configChiavePersonale()` in `media/providers.mjs` — è codice, non configurazione nascosta.
- **Niente segreti nel repository**: in `models.json` va solo il blocco del provider; la chiave sta
  in `auth.json`, che è fuori da git.
- **Costi dichiarati, non inventati**: listino del gateway del 25/12/2026 per `claude-opus-5-5`
  (rilasciato il 21/12/2026): input $4 / output $20 per MTok, cache hit $0,20, scrittura cache 5
  minuti $5, contesto 1M, uscita massima 128K. È il modello **più caro** del catalogo: una
  conversazione lunga si paga a prezzo pieno, moltiplicatore del gateway compreso, sul proprio
  credito.
- **Se domani la chiave fosse della console Anthropic**: basta cambiare `CHIAVE_PERSONALE.baseUrl`
  in `media/providers.mjs` a `https://api.anthropic.com` (e rigenerare il blocco con
  `--personale`): il resto non cambia.
- **Thinking adattivo**: Opus 5.5 ha il thinking sempre acceso e lo si regola con `effort`
  (`low`/`medium`/`high`/`xhigh`/`max`). Nel blocco `thinkingLevelMap` dichiara `off: null` (non
  esiste) e `xhigh`/`max` espliciti; `compat` è quello dei modelli Anthropic built-in del runtime
  (verificato su `claude-opus-5`), altrimenti il request parlerebbe il dialetto legacy del thinking.

## Dove sta il codice

| file | cosa |
|---|---|
| `media/providers.mjs` | `CHIAVE_PERSONALE` (id, modello, etichetta), `configChiavePersonale()` (blocco `models.json`), la voce in `PROVIDER_GESTITI`, l'ordine nel selettore |
| `dashboard.mjs` | verifica `anthropic` in `verificaProviderKey`, `assicuraProviderChiavePersonale()` (scrive il blocco all'avvio e al salvataggio della chiave), l'avviso se l'account non elenca Opus 5.6 |
| `dashboard.html` | vista «chiavi»: la card nasce dall'elenco dei provider, nessun codice dedicato |
| `scripts/onboarding-provider.mjs` | `--personale`, incluso in `--tutto`, e il controllo in `--verifica` |
| `media/test-chiave-personale.mjs` | test offline: una voce sola, costi e compat del blocco, nessun segreto, ordine nel selettore |

## Limiti noti

- La verifica dice se la chiave **funziona** e se il servizio **elenca** `claude-opus-5-5`; non fa
  una generazione di prova (costa). L'elenco da solo non garantisce la chiamata: un modello può
  stare in `/api/pricing` e non avere un canale (è quello che è successo a 5.6). Il controllo che
  conta è una `POST /v1/messages` minima: se risponde 503 `model_not_found`, il gateway non lo serve.
- La spesa dell'account Anthropic non è tracciata dalla barra dei costi dell'harness: quella
  legge l'`usage` della risposta, ma il credito è fuori dall'harness.
- «Provvisoria»: la chiave resta in `auth.json` finché non la si rimuove. Chi la incolla sappia che
  qualsiasi processo dell'utente che gira sulla macchina può leggerla (è un file 0600 dello stesso
  utente, come le altre chiavi dell'harness).
