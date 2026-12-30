/**
 * MEMORIA SEMANTICA — embedding dei frammenti dell'indice accanto al BM25.
 *
 * Perché serve: il BM25 trova solo le parole esatte. «quanto costa la macchina» non trova
 * «spesa del VPS». Gli embedding colgono il significato; fondendo i due ranking (RRF, reciprocal
 * rank fusion) si tengono entrambi i pregi senza dipendere da un solo metodo.
 *
 * Come: Google Generative Language `gemini-embedding-001` (chiave GEMINI_API_KEY), 256
 * dimensioni (Matryoshka: quanto basta per frammenti di ~340 token). I vettori stanno in un
 * file binario Float32 accanto all'indice, `embedding-vettori.f32`; l'elenco degli id e gli
 * hash del testo in `embedding-meta.json`. Si aggiorna in modo incrementale: si mandano all'API
 * solo i frammenti nuovi o cambiati.
 *
 * Costo misurato il 2026-12-15: 1.117.563 token per i 6.006 frammenti → ~0,17 $ una volta
 * (poi solo i frammenti nuovi). Il costo della QUERY è un embedding per ricerca: irrilevante.
 *
 * Robustezza: senza chiave, senza rete, o se l'API dice no, tutte queste funzioni degradano
 * a «nessun risultato semantico» — il chiamante resta sul BM25 e la ricerca funziona lo stesso.
 */
import { readFile } from "node:fs/promises";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { MEM_DIR, scriviAtomico } from "./memoria-core.mjs";

export const EMB_MODEL = "gemini-embedding-001";
/** I taskType di Gemini: documento per l'indice, query per la domanda. Senza, la similarita' e' mediocre. */
export const EMB_TASK_DOC = "RETRIEVAL_DOCUMENT";
export const EMB_TASK_QUERY = "RETRIEVAL_QUERY";
export const EMB_DIM = 256;
/** Tetto di attesa della chiamata di embedding di UNA DOMANDA (non dei documenti).
 *  Senza tetto, una rete che non risponde (connessione appesa, non assente) teneva ferma la
 *  ricerca all'infinito: `cerca` e l'endpoint /api/memoria/cerca restavano appesi, mentre la
 *  documentazione promette che la semantica «degrada in silenzio». Scaduto il tetto si
 *  risponde con il solo BM25. Misurato: la chiamata buona costa ~270-500 ms. */
export const TETTO_QUERY_MS = 2500;
export const EMB_VETTORI = join(MEM_DIR, "embedding-vettori.f32");
export const EMB_META = join(MEM_DIR, "embedding-meta.json");

const chiave = () => String(process.env.GEMINI_API_KEY || "").trim();
const endpoint = (m) => `https://generativelanguage.googleapis.com/v1beta/models/${m}:batchEmbedContents`;

/** Hash corto e stabile del testo: FNV-1a 32 bit in esadecimale (basta per «è cambiato?»). */
export function hashTesto(s) {
  let h = 0x811c9dc5;
  const t = String(s || "");
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16);
}

