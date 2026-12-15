#!/usr/bin/env node
/**
 * Costruisce/aggiorna l'indice degli embedding della memoria (incrementale).
 *
 *   node media/memoria/memoria-embedding-cli.mjs          # solo i frammenti nuovi o cambiati
 *   node media/memoria/memoria-embedding-cli.mjs --stato  # cosa c'è, senza chiamare l'API
 *
 * Serve GEMINI_API_KEY nell'ambiente (la dashboard la prende da .env).
 */
import { caricaIndice } from "./memoria-index.mjs";
import { aggiornaEmbedding, statoEmbedding } from "./memoria-embedding.mjs";

if (process.argv.includes("--stato")) {
  console.log(JSON.stringify(await statoEmbedding(), null, 1));
  process.exit(0);
}
const indice = await caricaIndice({ forza: true });
if (!indice) {
  console.error("indice assente: esegui prima memoria-build.mjs");
  process.exit(1);
}
const t0 = Date.now();
const r = await aggiornaEmbedding(indice, {
  progresso: ({ calcolati, totale }) => process.stdout.write(`\r  ${calcolati}/${totale} frammenti`),
});
process.stdout.write("\r");
console.log(
  `embedding: ${r.calcolati} calcolati, ${r.totale} in indice${r.errore ? ` (${r.errore})` : ""} — ${((Date.now() - t0) / 1000).toFixed(1)} s`,
);
