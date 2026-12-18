/**
 * PROIEZIONE della memoria — il «TensorFlow Projector» dell'harness.
 *
 * PERCHÉ SERVE. Il grafo (memoria-graph.mjs) mostra CHI tocca COSA: relazioni esplicite,
 * nate da fatti verificabili. Ma non mostra la SOMIGLIANZA: due episodi che parlano della
 * stessa cosa con parole diverse non hanno un arco fra loro, e la ricerca lessicale (BM25)
 * non li trova. Gli embedding (memoria-embedding.mjs) colgono il significato; questo modulo
 * li porta in uno spazio 2D/3D dove «vicino» = «simile», come fa TensorFlow Projector con
 * i suoi embedding.
 *
 * COME. Dimensione 256 → PCA (riduzione lineare, deterministica, cattura la struttura
 * globale) → t-SNE sparso (riduzione non lineare, cattura gli «isolotti» di contenuto
 * simile). Il risultato si salva in `proiezione.json` e si RICALCOLA SOLO quando i vettori
 * cambiano (firma dei vettori): non si rifà a ogni avvio.
 *
 * DETERMINISMO. Stesso corpus → stessa proiezione, byte per byte. Il t-SNE non usa numeri
 * casuali: si inizializza dalla PCA (deterministica) con un jitter derivato dall'indice.
 * Una nuvola che si ridisegna diversa a ogni apertura non si impara.
 *
 * ROBUSTEZZA. Senza chiave Gemini, senza vettori, senza rete: `proiezione()` degrada a
 * «non disponibile» e la vista lo dice, non lo nasconde. Il grafo e la ricerca restano
 * esattamente quelli di prima: questo modulo è ADDITIVO, non tocca un byte dei file esistenti.
 *
 * ZERO DIPENDENZE. PCA e t-SNE sono implementati qui, in puro JavaScript (Float64Array),
 * perché la memoria non può dipendere da un `npm install`.
 */
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { MEM_DIR, scriviAtomico } from "./memoria-core.mjs";
import { caricaEmbedding, normeRighe } from "./memoria-embedding.mjs";
import { caricaIndice } from "./memoria-index.mjs";

export const PROIEZIONE_FILE = join(MEM_DIR, "proiezione.json");
/** Dimensione a cui la PCA riduce prima del t-SNE (cattura quasi tutta la varianza). */
export const DIM_RIDOTTA = 30;
/** Quanti vicini usa il t-SNE sparso (≈3× la perplessità). */
export const K_VICINI = 90;
export const PERPLESSITA = 30;
export const ITER_TSNE = 650;
export const SEED = 42;

// ---------------------------------------------------------------- algebra lineare

/** Estrae le prime `k` colonne di una matrice n×stride in una matrice n×k. */
function primeColonne(X, n, stride, k) {
  const out = new Float64Array(n * k);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < k; c++) out[i * k + c] = X[i * stride + c];
  }
  return out;
}

// ---------------------------------------------------------------- PCA

/**
 * Autovettori principali di una matrice di covarianza (simmetrica) via power iteration con
 * deflazione. Deterministico: parte da un vettore derivato dall'indice del componente, non
 * da un numero casuale. Per matrici 256×256 e poche decine di componenti è istantaneo.
 */
function autovettoriPrincipali(cov, d, k) {
  const V = [];
  let C = Float64Array.from(cov);
  for (let c = 0; c < k; c++) {
    let v = new Float64Array(d);
    for (let i = 0; i < d; i++) v[i] = Math.sin((i + 1) * (c + 1) * 0.7) + 1;
    let lambda = 0;
    for (let it = 0; it < 300; it++) {
      const u = new Float64Array(d);
      for (let i = 0; i < d; i++) {
        const riga = i * d;
        let s = 0;
        for (let j = 0; j < d; j++) s += C[riga + j] * v[j];
        u[i] = s;
      }
      let norm = 0;
      for (let i = 0; i < d; i++) norm += u[i] * u[i];
      norm = Math.sqrt(norm) || 1;
      for (let i = 0; i < d; i++) v[i] = u[i] / norm;
      // autovalore di Rayleigh: vᵀ C v
      let s = 0;
      for (let i = 0; i < d; i++) {
        const riga = i * d;
        let acc = 0;
        for (let j = 0; j < d; j++) acc += C[riga + j] * v[j];
        s += v[i] * acc;
      }
      if (Math.abs(s - lambda) < 1e-10 * Math.abs(s || 1)) { lambda = s; break; }
      lambda = s;
    }
    V.push(v);
    // deflazione: C -= lambda · v·vᵀ
    for (let i = 0; i < d; i++) {
      const riga = i * d;
      for (let j = 0; j < d; j++) C[riga + j] -= lambda * v[i] * v[j];
    }
  }
  return V;
}

