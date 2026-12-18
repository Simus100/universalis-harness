/**
 * TEST DEL DECODER DELLA MEMORIA.
 *
 * Prima la matematica del campionatore (softmax, top-k, top-p, temperatura, ripetizione,
 * determinismo del seed, input ostili) con dati sintetici — poi la verifica che sugli
 * embedding veri produca una catena sensata e che il decodificatore NON scriva nulla.
 *
 * Uso: node media/test-memoria-decoder.mjs
 */
import { existsSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  softmax, maschera, campiona, decodifica, mulberry32, paroleChiave, genera,
  SCALA_LOGIT, DEC_PAR,
} from "./memoria/memoria-decoder.mjs";
import { caricaIndice } from "./memoria/memoria-index.mjs";
import { EMB_VETTORI, EMB_META, caricaEmbedding } from "./memoria/memoria-embedding.mjs";

let ok = 0;
const falliti = [];
function prova(nome, cond, extra = "") {
  if (cond) {
    ok++;
    console.log("  ✓ " + nome + (extra ? " — " + extra : ""));
  } else {
    falliti.push(nome + (extra ? " — " + extra : ""));
    console.log("  ✘ " + nome + (extra ? " — " + extra : ""));
  }
}
const quasi = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
const somma = (a) => Array.from(a).reduce((x, y) => x + y, 0);

console.log("1) softmax: distribuzione valida, temperatura che agisce");
{
  const logit = [3, 1, 0, -1];
  const p = softmax(logit, 1);
  prova("somma a 1", quasi(somma(p), 1), somma(p).toFixed(6));
  prova("monotona: il logit più alto ha la probabilità più alta", p[0] > p[1] && p[1] > p[2] && p[2] > p[3]);
  const calda = softmax(logit, 5);
  const fredda = softmax(logit, 0.05);
  const entropia = (d) => -Array.from(d).reduce((s, x) => s + (x > 0 ? x * Math.log(x) : 0), 0);
  prova("temperatura alta → distribuzione più piatta", entropia(calda) > entropia(softmax(logit, 1)));
  prova("temperatura bassa → quasi argmax", fredda[0] > 0.999, fredda[0].toFixed(4));
  prova("tutti i valori sono probabilità", Array.from(p).every((x) => x >= 0 && x <= 1));
}

console.log("2) maschera: top-k e top-p (nucleo)");
{
  const p = softmax([4, 3, 2, 1, 0], 1);
  const k2 = maschera(p, { topK: 2, topP: 1 });
  prova("top-k 2 tiene esattamente i due migliori", k2.size === 2 && k2.has(0) && k2.has(1));
  const tutto = maschera(p, { topK: 0, topP: 1 });
  prova("topK 0 = tutti", tutto.size === 5);
  const p2 = new Float64Array([0.6, 0.2, 0.1, 0.05, 0.05]);
  const n90 = maschera(p2, { topK: 10, topP: 0.9 });
  let cum = 0;
  for (const i of n90) cum += p2[i];
  prova("top-p 0.9: il nucleo copre almeno il 90% della massa", cum >= 0.9 - 1e-9, cum.toFixed(3));
  prova("top-p non tiene più del necessario (nucleo minimale)", n90.size === 3, `${n90.size} indici`);
  const piccolo = maschera(p2, { topK: 2, topP: 0.99 });
  prova("il nucleo non esce mai dal top-k", piccolo.size <= 2, `${piccolo.size}`);
  prova("top-p 1 = nessun taglio", maschera(p2, { topK: 10, topP: 1 }).size === 5);
}

console.log("3) campionamento e generatore");
{
  const rng = mulberry32(42);
  const a = [rng(), rng(), rng()];
  const rng2 = mulberry32(42);
  const b = [rng2(), rng2(), rng2()];
  prova("mulberry32 è riproducibile con lo stesso seed", a.join() === b.join());
  prova("mulberry32 sta in [0,1)", a.every((x) => x >= 0 && x < 1));

  const p = new Float64Array([0.7, 0.2, 0.1]);
  const tenuti = new Set([0, 1, 2]);
  const conta = [0, 0, 0];
  const r = mulberry32(1);
  for (let i = 0; i < 3000; i++) conta[campiona(p, tenuti, r)]++;
  prova("campiona rispetta la distribuzione (3000 estrazioni)", Math.abs(conta[0] / 3000 - 0.7) < 0.03 && conta[2] > 0, conta.join("/"));
  prova("campiona con insieme vuoto → −1 (niente eccezione)", campiona(p, new Set(), mulberry32(1)) === -1);
}

