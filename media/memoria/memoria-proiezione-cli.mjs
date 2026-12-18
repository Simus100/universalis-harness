#!/usr/bin/env node
/**
 * Costruisce/aggiorna la proiezione della memoria (PCA + t-SNE) e la salva in proiezione.json.
 *
 *   node media/memoria/memoria-proiezione-cli.mjs            # calcola (o rilegge la cache)
 *   node media/memoria/memoria-proiezione-cli.mjs --forza    # ricalcola anche se la cache è valida
 *   node media/memoria/memoria-proiezione-cli.mjs --stato    # cosa c'è, senza calcolare
 *
 * La proiezione si può calcolare solo se esistono gli embedding (memoria-embedding-cli.mjs).
 * È DERIVATA: si rigenera in un paio di minuti e NON va versionata.
 */
import { proiezione, statoProiezione } from "./memoria-proiezione.mjs";

if (process.argv.includes("--stato")) {
  console.log(JSON.stringify(await statoProiezione(), null, 1));
  process.exit(0);
}

const forza = process.argv.includes("--forza");
const t0 = Date.now();
let ultimo = "";
const r = await proiezione({
  forza,
  progresso: ({ iterazione, totale }) => {
    const msg = `  t-SNE ${iterazione}/${totale}`;
    if (msg !== ultimo) {
      ultimo = msg;
      process.stdout.write("\r" + msg);
    }
  },
});
process.stdout.write("\r");
if (!r.ok) {
  console.error("proiezione non disponibile:", r.motivo || "errore sconosciuto");
  process.exit(1);
}
console.log(
  `proiezione: ${r.n}/${r.totale} punti (t-SNE 2D + PCA 3D), cache ${forza ? "ricalcolata" : "letta/aggiornata"} in ${((Date.now() - t0) / 1000).toFixed(1)} s`,
);
console.log(`  file: media/memoria/proiezione.json · spiegata PCA: ${(r.metodo?.pca3d?.spiegata || []).join(", ")}`);
