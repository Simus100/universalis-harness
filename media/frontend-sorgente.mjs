/**
 * Dove sta il JavaScript del frontend della dashboard.
 *
 * Perché esiste questo modulo: i test del frontend non eseguono il browser, leggono il CODICE
 * della dashboard e lo fanno girare con un DOM finto (vedi test-ui.mjs). Il codice sta in
 * `dashboard.html` dentro un `<script>` inline oppure — dal 25/12/2026 — in un file a parte
 * indicato da `<script src="...">`. Chi legge deve sapere dove, e non deve saperlo in cinque
 * posti diversi: qui c'è l'unica regola.
 *
 * Regola: si prende il PRIMO `<script>` del documento. Se ha `src`, il codice è quel file
 * (percorso relativo alla radice, servito dalla dashboard); se non ce l'ha, il codice è il
 * contenuto del blocco. Con un solo script di frontend — com'è oggi — le due strade danno lo
 * stesso codice; il giorno che se ne aggiungesse un secondo, questo è il punto da cambiare.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** La radice dell'istanza (non un percorso assoluto: i test girano anche sulle copie dei tester). */
export const RADICE = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Restituisce `{ html, codice, file, inline }`:
 *  - `html`   il testo di dashboard.html (per chi cerca gli id o il markup)
 *  - `codice` il JavaScript del frontend (blocco inline, oppure il contenuto del file esterno)
 *  - `file`   dove sta quel codice: «dashboard.html» se inline, altrimenti il nome del file
 *  - `inline` true se il codice è ancora dentro l'HTML
 */
export function sorgenteFrontend(radice = RADICE) {
  const html = readFileSync(join(radice, "dashboard.html"), "utf8");
  const tagli = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  for (const m of tagli) {
    const attributi = m[1] || "";
    const src = attributi.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    if (src) {
      const file = src[1].split("?")[0].replace(/^\//, "");
      return { html, codice: readFileSync(join(radice, file), "utf8"), file, inline: false };
    }
    if (m[2] && m[2].trim()) return { html, codice: m[2], file: "dashboard.html", inline: true };
  }
  throw new Error("dashboard.html: nessun <script> di frontend trovato (né con src né inline)");
}

/** Le righe del file `dashboard.js` servito da `/dashboard.js` (o null se non esiste). */
export function righeScriptEsterno(radice = RADICE) {
  try {
    return readFileSync(join(radice, "dashboard.js"), "utf8").split("\n").length;
  } catch {
    return null;
  }
}
