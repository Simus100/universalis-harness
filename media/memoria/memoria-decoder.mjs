/**
 * IL DECODER DELLA MEMORIA — lo spazio interno come quello di un LLM, ma i «token» sono i
 * frammenti della memoria.
 *
 * PERCHÉ. La proiezione mostra i frammenti in uno spazio dove «vicino = simile». Un LLM, quando
 * genera, fa un passo in più: dal suo stato interno produce una DISTRIBUZIONE sul prossimo
 * token, e poi sceglie (temperatura, top-k, top-p, penalità di ripetizione). Qui si fa la
 * stessa cosa sullo spazio degli embedding della memoria:
 *
 *   stato   = il vettore del frammento (o della domanda) da cui si parte
 *   logits  = coseno fra lo stato e TUTTI i frammenti (i 6.000 embedding, non un campione)
 *   prob    = softmax(logits / temperatura)              ← la distribuzione sul «prossimo ricordo»
 *   scelta  = top-k (universo) → top-p (nucleo) → estrazione casuale, con penalità di ripetizione
 *   stato   = mescolato col frammento scelto (`deriva`): come il flusso residuo di un modello
 *
 * Il risultato è una CATENA di frammenti, camminabile: «da cosa a cosa porta questo ricordo».
 * È un'analogia dichiarata, non un modello addestrato: il "decoder" non conosce grammatica né
 * verità, conosce solo la geometria degli embedding. Per questo i parametri si mostrano in
 * chiaro (un seed per ogni cammino) e ogni passo porta la sua probabilità.
 *
 * DETERMINISMO: stesso stato + stessi parametri + stesso `seed` → stessa catena, bit per bit.
 * Oltre un milione di combinazioni a caso non serve: un seed lo si scrive e si rifà la prova.
 */
import { tokenizza } from "./memoria-core.mjs";
import { caricaIndice } from "./memoria-index.mjs";
import { caricaEmbedding, EMB_TASK_QUERY, embeddingQuery } from "./memoria-embedding.mjs";

/** I parametri di un decodificatore da usare quando non si dice altro. Tarati su dati reali:
 *  top-k 8 e top-p 0.9 tengono la coda informativa senza il rumore dei frammenti lontani;
 *  temperatura 0.7 dà varietà fra due catene consecutive ma resta leggibile. */
export const DEC_PAR = { passi: 6, topK: 8, topP: 0.9, temperatura: 0.7, ripetizione: 1.2, deriva: 0.6, seed: 7 };

/**
 * SCALA DEI LOGIT — dichiarata e misurata, non un numero a caso.
 * Un LLM ha logits di ampiezza ~±10; qui i logits sono coseni, che in questo corpus stanno
 * in una banda strettissima: misurato sui 6.000 frammenti, fra il 1° e l'8° vicino c'è un
 * salto di 0,013–0,041. Senza scaldarli, il softmax è piatto per costruzione (p1 ≈ 5% con 8
 * candidati, cioè quasi uniforme) e temperatura e top-k non cambierebbero nulla. Moltiplicare
 * per 50 porta quel salto a ~1–2 unità: è la stessa cosa che un LLM ottiene coi suoi logits.
 */
export const SCALA_LOGIT = 50;

