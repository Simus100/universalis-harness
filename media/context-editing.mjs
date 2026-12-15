/**
 * CONTEXT EDITING — potatura selettiva dei risultati dei tool, prima che parta la chiamata al
 * modello (la lezione 2026 di Anthropic, `clear_tool_uses`: non si riassume tutto, si svuotano
 * per regola i risultati vecchi e si tiene il resto com'è).
 *
 * Perché qui e non `compact()`: la compattazione è un'altra cosa (riassunto del modello, costosa,
 * perde i dettagli). Questa è chirurgica: sostituisce il CONTENUTO dei tool result più vecchi
 * con un segnaposto, lasciando la conversazione, le decisioni e i messaggi dell'assistente
 * intatti. Il modello può sempre rileggere la fonte con `read`/`grep`.
 *
 * Il punto delicato, che su questo harness è il vincolo numero uno: cambiare messaggi già
 * inviati ROMPE la cache del prefisso (input 0,30 $/Mtok invece di 0,006 — 50 volte tanto).
 * Per questo la potatura si attiva solo se:
 *   1. il contesto ha passato la soglia (default 50% della finestra), E
 *   2. il risparmio stimato vale il rincaro del prefisso (`minimoToken`, default 20.000 token).
 * Conseguenza: non scatta quasi mai per pochi spiccioli, e quando scatta si ripaga.
 *
 * Modulo PURO (niente sessione, niente filesystem) + l'estensione che lo aggancia all'evento
 * `context` del SDK (che gira appena prima di ogni chiamata al modello).
 */

export const SEGNAPOSTO =
  "[risultato dal context editing: 16.000 caratteri circa tolti per liberare contesto — rileggi la fonte con read/grep se serve]";

export const OPZIONI_DEFAULT = {
  /** Si potatura solo se il contesto occupato supera questa quota della finestra. */
  sogliaPercento: 0.5,
  /** Quanti risultati recenti restano intatti (i più vecchi sono i candidati). */
  mantieni: 3,
  /** Risparmio minimo (token) che giustifica di invalidare la cache del prefisso. */
  minimoToken: 20000,
  /** Tool i cui risultati non si toccano mai: sono già compatti e sono «fatti» (decisioni, stato). */
  escludi: ["memoria_cerca", "memoria_grafo", "memoria_wiki", "memoria_episodio", "ask_user"],
};

const CPX = 3.6;

/** Stima di token di una stringa: la stessa costante di `contesto.mjs` (caratteri / 3,6). */
export function tokenDi(testo) {
  return Math.ceil(String(testo || "").length / CPX);
}

/** Testo di un messaggio (`content` può essere stringa o elenco di parti). */
export function testoToolResult(m) {
  if (!m || m.role !== "toolResult") return "";
  if (typeof m.content === "string") return m.content;
  if (!Array.isArray(m.content)) return "";
  let t = "";
  for (const p of m.content) if (p && p.type === "text" && typeof p.text === "string") t += p.text;
  return t;
}

/** Token stimati dell'intero elenco di messaggi (solo la parte testuale). */
export function tokenMessaggi(messaggi) {
  let t = 0;
  for (const m of Array.isArray(messaggi) ? messaggi : []) {
    if (!m) continue;
    if (typeof m.content === "string") t += tokenDi(m.content);
    else if (Array.isArray(m.content)) {
      for (const p of m.content) if (p && typeof p.text === "string") t += tokenDi(p.text);
    }
  }
  return t;
}

/**
 * Decide se potare e cosa. Pura: stesse entrate → stessa uscita.
 *
 * @param {Array} messaggi  event.messages del SDK
 * @param {object} opts     OPZIONI_DEFAULT +
 *                          `finestra` (context window del modello) e `tokenContesto`
 *                          (il conteggio del provider, se disponibile; altrimenti si stima)
 * @returns {{attiva:boolean, indici:number[], tokenTolti:number, tokenContesto:number,
 *            sogliaToken:number, motivo:string}}
 */
