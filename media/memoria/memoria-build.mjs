/**
 * Ricostruzione della memoria: indice → grafo → wiki → atlante.
 *
 * L'ORDINE NON È CASUALE: l'indice non dipende dal grafo, il grafo non dipende dalla wiki,
 * la wiki non dipende dall'atlante. Se un passo fallisce, i precedenti restano validi e
 * utilizzabili — degradazione controllata, mai «esplode tutto». Qui però l'errore si
 * RIPORTA: un guasto inghiottito in silenzio produrrebbe una memoria incompleta che sembra
 * completa, che è peggio del guasto.
 *
 * È anche il punto d'ingresso dei tre momenti in cui la memoria si aggiorna:
 *   1. a fine sessione (upsert dell'episodio, poi indice e grafo incrementali);
 *   2. alla compattazione del contesto (l'episodio porta il riassunto già pagato);
 *   3. a mano, o al primo avvio se l'indice non esiste.
 *
 * Uso:  node media/memoria/memoria-build.mjs [--forza] [--atlante] [--json]
 */
import { buildIndice, caricaIndice, statoMemoria } from "./memoria-index.mjs";
import { aggiornaEmbedding, caricaEmbedding, coperturaEmbedding } from "./memoria-embedding.mjs";
import { buildGrafo } from "./memoria-graph.mjs";
import { buildWiki } from "./memoria-wiki.mjs";

/**
 * QUANTI FRAMMENTI SENZA VETTORE SI RINcorrono DA SOLI a fine sessione.
 *
 * PERCHÉ UNA SOGLIA E NON «SEMPRE». Indice e vettori si aggiornano con due strade diverse: a
 * fine sessione l'indice si ricostruisce da solo, i vettori no, perché ogni chiamata si paga.
 * Senza un passo automatico il buco si riapre a ogni turno (misurato il 30/12/2026: 5-7
 * frammenti nuovi ogni volta) e la nuvola resta indietro di giorni. Con un tetto basso il caso
 * normale (qualche frammento) si chiude in silenzio per pochi millesimi di dollaro, mentre il
 * caso eccezionale — indice rifatto da zero, 6.000 frammenti, ~0,17 $ e ~4 minuti — non parte
 * MAI da solo: si fa dal pulsante, con conferma.
 */
export const TETTO_VETTORI_AUTO = 64;

/** Decide se aggiornare i vettori automaticamente. PURA: si può provare senza toccare nulla. */
export function decidiVettoriAuto({ mancanti = 0, tetto = TETTO_VETTORI_AUTO, haChiave = false } = {}) {
  const n = Number(mancanti) || 0;
  if (n <= 0) return { fare: false, motivo: "tutti i frammenti hanno il vettore" };
  if (!haChiave) return { fare: false, motivo: "GEMINI_API_KEY assente" };
  if (n > tetto) return { fare: false, motivo: `troppi frammenti senza vettore (${n} > ${tetto}): si aggiorna a mano` };
  return { fare: true, motivo: `${n} frammenti senza vettore` };
}

/** Un aggiornamento dei vettori alla volta: due sessioni chiuse insieme non devono scrivere lo
 *  stesso file in parallelo. */
let inCorsoVettori = null;

export async function aggiornaVettoriAutomatico({ tetto = TETTO_VETTORI_AUTO } = {}) {
  if (inCorsoVettori) return { ...(await inCorsoVettori), condiviso: true };
  const lavoro = (async () => {
    const [indice, emb] = await Promise.all([caricaIndice().catch(() => null), caricaEmbedding().catch(() => null)]);
    const cop = coperturaEmbedding(indice, emb);
    const d = decidiVettoriAuto({ mancanti: cop.mancanti, tetto, haChiave: Boolean(String(process.env.GEMINI_API_KEY || "").trim()) });
    if (!d.fare) return { fatto: false, motivo: d.motivo, calcolati: 0, mancanti: cop.mancanti };
    const r = await aggiornaEmbedding(indice).catch((e) => ({ calcolati: 0, errore: String(e?.message || e) }));
    const dopo = await caricaEmbedding().catch(() => null);
    return {
      fatto: !r.errore,
      calcolati: r.calcolati || 0,
      totale: r.totale ?? null,
      motivo: r.errore || d.motivo,
      mancanti: coperturaEmbedding(indice, dopo).mancanti,
    };
  })();
  inCorsoVettori = lavoro;
  try {
    return await lavoro;
  } finally {
    if (inCorsoVettori === lavoro) inCorsoVettori = null;
  }
}

/**
 * Ricostruisce la memoria. Ogni passo è isolato: un errore non impedisce gli altri e finisce
 * nel campo `errori` del risultato (che il chiamante deve mostrare, non ignorare).
 */
