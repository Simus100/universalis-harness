#!/usr/bin/env node
/** Test: context editing — soglia, risparmio minimo, esclusioni, idempotenza, estensione. */
import {
  pianoPotatura, applicaPotatura, tokenMessaggi, SEGNAPOSTO, createContextEditingExtension,
} from "./context-editing.mjs";

const esito = { ok: 0, ko: [] };
const t = (cond, msg) => (cond ? esito.ok++ : esito.ko.push(msg));

const grosso = "x".repeat(16000); // ~4.444 token ciascuno
const tr = (toolName, testo) => ({ role: "toolResult", toolCallId: "c" + Math.random(), toolName, content: [{ type: "text", text: testo }] });
const assistant = { role: "assistant", content: [{ type: "text", text: "vado" }] };
const user = { role: "user", content: "ciao" };

// 12 risultati da 4.444 token = ~53.328 token, più qualcosa (~54k)
const messaggi = [];
for (let i = 0; i < 12; i++) messaggi.push(assistant, tr("read", grosso + i));
messaggi.push(user);

const FINESTRA = 100000; // 100k: 50% = 50k → sopra soglia

// 1) sotto soglia: non si tocca
const p1 = pianoPotatura(messaggi, { finestra: FINESTRA, sogliaPercento: 0.99 });
t(p1.attiva === false, "sotto soglia non deve potare");
t(p1.indici.length === 0, "sotto soglia non deve indicizzare nulla");

// 2) sopra soglia: pota i più vecchi, tiene gli ultimi `mantieni`
const p2 = pianoPotatura(messaggi, { finestra: FINESTRA, sogliaPercento: 0.5, mantieni: 3 });
t(p2.attiva === true, "sopra soglia deve potare");
t(p2.indici.length === 9, `attesi 9 risultati potati, trovati ${p2.indici.length}`);
t(p2.tokenTolti > 30000, `risparmio atteso > 30000, avuto ${p2.tokenTolti}`);

// 3) risparmio minimo alto → no
const p3 = pianoPotatura(messaggi, { finestra: FINESTRA, sogliaPercento: 0.5, minimoToken: 1e9 });
t(p3.attiva === false, "risparmio sotto il minimo: non si pota");

// 4) esclusioni rispettate
const conMemoria = [];
for (let i = 0; i < 12; i++) conMemoria.push(assistant, tr(i % 2 ? "memoria_cerca" : "read", grosso));
const p4 = pianoPotatura(conMemoria, { finestra: FINESTRA, sogliaPercento: 0.5, mantieni: 3, minimoToken: 5000 });
t(p4.attiva === true && p4.indici.every((i) => conMemoria[i].toolName !== "memoria_cerca"), "i risultati memoria_* non si toccano");

// 5) applicaPotatura non muta l'originale e mette il segnaposto
const prima = messaggi[1].content[0].text;
const dopo = applicaPotatura(messaggi, p2);
t(messaggi[1].content[0].text === prima, "l'originale non deve cambiare");
t(dopo[p2.indici[0]].content[0].text === SEGNAPOSTO, "il segnaposto non è stato messo");
t(dopo[p2.indici[0]] !== messaggi[p2.indici[0]], "il messaggio potato deve essere una copia");
t(tokenMessaggi(dopo) < tokenMessaggi(messaggi), "dopo la potatura il contesto deve pesare meno");

// 6) idempotenza: ricalcolando sul risultato non si pota più
const p6 = pianoPotatura(dopo, { finestra: FINESTRA, sogliaPercento: 0.5, mantieni: 3 });
t(p6.attiva === false, "secondo giro: niente da potare (idempotente)");

// 7) estensione: usa il contesto del provider quando c'è, e aggiorna i contatori
let handler = null;
const ext = createContextEditingExtension({ sogliaPercento: 0.5, mantieni: 3, log: () => {} });
ext.factory({ on: (nome, fn) => (nome === "context" ? (handler = fn) : null) });
const r = handler({ messages: messaggi }, { getContextUsage: () => ({ tokens: 60000, contextWindow: FINESTRA, percent: 60 }) });
t(r && Array.isArray(r.messages) && r.messages.length === messaggi.length, "l'estensione deve ritornare i messaggi potati");
t(ext.numeri().potature === 1 && ext.numeri().tokenTolti > 0, "i contatori dell'estensione devono salire");

// 8) senza finestra (uso del provider ignoto) → non decide e non rompe
const r2 = handler({ messages: messaggi }, { getContextUsage: () => null });
t(r2 === undefined, "senza finestra non deve potare");

console.log(`test-context-editing: ${esito.ok} ok, ${esito.ko.length} falliti`);
if (esito.ko.length) {
  for (const m of esito.ko) console.error("  ✗", m);
  process.exit(1);
}