/**
 * PCA: centra la matrice n×d e la proietta sulle prime `k` componenti. Restituisce
 * `{ y: n×k, spiegata }`. Deterministico.
 */
export function pca(X, n, d, k) {
  if (!n || !d || !k) return { y: new Float64Array(Math.max(0, n * k)), spiegata: [] };
  const media = new Float64Array(d);
  for (let i = 0; i < n; i++) {
    const o = i * d;
    for (let j = 0; j < d; j++) media[j] += X[o + j];
  }
  for (let j = 0; j < d; j++) media[j] /= n;
  const C = new Float64Array(d * d);
  for (let i = 0; i < n; i++) {
    const o = i * d;
    for (let a = 0; a < d; a++) {
      const xa = X[o + a] - media[a];
      for (let b = a; b < d; b++) C[a * d + b] += xa * (X[o + b] - media[b]);
    }
  }
  for (let a = 0; a < d; a++) {
    for (let b = a + 1; b < d; b++) C[b * d + a] = C[a * d + b];
    for (let b = 0; b < d; b++) C[a * d + b] /= n;
  }
  const V = autovettoriPrincipali(C, d, k);
  const varianze = V.map((v) => {
    let s = 0;
    for (let i = 0; i < d; i++) {
      const riga = i * d;
      let acc = 0;
      for (let j = 0; j < d; j++) acc += C[riga + j] * v[j];
      s += v[i] * acc;
    }
    return Math.abs(s);
  });
  const traccia = varianze.reduce((a, b) => a + b, 0) || 1;
  const y = new Float64Array(n * k);
  for (let i = 0; i < n; i++) {
    const o = i * d;
    for (let c = 0; c < k; c++) {
      let s = 0;
      for (let j = 0; j < d; j++) s += (X[o + j] - media[j]) * V[c][j];
      y[i * k + c] = s;
    }
  }
  return { y, spiegata: varianze.map((v) => v / traccia) };
}

// ---------------------------------------------------------------- t-SNE sparso

/**
 * k vicini più prossimi (distanza euclidea al quadrato) su dati già ridotti a `d` dimensioni.
 * Brute force: su 30 dimensioni e ~6.000 punti sta nel giro di qualche secondo. Restituisce
 * per ogni punto l'elenco ordinato dei vicini e le distanze² corrispondenti (deterministico).
 */
export function viciniProssimi(Y, n, d, k) {
  const vicini = new Array(n);
  const dist2 = new Array(n);
  for (let i = 0; i < n; i++) {
    const top = []; // heap minimo [dist², j], capacità k
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const oi = i * d, oj = j * d;
      let s = 0;
      for (let t = 0; t < d; t++) {
        const diff = Y[oi + t] - Y[oj + t];
        s += diff * diff;
      }
      if (top.length < k) {
        top.push([s, j]);
        if (top.length === k) {
          // porta il massimo in testa (heap degenere ma k è piccolo)
          let m = 0;
          for (let t = 1; t < k; t++) if (top[t][0] > top[m][0]) m = t;
          [top[0], top[m]] = [top[m], top[0]];
        }
      } else if (s < top[0][0]) {
        top[0] = [s, j];
        let m = 0;
        for (let t = 1; t < k; t++) if (top[t][0] > top[m][0]) m = t;
        [top[0], top[m]] = [top[m], top[0]];
      }
    }
    top.sort((a, b) => a[0] - b[0]);
    vicini[i] = top.map((x) => x[1]);
    dist2[i] = top.map((x) => x[0]);
  }
  return { vicini, dist2 };
}

/**
 * QUADTREE per la repulsione di Barnes-Hut. Una cella è { cx, cy, size, count, children, punti }:
 * cx/cy = centro della REGIONE, count = quanti punti contiene; le foglie tengono i punti.
 */
