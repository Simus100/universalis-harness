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
import { readFile, writeFile, rename } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { MEM_DIR } from "./memoria-core.mjs";

export const EMB_MODEL = "gemini-embedding-001";
/** I taskType di Gemini: documento per l'indice, query per la domanda. Senza, la similarita' e' mediocre. */
export const EMB_TASK_DOC = "RETRIEVAL_DOCUMENT";
export const EMB_TASK_QUERY = "RETRIEVAL_QUERY";
export const EMB_DIM = 256;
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

/** Carica meta + vettori dal disco. null se non c'è (o se sono incoerenti). */
export async function caricaEmbedding() {
  try {
    if (!existsSync(EMB_META) || !existsSync(EMB_VETTORI)) return null;
    const meta = JSON.parse(await readFile(EMB_META, "utf8"));
    const buf = await readFile(EMB_VETTORI);
    const dim = Number(meta.dim) || EMB_DIM;
    const n = meta.ids?.length || 0;
    if (!n || buf.length < n * dim * 4) return null;
    // copia in un Float32Array allineato: il buffer di readFile non è garantito allineato
    const vettori = new Float32Array(n * dim);
    for (let i = 0; i < n * dim; i++) vettori[i] = buf.readFloatLE(i * 4);
    return { meta, vettori, dim, n };
  } catch {
    return null;
  }
}

async function salvaEmbedding(ids, hashs, vettori, dim = EMB_DIM) {
  const n = ids.length;
  const buf = Buffer.allocUnsafe(n * dim * 4);
  for (let i = 0; i < n * dim; i++) buf.writeFloatLE(vettori[i], i * 4);
  const tmp = EMB_VETTORI + ".tmp";
  await writeFile(tmp, buf);
  await rename(tmp, EMB_VETTORI);
  const meta = { versione: 1, modello: EMB_MODEL, task: EMB_TASK_DOC, dim, aggiornato: new Date().toISOString(), ids, hashs };
  await writeFile(EMB_META + ".tmp", JSON.stringify(meta));
  await rename(EMB_META + ".tmp", EMB_META);
  return meta;
}

/**
 * Aggiorna l'indice degli embedding: calcola solo i frammenti nuovi o il cui testo è cambiato.
 * @returns {{calcolati:number, totale:number, errore?:string}}
 */
export async function aggiornaEmbedding(indice, { progresso = null, segnale } = {}) {
  const frammenti = indice?.frammenti || [];
  if (!frammenti.length) return { calcolati: 0, totale: 0, errore: "indice vuoto" };
  let cur = (await caricaEmbedding()) || { meta: {}, vettori: new Float32Array(0), dim: EMB_DIM, n: 0 };
  if (cur.meta.modelo !== EMB_MODEL || cur.meta.dim !== EMB_DIM || cur.meta.task !== EMB_TASK_DOC) {
    cur = { meta: { ids: [], hashs: [] }, vettori: new Float32Array(0), dim: EMB_DIM, n: 0 };
  }
  const ids = [...(cur.meta.ids || [])];
  const hashs = [...(cur.meta.hashs || [])];
  const dim = EMB_DIM;
  let vettori = cur.vettori;

  const pos = new Map(ids.map((id, i) => [id, i]));
  const daFare = [];
  const nuovoHash = new Map();
  for (const f of frammenti) {
    const h = hashTesto(f.testo || "");
    nuovoHash.set(f.id, h);
    const i = pos.get(f.id);
    if (i === undefined || hashs[i] !== h) daFare.push({ f, h });
  }
  if (!daFare.length) return { calcolati: 0, totale: ids.length };
  if (!chiave()) return { calcolati: 0, totale: ids.length, errore: "GEMINI_API_KEY assente" };

  let calcolati = 0;
  const LOTE = 100;
  for (let i = 0; i < daFare.length; i += LOTE) {
    const blocco = daFare.slice(i, i + LOTE);
    const testi = blocco.map(({ f }) => `${f.titolo || ""}\n${f.testo || ""}`);
    const vs = await embedTesti(testi, { segnale });
    for (let j = 0; j < vs.length; j++) {
      const { f, h } = blocco[j];
      const v = vs[j];
      if (!v || v.length !== dim) continue;
      let idx = pos.get(f.id);
      if (idx === undefined) {
        idx = ids.length;
        ids.push(f.id);
        hashs.push(h);
        pos.set(f.id, idx);
        const nu = new Float32Array((ids.length) * dim);
        nu.set(vettori);
        vettori = nu;
      }
      vettori.set(v, idx * dim);
      hashs[idx] = h;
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
  return { calcolati, totale: ids.length };
}

/** I primi `limite` frammenti più simili alla query: [[docId, coseno], …] oppure []. */
export async function cercaSemantica(indice, query, limite = 30) {
  try {
    const emb = await caricaEmbedding();
    if (!emb || !emb.n) return [];
    const q = (await embedTesti([String(query || "")], { task: EMB_TASK_QUERY }))?.[0];
    if (!q || q.length !== emb.dim) return [];
    const qnorm = norma(q);
    const punteggi = [];
    for (let i = 0; i < emb.n; i++) {
      const off = i * emb.dim;
      let s = 0;
      for (let j = 0; j < emb.dim; j++) s += q[j] * emb.vettori[off + j];
      punteggi.push([i, s / qnorm]);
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