/** Generatore pseudocasuale riproducibile (mulberry32). Torna 0 ≤ x < 1. */
export function mulberry32(seed) {
  let a = (Number(seed) | 0) >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Softmax con temperatura. `temperatura` bassa → quasi argmax (il più simile vince sempre),
 * alta → distribuzione piatta (sceglie anche i lontani). Input ostile: NaN, tutti −∞ o lista
 * vuota non devono produrre NaN in uscita — in quei casi la distribuzione è uniforme.
 */
export function softmax(logit, temperatura = 1) {
  const n = logit?.length || 0;
  if (!n) return new Float64Array(0);
  const t = Math.max(1e-3, Number(temperatura) || 1);
  let max = -Infinity;
  for (let i = 0; i < n; i++) if (Number.isFinite(logit[i]) && logit[i] > max) max = logit[i];
  const out = new Float64Array(n);
  if (max === -Infinity) {
    out.fill(1 / n);
    return out;
  }
  let somma = 0;
  for (let i = 0; i < n; i++) {
    const v = Number.isFinite(logit[i]) ? Math.exp((logit[i] - max) / t) : 0;
    out[i] = v;
    somma += v;
  }
  if (!(somma > 0)) {
    out.fill(1 / n);
    return out;
  }
  for (let i = 0; i < n; i++) out[i] /= somma;
  return out;
}

/**
 * I `k` indici con il valore più alto, già in ordine decrescente.
 * Selezione parziale O(n·k) invece di ordinare tutti i 6.000: in un passo del decoder l'ordine
 * pieno non serve a nessuno (servono il top-k e il nucleo), e il sort con comparatore su 6.066
 * elementi costava più di tutto il calcolo dei coseni. Per k grandi si torna all'ordinamento pieno.
 */
export function miglioriK(valori, k) {
  const n = valori?.length || 0;
  const kk = Math.min(n, Math.max(0, Math.floor(Number(k)) || 0));
  if (!kk) return [];
  if (kk > 64 || kk > n / 4) {
    const tutti = [];
    for (let i = 0; i < n; i++) if (Number.isFinite(valori[i])) tutti.push(i);
    tutti.sort((a, b) => valori[b] - valori[a]);
    return tutti.slice(0, kk);
  }
  const idx = [];
  for (let i = 0; i < n; i++) {
    const v = valori[i];
    if (!Number.isFinite(v)) continue;
    if (idx.length === kk && v <= valori[idx[kk - 1]]) continue;
    let j = idx.length - 1;
    while (j >= 0 && valori[idx[j]] < v) j--;
    idx.splice(j + 1, 0, i);
    if (idx.length > kk) idx.pop();
  }
  return idx;
}

/**
 * Quali indici restano: `topK` (i migliori k) e `topP` (nucleo: il gruppo più piccolo che
e * copre già p della massa, dentro il top-k). `topK` = 0 significa «tutti».
 */
export function maschera(probs, { topK = 8, topP = 0.9 } = {}) {
  const n = probs?.length || 0;
  if (!n) return new Set();
  const kRichiesto = Math.floor(Number(topK));
  const k = Number.isFinite(kRichiesto) && kRichiesto > 0 ? Math.min(n, kRichiesto) : n;
  const tenuti = miglioriK(probs, k);
  const p = Number(topP);
  if (!(p > 0 && p < 1)) return new Set(tenuti);
  const nucleo = new Set();
  let cum = 0;
  for (const i of tenuti) {
    nucleo.add(i);
    cum += probs[i];
    if (cum >= p - 1e-12) break;
  }
  return nucleo;
}

/** Estrae un indice dalla distribuzione, limitato a `tenuti`, con un generatore dato. */
export function campiona(probs, tenuti, rng) {
  if (!tenuti || !tenuti.size) return -1;
  let somma = 0;
  for (const i of tenuti) somma += probs[i];
  if (!(somma > 0)) return [...tenuti][0];
  let r = rng() * somma;
  let ultimo = -1;
  for (const i of tenuti) {
    ultimo = i;
    r -= probs[i];
    if (r <= 0) return i;
  }
  return ultimo; // arrotondamenti in virgola mobile
}

/** Normalizza una riga `off..off+dim` di `vettori`, scrivendo in `dest` (o in un nuovo array). */
export function normalizzaRiga(vettori, off, dim, dest = null) {
  const out = dest || new Float32Array(dim);
  let s = 0;
  for (let t = 0; t < dim; t++) {
    const v = vettori[off + t];
    out[t] = v;
    s += v * v;
  }
  const nrm = Math.sqrt(s);
  if (nrm > 0) for (let t = 0; t < dim; t++) out[t] /= nrm;
  return out;
}

/**
 * Il cuore, PURA (nessun disco, nessuna rete): dati i vettori normalizzati e lo stato di
 * partenza, cammina `passi` passi e restituisce la sequenza scelta e la coda del primo passo.
 *
 * @param {{vettori: Float32Array|Float64Array|number[][], n: number, dim: number, stato: number[],
 *          passi?: number, topK?: number, topP?: number, temperatura?: number,
 *          ripetizione?: number, deriva?: number, seed?: number, coda?: number}} o
 */
export function decodifica({
  vettori,
  n,
  dim,
  stato,
  passi = DEC_PAR.passi,
  topK = DEC_PAR.topK,
  topP = DEC_PAR.topP,
  temperatura = DEC_PAR.temperatura,
  ripetizione = DEC_PAR.ripetizione,
  deriva = DEC_PAR.deriva,
  seed = DEC_PAR.seed,
  coda = 12,
  escludi = -1,
} = {}) {
  const righe = (i) => (Array.isArray(vettori?.[0]) ? vettori[i] : vettori.subarray(i * dim, (i + 1) * dim));
  // Accesso PIATTO senza creare un subarray per riga: con 6.066 frammenti × 6 passi sono 36.000
  // allocazioni a ogni chiamata. Misurato: la decodifica scende da 146 ms a ~25 ms.
  const piatto = vettori && !Array.isArray(vettori[0]);
  const statoIniziale = Array.isArray(stato) ? stato : Array.from(stato || []);
  if (!n || !dim || !statoIniziale.length) return { sequenza: [], coda: [] };
  if (!Array.isArray(vettori?.[0]) && (!vettori || vettori.length < n * dim)) return { sequenza: [], coda: [] };

  const rng = mulberry32(seed);
  const rip = Math.max(1, Number(ripetizione) || 1);
  const mescola = Math.min(1, Math.max(0, Number.isFinite(Number(deriva)) ? Number(deriva) : DEC_PAR.deriva));
  const giri = Math.max(0, Math.min(50, Math.floor(Number(passi) || 0)));

  // stato corrente, normalizzato
  let s = new Float64Array(dim);
  {
    let nrm = 0;
    for (let t = 0; t < dim; t++) {
      const v = Number(statoIniziale[t]) || 0;
      s[t] = v;
      nrm += v * v;
    }
    nrm = Math.sqrt(nrm);
    if (nrm > 0) for (let t = 0; t < dim; t++) s[t] /= nrm;
  }

  const usati = new Set();
  const sequenza = [];
  let primaDistribuzione = null;

  for (let passo = 0; passo < giri; passo++) {
    const logit = new Float64Array(n);
    const cosPuro = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      // il frammento di partenza non è una «scelta»: il suo coseno è 1 per costruzione e
      // schiaccerebbe tutto il resto (misurato: sceglieva sé stesso al primo passo)
      if (i === escludi) {
        logit[i] = -Infinity;
        cosPuro[i] = -Infinity;
        continue;
      }
      let d = 0;
      if (piatto) {
        const off = i * dim;
        for (let t = 0; t < dim; t++) d += s[t] * vettori[off + t];
      } else {
        const v = righe(i);
        for (let t = 0; t < dim; t++) d += s[t] * v[t];
      }
      cosPuro[i] = d;
      // penalità di ripetizione: chi è già stato scelto resta possibile ma meno probabile
      logit[i] = (usati.has(i) ? d / rip : d) * SCALA_LOGIT;
    }
    const p = softmax(logit, temperatura);
    const tenuti = maschera(p, { topK, topP });
    let sommaTenuti = 0;
    for (const i of tenuti) sommaTenuti += p[i];
    if (passo === 0) {
      // la distribuzione del primo passo: serve a mostrare «cosa verrebbe dopo», prima della scelta.
      // prob = rinormalizzata sul gruppo tenuto (quella da cui si campiona), così si legge
      // «34%» e non «0,01%».
      primaDistribuzione = miglioriK(p, Math.max(1, Math.min(50, Math.floor(Number(coda)) || 12)))
        .map((i) => ({ i, cos: cosPuro[i], prob: sommaTenuti > 0 ? p[i] / sommaTenuti : 0, tenuto: tenuti.has(i) }));
    }
    if (!tenuti.size) break;
    const scelto = campiona(p, tenuti, rng);
    if (scelto < 0) break;
    sequenza.push({
      i: scelto,
      // il coseno VERO (non quello penalizzato dalla ripetizione): è la somiglianza che si legge
      cos: cosPuro[scelto],
      prob: sommaTenuti > 0 ? p[scelto] / sommaTenuti : 0,
      probAssoluta: p[scelto],
      ripetuto: usati.has(scelto),
    });
    usati.add(scelto);

    // il flusso residuo: lo stato si sposta verso il frammento scelto
    if (mescola > 0) {
      let nrm = 0;
      if (piatto) {
        const off = scelto * dim;
        for (let t = 0; t < dim; t++) {
          s[t] = (1 - mescola) * s[t] + mescola * (Number(vettori[off + t]) || 0);
          nrm += s[t] * s[t];
        }
      } else {
        const v = righe(scelto);
        for (let t = 0; t < dim; t++) {
          s[t] = (1 - mescola) * s[t] + mescola * (Number(v[t]) || 0);
          nrm += s[t] * s[t];
        }
      }
      nrm = Math.sqrt(nrm);
      if (nrm > 0) for (let t = 0; t < dim; t++) s[t] /= nrm;
    }
  }
  return { sequenza, coda: primaDistribuzione || [] };
}

