#!/usr/bin/env node
/**
 * Test OFFLINE della mappa (`docs/MAPPA.md`): il documento generato da
 * `scripts/mappa-dashboard.mjs` non deve mentire.
 *
 * Perché esiste: un indice scritto a mano invecchia al primo commit, e a quel punto peggio che
 * non averlo — ci si fida e si cerca nella riga sbagliata. Qui si rigenera la mappa in memoria e
 * si confronta con quella scritta su disco: se qualcuno aggiunge o toglie una funzione, una
 * sezione, una globale, una rotta o un modulo e non rigenera il documento, il gate lo dice.
 * Le righe citate NON sono confrontate (deriverebbero a ogni riga aggiunta): valgono come
 * «dove guardare», il nome è il contratto.
 *
 * Uso: node media/test-mappa.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { RADICE, genera } from "../scripts/mappa-dashboard.mjs";

const percorso = join(RADICE, "docs", "MAPPA.md");
const documento = existsSync(percorso) ? readFileSync(percorso, "utf8") : "";
const { dati } = genera();
const RIGENERA = "rigenera la mappa: node scripts/mappa-dashboard.mjs";

/** Le righe di tabella che stanno sotto un'intestazione `### testo`. */
function tabella(titolo) {
  const i = documento.indexOf(titolo);
  if (i === -1) return [];
  const resto = documento.slice(i + titolo.length).split("\n");
  const righe = [];
  let visteSeparatore = false;
  for (const riga of resto.slice(1)) {
    if (!riga.startsWith("|")) {
      if (righe.length) break;
      continue; // ancora il titolo o una riga vuota
    }
    if (/^\|[\s:|-]+\|$/.test(riga)) {
      visteSeparatore = true;
      continue;
    }
    if (visteSeparatore) righe.push(riga.split("|").slice(1, -1).map((c) => c.trim()));
  }
  return righe;
}

const senzaBacktick = (s) => s.replace(/`/g, "").trim();
const insieme = (v) =>
  new Set(Array.isArray(v) ? v : [...v].sort());

/** Nessuna differenza fra ciò che la mappa scrive e ciò che il sorgente contiene. */
function differenza(attesi, scritti, cosa) {
  const A = insieme(attesi);
  const S = insieme(scritti);
  const mancanti = [...A].filter((x) => !S.has(x));
  const inPiu = [...S].filter((x) => !A.has(x));
  assert.deepEqual(
    { mancanti, inPiu },
    { mancanti: [], inPiu: [] },
    `${cosa}: la mappa non è allineata al sorgente — ${RIGENERA}` +
      (mancanti.length ? ` · mancanti: ${mancanti.slice(0, 5).join(", ")}` : "") +
      (inPiu.length ? ` · in più: ${inPiu.slice(0, 5).join(", ")}` : ""),
  );
}

test("la mappa esiste ed è generata (intestazione del generatore)", () => {
  assert.ok(documento.length > 2000, `docs/MAPPA.md mancante o vuota — ${RIGENERA}`);
  assert.match(documento, /GENERATO da scripts\/mappa-dashboard\.mjs/);
});

test("le sezioni di dashboard.mjs nella mappa sono esattamente quelle del sorgente", () => {
  const scritti = tabella(`## dashboard.mjs — sezioni (${dati.sezioni.length})`).map((c) => c[2]);
  assert.ok(scritti.length > 0, `tabella delle sezioni non trovata — ${RIGENERA}`);
  differenza(dati.sezioni, scritti, "sezioni");
});

test("le funzioni di primo livello nella mappa sono esattamente quelle del sorgente", () => {
  const scritti = tabella(`## dashboard.mjs — funzioni di primo livello (${dati.funzioni.length})`).map((c) =>
    senzaBacktick(c[2]),
  );
  assert.ok(scritti.length > 0, `tabella delle funzioni non trovata — ${RIGENERA}`);
  differenza(dati.funzioni, scritti, "funzioni");
});

test("le globali mutabili nella mappa sono esattamente quelle del sorgente", () => {
  const scritti = tabella(`## dashboard.mjs — globali mutabili (${dati.globali.length})`).map((c) =>
    senzaBacktick(c[1]),
  );
  assert.ok(scritti.length > 0, `tabella delle globali non trovata — ${RIGENERA}`);
  differenza(dati.globali, scritti, "globali");
});

test("le costanti di primo livello nella mappa sono esattamente quelle del sorgente", () => {
  const scritti = tabella(`## dashboard.mjs — costanti di primo livello (${dati.costanti.length})`).map((c) =>
    senzaBacktick(c[1]),
  );
  assert.ok(scritti.length > 0, `tabella delle costanti non trovata — ${RIGENERA}`);
  differenza(dati.costanti, scritti, "costanti");
});

test("le rotte API nella mappa sono esattamente quelle riconosciute nel sorgente", () => {
  const scritti = tabella(`## dashboard.mjs — rotte API (${dati.rotte.length})`).map((c) => senzaBacktick(c[1]));
  assert.ok(scritti.length > 0, `tabella delle rotte non trovata — ${RIGENERA}`);
  differenza(dati.rotte, scritti, "rotte");
});

test("le funzioni del JavaScript del frontend nella mappa sono quelle del sorgente", () => {
  const scritti = tabella(
    `### frontend — funzioni del JavaScript (${dati.funzioniFrontend.length})`,
  ).map((c) => senzaBacktick(c[1]));
  assert.ok(scritti.length > 0, `tabella delle funzioni del frontend non trovata — ${RIGENERA}`);
  differenza(dati.funzioniFrontend, scritti, "funzioni del frontend");
});

test("ogni modulo media/*.mjs citato nella mappa esiste su disco", () => {
  const righe = tabella(`## media/*.mjs — i moduli già fuori dal monolite (${dati.moduli})`);
  assert.ok(righe.length > 0, `tabella dei moduli non trovata — ${RIGENERA}`);
  const inesistenti = righe.map((c) => senzaBacktick(c[0])).filter((f) => !existsSync(join(RADICE, f)));
  assert.deepEqual(inesistenti, [], `moduli citati che non esistono: ${inesistenti.join(", ")}`);
});

test("il foglio di stile esterno, se c'è, è dichiarato nella mappa con le righe vere", () => {
  if (!dati.cssEsterno) return; // nessun CSS esterno: niente da controllare
  assert.ok(existsSync(join(RADICE, "dashboard.css")), "la mappa cita dashboard.css ma il file non c'è");
  assert.ok(
    documento.includes(`dashboard.css\` — **${dati.cssEsterno} righe**`),
    `la mappa non dichiara dashboard.css con le righe vere — ${RIGENERA}`,
  );
});

test("il JavaScript esterno, se c'è, è dichiarato nella mappa con le righe vere", () => {
  if (!dati.scriptEsterno) return; // ancora inline: niente da controllare
  assert.ok(existsSync(join(RADICE, "dashboard.js")), "la mappa cita dashboard.js ma il file non c'è");
  assert.ok(
    documento.includes(`dashboard.js\` — **${dati.scriptEsterno} righe**`),
    `la mappa non dichiara dashboard.js con le righe vere — ${RIGENERA}`,
  );
});

test("i conteggi dichiarati in testa alla mappa sono quelli veri", () => {
  assert.match(documento, new RegExp(`\\*\\*${dati.righeServer} righe\\*\\*, ${dati.sezioni.length} sezioni`));
  assert.match(documento, /\*\*14508 righe\*\*|\*\*\d+ righe\*\*: .* di `script`/);
  assert.match(documento, new RegExp(`${dati.rotte.length} rotte API`));
});
