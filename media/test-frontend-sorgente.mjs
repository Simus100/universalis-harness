#!/usr/bin/env node
/**
 * Test AVVERSARIALE di `media/frontend-sorgente.mjs` — il modulo che dice dove sta il
 * JavaScript del frontend della dashboard.
 *
 * Perché esiste: da questo modulo dipendono cinque test (test-ui, test-md-render,
 * test-decision-m-ui, test-svg-sanitizer-retry, check-html-js) e la mappa. Se sbaglia a
 * trovare lo script, i test leggono il testo sbagliato — o credono di aver passato un test
 * che non ha guardato niente. Qui si prova con documenti OSTILI (vuoti, commentati, con script
 * finti, con src inesistenti) e con il documento vero.
 *
 * Uso: node media/test-frontend-sorgente.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sorgenteFrontend, RADICE } from "./frontend-sorgente.mjs";

/** Una cartella usa-e-getta con i due file che servono, per i casi costruiti a mano. */
function finta(html, js = null, nomeJs = "dashboard.js") {
  const dir = mkdtempSync(join(tmpdir(), "fonti-"));
  writeFileSync(join(dir, "dashboard.html"), html);
  if (js !== null) writeFileSync(join(dir, nomeJs), js);
  return dir;
}

test("il documento vero: trova dashboard.js e NON lo script inline (che non c'è più)", () => {
  const r = sorgenteFrontend(RADICE);
  assert.equal(r.file, "dashboard.js");
  assert.equal(r.inline, false);
  assert.ok(r.codice.length > 100000, "il codice del frontend sembra troppo corto: " + r.codice.length);
  assert.ok(r.codice.includes("getElementById"), "non sembra il JavaScript della dashboard");
});

test("un commento HTML che nomina un tag di script non viene preso per uno script vero", () => {
  // caso reale del 25/12/2026: il commento «prima stava in un <script> inline» ha fatto
  // leggere come codice il commento stesso
  const dir = finta(
    '<html><head><!-- prima stava in un <script> inline --></head>' +
      '<body><script src="/app.js"></script></body></html>',
    "const vera = 1;",
    "app.js",
  );
  try {
    const r = sorgenteFrontend(dir);
    assert.equal(r.file, "app.js");
    assert.equal(r.codice, "const vera = 1;");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("script inline: lo restituisce, e dice che è inline", () => {
  const dir = finta("<html><body><script>\nconst x = 42;\n</script></body></html>");
  try {
    const r = sorgenteFrontend(dir);
    assert.equal(r.inline, true);
    assert.equal(r.file, "dashboard.html");
    assert.ok(r.codice.includes("const x = 42;"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("attributi sul tag (defer, type, src con query): lo script esterno si trova lo stesso", () => {
  const dir = finta(
    '<html><body><script defer type="text/javascript" src="/app.js?v=3"></script></body></html>',
    "console.log(1);",
    "app.js",
  );
  try {
    const r = sorgenteFrontend(dir);
    assert.equal(r.file, "app.js");
    assert.equal(r.codice, "console.log(1);");
    assert.equal(r.inline, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("blocco <script> vuoto seguito da uno vero: prende quello vero", () => {
  const dir = finta("<html><body><script></script><script>const z = 2;</script></body></html>");
  try {
    assert.ok(sorgenteFrontend(dir).codice.includes("const z = 2;"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("documento senza script: errore CHIARO, non un codice vuoto", () => {
  const dir = finta("<html><body><p>nessuno script qui</p></body></html>");
  try {
    assert.throws(() => sorgenteFrontend(dir), /nessun <script> di frontend trovato/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("src che punta a un file inesistente: errore che dice cosa manca (non ENOENT nudo)", () => {
  const dir = finta('<html><body><script src="/non-esiste.js"></script></body></html>');
  try {
    assert.throws(() => sorgenteFrontend(dir), /non si legge/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("un src che esce dalla cartella non legge file di sistema", () => {
  // «src» non è un ingresso dell'utente: è codice del repository. Ma se qualcuno scrivesse
  // ../../etc/passwd nel tag, il modulo non deve servirlo tranquillamente.
  const dir = finta('<html><body><script src="../../../../etc/passwd"></script></body></html>');
  try {
    let errore = null;
    let r = null;
    try {
      r = sorgenteFrontend(dir);
    } catch (e) {
      errore = e;
    }
    assert.ok(errore || (r && !String(r.codice).includes("root:")), "ha letto un file di sistema come se fosse lo script");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
