#!/usr/bin/env node
/**
 * Test OFFLINE del provider «chiave personale» (la chiave Claude incollata dall'utente).
 *
 * Perché esiste: da questa voce dipende la spesa dell'utente — è il modello più caro del
 * catalogo — e se il blocco scritto in models.json fosse sbagliato il selettore o non lo
 * mostrerebbe o mostrerebbe venti modelli Anthropic invece di uno.
 *
 * Cosa deve restare vero:
 *  - nel selettore c'è UNA voce, con l'etichetta «chiave personale!», che punta a Opus 5.5;
 *  - il blocco models.json non contiene segreti (la chiave sta in auth.json) e descrive un
 *    modello Anthropic vero: costi, contesto, thinking adattivo, compat;
 *  - la voce viene per prima nell'ordine del selettore, anche se il provider attivo è un altro;
 *  - i livelli di thinking offerti in chat sono quelli veri (low/medium/high/xhigh/max), non
 *    solo xhigh/max: senza quel filtro la chat obbligava Opus a pensare sempre al massimo;
 *  - il pannello «chiavi» sa gestire il provider (verifica anthropic, dove trovare la chiave).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CHIAVE_PERSONALE,
  PROVIDER_GESTITI,
  configChiavePersonale,
  etichettaModello,
  isChatModel,
  livelliThinkingSupportati,
  modelloUtilizzabile,
  ordinaModelli,
} from "./providers.mjs";

test("una solo voce: «chiave personale!» su Claude Opus 5.5", () => {
  assert.equal(CHIAVE_PERSONALE.provider, "chiave-personale");
  assert.equal(CHIAVE_PERSONALE.modello, "claude-opus-5-5");
  assert.equal(CHIAVE_PERSONALE.etichetta, "chiave personale!");
  // l'id del provider NON è «anthropic»: così i modelli built-in di quel provider non si mescolano
  assert.notEqual(CHIAVE_PERSONALE.provider, "anthropic");
});

test("il blocco models.json è completo e senza segreti", () => {
  const cfg = configChiavePersonale();
  assert.equal(cfg.api, "anthropic-messages");
  // la chiave è di un servizio terzo (VenusAPI, gateway «New API»): base URL diversa da api.anthropic.com
  assert.equal(cfg.baseUrl, "https://api.venusapi.dev");
  assert.equal(CHIAVE_PERSONALE.baseUrl, cfg.baseUrl);
  // niente /v1 nel baseUrl: il client Anthropic ci aggiunge /v1/messages (con /v1 darebbe /v1/v1/messages)
  assert.equal(/\/v1\/?$/.test(cfg.baseUrl), false);
  assert.equal("apiKey" in cfg, false, "nessun apiKey: la chiave sta in auth.json");
  assert.equal(cfg.models.length, 1);
  const m = cfg.models[0];
  assert.equal(m.id, "claude-opus-5-5");
  assert.equal(m.name, "chiave personale!");
  assert.equal(etichettaModello(m), "chiave personale!", "l'etichetta nel selettore è quella voluta");
  assert.equal(m.reasoning, true);
  assert.deepEqual(m.input, ["text", "image"]);
  assert.equal(m.contextWindow, 1000000);
  assert.equal(m.maxTokens, 128000);
  // listino del gateway 25/12/2026: Opus 5.5 a $4/$20, cache $0,20 e $5 per MTok
  assert.deepEqual(m.cost, { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 });
  // il thinking di Opus 5.5 è adattivo e sempre acceso: «off» non esiste, xhigh/max si dichiarano
  assert.equal(m.thinkingLevelMap.off, null);
  assert.equal(m.thinkingLevelMap.xhigh, "xhigh");
  assert.equal(m.thinkingLevelMap.max, "max");
  // compat dei modelli Anthropic built-in: senza, il request parlerebbe il dialetto legacy
  assert.equal(m.compat.forceAdaptiveThinking, true);
  assert.equal(m.compat.supportsStrictTools, true);
  assert.equal(m.compat.supportsTemperature, false);
  // nessun segreto da nessuna parte nel blocco
  assert.equal(/sk-ant-|apiKey/i.test(JSON.stringify(cfg)), false);
});

test("il modello entra nel selettore e sta in cima", () => {
  const m = { id: CHIAVE_PERSONALE.modello, provider: CHIAVE_PERSONALE.provider, name: CHIAVE_PERSONALE.etichetta };
  assert.equal(isChatModel(m), true, "è un modello da chat");
  assert.equal(modelloUtilizzabile(m), true, "nessuna restrizione di account come per Codex");
  const ordinati = ordinaModelli(
    [
      { id: "deepseek-flash", provider: "deepseek" },
      { id: "gemini-4-neon", provider: "google" },
      m,
    ],
    "deepseek",
  );
  // la regola è «prima il provider che sta lavorando»: con DeepSeek attivo, la chiave personale
  // è comunque la prima dei provider non attivi (prima di Google e del resto di DeepSeek)
  assert.equal(ordinati[0].provider, "deepseek");
  assert.equal(ordinati[1].provider, CHIAVE_PERSONALE.provider);
  assert.equal(ordinati.at(-1).provider, "google");
  // e con il provider attivo, resta prima di tutti
  const conAttivo = ordinaModelli([{ id: "deepseek-flash", provider: "deepseek" }, m], CHIAVE_PERSONALE.provider);
  assert.equal(conAttivo[0].provider, CHIAVE_PERSONALE.provider);
});

test("i livelli di thinking offerti in chat sono quelli veri", () => {
  const m = configChiavePersonale().models[0];
  // La mappa dichiara solo off:null, minimal:null, xhigh, max: low/medium/high valgono per
  // default (come fa il runtime). Prima la dashboard li scartava perché non erano in mappa e
  // offriva solo xhigh/max: al cambio modello il livello veniva «riportato» a xhigh.
  assert.deepEqual(livelliThinkingSupportati(m), ["low", "medium", "high", "xhigh", "max"]);
  // modello con mappa completa (come DeepSeek-Flash): i null tolgono, il resto resta
  assert.deepEqual(
    livelliThinkingSupportati({ reasoning: true, thinkingLevelMap: { off: null, minimal: null, medium: null, xhigh: null, max: "max" } }),
    ["low", "high", "max"],
  );
  // senza mappa si offrono tutti i livelli; un modello non reasoning ha il solo off
  assert.deepEqual(livelliThinkingSupportati({ reasoning: true }), ["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
  assert.deepEqual(livelliThinkingSupportati({ reasoning: false }), ["off"]);
});

test("il pannello «chiavi» sa gestire la chiave personale", () => {
  const p = PROVIDER_GESTITI.find((x) => x.id === CHIAVE_PERSONALE.provider);
  assert.ok(p, "il provider è nell'elenco gestito dal pannello");
  assert.equal(p.verifica, "anthropic", "la verifica usa x-api-key, non Bearer");
  assert.equal(p.baseUrl, "https://api.venusapi.dev");
  assert.equal(p.modelloAtteso, CHIAVE_PERSONALE.modello);
  assert.equal(p.envVar, "CHIAVE_PERSONALE_API_KEY");
  assert.ok(p.dove.startsWith("https://"), "un link dove prendere la chiave");
  assert.ok(p.nota.includes(CHIAVE_PERSONALE.etichetta), "la nota dice come si chiama nel selettore");
  // gli altri provider del pannello restano dove sono
  assert.deepEqual(PROVIDER_GESTITI.map((x) => x.id), ["chiave-personale", "google", "deepseek"]);
});