/**
 * Le parole che contano in un frammento: token (già senza stopword) pesati con l'idf
 * dell'indice, cioè quanto il termine è raro nel corpus. È il «cosa dice» del frammento,
 * in dieci schede che si leggono a colpo d'occhio.
 */
export function paroleChiave(indice, idFrammento, k = 10) {
  const frammenti = Array.isArray(indice?.frammenti) ? indice.frammenti : [];
  const f = frammenti.find((x) => x && x.id === idFrammento) || frammenti.find((x) => x && String(x.id) === String(idFrammento));
  if (!f || !f.testo) return [];
  const idf = indice?.idf && typeof indice.idf === "object" ? indice.idf : {};
  const conta = new Map();
  for (const t of tokenizza(f.testo)) conta.set(t, (conta.get(t) || 0) + 1);
  const out = [];
  for (const [t, tf] of conta) {
    const rarità = Number.isFinite(idf[t]) ? idf[t] : 1;
    out.push({ t, peso: Number((tf * (0.5 + 0.5 * rarità)).toFixed(3)), tf });
  }
  out.sort((a, b) => b.peso - a.peso || a.t.localeCompare(b.t));
  return out.slice(0, Math.max(1, Math.min(30, Math.floor(Number(k)) || 10)));
}

/** Vettori normalizzati, in cache finché gli embedding non cambiano: normalizzare 6.066 righe costa
 *  ~15 ms e si rifaceva a ogni clic sul pulsante (e a ogni slider mosso). */
