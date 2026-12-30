#!/usr/bin/env node
/**
 * Test della VISTA della proiezione (proiezione-vista.mjs) e della COPERTURA dei vettori.
 *
 * Perché esiste. La vista gira nel browser (canvas), quindi non la tocca nessun test del
 * server. Il 30/12/2026 il disegno è stato ottimizzato: le coordinate di schermo si calcolano
 * UNA volta per fotogramma in tre Float32Array invece di allocare un oggetto per punto e per
 * chiamata (~80.000 oggetti a frame in 3D). La matematica è così DUPLICATA (in `schermo()` e
 * in `precalcolaSchermo()`): questo test è la rete che impedisce alle due di divergere.
 *
 * Si costruisce un canvas finto che registra le chiamate: nessun browser, nessuna dipendenza.
 */
import { readFileSync } from "node:fs";
import { createProiezione } from "./memoria/proiezione-vista.mjs";
import { coperturaEmbedding, hashTesto } from "./memoria/memoria-embedding.mjs";

let falliti = 0;
function ok(cond, nome, extra = "") {
  if (cond) console.log(`  ✓ ${nome}`);
  else {
    falliti++;
    console.log(`  ✘ ${nome}${extra ? " — " + extra : ""}`);
  }
}

// ---------------------------------------------------------------- canvas finto
globalThis.window = { devicePixelRatio: 1, addEventListener() {} };
globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

/** Un contesto 2D che non disegna: registra gli `arc` (dove sono finiti i punti). */
function contestoFinto() {
  const archi = [];
  const ctx = {
    archi,
    setTransform() {}, clearRect() {}, fillRect() {}, beginPath() {}, fill() {}, stroke() {},
    moveTo() {}, lineTo() {}, setLineDash() {}, strokeRect() {}, fillText() {},
    measureText() { return { width: 10 }; }, roundRect() {}, rect() {},
    save() {}, restore() {}, translate() {}, scale() {},
    arc(x, y, r) { archi.push({ x, y, r }); },
  };
  for (const k of ["fillStyle", "strokeStyle", "lineWidth", "globalAlpha", "font", "textAlign", "textBaseline"]) {
    Object.defineProperty(ctx, k, { set() {}, get() { return null; } });
  }
  return ctx;
}
function canvasFinto(w = 800, h = 600) {
  const ctx = contestoFinto();
  return {
    ctx, archi: ctx.archi, width: w, height: h, clientWidth: w, clientHeight: h, style: {},
    getContext() { return ctx; },
    addEventListener() {},
    getBoundingClientRect() { return { left: 0, top: 0, width: w, height: h }; },
  };
}

/** Una nuvola sintetica: pochi punti basta, la formula non dipende da N. */
const PUNTI = [
  { id: 0, ambito: "codice", titolo: "a", file: "a.mjs", x: 0.1, y: 0.2, px: 0.1, py: 0.2, pz: 0.05 },
  { id: 1, ambito: "episodio", titolo: "b", file: "b.md", x: 0.5, y: 0.5, px: 0.5, py: 0.5, pz: -0.02 },
  { id: 2, ambito: "episodio", titolo: "c", file: "c.md", x: 0.9, y: 0.8, px: 0.9, py: 0.8, pz: 0.0 },
];

console.log("1) il render 2D disegna i punti dove dice la formula (nessun punto perso)");
{
  const canvas = canvasFinto();
  const v = createProiezione({ canvas, dati: { punti: PUNTI } });
  v.render();
  const a = canvas.archi.filter((x) => Math.abs(x.r - 2.2) < 1e-6);
  ok(a.length === PUNTI.length, `un arco per punto (${a.length}/${PUNTI.length})`);
  const k = 0.92; // il valore di `adatta()` in 2D
  let uguali = 0;
  for (let i = 0; i < PUNTI.length; i++) {
    const atteso = { x: 400 + (PUNTI[i].x - 0.5) * 800 * k, y: 300 + (PUNTI[i].y - 0.5) * 600 * k };
    if (Math.abs(a[i].x - atteso.x) < 0.01 && Math.abs(a[i].y - atteso.y) < 0.01) uguali++;
  }
  ok(uguali === PUNTI.length, "coordinate 2D identiche alla formula di schermo");
}

console.log("2) il render 3D (PCA ruotata) usa la stessa proiezione prospettica");
{
  const canvas = canvasFinto();
  const v = createProiezione({ canvas, dati: { punti: PUNTI } });
  v.toggleModo(); // 2d → 3d (e già disegna)
  canvas.archi.length = 0;
  v.render();
  const a = canvas.archi.filter((x) => Math.abs(x.r - 2.2) < 1e-6);
  ok(a.length === PUNTI.length, `un arco per punto anche in 3D (${a.length}/${PUNTI.length})`);
  // la formula indipendente, riscritta qui: ang=-0.6, tilt=0.6, dist=1.6; lo zoom resta quello
  // del 2D (0.92) perché `toggleModo` non riadatta se l'utente ha già una vista
  const ang = -0.6, tilt = 0.6, dist = 1.6, k = 0.92;
  const ca = Math.cos(ang), sa = Math.sin(ang), ct = Math.cos(tilt), st = Math.sin(tilt);
  let uguali = 0;
  for (const p of PUNTI) {
    const x1 = p.px * ca - p.pz * sa;
    const z1 = p.px * sa + p.pz * ca;
    const y1 = p.py * ct - z1 * st;
    const z2 = p.py * st + z1 * ct;
    const persp = dist / (dist + 1.2 - z2);
    const ax = 400 + (x1 - 0.5) * 800 * k * persp;
    const ay = 300 + (y1 - 0.5) * 600 * k * persp;
    const trovato = a.some((q) => Math.abs(q.x - ax) < 0.01 && Math.abs(q.y - ay) < 0.01);
    if (trovato) uguali++;
  }
  ok(uguali === PUNTI.length, "coordinate 3D identiche alla prospettiva di schermo");
}