export function pianoPotatura(messaggi, opts = {}) {
  const o = { ...OPZIONI_DEFAULT, ...opts };
  const lista = Array.isArray(messaggi) ? messaggi : [];
  const finestra = Number(o.finestra) || 0;
  const tokenContesto = Number.isFinite(o.tokenContesto) && o.tokenContesto > 0 ? o.tokenContesto : tokenMessaggi(lista);
  const sogliaToken = finestra > 0 ? Math.round(finestra * o.sogliaPercento) : Infinity;
  const esito = { attiva: false, indici: [], tokenTolti: 0, tokenContesto, sogliaToken, motivo: "" };

  if (!lista.length) return { ...esito, motivo: "nessun messaggio" };
  if (finestra <= 0) return { ...esito, motivo: "finestra del modello sconosciuta: non si decide" };
  if (tokenContesto < sogliaToken) return { ...esito, motivo: "sotto la soglia" };

  // candidati: tool result, non esclusi, non già segnaposto
  const candidati = [];
  for (let i = 0; i < lista.length; i++) {
    const m = lista[i];
    if (!m || m.role !== "toolResult") continue;
    if (o.escludi.includes(String(m.toolName || ""))) continue;
    const testo = testoToolResult(m);
    if (!testo || testo.startsWith(SEGNAPOSTO.slice(0, 30))) continue; // già potata: idempotente
    candidati.push({ i, token: tokenDi(testo) });
  }
  if (candidati.length <= o.mantieni) return { ...esito, motivo: "troppo pochi risultati da potare" };

  // gli ultimi `mantieni` restano intatti: i candidati veri sono quelli prima
  const daPotare = candidati.slice(0, Math.max(0, candidati.length - o.mantieni));
  const tokenTolti = daPotare.reduce((a, c) => a + c.token, 0);
  if (tokenTolti < o.minimoToken)
    return { ...esito, tokenTolti, motivo: `risparmio ${tokenTolti} token < minimo ${o.minimoToken}` };

  const indici = daPotare.map((c) => c.i);
  return { ...esito, attiva: true, indici, tokenTolti, motivo: "soglia superata e risparmio sufficiente" };
}

/** Applica il piano (immutabile: ritorna un nuovo array, i messaggi toccati sono copie). */
export function applicaPotatura(messaggi, piano) {
  if (!piano?.attiva || !piano.indici?.length) return messaggi;
  const set = new Set(piano.indici);
  return messaggi.map((m, i) =>
    set.has(i) ? { ...m, content: [{ type: "text", text: SEGNAPOSTO }] } : m,
  );
}

/**
 * Estensione per il SDK: aggancia l'evento `context` (gira prima di ogni chiamata al modello).
 * Non deve MAI rompere un turno: qualunque errore si logga e si prosegue senza toccare nulla.
 */
export function createContextEditingExtension({ sogliaPercento, mantieni, minimoToken, escludi, log = () => {} } = {}) {
  const numeri = { potature: 0, tokenTolti: 0, ultimaTs: null, ultimoTokenTolti: 0, errori: 0 };
  const opts = {
    ...(Number.isFinite(sogliaPercento) ? { sogliaPercento } : {}),
    ...(Number.isFinite(mantieni) ? { mantieni } : {}),
    ...(Number.isFinite(minimoToken) ? { minimoToken } : {}),
    ...(Array.isArray(escludi) ? { escludi } : {}),
  };
  const estensione = {
    name: "context-editing",
    numeri: () => ({ ...numeri }),
    factory: (pi) => {
      pi.on?.("context", (event, ctx) => {
        try {
          let uso = null;
          try {
            uso = ctx?.getContextUsage?.() ?? null;
          } catch {
            uso = null;
          }
          const piano = pianoPotatura(event?.messages, {
            ...opts,
            finestra: uso?.contextWindow || 0,
            tokenContesto: typeof uso?.tokens === "number" ? uso.tokens : undefined,
          });
          if (!piano.attiva) return undefined;
          const messages = applicaPotatura(event.messages, piano);
          numeri.potature += 1;
          numeri.tokenTolti += piano.tokenTolti;
          numeri.ultimoTokenTolti = piano.tokenTolti;
          numeri.ultimaTs = new Date().toISOString();
          log(`[context-editing] potati ${piano.indici.length} risultati (−~${piano.tokenTolti} token)`);
          return { messages };
        } catch (e) {
          numeri.errori += 1;
          log(`[context-editing] errore ignorato: ${e?.message || e}`);
          return undefined;
        }
      });
    },
  };
  return estensione;
}
