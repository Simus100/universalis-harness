# Chiave personale (Claude / Anthropic)

Una voce in più nel pannello **🔑 chiavi**: chi vuole provare l'harness con il proprio credito
Anthropic incolla lì la sua chiave di Claude e nel selettore dei modelli compare **una sola**
voce, `chiave personale!`, che usa **Claude Opus 5.6**. Aggiunta il 25/12/2026 su richiesta
dell'utente («provvisoriamente, con il modello più evoluto possibile»).

## Come si usa

1. Pannello **🔑 chiavi** → card **API key personale (Claude / Anthropic)** → incolla la chiave
   (da https://console.anthropic.com/settings/keys) → **verifica e salva**.
2. La chiave viene provata con una chiamata di sola lettura (`GET /v1/models`, header `x-api-key`
   + `anthropic-version`) e salvata in `~/.pi/agent/auth.json` (0600, fuori dal repository) sotto
   l'id del provider `chiave-personale`.
3. Il modello entra subito nel selettore in alto: etichetta `chiave personale!`, provider
   `chiave-personale`, id `claude-opus-5-6`. Non serve riavviare.
4. Per spegnerla: **rimuovi dal file** nella stessa card (toglie la voce da `auth.json`; se la
   chiave arriva da `CHIAVE_PERSONALE_API_KEY` nell'ambiente, quella resta).

Da riga di comando:

```bash
node scripts/onboarding-provider.mjs              # stato: la chiave c'è? il provider è in models.json?
node scripts/onboarding-provider.mjs --personale  # scrive il blocco in ~/.pi/agent/models.json
node scripts/onboarding-provider.mjs --verifica   # la chiave risponde e Opus 5.6 è fra i modelli?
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
- **Costi dichiarati, non inventati**: listino Anthropic del 25/12/2026 per `claude-opus-5-6`
  (rilasciato il 21/12/2026): input $4 / output $20 per MTok, cache hit $0,20, scrittura cache 5
  minuti $5, contesto 1M, uscita massima 128K. È il modello **più caro** del catalogo: una
  conversazione lunga si paga a prezzo pieno sul proprio account.
- **Thinking adattivo**: Opus 5.6 ha il thinking sempre acceso e lo si regola con `effort`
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

- La verifica dice se la chiave **funziona** e se l'account **elenca** `claude-opus-5-6`; non fa una
  generazione di prova (costa). Se il modello risponde 404 in chat, il motivo è l'accesso
  dell'account al modello, non la chiave.
- La spesa dell'account Anthropic non è tracciata dalla barra dei costi dell'harness: quella
  legge l'`usage` della risposta, ma il credito è fuori dall'harness.
- «Provvisoria»: la chiave resta in `auth.json` finché non la si rimuove. Chi la incolla sappia che
  qualsiasi processo dell'utente che gira sulla macchina può leggerla (è un file 0600 dello stesso
  utente, come le altre chiavi dell'harness).