console.log("4) decodifica: seed, esclusione della partenza, ripetizione, deriva");
{
  // Cinque vettori vicini fra loro (coseni 0.98, 0.97, 0.96, 0.95): con una scala dei logit di 50
  // danno differenze di ~0.5–1.5, cioè una distribuzione modulata in cui il seed conta davvero.
  // (Con vettori a coseno 0.9 e 0 la distribuzione è quasi un argmax e ogni seed darebbe lo stesso.)
  const n = 5, dim = 2;
  const V = [
    [1, 0],
    [0.98, 0.199],
    [0.97, 0.243],
    [0.96, 0.28],
    [0.95, 0.312],
  ];
  const stato = [1, 0];
  const r1 = decodifica({ vettori: V, n, dim, stato, passi: 3, topK: 5, topP: 1, temperatura: 1, seed: 5, escludi: 0 });
  const r2 = decodifica({ vettori: V, n, dim, stato, passi: 3, topK: 5, topP: 1, temperatura: 1, seed: 5, escludi: 0 });
  const sequenzePerSeed = new Set();
  for (let s = 1; s <= 12; s++) sequenzePerSeed.add(decodifica({ vettori: V, n, dim, stato, passi: 3, topK: 5, topP: 1, temperatura: 1, seed: s, escludi: 0 }).sequenza.map((x) => x.i).join(""));
  prova("stesso seed → stessa sequenza", JSON.stringify(r1.sequenza) === JSON.stringify(r2.sequenza));
  prova("seed diversi → sequenze diverse (fra 12 seed almeno 3 catene distinte)", sequenzePerSeed.size >= 3, `${sequenzePerSeed.size} catene`);
  prova("la partenza (indice 0) non viene mai scelta", !r1.sequenza.some((s) => s.i === 0) && [...sequenzePerSeed].every((s) => !s.includes("0")));
  prova("la lunghezza è quella chiesta", r1.sequenza.length === 3, `${r1.sequenza.length}`);
  prova("ogni probabilità sta in [0,1] e il coseno non supera 1", r1.sequenza.every((s) => s.prob >= 0 && s.prob <= 1 && Math.abs(s.cos) <= 1.0001));
  prova("con temperatura bassissima esce sempre il più simile (1)", decodifica({ vettori: V, n, dim, stato, passi: 1, topK: 5, topP: 1, temperatura: 0.001, seed: 3, escludi: 0 }).sequenza[0].i === 1);
  const conRip = decodifica({ vettori: V, n, dim, stato, passi: 3, topK: 5, topP: 1, temperatura: 1, ripetizione: 5, seed: 2, escludi: 0 });
  prova("con ripetizione alta non ripesca subito lo stesso frammento", conRip.sequenza[0].i !== conRip.sequenza[1].i, conRip.sequenza.slice(0, 2).map((s) => s.i).join("→"));
  // deriva 0 = stato fermo: il coseno del secondo scelto deve essere quello della distribuzione iniziale
  const fermo = decodifica({ vettori: V, n, dim, stato, passi: 2, topK: 5, topP: 1, temperatura: 1, deriva: 0, seed: 2, escludi: 0 });
  const secondo = fermo.sequenza[1];
  const inCoda = fermo.coda.find((c) => c.i === secondo.i);
  prova("deriva 0: lo stato non si muove (il coseno del secondo scelto è quello iniziale)", !!inCoda && quasi(inCoda.cos, secondo.cos, 1e-9), `${inCoda?.cos?.toFixed(4)} vs ${secondo.cos.toFixed(4)}`);
  // deriva 1 = lo stato diventa il frammento scelto: al passo dopo quel frammento ha coseno 1
  const mobile = decodifica({ vettori: V, n, dim, stato, passi: 2, topK: 5, topP: 1, temperatura: 0.001, ripetizione: 1, deriva: 1, seed: 2, escludi: 0 });
  prova("deriva 1: lo stato diventa il frammento scelto (coseno 1 al passo dopo)", quasi(mobile.sequenza[1].cos, 1, 1e-6), String(mobile.sequenza[1].cos));
}