export async function ricostruisci({ forza = false, silenzioso = true, atlante = false, proiezione = false, passi = {} } = {}) {
  const esito = { iniziato: new Date().toISOString(), indice: null, grafo: null, wiki: null, atlante: null, proiezione: null, errori: [] };
  const fare = { indice: true, grafo: true, wiki: true, ...passi };

  if (fare.indice) {
    try {
      esito.indice = await buildIndice({ forza, silenzioso });
    } catch (e) {
      esito.errori.push(`indice: ${e?.message || e}`);
    }
  }
  if (fare.grafo) {
    try {
      esito.grafo = await buildGrafo({ silenzioso });
    } catch (e) {
      esito.errori.push(`grafo: ${e?.message || e}`);
    }
  }
  if (fare.wiki) {
    try {
      esito.wiki = await buildWiki({ silenzioso });
    } catch (e) {
      esito.errori.push(`wiki: ${e?.message || e}`);
    }
  }
  if (atlante) {
    try {
      const { scriviAtlante } = await import("./memoria-atlante.mjs");
      esito.atlante = await scriviAtlante({ silenzioso });
    } catch (e) {
      esito.errori.push(`atlante: ${e?.message || e}`);
    }
  }
  // La proiezione (PCA + t-SNE) costa ~1 minuto la prima volta e zero se la cache è valida:
  // si fa solo quando chiesto. Se l'indice è cresciuto ma i vettori non sono stati rifatti, la
  // proiezione resta valida (firma dei vettori) e lo dichiara.
  if (proiezione) {
    try {
      const { proiezione: calcola } = await import("./memoria-proiezione.mjs");
      const { scriviProiezione } = await import("./memoria-proiezione-html.mjs");
      const p = await calcola({ forza, progresso: silenzioso ? undefined : undefined });
      esito.proiezione = p.ok ? await scriviProiezione({ silenzioso }) : { ok: false, motivo: p.motivo };
    } catch (e) {
      esito.errori.push(`proiezione: ${e?.message || e}`);
    }
  }
  esito.finito = new Date().toISOString();
  esito.stato = await statoMemoria().catch(() => null);
  return esito;
}

/**
 * Il lavoro di archiviazione di una sessione: prima l'episodio (i dati), poi indice/grafo/wiki
 * incrementali — e, su richiesta, anche l'atlante.
 *
 * `atlante: true` serve ai due momenti in cui la vista deve restare al passo con i dati: la
 * CHIUSURA di una chat (il grafo cambia perché nasce un episodio — vedi `switchSession` in
 * dashboard.mjs) e il giro periodico della dashboard. Senza, atlante.html resta com'era: ha i
 * dati INCORPORATI, quindi non è una vista che si aggiorna da sé — è uno snapshot, e uno snapshot
 * che invecchia in silenzio è peggio di uno assente, perché dichiara una data che nessuno guarda.
 * Il costo è una manciata di millisecondi su ~120 KB (misurato: nessun impatto percepibile).
 *
 * Le sessioni SENZA richieste non producono episodio: una chat aperta e mai usata non entra
 * nella memoria (nessun rumore) e la funzione lo dichiara con `episodi: 0`.
 */
export async function aggiornaDopoSessione({ sessioneFile = null, progetto = "", silenzioso = true, atlante = false, vettori = true } = {}) {
  const { episodiDaSessioni } = await import("./memoria-episodio.mjs");
  const episodi = await episodiDaSessioni({ sessioneFile, progetto }).catch((e) => [{ errore: String(e?.message || e) }]);
  const esito = await ricostruisci({ silenzioso, passi: { indice: true, grafo: true, wiki: true }, atlante });
  // I vettori, se il buco è piccolo (vedi TETTO_VETTORI_AUTO). Best-effort: un errore qui non
  // deve far fallire l'archiviazione — l'episodio e l'indice sono già salvi, e la copertura
  // mancante la dichiara la scheda. `vettori: false` serve ai test (non chiamano API a pagamento).
  if (vettori) {
    esito.vettori = await aggiornaVettoriAutomatico().catch((e) => ({ fatto: false, calcolati: 0, motivo: String(e?.message || e) }));
  }
  return { episodi: episodi.length, ...esito };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  const forza = argv.includes("--forza");
  const json = argv.includes("--json");
  const atlante = argv.includes("--atlante");
  const t0 = Date.now();
  const esito = await ricostruisci({ forza, silenzioso: true, atlante });
  if (json) {
    console.log(JSON.stringify(esito, null, 2));
  } else {
    const i = esito.indice;
    const g = esito.grafo;
    const w = esito.wiki;
    console.log(`memoria ricostruita in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    if (i) console.log(`  indice: ${i.n_file} file, ${i.n_frammenti} frammenti, ${i.riletti} riletti / ${i.riusati} riusati (${i.kb} KB)`);
    if (g) console.log(`  grafo:  ${g.nodi} nodi, ${g.archi} archi, ${g.aree} aree (${g.kb} KB)`);
    if (w) console.log(`  wiki:   ${w.pagine} pagine, ${w.link_rotti} link rotti`);
    if (esito.atlante) console.log(`  atlante: ${esito.atlante.file} (${esito.atlante.kb} KB)`);
    if (esito.errori.length) console.log("  ERRORI:", esito.errori.join(" | "));
  }
  process.exit(esito.errori.length ? 1 : 0);
}