console.log("3) due render consecutivi non spostano nulla (gli array riusati si riscrivono)");
{
  const canvas = canvasFinto();
  const v = createProiezione({ canvas, dati: { punti: PUNTI } });
  v.render();
  const primo = canvas.archi.filter((x) => Math.abs(x.r - 2.2) < 1e-6).map((q) => `${q.x.toFixed(3)}:${q.y.toFixed(3)}`);
  canvas.archi.length = 0;
  v.render();
  const secondo = canvas.archi.filter((x) => Math.abs(x.r - 2.2) < 1e-6).map((q) => `${q.x.toFixed(3)}:${q.y.toFixed(3)}`);
  ok(JSON.stringify(primo) === JSON.stringify(secondo), "stesse coordinate al secondo fotogramma");
}

console.log("4) input ostile: nessun punto, nessuna dimensione, tutto regge");
{
  const canvas = canvasFinto();
  const v = createProiezione({ canvas, dati: { punti: [] } });
  let rotto = false;
  try { v.render(); } catch { rotto = true; }
  ok(!rotto, "nuvola vuota: render senza eccezioni");
  canvas.clientWidth = 0; canvas.clientHeight = 0;
  const v2 = createProiezione({ canvas, dati: { punti: PUNTI } });
  rotto = false;
  try { v2.render(); } catch { rotto = true; }
  ok(!rotto, "canvas senza misura: render esce senza disegnare");
}

console.log("5) copertura dei vettori: si conta per HASH del testo, non per id");
{
  const frammenti = [
    { id: 0, testo: "uno" },
    { id: 1, testo: "due" },
    { id: 2, testo: "tre" },
  ];
  // vettori per "uno" e "tre"; l'id 1 manca
  const emb = {
    n: 2,
    meta: { ids: [0, 2], hashs: [hashTesto("uno"), hashTesto("tre")], aggiornato: new Date().toISOString() },
  };
  const c = coperturaEmbedding({ generato: "test-a", frammenti }, emb);
  ok(c.frammenti === 3 && c.vettori === 2, "conta frammenti e vettori");
  ok(c.mancanti === 1, `un frammento senza vettore (${c.mancanti})`);
  ok(c.da_aggiornare === true, "dichiara che c'è da aggiornare");
  ok(c.giorni === 0, "l'età dei vettori è in giorni interi");
  // ID RINUMERATI: gli stessi testi con id diversi devono restare coperti
  const rinum = { generato: "test-b", frammenti: frammenti.map((f, i) => ({ ...f, id: 100 + i })) };
  const c2 = coperturaEmbedding(rinum, emb);
  ok(c2.mancanti === 1, `id rinumerati: la copertura non cambia (${c2.mancanti} mancante, non 3)`);
  // nessun vettore affatto: tutto mancante, nessuna eccezione
  const c3 = coperturaEmbedding({ generato: "test-c", frammenti }, null);
  ok(c3.mancanti === 3 && c3.giorni === null && c3.da_aggiornare === true, "senza vettori: tutti mancanti, età nulla");
  // indice vuoto: zero frammenti, niente da aggiornare
  const c4 = coperturaEmbedding({ generato: "test-d", frammenti: [] }, emb);
  ok(c4.mancanti === 0 && c4.da_aggiornare === false, "indice vuoto: nessun buco inventato");
}

console.log("6) la soglia dell'aggiornamento automatico dei vettori (pura, nessuna chiamata)");
{
  const { decidiVettoriAuto, TETTO_VETTORI_AUTO } = await import("./memoria/memoria-build.mjs");
  ok(TETTO_VETTORI_AUTO === 64, `il tetto è dichiarato e basso (${TETTO_VETTORI_AUTO})`);
  ok(decidiVettoriAuto({ mancanti: 0, haChiave: true }).fare === false, "niente da fare: non fa nulla");
  ok(decidiVettoriAuto({ mancanti: 7, haChiave: true }).fare === true, "sette frammenti: si chiude in silenzio");
  ok(decidiVettoriAuto({ mancanti: 7, haChiave: false }).fare === false, "senza chiave: non ci prova");
  ok(decidiVettoriAuto({ mancanti: 6000, haChiave: true }).fare === false, "un ricalcolo massivo NON parte da solo");
  ok(decidiVettoriAuto({ mancanti: 64, haChiave: true }).fare === true, "il tetto è compreso");
  ok(decidiVettoriAuto({ mancanti: 65, haChiave: true }).fare === false, "un frammento oltre il tetto: si va a mano");
  ok(decidiVettoriAuto({ mancanti: NaN, haChiave: true }).fare === false, "NaN non fa partire nulla");
  ok(typeof decidiVettoriAuto({ mancanti: 3, haChiave: false }).motivo === "string", "dice sempre il perché");
}

console.log("7) guardia sulla fonte: le due copie della matematica non devono divergere in silenzio");
{
  const sorgente = readFileSync(new URL("./memoria/proiezione-vista.mjs", import.meta.url), "utf8");
  ok(/function precalcolaSchermo/.test(sorgente), "esiste il precalcolo delle coordinate");
  ok(/precalcolaSchermo\(w, h\)/.test(sorgente), "il render lo chiama una volta per fotogramma");
  ok(!/schermo\(punti\[b\]\)/.test(sorgente), "l'ordinamento 3D non richiama schermo() per confronto");
}

console.log(falliti === 0 ? "\n✓ vista: tutti i controlli superati" : `\n✘ vista: ${falliti} controlli falliti`);
process.exit(falliti === 0 ? 0 : 1);
