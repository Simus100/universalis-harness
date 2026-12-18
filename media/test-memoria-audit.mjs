/**
 * AUDIT AVVERSARIO DELLA MEMORIA — «e se i file fossero rotti, o l'input ostile?»
 *
 * I test ordinari (test-memoria.mjs, test-memoria-proiezione.mjs) verificano che le cose
 * funzionino QUANDO TUTTO VA BENE. Questo file prova il contrario: file troncati, JSON
 * corrotti, vettori con NaN, id che non esistono, percorsi che non dovrebbero essere letti,
 * limiti assurdi, scritture concorrenti. La promessa che si verifica è una sola:
 *
 *   NIENTE LANCIA, NIENTE SCRIVE PER SBAGLIO, E I DATI VERI NON VENGONO TOCCATI.
 *
 * Come si fa senza rischiare la memoria vera: i moduli calcolano i percorsi da
 * `dirname(dirname(dirname(import.meta.url)))` (vedi memoria-core.mjs, `ROOT`). Copiando i
 * soli *.mjs in una cartella temporanea con la stessa forma `<tmp>/media/memoria/`, ogni
 * import di questo file punta a una memoria FALSA, usa e getta. I file veri non sono
 * nemmeno aperti in lettura: si verifica anzi che i loro byte restino identici.
 *
 * Uso: node media/test-memoria-audit.mjs
 */
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from "node:fs/promises";
import { cpSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash } from "node:crypto";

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

const QUI = dirname(fileURLToPath(import.meta.url));
const MEM_VERA = join(QUI, "memoria");

// ------------------------------------------------------------------ sandbox
const SB = await mkdtemp(join(tmpdir(), "memoria-audit-"));
const SBM = join(SB, "media", "memoria");
await mkdir(SBM, { recursive: true });
for (const f of await readdir(MEM_VERA)) {
  if (f.endsWith(".mjs")) cpSync(join(MEM_VERA, f), join(SBM, f));
}
const imp = (f) => import(pathToFileURL(join(SBM, f)).href);

/** Impronta dei file VERI: deve restare la stessa prima e dopo. */
function improntaVera() {
  const h = createHash("sha256");
  for (const f of ["indice.json", "grafo.json", "embedding-meta.json", "embedding-vettori.f32", "proiezione.json", "stato.json"]) {
    const p = join(MEM_VERA, f);
    h.update(f + ":");
    h.update(existsSync(p) ? readFileSyncHash(p) : "assente");
  }
  return h.digest("hex");
}
function readFileSyncHash(p) {
  return createHash("sha256").update(readFileSync(p)).digest("hex");
}

const IMPRONTA_PRIMA = improntaVera();

// ------------------------------------------------------------------ dati finti
const DIM = 4;
const frammenti = [
  { id: 0, file: "a.md", ambito: "episodio", titolo: "primo", testo: "gatto cane", n_token: 3 },
  { id: 1, file: "b.md", ambito: "skill", titolo: "secondo", testo: "gatto nero", n_token: 3 },
  { id: 2, file: "c.md", ambito: "media", titolo: "terzo", testo: "treno veloce", n_token: 3 },
];
const vettori = [
  [1, 0, 0, 0],
  [0.98, 0.2, 0, 0],
  [0, 0, 1, 0],
];
function bufF32(righe) {
  const b = Buffer.allocUnsafe(righe.length * DIM * 4);
  righe.forEach((r, i) => r.forEach((v, j) => b.writeFloatLE(v, (i * DIM + j) * 4)));
  return b;
}
async function scriviBuono() {
  await writeFile(join(SBM, "indice.json"), JSON.stringify({
    generato: new Date().toISOString(),
    n_frammenti: frammenti.length,
    frammenti,
    // postings/idf/avgdl come li scrive buildIndice: senza questi un indice non è un indice
    postings: { gatto: [[0, 1], [1, 1]], cane: [[0, 1]], nero: [[1, 1]], treno: [[2, 1]] },
    idf: { gatto: 1.2, cane: 1.5, nero: 1.5, treno: 1.5 },
    avgdl: 3,
    parametri: { k1: 1.5, b: 0.75 },
    files: [],
  }));
  await writeFile(join(SBM, "embedding-vettori.f32"), bufF32(vettori));
  await writeFile(join(SBM, "embedding-meta.json"), JSON.stringify({ versione: 1, modello: "gemini-embedding-001", task: "RETRIEVAL_DOCUMENT", dim: DIM, ids: [0, 1, 2], hashs: ["h0", "h1", "h2"] }));
  await writeFile(join(SBM, "grafo.json"), JSON.stringify({ generato: new Date().toISOString(), nodi: [], archi: [] }));
}
await scriviBuono();
// la sandbox non deve mai chiamare l'API: senza chiave i moduli devono degradare, non lanciare
const CHIAVE_ORIG = process.env.GEMINI_API_KEY;
delete process.env.GEMINI_API_KEY;

