#!/usr/bin/env node
/**
 * Test della PROIEZIONE della memoria (PCA + t-SNE sparso + similarità).
 *
 * Verifica il metodo (la matematica) con dati sintetici, poi la robustezza (casi limite e
 * input ostili) e infine, se ci sono gli embedding sul disco, la similarità e che il calcolo
 * NON tocchi i file della memoria (indice, grafo, vettori). Un metodo di visualizzazione che
 * corrompe la memoria per mostrarla sarebbe il peggior esito possibile.
 */
import { statSync, existsSync, readFileSync } from "node:fs";
import {
  pca, tsneSparso, viciniProssimi, normalizzaNuvola,
  similiA, statoProiezione, proiezione, PROIEZIONE_FILE,
} from "./memoria/memoria-proiezione.mjs";
import { EMB_VETTORI, EMB_META, riusaPerTesto, hashTesto, cosenoRiga } from "./memoria/memoria-embedding.mjs";

let falliti = 0;
function ok(cond, nome, extra = "") {
  if (cond) {
    console.log(`  ✓ ${nome}`);
  } else {
    falliti++;
    console.log(`  ✘ ${nome}${extra ? " — " + extra : ""}`);
  }
}

// ---------------------------------------------------------------- dati sintetici
// Tre gruppi lungo un asse: la PCA deve trovare quell'asse come prima componente, il t-SNE
// deve separare i gruppi, il kNN deve trovare i compagni di gruppo.
const n = 90, d = 5;
const X = new Float64Array(n * d);
for (let i = 0; i < n; i++) {
  const g = Math.floor(i / 30); // 0,1,2
  X[i * d + 0] = g * 8 + (i % 30) * 0.02; // asse dominante
  X[i * d + 1] = Math.sin(i * 0.3) * 0.3;
  X[i * d + 2] = (i % 5) * 0.1;
  X[i * d + 3] = g * 1.5;
  X[i * d + 4] = (i % 3) * 0.05;
}

console.log("1) PCA");
const { y, spiegata } = pca(X, n, d, 3);
ok(spiegata.length === 3, "restituisce 3 componenti");
ok(spiegata[0] > 0.8, "la prima componente spiega la maggioranza della varianza", `spiegata=${spiegata.map((x) => x.toFixed(3))}`);
ok(y[0 * 3] < y[89 * 3], "la proiezione separa il primo dall'ultimo gruppo");
ok([...y].every(Number.isFinite), "proiezione senza NaN/Infinity");

console.log("2) normalizzaNuvola");
const N = normalizzaNuvola(y, n, 3);
let min = Infinity, max = -Infinity;
for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) {
  min = Math.min(min, N[i * 3 + c]);
  max = Math.max(max, N[i * 3 + c]);
}
ok(min >= -1e-9 && max <= 1 + 1e-9, "tutto in [0,1]", `min=${min} max=${max}`);
ok(max > 0.99 && min < 0.01, "la nuvola davvero riempie [0,1]");
// caso degenere: tutti uguali → niente NaN (span 0 protetto)
const piatto = normalizzaNuvola(new Float64Array(12).fill(7), 4, 3);
ok([...piatto].every(Number.isFinite), "nuvola costante → niente NaN");

console.log("3) kNN");
const { vicini, dist2 } = viciniProssimi(X, n, d, 5);
ok(vicini[0].length === 5, "k vicini restituiti");
ok(!vicini[0].includes(0), "un punto non è vicino a sé stesso");
// il punto 0 e i suoi vicini sono tutti nel gruppo 0 (<30)
ok(vicini[0].every((j) => j < 30), "i vicini del punto 0 restano nel suo gruppo");
ok(dist2[0].every((x, i) => i === 0 || x >= dist2[0][i - 1]), "distanze² ordinate");

console.log("4) t-SNE sparso");
const t = tsneSparso(X, n, d, { perplessita: 8, k: 12, iter: 120 });
ok([...t].every(Number.isFinite), "output finito");
let tx0 = Infinity, tx1 = -Infinity, ty0 = Infinity, ty1 = -Infinity;
for (let i = 0; i < n; i++) {
  tx0 = Math.min(tx0, t[i * 2]); tx1 = Math.max(tx1, t[i * 2]);
  ty0 = Math.min(ty0, t[i * 2 + 1]); ty1 = Math.max(ty1, t[i * 2 + 1]);
}
ok(tx1 - tx0 > 1e-6 && ty1 - ty0 > 1e-6, "non collassa in un punto");
const t2 = tsneSparso(X, n, d, { perplessita: 8, k: 12, iter: 120 });
ok([...t].every((v, i) => v === t2[i]), "deterministico (stesso input → stesso output)");

console.log("5) robustezza (input ostili)");
ok(!!pca(new Float64Array(0), 0, 4, 2), "PCA con n=0 non lancia");
ok([...pca(new Float64Array(8), 2, 4, 9).y].length === 18, "PCA con k > d non lancia");
ok(!tsneSparso(new Float64Array(4), 2, 2, { iter: 5 }).some(Number.isNaN), "t-SNE con n=2 non produce NaN");
ok(tsneSparso(new Float64Array(0), 1, 2, { iter: 5 }).length === 2, "t-SNE con n=1 non lancia");
const conNan = new Float64Array(X); conNan[0] = NaN;
let nanCrash = false;
try { pca(conNan, n, d, 2); } catch { nanCrash = true; }
ok(!nanCrash, "PCA con un NaN nell'input non lancia");
const kv = viciniProssimi(X, n, d, 999);
ok(kv.vicini[0].length === n - 1, "kNN con k > n restituisce n-1 vicini");