function costruisciQuadtree(Y, n) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    x0 = Math.min(x0, Y[i * 2]); y0 = Math.min(y0, Y[i * 2 + 1]);
    x1 = Math.max(x1, Y[i * 2]); y1 = Math.max(y1, Y[i * 2 + 1]);
  }
  const size = Math.max(1e-9, x1 - x0, y1 - y0);
  const radice = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, size, count: 0, figli: null, punti: [] };
  const quadrante = (cella, i) => (Y[i * 2] > cella.cx ? 1 : 0) | (Y[i * 2 + 1] > cella.cy ? 2 : 0);
  const inserisci = (cella, i, prof) => {
    cella.count++;
    if (!cella.figli) {
      if (cella.punti.length === 0) { cella.punti.push(i); return; }
      // foglia piena: si divide, tranne che al limite di profondità o se i punti coincidono
      if (prof >= 22 || cella.size < 1e-9) { cella.punti.push(i); return; }
      cella.figli = [0, 1, 2, 3].map((q) => ({
        cx: cella.cx + ((q & 1) ? 1 : -1) * cella.size / 4,
        cy: cella.cy + ((q & 2) ? 1 : -1) * cella.size / 4,
        size: cella.size / 2, count: 0, figli: null, punti: [],
      }));
      const vecchi = cella.punti;
      cella.punti = [];
      for (const k of vecchi) inserisci(cella.figli[quadrante(cella, k)], k, prof + 1);
    }
    inserisci(cella.figli[quadrante(cella, i)], i, prof + 1);
  };
  for (let i = 0; i < n; i++) inserisci(radice, i, 0);
  return radice;
}

/**
 * Repulsione di Barnes-Hut: per ogni punto somma Σ_j q_ij·qraw_ij·(y_i−y_j) su TUTTI i punti, e
 * il normalizzatore Z, in modo approssimato ma O(n log n) (invece di O(n²)). `theta` è la
 * tolleranza: una cella abbastanza lontana si tratta come un punto solo (al suo centro).
 */
function repulsioneBH(Y, n, theta = 0.5) {
  const radice = costruisciQuadtree(Y, n);
  const rep = new Float64Array(n * 2);
  let Z = 0;
  const pila = [];
  for (let i = 0; i < n; i++) {
    const xi = Y[i * 2], yi = Y[i * 2 + 1];
    pila.length = 0;
    pila.push(radice);
    let sZ = 0, rx = 0, ry = 0;
    while (pila.length) {
      const c = pila.pop();
      if (c.count === 0) continue;
      const dx = xi - c.cx, dy = yi - c.cy;
      const d2 = dx * dx + dy * dy;
      if (!c.figli) {
        // foglia: contributo esatto dei singoli punti
        for (const j of c.punti) {
          if (j === i) continue;
          const ddx = xi - Y[j * 2], ddy = yi - Y[j * 2 + 1];
          const q = 1 / (1 + ddx * ddx + ddy * ddy);
          sZ += q;
          const q2 = q * q;
          rx += q2 * ddx;
          ry += q2 * ddy;
        }
      } else if (c.size / Math.sqrt(d2 + 1e-12) < theta) {
        // cella abbastanza lontana: come un punto solo al centro (con il suo peso count)
        const q = 1 / (1 + d2);
        sZ += c.count * q;
        const q2 = q * q * c.count;
        rx += q2 * dx;
        ry += q2 * dy;
      } else {
        for (const ch of c.figli) if (ch.count > 0) pila.push(ch);
      }
    }
    Z += sZ;
    rep[i * 2] = rx;
    rep[i * 2 + 1] = ry;
  }
  return { Z: Z || 1, rep };
}

/**
 * t-SNE sparso e deterministico. L'unico «caso» è un jitter infinitesimale di
 * inizializzazione derivato dall'indice (non da un RNG): stesso corpus → stessa nuvola.
 *
 * L'approssimazione sparsa vale per l'ATTRAZIONE (solo i k vicini hanno P>0), ma non per la
 * REPULSIONE: se anche la repulsione si limita ai k vicini, i punti che NON sono vicini nel
 * contenuto ma finiscono vicini sullo schermo non si respingono, e le nuvolette si impastano.
 * Misurato: repulsione sparsa → 11% di vicini preservati; repulsione completa (Barnes-Hut) →
 * 91%. La repulsione usa un quadtree (O(n log n)): costa poco e si può fare su tutti.
 */