console.log("5) input ostili al decoder (non deve mai produrre NaN né lanciare)");
{
  const ok = (nome, fn) => {
    let esito = true, errore = null, r;
    try { r = fn(); } catch (e) { esito = false; errore = e; }
    prova(nome, esito, errore ? String(errore.message) : "");
    return r;
  };
  ok("n=0", () => decodifica({ vettori: [], n: 0, dim: 4, stato: [1, 0, 0, 0] }));
  ok("stato vuoto", () => decodifica({ vettori: [[1, 0, 0, 0]], n: 1, dim: 4, stato: [] }));
  ok("vettori troncati (n*dim più grande del buffer)", () => decodifica({ vettori: [1, 0], n: 5, dim: 4, stato: [1, 0, 0, 0] }));
  ok("tutto zeri", () => { const r = decodifica({ vettori: [[0, 0, 0, 0], [0, 0, 0, 0]], n: 2, dim: 4, stato: [0, 0, 0, 0], passi: 2, topK: 2, topP: 1, temperatura: 1, seed: 1 }); if (r.sequenza.some((s) => !Number.isFinite(s.prob))) throw new Error("prob NaN"); });
  ok("passi negativi", () => decodifica({ vettori: [[1, 0]], n: 1, dim: 2, stato: [1, 0], passi: -3 }));
  ok("passi enormi (chiusi a 50)", () => { const r = decodifica({ vettori: [[1, 0], [0, 1]], n: 2, dim: 2, stato: [1, 0], passi: 9999, topK: 2, topP: 1, temperatura: 1, seed: 1 }); if (r.sequenza.length > 50) throw new Error("non chiuso"); });
  ok("temperatura 0 / negativa / NaN", () => { for (const T of [0, -1, NaN, "calda"]) { const r = decodifica({ vettori: [[1, 0], [0, 1]], n: 2, dim: 2, stato: [1, 0], passi: 2, topK: 2, topP: 1, temperatura: T, seed: 1 }); if (r.sequenza.some((s) => !Number.isFinite(s.prob))) throw new Error("prob NaN con T=" + T); } });
  ok("topK/topP fuori scala", () => { for (const [k, pp] of [[0, 1], [-1, 1], [1e9, 1], [2, 0], [2, -1], [2, NaN]]) { const r = decodifica({ vettori: [[1, 0], [0, 1]], n: 2, dim: 2, stato: [1, 0], passi: 2, topK: k, topP: pp, temperatura: 1, seed: 1 }); if (!Array.isArray(r.sequenza)) throw new Error("non array"); } });
  ok("vettori con NaN", () => { const r = decodifica({ vettori: [[NaN, 0], [1, 0]], n: 2, dim: 2, stato: [1, 0], passi: 2, topK: 2, topP: 1, temperatura: 1, seed: 1 }); if (r.sequenza.some((s) => !Number.isFinite(s.prob))) throw new Error("prob NaN"); });
  ok("dim 0", () => decodifica({ vettori: [], n: 1, dim: 0, stato: [1] }));
}

console.log("6) parole significative di un frammento");
{
  const indice = { frammenti: [{ id: 7, testo: "la memoria usa embedding e similarità; la memoria ricorda", titolo: "x" }], idf: { memoria: 0.5, embedding: 3.2, similarita: 4.1, ricorda: 2.2 } };
  const p = paroleChiave(indice, 7, 10);
  prova("le parole escono pesate per rarità (idf)", Array.isArray(p) && p.length > 0, p.map((x) => x.t).join(" "));
  prova("la parola rara viene prima di quella comune", p[0].t !== "memoria");
  prova("le stopword non compaiono", !p.some((x) => ["la", "e", "di"].includes(x.t)));
  prova("id inesistente → nessuna parola, niente eccezione", paroleChiave(indice, 999).length === 0);
  prova("k assurdo (0, −1, NaN) non lancia", [0, -1, NaN].every((k) => Array.isArray(paroleChiave(indice, 7, k))));
  prova("indice malformato non lancia", Array.isArray(paroleChiave({ frammenti: "boh" }, 7)) && Array.isArray(paroleChiave(null, 7)));
}

