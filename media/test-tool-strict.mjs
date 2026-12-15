#!/usr/bin/env node
/**
 * Test: schema RIGOROSO (strict) sui tool dell'harness.
 *
 * Verifica tre cose, tutte offline:
 *  1. i tool dichiarati in STRICT_TOOL_NAMES hanno davvero `constrainedSampling`;
 *  2. il loro schema supera la trasformazione strict del SDK (`resolveJsonSchemaStrictSampling`)
 *     — cioè il modello riceverà `strict:true` e un JSON Schema con `additionalProperties:false`;
 *  3. un tool che NON è nella lista (decision_m, schema con anyOf fra oggetti) resta senza,
 *     così il SDK ricade sullo schema normale senza errori.
 */
import { resolveJsonSchemaStrictSampling } from "../node_modules/@earendil-works/pi-coding-agent/dist/bundle/chunks/chunk-AXIIZGTV.js";
import { STRICT_TOOL_NAMES, STRICT_SAMPLING } from "./tool-strict.mjs";

const esito = { passati: 0, falliti: [] };
const ok = (cond, msg) => {
  if (cond) esito.passati++;
  else esito.falliti.push(msg);
};

async function caricaTool() {
  const out = [];
  const pi = { registerTool: (t) => out.push(t), on: () => {}, onCommand: () => {}, registerCommand: () => {} };
  const mods = [
    ["./memoria/memoria-tool.mjs", "createMemoriaExtension", { log: () => {} }],
    ["./ask-tool.mjs", "createAskExtension", { broker: {}, log: () => {} }],
    ["./timestral-tool.mjs", "createTimestralExtension", { client: {}, mediaDir: "./media", log: () => {} }],
    ["./immagini-tool.mjs", "createImmaginiExtension", { mediaDir: "./media", rootDir: ".", prefs: () => ({}), log: () => {} }],
    ["./decision-m-tool.mjs", "createDecisionMExtension", { service: {}, log: () => {} }],
    ["./contesto-tool.mjs", "createContestoToolExtension", { stato: () => null, log: () => {} }],
  ];
  for (const [file, fn, args] of mods) {
    const mod = await import(file);
    mod[fn](args).factory(pi);
  }
  return out;
}

const tools = await caricaTool();
const perNome = new Map(tools.map((t) => [t.name, t]));

ok(tools.length >= 10, `attesi >= 10 tool dalle estensioni, trovati ${tools.length}`);

for (const nome of STRICT_TOOL_NAMES) {
  const t = perNome.get(nome);
  ok(Boolean(t), `tool «${nome}» non trovato fra quelli registrati`);
  if (!t) continue;
  ok(t.constrainedSampling?.type === "json_schema", `«${nome}»: manca constrainedSampling`);
  const strict = resolveJsonSchemaStrictSampling({ ...t, constrainedSampling: STRICT_SAMPLING }, true);
  ok(strict === true, `«${nome}»: la trasformazione strict del SDK non è riuscita (${strict})`);
}

const nonStrict = perNome.get("decision_m");
ok(nonStrict && nonStrict.constrainedSampling === undefined, "decision_m deve restare senza strict (schema non compatibile)");

console.log(`test-tool-strict: ${esito.passati} ok, ${esito.falliti.length} falliti`);
if (esito.falliti.length) {
  for (const f of esito.falliti) console.error("  ✗", f);
  process.exit(1);
}