export function tsneSparso(X, n, d, { perplessita = PERPLESSITA, k = K_VICINI, iter = ITER_TSNE, eta = 60, momentum = 0.8, progresso } = {}) {
  if (n < 2) return new Float64Array(Math.max(0, n * 2));
  const { vicini, dist2 } = viciniProssimi(X, n, d, k);

  // probabilità P (sparse, simmetrizzate): p_{j|i} gaussiana a perplessità fissata
  const log2perpl = Math.log2(perplessita);
  const righe = new Array(n);
  for (let i = 0; i < n; i++) {
    const nbr = vicini[i];
    const dd = dist2[i];
    let lo = 1e-12, hi = 1e12, sigma = 1;
    for (let it = 0; it < 60; it++) {
      sigma = Math.sqrt(lo * hi);
      let den = 0, ent = 0;
      for (const d0 of dd) {
        const e = Math.exp(-d0 / (2 * sigma * sigma));
        den += e;
        ent += (d0 / (2 * sigma * sigma)) * e;
      }
      const H = Math.log(den || 1) / Math.LN2 + ent / ((den || 1) * Math.LN2);
      // sigma piccolo → entropia bassa; sigma grande → entropia alta. Se H supera il bersaglio,
      // sigma è TROPPO GRANDE e va ridotto (hi = sigma): l'inverso mandava sigma all'infinito,
      // schiacciando P verso l'uniforme e distruggendo i vicini (misurato: 0,1% di overlap).
      if (H > log2perpl) hi = sigma; else lo = sigma;
    }
    const riga = new Map();
    let den = 0;
    for (let t = 0; t < nbr.length; t++) {
      const e = Math.exp(-dd[t] / (2 * sigma * sigma));
      riga.set(nbr[t], e);
      den += e;
    }
    for (const [j, e] of riga) riga.set(j, e / (den || 1));
    righe[i] = riga;
  }
  const coppie = [];
  const valP = [];
  // Le due liste di vicini sono ASIMMETRICHE (j può essere vicino di i senza che i lo sia di j):
  // si raccolgono le coppie da ENTRAMBI i versi, sommando p_{j|i}/(2n) e p_{i|j}/(2n), che è
  // esattamente la P simmetrizzata. Prendere solo j>i perdeva le coppie presenti in un verso solo.
  const mappaP = new Map();
  const chiaveCoppia = (a, b) => (a < b ? a * n + b : b * n + a);
  for (let i = 0; i < n; i++) {
    for (const [j, pji] of righe[i]) {
      if (j === i) continue;
      const a = i < j ? i : j;
      const b = i < j ? j : i;
      mappaP.set(chiaveCoppia(a, b), (mappaP.get(chiaveCoppia(a, b)) || 0) + pji / (2 * n));
    }
  }
  for (const [chiave, P] of mappaP) {
    if (P <= 1e-12) continue;
    const a = Math.floor(chiave / n), b = chiave % n;
    coppie.push([a, b]);
    valP.push(P);
  }
  const m = coppie.length;

  // inizializzazione: prime 2 componenti della PCA (X è GIÀ la riduzione PCA), scalate a un
  // ordine di grandezza piccolo (1e-4) come vuole l'articolo, con jitter da hash dell'indice.
  let sx = 0, sy = 0;
  for (let i = 0; i < n; i++) { sx += X[i * d] * X[i * d]; sy += X[i * d + 1] * X[i * d + 1]; }
  sx = Math.sqrt(sx / n) || 1;
  sy = Math.sqrt(sy / n) || 1;
  const Y = new Float64Array(n * 2);
  for (let i = 0; i < n; i++) {
    const h = (i * 2654435761) >>> 0;
    const jx = ((h % 9973) / 9973 - 0.5) * 1e-5;
    const jy = (((h >> 7) % 9973) / 9973 - 0.5) * 1e-5;
    Y[i * 2] = (X[i * d] / sx) * 1e-4 + jx;
    Y[i * 2 + 1] = (X[i * d + 1] / sy) * 1e-4 + jy;
  }

  // discesa del gradiente con momentum (lo schema classico del t-SNE)
  const velocita = new Float64Array(n * 2);
  for (let it = 0; it < iter; it++) {
    const esag = it < 100 ? 4 : 1;
    const grad = new Float64Array(n * 2);
    // ATTAZIONE (sparse): solo i k vicini, con P>0 → 4·P·qraw·(y_i−y_j)
    for (let e = 0; e < m; e++) {
      const [i, j] = coppie[e];
      const P = valP[e] * esag;
      const dx = Y[i * 2] - Y[j * 2], dy = Y[i * 2 + 1] - Y[j * 2 + 1];
      const qraw = 1 / (1 + dx * dx + dy * dy);
      const f = 4 * P * qraw;
      grad[i * 2] += f * dx;
      grad[i * 2 + 1] += f * dy;
      grad[j * 2] -= f * dx;
      grad[j * 2 + 1] -= f * dy;
    }
    // REPULSIONE (tutti i punti, Barnes-Hut): −4·qraw²/Z·(y_i−y_j)
    const { Z, rep } = repulsioneBH(Y, n);
    for (let i = 0; i < n * 2; i++) grad[i] -= (4 * rep[i]) / Z;
    for (let i = 0; i < n * 2; i++) {
      velocita[i] = momentum * velocita[i] - eta * grad[i];
      Y[i] += velocita[i];
    }
    // ricentra ogni 50 iterazioni per evitare la deriva numerica
    if (it % 50 === 49) {
      let cx = 0, cy = 0;
      for (let i = 0; i < n; i++) { cx += Y[i * 2]; cy += Y[i * 2 + 1]; }
      cx /= n; cy /= n;
      for (let i = 0; i < n; i++) { Y[i * 2] -= cx; Y[i * 2 + 1] -= cy; }
    }
    if (progresso && (it % 50 === 0 || it === iter - 1)) progresso({ iterazione: it + 1, totale: iter });
  }
  return Y;
}