const { similiA, proiezione, statoProiezione } = await imp("memoria-proiezione.mjs");
const { caricaEmbedding } = await imp("memoria-embedding.mjs");
const { caricaIndice, cerca, pacchetto } = await imp("memoria-index.mjs");
const { scriviAtomico } = await imp("memoria-core.mjs");

// ------------------------------------------------------------------ 1) baseline
console.log("1) baseline in sandbox (i moduli devono funzionare sulla memoria finta)");
{
  const s = await similiA({ id: 0, limite: 5 });
  prova("similarità su dati finti: risponde", Array.isArray(s) && s.length === 2, `${s.length} vicini`);
  prova("similarità: esclude il frammento stesso", !s.some((x) => x.id === 0));
  prova("similarità: il più simile è il cugino semantico", s[0]?.id === 1, `id ${s[0]?.id}`);
  const r = await caricaIndice({ forza: true });
  prova("indice finto con postings: caricaIndice lo accetta", !!r, r ? `${r.frammenti.length} frammenti` : "null");
}

// ------------------------------------------------------------------ 2) input ostili
console.log("2) id, limiti e query ostili (nessuna eccezione, nessun file letto)");
{
  const casi = [
    ["id inesistente", { id: 999999 }],
    ["id negativo", { id: -1 }],
    ["id non numerico", { id: "abc" }],
    ["id percorso (../)", { id: "../../etc/passwd" }],
    ["id assoluto", { id: "/etc/passwd" }],
    ["id oggetto", { id: { toString: () => "0" } }],
    ["niente id né query", {}],
    ["id vuoto", { id: "" }],
    ["id null e query null", { id: null, query: null }],
  ];
  for (const [nome, arg] of casi) {
    let r, err = null;
    try { r = await similiA(arg); } catch (e) { err = e; }
    prova(`similiA(${nome}): non lancia`, err === null, err ? String(err.message) : `→ ${r?.length ?? "?"} risultati`);
  }
  for (const lim of [0, -5, 1.5, NaN, Infinity, 1e9, "3"]) {
    let err = null, r;
    try { r = await similiA({ id: 0, limite: lim }); } catch (e) { err = e; }
    prova(`limite ${String(lim)}: non lancia e non supera n`, err === null && (r?.length ?? 0) <= frammenti.length + 1, err ? String(err.message) : `${r?.length} risultati`);
  }
  // query senza chiave: deve degradare a vuoto, non lanciare, in fretta
  const t0 = Date.now();
  let err = null, r;
  try { r = await similiA({ query: "x".repeat(200000) }); } catch (e) { err = e; }
  prova("query di 200.000 caratteri senza chiave: vuoto, non lancia, in fretta", err === null && Array.isArray(r) && r.length === 0 && Date.now() - t0 < 2000, `${Date.now() - t0} ms`);
}

