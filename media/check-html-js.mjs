/**
 * Verifica la sintassi del JavaScript del frontend della dashboard.
 *
 * Dal 25/12/2026 quel codice non sta più dentro dashboard.html ma in `dashboard.js` (indicato da
 * `<script src="/dashboard.js">`); prima era un blocco inline. `sorgenteFrontend` sa dove
 * guardare, quindi questo controllo vale in entrambi i casi.
 *
 * Uso: node media/check-html-js.mjs
 */
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { sorgenteFrontend } from "./frontend-sorgente.mjs";

const { codice, file, inline } = sorgenteFrontend();
if (!codice.trim()) {
  console.error(`✘ nessun JavaScript di frontend trovato (${file})`);
  process.exit(1);
}
const tmp = "/tmp/dash-frontend-check.js";
fs.writeFileSync(tmp, codice);
let fail = 0;
try {
  execFileSync(process.execPath, ["--check", tmp], { stdio: "pipe" });
  console.log(`  ✔ ${file}${inline ? " (blocco inline)" : ""}: ${codice.length} caratteri, sintassi OK`);
} catch (e) {
  fail++;
  console.error(`  ✘ ${file}: ERRORE di sintassi`);
  console.error(String(e.stderr || e.message).split("\n").slice(0, 6).join("\n"));
}
fs.unlinkSync(tmp);
console.log(`\nrisultato: ${fail ? 0 : 1}/1 sorgenti validi`);
process.exit(fail ? 1 : 0);