/** Normalizza una nuvola n×dim in [0,1] per dimensione (per il disegno). */
export function normalizzaNuvola(Y, n, dim) {
  const min = new Float64Array(dim).fill(Infinity);
  const max = new Float64Array(dim).fill(-Infinity);
  for (let i = 0; i < n; i++) {
    for (let d2 = 0; d2 < dim; d2++) {
      const v = Y[i * dim + d2];
      if (v < min[d2]) min[d2] = v;
      if (v > max[d2]) max[d2] = v;
    }
  }
  const out = new Float64Array(n * dim);
  for (let i = 0; i < n; i++) {
    for (let d2 = 0; d2 < dim; d2++) {
      const span = (max[d2] - min[d2]) || 1;
      out[i * dim + d2] = (Y[i * dim + d2] - min[d2]) / span;
    }
  }
  return out;
}

/** Firma dei vettori: se non cambia, la proiezione in cache è ancora valida. */
async function firmaVettori() {
  const emb = await caricaEmbedding();
  if (!emb?.meta) return null;
  let acc = 0x811c9dc5;
  for (let i = 0; i < emb.n * emb.dim; i += 97) {
    acc ^= Math.round(emb.vettori[i] * 1e6);
    acc = Math.imul(acc, 0x01000193) >>> 0;
  }
  return `${emb.n}:${emb.dim}:${emb.meta.modello}:${acc.toString(16)}`;
}

/** Il calcolo in corso, se ce n'è uno: serve a non farne partire due insieme. */
let inCorsoProiezione = null;

/**
 * Calcola (o rilegge dalla cache) la proiezione. `forza` ignora la cache. `solaLettura` NON
 * calcola mai: legge solo la cache (per l'API: una GET non deve far partire un calcolo di
 * decine di secondi). Restituisce `{ ok, metodo, generato, n, punti, spiegata }`.
 *
 * UN CALCOLO ALLA VOLTA: la t-SNE su 6.000 punti costa ~65 s di CPU e ~50 MB. Due clic sul
 * pulsante, o un clic mentre gira il giro periodico, ne avviavano due in parallelo per lo
 * stesso risultato (il calcolo è deterministico). Chi arriva secondo aspetta il primo e ne
 * riceve il risultato. `solaLettura` non entra nella fila: non scrive e non calcola.
 */
export async function proiezione(opts = {}) {
  if (opts.solaLettura) return proiezioneInterna(opts);
  if (inCorsoProiezione) return inCorsoProiezione;
  const p = proiezioneInterna(opts).finally(() => {
    if (inCorsoProiezione === p) inCorsoProiezione = null;
  });
  inCorsoProiezione = p;
  return p;
}