// ------------------------------------------------------------------ 3) file corrotti
console.log("3) file della memoria corrotti o troncati");
{
  // indice.json illeggibile
  await writeFile(join(SBM, "indice.json"), '{"frammenti": [{"id": 0, "testo": "a b');
  let err = null, r;
  try { r = await similiA({ id: 0 }); } catch (e) { err = e; }
  prova("indice troncato: similiA non lancia", err === null, err ? String(err.message) : `${r?.length} risultati`);

  // indice formalmente JSON ma di forma sbagliata
  await writeFile(join(SBM, "indice.json"), JSON.stringify({ frammenti: "non un array" }));
  err = null;
  try { r = await similiA({ id: 0 }); } catch (e) { err = e; }
  prova("indice con frammenti non-array: similiA non lancia", err === null, err ? String(err.message) : "ok");

  // frammenti con campi mancanti (titolo e testo null)
  await writeFile(join(SBM, "indice.json"), JSON.stringify({ frammenti: [{ id: 0, testo: null, titolo: null, file: null, ambito: null }, { id: 1 }, null] }));
  err = null;
  try { r = await similiA({ id: 0 }); } catch (e) { err = e; }
  prova("frammenti con titolo/testo null e voci null: similiA non lancia", err === null, err ? String(err.message) : `${r?.length} risultati`);
  await scriviBuono();

  // meta degli embedding: JSON rotto
  await writeFile(join(SBM, "embedding-meta.json"), "{ non json");
  let e = await caricaEmbedding();
  prova("meta embedding corrotto: caricaEmbedding → null, non lancia", e === null);
  err = null;
  try { r = await similiA({ id: 0 }); } catch (x) { err = x; }
  prova("meta embedding corrotto: similiA → [] senza lanciare", err === null && Array.isArray(r) && r.length === 0, err ? String(err.message) : "ok");

  // meta corretto ma vettori troncati a metà
  await scriviBuono();
  const buf = await readFile(join(SBM, "embedding-vettori.f32"));
  await writeFile(join(SBM, "embedding-vettori.f32"), buf.subarray(0, Math.floor(buf.length / 2)));
  e = await caricaEmbedding();
  prova("vettori troncati a metà: caricaEmbedding → null", e === null);

  // vettori mancanti del tutto
  await rm(join(SBM, "embedding-vettori.f32"), { force: true });
  e = await caricaEmbedding();
  prova("vettori assenti: caricaEmbedding → null", e === null);
  await scriviBuono();

  // vettori con NaN: non si deve propagare NaN fin dentro il risultato
  const conNan = [[NaN, 0, 0, 0], [0.9, 0.1, 0, 0], [0, 0, 1, 0]];
  await writeFile(join(SBM, "embedding-vettori.f32"), bufF32(conNan));
  err = null;
  try { r = await similiA({ id: 1, limite: 3 }); } catch (x) { err = x; }
  const nanNeiRisultati = Array.isArray(r) && r.some((x) => !Number.isFinite(x.similarita));
  prova("vettori con NaN: non lancia", err === null, err ? String(err.message) : "ok");
  prova("vettori con NaN: nessuna similarità NaN in uscita", !nanNeiRisultati, nanNeiRisultati ? "NaN presente" : "ok");
  await scriviBuono();

  // proiezione.json: JSON rotto, firma sbagliata, punti non-array
  await writeFile(join(SBM, "proiezione.json"), "{ rotto");
  let sp, pr;
  err = null;
  try { sp = await statoProiezione(); } catch (x) { err = x; }
  prova("proiezione.json rotto: statoProiezione non lancia", err === null, JSON.stringify(sp).slice(0, 60));

  err = null;
  try { pr = await proiezione({ soloLettura: true }); } catch (x) { err = x; }
  prova("proiezione.json rotto: proiezione(soloLettura) non lancia e non scrive", err === null && pr?.ok === false, err ? String(err.message) : `ok=${pr?.ok} · ${pr?.motivo || ""}`);

  await writeFile(join(SBM, "proiezione.json"), JSON.stringify({ firma: "sbagliata", n: 3, punti: [{ x: 0, y: 0 }], metodo: {} }));
  err = null;
  try { pr = await proiezione({ soloLettura: true }); } catch (x) { err = x; }
  prova("proiezione con firma vecchia: si dichiara da ricalcolare (valida:false)", err === null && pr?.valida === false, err ? String(err.message) : `ok=${pr?.ok} valida=${pr?.valida}`);

  await writeFile(join(SBM, "proiezione.json"), JSON.stringify({ firma: "x", n: 3, punti: "boh" }));
  err = null;
  try { sp = await statoProiezione(); } catch (x) { err = x; }
  prova("proiezione con punti non-array: statoProiezione non lancia", err === null, JSON.stringify(sp).slice(0, 60));
  await rm(join(SBM, "proiezione.json"), { force: true });

  // grafo rotto: datiVista non deve lanciare
  await writeFile(join(SBM, "grafo.json"), JSON.stringify({ nodi: "x", archi: null }));
  const { datiVista } = await imp("memoria-graph.mjs");
  err = null;
  let dv;
  try { dv = await datiVista(); } catch (x) { err = x; }
  prova("grafo con nodi non-array: datiVista non lancia", err === null, err ? String(err.message) : `nodi=${dv?.nodi?.length}`);
  await scriviBuono();
}