console.log("7) catena sugli embedding veri (e nessuna scrittura)");
{
  const impronta = () => {
    const h = createHash("sha256");
    for (const f of [EMB_VETTORI, EMB_META]) h.update(existsSync(f) ? String(statSync(f).mtimeMs) + statSync(f).size : "assente");
    return h.digest("hex");
  };
  const prima = impronta();
  const emb = await caricaEmbedding();
  if (!emb?.n) {
    console.log("  (embedding assenti: salto la parte sui dati veri)");
  } else {
    console.log("  ✓ embedding presenti: " + emb.n + " vettori");
    const r = await genera({ id: 12, passi: 5, topK: 8, topP: 0.9, temperatura: 0.7, seed: 7 });
    prova("genera da un frammento reale", r.ok && r.sequenza.length === 5, `${r.sequenza.length} passi`);
    prova("nessun passo è il frammento di partenza", !r.sequenza.some((s) => s.id === 12));
    prova("i frammenti hanno titolo e file", r.sequenza.every((s) => s.titolo && s.file));
    const r2 = await genera({ id: 12, passi: 5, topK: 8, topP: 0.9, temperatura: 0.7, seed: 7 });
    prova("stessi parametri e stesso seed → stessa catena", JSON.stringify(r.sequenza.map((s) => s.id)) === JSON.stringify(r2.sequenza.map((s) => s.id)));
    const r3 = await genera({ id: 12, passi: 5, topK: 8, topP: 0.9, temperatura: 0.7, seed: 8 });
    prova("seed diverso → catena diversa", JSON.stringify(r.sequenza.map((s) => s.id)) !== JSON.stringify(r3.sequenza.map((s) => s.id)));
    prova("la coda del primo passo è ordinata per probabilità", r.coda.every((c, i) => i === 0 || r.coda[i - 1].prob >= c.prob - 1e-9));
    prova("la coda rispetta il top-k (al massimo 8 tenuti)", r.coda.filter((c) => c.tenuto).length <= 8, `${r.coda.filter((c) => c.tenuto).length}`);
    prova("con temperatura 0.2 il primo candidato è più probabile che a 1.5", await (async () => {
      const freddo = await genera({ id: 12, passi: 1, topK: 20, topP: 1, temperatura: 0.2, seed: 1 });
      const caldo = await genera({ id: 12, passi: 1, topK: 20, topP: 1, temperatura: 1.5, seed: 1 });
      return freddo.sequenza[0].prob > caldo.sequenza[0].prob;
    })());
    const indice = await caricaIndice();
    const parole = paroleChiave(indice, 12, 8);
    prova("parole chiave del frammento 12", parole.length === 8, parole.map((p) => p.t).slice(0, 5).join(" "));
  }
  prova("id inesistente → risposta pulita, non eccezione", (await genera({ id: 99999999 })).ok === false);
  prova("senza id né query → risposta pulita", (await genera({})).ok === false);
  prova("genera NON scrive sui file degli embedding", impronta() === prima);
}

console.log("8) soglie di tempo: il decoder deve restare veloce quanto basta al tempo reale");
{
  // Non è una gara di velocità: è una GUARDIA di regressione. Misurato il 18/12/2026 su 6.066
  // frammenti: decodifica 6 passi ~30 ms (era 146 ms prima di togliere i subarray per riga e
  // di sostituire il sort di 6.000 indici con una selezione parziale), genera completa ~50 ms,
  // similarità ~15 ms. Le soglie sono ~5× il misurato: scattano solo se qualcosa peggiora
  // davvero (una macchina lenta le sfiora, un algoritmo piu' lento le supera di netto).
  const emb = await caricaEmbedding();
  if (emb?.n) {
    const t0 = Date.now();
    const r = await genera({ id: 12, passi: 6, topK: 8, topP: 0.9, temperatura: 0.7, seed: 11 });
    const ms = Date.now() - t0;
    prova("genera (6 passi, 6.000 frammenti) sotto 500 ms", r.ok && ms < 500, `${ms} ms`);
    const t1 = Date.now();
    const r2 = await genera({ id: 12, passi: 6, topK: 8, topP: 0.9, temperatura: 0.7, seed: 11 });
    const ms2 = Date.now() - t1;
    prova("la seconda volta è in cache: sotto 200 ms", ms2 < 200, `${ms2} ms`);
    prova("la cache non cambia il risultato: stessa catena, stesse probabilità", JSON.stringify(r.sequenza) === JSON.stringify(r2.sequenza));
  } else {
    console.log("  (embedding assenti: soglie non misurate)");
  }
}

console.log(falliti.length ? `\n✘ decoder: ${falliti.length} controlli falliti su ${ok + falliti.length}` : `\n✓ decoder: ${ok} controlli superati`);
if (falliti.length) for (const f of falliti) console.log("   - " + f);
process.exit(falliti.length ? 1 : 0);