async function proiezioneInterna({ forza = false, soloLettura = false, progresso } = {}) {
  const firma = await firmaVettori();
  const indice = await caricaIndice();
  const emb = await caricaEmbedding();
  if (!indice || !emb?.n) {
    return { ok: false, motivo: "embedding assenti: esegui node media/memoria/memoria-embedding-cli.mjs" };
  }
  if (!forza && existsSync(PROIEZIONE_FILE)) {
    try {
      const cache = JSON.parse(await readFile(PROIEZIONE_FILE, "utf8"));
      if (cache?.firma === firma && cache?.n === emb.n) return { ...cache, ok: true };
      // cache presente ma vecchia: in sola lettura si restituisce lo stesso, dichiarandolo
      if (soloLettura) return { ...cache, ok: true, valida: false, motivo: "proiezione da ricalcolare" };
    } catch {
      /* cache corrotta: si ricalcola (o si dichiara in sola lettura) */
    }
  }
  if (soloLettura) {
    return { ok: false, motivo: "proiezione non calcolata: esegui node media/memoria/memoria-proiezione-cli.mjs" };
  }

  const pos = new Map(indice.frammenti.map((f, i) => [f.id, i]));
  const n = emb.n, d = emb.dim;
  const X = new Float64Array(n * d);
  for (let i = 0; i < n; i++) {
    // NORMALIZZAZIONE L2 — indispensabile: la similarità che conta è il coseno (direzione), e
    // i vettori di Gemini non hanno norma costante. Senza normalizzare, PCA e kNN seguivano la
    // lunghezza dei vettori e non il significato: misurato, l'overlap fra vicini t-SNE e
    // vicini per coseno era 0% (contro l'8% della PCA 3D); con la normalizzazione risale.
    const o = i * d;
    let s = 0;
    for (let t = 0; t < d; t++) s += emb.vettori[o + t] * emb.vettori[o + t];
    const nrm = Math.sqrt(s) || 1;
    for (let t = 0; t < d; t++) X[o + t] = emb.vettori[o + t] / nrm;
  }

  const ridotta = Math.min(DIM_RIDOTTA, d, n);
  const { y: Xr, spiegata } = pca(X, n, d, ridotta);

  // PCA 3D: le prime 3 componenti (vista d'insieme globale)
  const pca3 = normalizzaNuvola(primeColonne(Xr, n, ridotta, 3), n, 3);
  // t-SNE 2D: gli «isolotti» semantici
  const tsne2 = normalizzaNuvola(tsneSparso(Xr, n, ridotta, { progresso }), n, 2);

  const metaEmb = emb.meta;
  const punti = [];
  for (let i = 0; i < n; i++) {
    const id = metaEmb.ids[i];
    const fi = pos.get(id);
    if (fi === undefined) continue;
    const f = indice.frammenti[fi];
    punti.push({
      id,
      file: f.file || "",
      ambito: f.ambito || "media",
      titolo: (f.titolo || "").slice(0, 80),
      x: Number(tsne2[i * 2].toFixed(6)),
      y: Number(tsne2[i * 2 + 1].toFixed(6)),
      px: Number(pca3[i * 3].toFixed(6)),
      py: Number(pca3[i * 3 + 1].toFixed(6)),
      pz: Number(pca3[i * 3 + 2].toFixed(6)),
    });
  }

  const dati = {
    versione: 1,
    firma,
    generato: new Date().toISOString(),
    n: punti.length,
    totale: n,
    metodo: {
      tsne2d: { dim: 2, perplessita: PERPLESSITA, iterazioni: ITER_TSNE, vicini: K_VICINI, seed: SEED },
      pca3d: { dim: 3, spiegata: spiegata.slice(0, 3).map((x) => Number(x.toFixed(4))) },
    },
    punti,
  };
  await scriviAtomico(PROIEZIONE_FILE, JSON.stringify(dati));
  return { ...dati, ok: true };
}

/** Stato leggibile per la diagnostica (nessun calcolo, nessuna rete). */
export async function statoProiezione() {
  if (!existsSync(PROIEZIONE_FILE)) return { presente: false };
  try {
    const cache = JSON.parse(await readFile(PROIEZIONE_FILE, "utf8"));
    const firma = await firmaVettori();
    return {
      presente: true,
      n: cache.n || 0,
      generato: cache.generato || null,
      metodo: cache.metodo || null,
      valida: cache.firma === firma,
      file: "media/memoria/proiezione.json",
    };
  } catch {
    return { presente: false, corrotto: true };
  }
}