/** Una chiamata: embedding di un elenco di testi (max 100 per chiamata, così vuole l'API). */
export async function embedTesti(testi, { modello = EMB_MODEL, dim = EMB_DIM, segnale, task = EMB_TASK_DOC } = {}) {
  const k = chiave();
  if (!k) throw new Error("GEMINI_API_KEY assente");
  const out = [];
  for (let i = 0; i < testi.length; i += 100) {
    const blocco = testi.slice(i, i + 100);
    const body = {
      requests: blocco.map((t) => ({
        model: `models/${modello}`,
        content: { parts: [{ text: String(t).slice(0, 8000) }] },
        ...(task ? { taskType: task } : {}),
        outputDimensionality: dim,
      })),
    };
    let r = null;
    for (let tent = 0; tent < 3; tent++) {
      r = await fetch(endpoint(modello) + `?key=${encodeURIComponent(k)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: segnale,
      });
      if (r.ok) break;
      if (r.status === 429 || r.status >= 500) {
        // il 429 di Google dice quando riprovare («Please retry in 43.3s»): si aspetta quel tempo
        let attesa = 1200 * (tent + 1);
        try {
          const corpo = await r.clone().text();
          const m = corpo.match(/retry in ([0-9.]+)s/i);
          if (m) attesa = Math.min(65000, Math.ceil(Number(m[1]) * 1000) + 500);
        } catch {
          /* si usa l'attesa di default */
        }
        await new Promise((res) => setTimeout(res, attesa));
      } else break;
    }
    if (!r || !r.ok) {
      const txt = r ? (await r.text()).slice(0, 200) : "nessuna risposta";
      throw new Error(`embedding HTTP ${r?.status}: ${txt}`);
    }
    const d = await r.json();
    for (const e of d.embeddings || []) out.push(e.values || []);
    if (segnale?.aborted) break;
  }
  return out;
}

function prodotto(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
function norma(a) {
  return Math.sqrt(prodotto(a, a)) || 1;
}
/** Coseno — i vettori di Gemini non sono normalizzati. */
export function coseno(a, b) {
  return prodotto(a, b) / (norma(a) * norma(b));
}

/** Carica meta + vettori dal disco. null se non c'è (o se sono incoerenti).
 *  CON CACHE PER IMPRONTA: prima rileggeva 6 MB e ricopiava 1,5 milioni di float a OGNI
 *  chiamata (misurato: 57 ms per clic, per una similarità che ne dura 20). La chiave sono
 *  mtime e dimensione DEI DUE FILE: se qualcosa viene riscritto, la cache si scarta da sé. */
let cacheEmb = null;
export async function caricaEmbedding() {
  try {
    if (!existsSync(EMB_META) || !existsSync(EMB_VETTORI)) return null;
    const m = statSync(EMB_META);
    const v = statSync(EMB_VETTORI);
    const chiave = `${m.mtimeMs}:${m.size}:${v.mtimeMs}:${v.size}`;
    if (cacheEmb && cacheEmb.chiave === chiave) return cacheEmb.valore;
    const meta = JSON.parse(await readFile(EMB_META, "utf8"));
    const buf = await readFile(EMB_VETTORI);
    const dim = Number(meta.dim) || EMB_DIM;
    const n = meta.ids?.length || 0;
    if (!n || buf.length < n * dim * 4) return null;
    // copia in un Float32Array allineato: il buffer di readFile non è garantito allineato
    const vettori = new Float32Array(n * dim);
    for (let i = 0; i < n * dim; i++) vettori[i] = buf.readFloatLE(i * 4);
    const valore = { meta, vettori, dim, n };
    cacheEmb = { chiave, valore };
    return valore;
  } catch {
    return null;
  }
}

async function salvaEmbedding(ids, hashs, vettori, dim = EMB_DIM) {
  const n = ids.length;
  const buf = Buffer.allocUnsafe(n * dim * 4);
  for (let i = 0; i < n * dim; i++) buf.writeFloatLE(vettori[i], i * 4);
  // scriviAtomico (non `.tmp` a nome fisso): due aggiornamenti sovrapposti — il giro periodico
  // della dashboard e un comando a mano — scrivevano lo STESSO file temporaneo e potevano
  // intrecciare i byte dei due vettori prima del rename. Ora ogni scrittura ha il suo tmp.
  await scriviAtomico(EMB_VETTORI, buf);
  const meta = { versione: 1, modello: EMB_MODEL, task: EMB_TASK_DOC, dim, aggiornato: new Date().toISOString(), ids, hashs };
  await scriviAtomico(EMB_META, JSON.stringify(meta));
  return meta;
}

/**
 * RIUSO PER TESTO, NON PER POSIZIONE. Gli id dei frammenti sono POSIZIONALI (0..n-1) e
 * cambiano quando l'indice viene rigenerato: basta un file nuovo o un chunk in più a metà
 * lista e tutti gli id dopo di lui slittano. Chi confrontava per id rifaceva pagare
 * l'embedding di TUTTO il corpus — misurato: 6.018 frammenti su 6.050 risultavano «cambiati»
 * per lo spostamento di un solo chunk (~0,17 $ e 4 minuti di chiamate). Un frammento si
 * riconosce dal suo HASH del testo: lo stesso testo riusa lo stesso vettore, comunque sia
 * stato rinumerato.
 *
 * Funzione PURA (non tocca il disco): restituisce la nuova disposizione e le righe da
 * calcolare. Così il riuso si può verificare nei test senza chiamare l'API.
 */
export function riusaPerTesto(frammenti, cur, dim = EMB_DIM) {
  const perHash = new Map();
  for (let i = 0; i < (cur?.meta?.hashs || []).length; i++) {
    const h = cur.meta.hashs[i];
    if (h && !perHash.has(h)) perHash.set(h, i);
  }
  const n = frammenti.length;
  const ids = new Array(n);
  const hashs = new Array(n);
  const vettori = new Float32Array(n * dim);
  const daFare = [];
  const lunghezza = cur?.vettori?.length || 0;
  for (let i = 0; i < n; i++) {
    const f = frammenti[i];
    const h = hashTesto(f.testo || "");
    ids[i] = f.id;
    hashs[i] = h;
    const vecchio = perHash.get(h);
    if (vecchio !== undefined && (vecchio + 1) * dim <= lunghezza) {
      vettori.set(cur.vettori.subarray(vecchio * dim, vecchio * dim + dim), i * dim);
    } else {
      daFare.push({ i, f, h });
    }
  }
  return { ids, hashs, vettori, daFare };
}

/**
 * Aggiorna l'indice degli embedding: calcola solo i frammenti nuovi o il cui testo è cambiato.
 * @returns {{calcolati:number, totale:number, errore?:string}}
 */
export async function aggiornaEmbedding(indice, { progresso = null, segnale } = {}) {
  const frammenti = indice?.frammenti || [];
  if (!frammenti.length) return { calcolati: 0, totale: 0, errore: "indice vuoto" };
  let cur = (await caricaEmbedding()) || { meta: {}, vettori: new Float32Array(0), dim: EMB_DIM, n: 0 };
  // ATTENZIONE al refuso: il campo si chiama `modello` (due elle), come lo scrive
  // `salvaEmbedding`. Chi leggeva `modelo` (una elle) non trovava mai il modello, considerava
  // la cache incompatibile e RICALCOLAVA TUTTO a ogni giro — l'«incrementale» non lo era —
  // spendendo ~0,17 $ e 4 minuti di chiamate ogni volta. Misurato il 18/12/2026.
  if (cur.meta.modello !== EMB_MODEL || cur.meta.dim !== EMB_DIM || cur.meta.task !== EMB_TASK_DOC) {
    cur = { meta: { ids: [], hashs: [] }, vettori: new Float32Array(0), dim: EMB_DIM, n: 0 };
  }
  const dim = EMB_DIM;
  const { ids, hashs, vettori, daFare } = riusaPerTesto(frammenti, cur, dim);
  const n = frammenti.length;

  const ugualeAllAttuale =
    (cur.meta.ids || []).length === n &&
    (cur.meta.hashs || []).length === n &&
    ids.every((v, i) => cur.meta.ids[i] === v && cur.meta.hashs[i] === hashs[i]);

  if (!daFare.length) {
    // niente da calcolare, ma la disposizione può essere cambiata (id rinumerati): si riallinea.
    if (!ugualeAllAttuale) await salvaEmbedding(ids, hashs, vettori, dim);
    return { calcolati: 0, totale: n };
  }
  if (!chiave()) return { calcolati: 0, totale: n, errore: "GEMINI_API_KEY assente" };

  let calcolati = 0;
  const LOTE = 100;
  for (let i = 0; i < daFare.length; i += LOTE) {
    const blocco = daFare.slice(i, i + LOTE);
    const testi = blocco.map(({ f }) => `${f.titolo || ""}\n${f.testo || ""}`);
    const vs = await embedTesti(testi, { segnale });
    for (let j = 0; j < vs.length; j++) {
      const { i: riga } = blocco[j];
      const v = vs[j];
      if (!v || v.length !== dim) continue;
      vettori.set(v, riga * dim);
      calcolati++;
    }
    if (progresso) progresso({ calcolati, totale: daFare.length });
    await salvaEmbedding(ids, hashs, vettori, dim);
    // Pacing: il limite del piano e' 3.000 frammenti al minuto. Con lotti da 100 stiamo larghi
    // con una pausa ogni 1.000 frammenti (≈2.400/min): senza, il 429 arriva a meta' strada e
    // tutti i tentativi nel minuto successivo vengono rifiutati.
    if (i + LOTE < daFare.length) {
      const fatti = Math.min(daFare.length, i + LOTE);
      if (fatti % 1000 === 0) await new Promise((res) => setTimeout(res, 25000));
      else await new Promise((res) => setTimeout(res, 300));
    }
  }
  return { calcolati, totale: n };
}

/** Coseno fra la query `q` (norma `qnorm`) e la riga `off` di `vettori`: divide per la norma
 *  del DOCUMENTO, che i vettori di Gemini non hanno costante. Puro: verificabile nei test.
 *  `dn` (norma della riga) può essere già nota: con 6.000 frammenti ricalcolarla a ogni
 *  chiamata costava la parte più grossa della ricerca semantica. */
export function cosenoRiga(q, qnorm, vettori, off, dim, dn = null) {
  let s = 0;
  if (dn !== null) {
    for (let j = 0; j < dim; j++) s += q[j] * vettori[off + j];
    return s / (qnorm * (dn || 1));
  }
  let d2 = 0;
  for (let j = 0; j < dim; j++) {
    const v = vettori[off + j];
    s += q[j] * v;
    d2 += v * v;
  }
  return s / (qnorm * (Math.sqrt(d2) || 1));
}

/** Norme delle righe, tenute da parte finché i vettori non cambiano. `similiA` e la ricerca
 *  semantica le ricalcolavano 6.000 volte a ogni chiamata. La chiave include n, dim e la data
 *  di aggiornamento: se il file viene riscritto, la cache si scarta da sé. */
const cacheNorme = new Map();
export function normeRighe({ meta, vettori, n, dim }) {
  const chiave = `${n}:${dim}:${meta?.aggiornato || ""}`;
  const fatta = cacheNorme.get(chiave);
  if (fatta) return fatta;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const off = i * dim;
    let s = 0;
    for (let t = 0; t < dim; t++) s += vettori[off + t] * vettori[off + t];
    out[i] = Math.sqrt(s) || 1;
  }
  if (cacheNorme.size > 4) cacheNorme.clear(); // non cresce all'infinito
  cacheNorme.set(chiave, out);
  return out;
}

/** Il vettore di un frammento, per l'anteprima nella scheda: dimensione, norma e i valori.
 *  Serve a «vedere» che cosa è un embedding — non per calcolare nulla di nuovo. */
export async function vettoreDiFrammento(id) {
  const emb = await caricaEmbedding();
  if (!emb?.n) return null;
  const numerico = Number(id);
  let i = emb.meta.ids.indexOf(Number.isNaN(numerico) ? id : numerico);
  if (i < 0) i = emb.meta.ids.findIndex((x) => String(x) === String(id));
  if (i < 0) return null;
  const dim = emb.dim;
  const grezzo = emb.vettori.subarray(i * dim, (i + 1) * dim);
  const valori = Array.from(grezzo, (v) => Number(v.toFixed(4)));
  return { dim, norma: Number((normeRighe(emb)[i] || 0).toFixed(4)), valori };
}

/**
 * L'embedding di una DOMANDA, con cache (LRU tenue, 128 voci).
 * Ogni ricerca fa una chiamata di rete (~270–500 ms, e si paga): se la stessa domanda torna
 * — un ciclo dell'agente che riprova, la stessa scheda nella dashboard — la seconda volta
 * deve costare zero. Stesso testo e stesso task → stesso vettore, quindi la cache è esatta.
 */
const cacheQuery = new Map(); // chiave -> Float32Array
const MAX_CACHE_QUERY = 128;
export async function embeddingQuery(testo, { task = EMB_TASK_QUERY } = {}) {
  const t = String(testo || "");
  const chiave = task + "\u0000" + t;
  const inCache = cacheQuery.get(chiave);
  if (inCache) {
    // rinfresca la posizione (LRU): rimetti in coda
    cacheQuery.delete(chiave);
    cacheQuery.set(chiave, inCache);
    return inCache;
  }
  const q = (await embedTesti([t], { task, segnale: AbortSignal.timeout(TETTO_QUERY_MS) }))?.[0];
  if (q && q.length) {
    if (cacheQuery.size >= MAX_CACHE_QUERY) cacheQuery.delete(cacheQuery.keys().next().value);
    cacheQuery.set(chiave, q);
  }
  return q;
}

/** I primi `limite` frammenti più simili alla query: [[docId, coseno], …] oppure []. */
export async function cercaSemantica(indice, query, limite = 30) {
  try {
    const emb = await caricaEmbedding();
    if (!emb || !emb.n) return [];
    const q = await embeddingQuery(query);
    if (!q || q.length !== emb.dim) return [];
    const qnorm = norma(q);
    const norme = normeRighe(emb);
    const punteggi = [];
    for (let i = 0; i < emb.n; i++) {
      // COSENO VERO (vedi cosenoRiga): prima si divideva solo per la norma della domanda —
      // non era un coseno, e i frammenti con vettore più lungo vincevano a prescindere dal
      // significato (misurato: «quanto costa mantenere la macchina accesa» rispondeva con i
      // template KDP; dopo la correzione, con i documenti sui costi).
      punteggi.push([i, cosenoRiga(q, qnorm, emb.vettori, i * emb.dim, emb.dim, norme[i])]);
    }
    punteggi.sort((a, b) => b[1] - a[1]);
    // i vettori sono indicizzati per ID di frammento: si rimappa sulla posizione nell'indice
    const pos = new Map();
    indice.frammenti.forEach((f, i) => pos.set(f.id, i));
    const out = [];
    for (const [i, s] of punteggi.slice(0, limite)) {
      const idx = pos.get(emb.meta.ids[i]);
      if (idx !== undefined) out.push([idx, s]);
    }
    return out;
  } catch (e) {
    return [];
  }
}

/**
 * Reciprocal Rank Fusion: unisce due classifiche (liste di [docId, punteggio]) SENZA dover
 * confrontare punteggi che non sono confrontabili (BM25 è illimitato, il coseno va da −1 a 1).
 * RRF guarda solo la posizione: `Σ 1/(k + pos)`, con k=60 (il valore classico).
 */
export function fondiRanking(a = [], b = [], { k = 60 } = {}) {
  const punteggio = new Map();
  const add = (lista) => {
    lista.forEach(([id], pos) => punteggio.set(id, (punteggio.get(id) || 0) + 1 / (k + pos + 1)));
  };
  add(a);
  add(b);
  return [...punteggio.entries()].sort((x, y) => y[1] - x[1]);
}

/** Stato leggibile per la diagnostica (nessuna chiamata di rete). */
export async function statoEmbedding() {
  const emb = await caricaEmbedding();
  if (!emb) return { presente: false };
  return { presente: true, n: emb.n, dim: emb.dim, modello: emb.meta?.modello || null, aggiornato: emb.meta?.aggiornato || null };
}
/**
 * COPERTURA dell'indice da parte dei vettori — il numero che nessuno guardava.
 *
 * PERCHÉ SERVE. Indice e vettori si aggiornano con due comandi diversi: a fine sessione
 * l'indice si ricostruisce da solo, i vettori restano fermi (ogni chiamata si paga). Il
 * 18/12/2026 sono arrivati a 140 frammenti senza vettore: proiezione, decoder e ricerca
 * semantica semplicemente non li vedevano — e niente lo diceva. Il 30/12/2026, guardando
 * una nuvola che non cambiava, il conto è saltato fuori a mano: qui si può leggere.
 *
 * Il confronto è per HASH DEL TESTO, non per id: gli id vengono rinumerati a ogni
 * ricostruzione dell'indice, quindi «l'id 100 c'è?» non vuol dire «questo testo ha il suo
 * vettore?». È lo stesso criterio con cui `riusaPerTesto` riusa i vettori.
 *
 * Sensata si chiama con lo stesso `indice` ed `emb` già caricati: nessun disco, nessuna rete,
 * e il risultato è in cache finché indice, numero di vettori e data non cambiano.
 */
let cacheCopertura = { chiave: null, valore: null };
export function coperturaEmbedding(indice, emb = null) {
  const frammenti = Array.isArray(indice?.frammenti) ? indice.frammenti : [];
  const aggiornato = emb?.meta?.aggiornato || null;
  const quando = aggiornato ? Date.parse(aggiornato) : NaN;
  const giorni = Number.isFinite(quando) ? Math.max(0, Math.floor((Date.now() - quando) / 86400000)) : null;
  const vuoto = (mancanti) => ({
    vettori: emb?.n || 0,
    frammenti: frammenti.length,
    mancanti,
    aggiornato,
    giorni,
    da_aggiornare: mancanti > 0,
  });
  if (!frammenti.length) return vuoto(0);
  if (!emb?.n) return vuoto(frammenti.length);
  const chiave = `${indice?.generato || ""}|${emb.n}|${aggiornato || ""}`;
  if (cacheCopertura.chiave === chiave) return cacheCopertura.valore;
  const conVettore = new Set(Array.isArray(emb.meta?.hashs) ? emb.meta.hashs : []);
  let mancanti = 0;
  for (const f of frammenti) if (!conVettore.has(hashTesto(f?.testo || ""))) mancanti++;
  cacheCopertura = { chiave, valore: vuoto(mancanti) };
  return cacheCopertura.valore;
}