// ---------------------------------------------------------------- dati veri (se presenti)
console.log("6) similarità e integrità (dati sul disco)");
const haEmbedding = existsSync(EMB_VETTORI) && existsSync(EMB_META);
ok(true, haEmbedding ? "embedding presenti: provo la similarità" : "embedding assenti: salto la similarità (degrada)");
if (haEmbedding) {
  const assente = await similiA({ id: "questo-non-esiste-mai-xyz" });
  ok(Array.isArray(assente) && assente.length === 0, "id inesistente → []");
  const vuoto = await similiA({});
  ok(Array.isArray(vuoto) && vuoto.length === 0, "nessun argomento → []");
  const sim = await similiA({ id: 0, limite: 5 });
  ok(Array.isArray(sim) && sim.length <= 5, "similarità per id restituisce al massimo il limite");
  ok(sim.every((r) => !Object.is(r.id, 0)), "la similarità esclude il frammento stesso");
  ok(sim.every((r, i) => i === 0 || r.similarita <= sim[i - 1].similarita), "ordinate per similarità decrescente");

  // integrità: il calcolo della proiezione in SOLA LETTURA non deve toccare i file della memoria
  const firmaFile = (p) => { try { const s = statSync(p); return `${s.size}:${s.mtimeMs}`; } catch { return null; } };
  const prima = [firmaFile(EMB_VETTORI), firmaFile(EMB_META), firmaFile(PROIEZIONE_FILE)];
  await proiezione({ soloLettura: true });
  await similiA({ id: 0, limite: 3 });
  const dopo = [firmaFile(EMB_VETTORI), firmaFile(EMB_META), firmaFile(PROIEZIONE_FILE)];
  ok(JSON.stringify(prima) === JSON.stringify(dopo), "sola lettura e similarità NON scrivono nulla (vettori/meta/cache intatti)");
  const st = await statoProiezione();
  ok(st.presente === true || st.presente === false, "statoProiezione risponde senza lanciare");
}

console.log("7) riuso dei vettori per testo (incrementale vero)");
{
  // stessi testi in ordine DIVERSO (id rinumerati): nessun vettore va ricalcolato
  const cur = {
    meta: { ids: [0, 1, 2], hashs: [hashTesto("a"), hashTesto("b"), hashTesto("c")] },
    vettori: Float32Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1]),
  };
  const frammenti = [
    { id: 0, testo: "c" },
    { id: 1, testo: "a" },
    { id: 2, testo: "b" },
  ];
  const r = riusaPerTesto(frammenti, cur, 3);
  ok(r.daFare.length === 0, "testi noti rinumerati → nessun ricalcolo", `daFare=${r.daFare.length}`);
  ok(r.vettori.slice(0, 3).join() === "0,0,1", "il vettore di «c» segue il testo, non la posizione");
  ok(r.vettori.slice(3, 6).join() === "1,0,0", "il vettore di «a» finisce nella riga giusta");
  const conNuovo = riusaPerTesto([...frammenti, { id: 3, testo: "testo mai visto" }], cur, 3);
  ok(conNuovo.daFare.length === 1, "un solo testo nuovo → una sola riga da calcolare");
  ok(conNuovo.daFare[0].i === 3, "la riga da calcolare è quella del testo nuovo");
}
console.log("7b) coseno della ricerca semantica (norma del documento)");
{
  // prima si divideva solo per la norma della query: il vettore di norma 10 vinceva anche
  // essendo uguale a quello di norma 1. Con il coseno vero, due vettori paralleli pareggiano.
  const q = [1, 0];
  const qnorm = 1;
  const vettori = Float32Array.from([10, 0, 1, 0, 0, 1, 0, -1]);
  const a = cosenoRiga(q, qnorm, vettori, 0, 2); // [10,0]  → 1
  const b = cosenoRiga(q, qnorm, vettori, 2, 2); // [1,0]   → 1
  const c = cosenoRiga(q, qnorm, vettori, 4, 2); // [0,1]   → 0
  const d = cosenoRiga(q, qnorm, vettori, 6, 2); // [0,-1]  → 0
  ok(Math.abs(a - 1) < 1e-6, "vettore parallelo di norma 10 → coseno 1", String(a));
  ok(Math.abs(b - 1) < 1e-6, "vettore parallelo di norma 1 → coseno 1 (stesso punteggio)", String(b));
  ok(Math.abs(c) < 1e-6 && Math.abs(d) < 1e-6, "vettore ortogonale → coseno 0");
}

console.log("8) guardia sul campo `modello` (il refuso che ricalcolava tutto)");
{
  const sorgente = readFileSync(new URL("./memoria/memoria-embedding.mjs", import.meta.url), "utf8");
  ok(sorgente.includes("cur.meta.modello"), "la verifica di compatibilità legge `modello` (due elle)");
  ok(!/cur\.meta\.modelo\b/.test(sorgente), "nessun riferimento al refuso `modelo` (una elle)");
  ok(/cosenoRiga\(q, qnorm, emb\.vettori/.test(sorgente), "la ricerca semantica usa il coseno con la norma del documento");
}

console.log(falliti === 0 ? "\n✓ proiezione: tutti i controlli superati" : `\n✘ proiezione: ${falliti} controlli falliti`);
process.exit(falliti === 0 ? 0 : 1);