// ---------------------------------------------------------------- similarità

/**
 * I `limite` frammenti più simili a un frammento (per id) o a un testo libero (per query).
 *
 * Per id NON serve rete né chiave: i vettori sono già su disco. Per query serve
 * GEMINI_API_KEY (l'embedding della domanda); senza chiave degrada a [] come il resto.
 * Restituisce `{ id, file, ambito, titolo, testo, similarita }` ordinati per coseno.
 */
export async function similiA({ id = null, query = null, limite = 12 } = {}) {
  const emb = await caricaEmbedding();
  const indice = await caricaIndice();
  if (!emb?.n || !indice) return [];
  const n = emb.n, d = emb.dim;

  let bersaglio = -1; // indice di riga nei vettori; -1 = vettore esterno (query)
  let vettoreQuery = null;
  if (id !== null && id !== undefined && id !== "") {
    const numerico = Number(id);
    const idx = emb.meta.ids.indexOf(Number.isNaN(numerico) ? id : numerico);
    if (idx < 0) {
      const si = emb.meta.ids.findIndex((x) => String(x) === String(id));
      if (si < 0) return [];
      bersaglio = si;
    } else {
      bersaglio = idx;
    }
  } else if (query) {
    try {
      const { embedTesti, EMB_TASK_QUERY } = await import("./memoria-embedding.mjs");
      const q = (await embedTesti([String(query)], { task: EMB_TASK_QUERY }))?.[0];
      if (!q || q.length !== d) return [];
      vettoreQuery = q;
    } catch {
      // senza chiave/né rete la similarità per domanda degrada a vuoto, come la ricerca
      return [];
    }
  } else {
    return [];
  }

  // Norme dalla cache (memoria-embedding): ricalcolarle per 6.000 righe a ogni clic era la
  // voce più grossa di una similarità (misurato: da ~60 ms a ~20 ms per richiesta).
  const norme = normeRighe(emb);
  const bT = new Float64Array(d);
  let nb = 1;
  if (vettoreQuery) {
    let s = 0;
    for (let t = 0; t < d; t++) s += vettoreQuery[t] * vettoreQuery[t];
    nb = Math.sqrt(s) || 1;
  } else {
    for (let t = 0; t < d; t++) bT[t] = emb.vettori[bersaglio * d + t];
    nb = norme[bersaglio] || 1;
  }
  const punteggi = [];
  for (let i = 0; i < n; i++) {
    const off = i * d;
    let s = 0;
    if (vettoreQuery) {
      for (let t = 0; t < d; t++) s += emb.vettori[off + t] * vettoreQuery[t];
    } else {
      for (let t = 0; t < d; t++) s += emb.vettori[off + t] * bT[t];
    }
    const cos = s / ((norme[i] || 1) * nb || 1);
    // Un vettore con NaN/Infinity (file scritto a metà, o corrotto) non deve avvelenare
    // l'uscita: quel frammento si salta, gli altri restano ordinati. (Trovato dall'audit
    // avversario: prima usciva `similarita: null` — JSON non rappresenta NaN.)
    if (!Number.isFinite(cos)) continue;
    punteggi.push([i, cos]);
  }
  punteggi.sort((a, b) => b[1] - a[1]);
  const escludi = vettoreQuery ? -1 : bersaglio;
  // `indice.frammenti` può non essere un array o contenere voci nulle (indice di un'altra
  // versione, o scritto a mano): si filtra invece di lanciare.
  const frammenti = Array.isArray(indice?.frammenti) ? indice.frammenti.filter((f) => f && typeof f === "object") : [];
  const pos = new Map(frammenti.map((f, i) => [f.id, i]));
  const out = [];
  for (const [i, s] of punteggi) {
    if (out.length >= limite) break;
    if (i === escludi) continue;
    const fi = pos.get(emb.meta.ids[i]);
    if (fi === undefined) continue;
    const f = frammenti[fi];
    out.push({
      id: f.id,
      file: f.file || "",
      ambito: f.ambito || "media",
      titolo: (f.titolo || "").slice(0, 120),
      testo: (f.testo || "").slice(0, 220),
      similarita: Number(s.toFixed(4)),
    });
  }
  return out;
}