let cacheNorm = { chiave: null, vettori: null };
function vettoriNormalizzati(emb) {
  const chiave = `${emb.n}:${emb.dim}:${emb.meta?.aggiornato || ""}`;
  if (cacheNorm.chiave === chiave) return cacheNorm.vettori;
  const dim = emb.dim;
  const normalizzati = new Float32Array(emb.n * dim);
  for (let i = 0; i < emb.n; i++) normalizzaRiga(emb.vettori, i * dim, dim, normalizzati.subarray(i * dim, (i + 1) * dim));
  cacheNorm = { chiave, vettori: normalizzati };
  return normalizzati;
}

/**
 * Versione «con i dati veri»: carica indice ed embedding e restituisce la catena pronta per
 * l'API e per la scheda. Da `id` (frammento) oppure da `query` (domanda: costa una chiamata
 * di embedding). Degrada a vuoto se gli embedding non ci sono.
 */
export async function genera({
  id = null,
  query = null,
  passi = DEC_PAR.passi,
  topK = DEC_PAR.topK,
  topP = DEC_PAR.topP,
  temperatura = DEC_PAR.temperatura,
  ripetizione = DEC_PAR.ripetizione,
  deriva = DEC_PAR.deriva,
  seed = DEC_PAR.seed,
} = {}) {
  const emb = await caricaEmbedding();
  const indice = await caricaIndice();
  if (!emb?.n || !indice) return { ok: false, motivo: "embedding o indice assenti", sequenza: [], coda: [] };
  const dim = emb.dim;
  const n = emb.n;

  // vettori normalizzati (in cache: si normalizzano una volta sola)
  const normalizzati = vettoriNormalizzati(emb);

  let stato = null;
  let partenza = -1;
  if (id !== null && id !== undefined && id !== "") {
    const numerico = Number(id);
    partenza = emb.meta.ids.indexOf(Number.isNaN(numerico) ? id : numerico);
    if (partenza < 0) partenza = emb.meta.ids.findIndex((x) => String(x) === String(id));
    if (partenza < 0) return { ok: false, motivo: "frammento senza embedding", sequenza: [], coda: [] };
    stato = normalizzati.subarray(partenza * dim, (partenza + 1) * dim);
  } else if (query) {
    try {
      const q = await embeddingQuery(query, { task: EMB_TASK_QUERY });
      if (!q || q.length !== dim) return { ok: false, motivo: "domanda non trasformabile in vettore", sequenza: [], coda: [] };
      stato = Array.from(q);
    } catch {
      return { ok: false, motivo: "embedding della domanda non disponibile (chiave o rete)", sequenza: [], coda: [] };
    }
  } else {
    return { ok: false, motivo: "serve id oppure q", sequenza: [], coda: [] };
  }

  const r = decodifica({ vettori: normalizzati, n, dim, stato, passi, topK, topP, temperatura, ripetizione, deriva, seed, coda: 12, escludi: partenza });

  const frammenti = Array.isArray(indice.frammenti) ? indice.frammenti : [];
  const perId = new Map(frammenti.map((f, i) => [f?.id, i]));
  const versoFrammento = (i) => {
    const embId = emb.meta.ids[i];
    const fi = perId.get(embId);
    const f = fi === undefined ? null : frammenti[fi];
    if (!f) return null;
    return {
      id: f.id,
      titolo: (f.titolo || "").slice(0, 120),
      file: f.file || "",
      ambito: f.ambito || "media",
      testo: (f.testo || "").slice(0, 240),
    };
  };

  const sequenza = [];
  for (const p of r.sequenza) {
    const f = versoFrammento(p.i);
    if (!f) continue;
    sequenza.push({ ...f, cos: Number(p.cos.toFixed(4)), prob: Number(p.prob.toFixed(4)), ripetuto: p.ripetuto });
  }
  const coda = [];
  for (const c of r.coda) {
    const f = versoFrammento(c.i);
    if (!f) continue;
    coda.push({ ...f, cos: Number(c.cos.toFixed(4)), prob: Number(c.prob.toFixed(4)), tenuto: c.tenuto });
  }
  return { ok: true, parametri: { passi, topK, topP, temperatura, ripetizione, deriva, seed }, partenza: partenza >= 0 ? emb.meta.ids[partenza] : null, sequenza, coda };
}