// ------------------------------------------------------------------ 4) ricerca e pacchetto ostili
console.log("4) ricerca e pacchetto con domande ostili (senza chiave: solo BM25)");
{
  const domande = ["", "   ", "\u0000", "❯".repeat(100), "<script>alert(1)</script>", "a".repeat(50000), "e", "di del della", "gatto"];
  for (const q of domande) {
    const breve = JSON.stringify(String(q).slice(0, 18)) + (q.length > 18 ? "…" : "");
    let err = null, r;
    try { r = await cerca(q, { limite: 5 }); } catch (x) { err = x; }
    prova(`cerca(${breve}): non lancia`, err === null, err ? String(err.message).slice(0, 80) : `${r?.risultati?.length ?? 0} risultati`);
  }
  const tro = await cerca("gatto", { limite: 5 });
  prova("cerca(«gatto»): il BM25 trova i due frammenti giusti", tro.risultati.length === 2, `${tro.risultati.length} risultati`);
  let err = null, p;
  try { p = await pacchetto("<script>alert(1)</script> gatto", { budget: 300 }); } catch (x) { err = x; }
  prova("pacchetto con HTML nella domanda: non lancia e sta nel budget", err === null && p.token_stimati <= 300, err ? String(err.message).slice(0, 80) : `${p?.token_stimati} token`);
  // La domanda può comparire nel testo (è la domanda dell'utente, in testa al pacchetto): quello che
  // non deve succedere è che un testo ostile si spacci per un FRAMMENTO della memoria.
  const soloDallaMemoria = Array.isArray(p?.frammenti) && p.frammenti.every((f) => frammenti.some((x) => x.file === f.file));
  prova("pacchetto: i frammenti citati vengono solo dall'indice, non dalla domanda ostile", soloDallaMemoria, `${p?.frammenti?.length ?? 0} frammenti`);
}

// ------------------------------------------------------------------ 5) concorrenza e scrittura
console.log("5) scritture concorrenti (il difetto: due .tmp con lo stesso nome)");
{
  const p = join(SBM, "concorrenza.json");
  const tentativi = await Promise.allSettled(
    Array.from({ length: 24 }, (_, i) => scriviAtomico(p, JSON.stringify({ i, testo: "x".repeat(50000) }))),
  );
  const falliti = tentativi.filter((t) => t.status === "rejected");
  let valido = false;
  try { const o = JSON.parse(await readFile(p, "utf8")); valido = typeof o.i === "number" && o.testo.length === 50000; } catch { /* resta falso */ }
  prova("24 scritture atomiche concorrenti: nessuna fallisce", falliti.length === 0, falliti.length ? `${falliti.length} errori: ${falliti[0].reason?.code || falliti[0].reason?.message}` : "ok");
  prova("dopo 24 scritture concorrenti il file è JSON valido e intero", valido);
  const rimasti = (await readdir(SBM)).filter((f) => f.includes(".tmp"));
  prova("nessun file temporaneo lasciato indietro", rimasti.length === 0, rimasti.join(", ") || "ok");
}

// ------------------------------------------------------------------ 6) i file veri non sono stati toccati
console.log("6) integrità della memoria vera");
{
  const dopo = improntaVera();
  prova("i file della memoria vera sono byte per byte identici (audit in sandbox)", dopo === IMPRONTA_PRIMA, dopo.slice(0, 12));
  const nel = (await readFile(join(SBM, "indice.json"), "utf8")).length;
  prova("la sandbox è un'altra cartella", SBM !== MEM_VERA && nel > 0, SBM);
}

// ------------------------------------------------------------------ pulizia
process.env.GEMINI_API_KEY = CHIAVE_ORIG;
await rm(SB, { recursive: true, force: true });
console.log(`\n${falliti.length === 0 ? "✓" : "✘"} audit avversario: ${ok} controlli superati, ${falliti.length} falliti`);
if (falliti.length) for (const f of falliti) console.log("   - " + f);
process.exit(falliti.length === 0 ? 0 : 1);
