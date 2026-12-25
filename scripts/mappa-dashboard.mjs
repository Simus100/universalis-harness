#!/usr/bin/env node
/**
 * Genera `docs/MAPPA.md`: l'indice navigabile dei due file grandi della dashboard
 * (`dashboard.mjs` e `dashboard.html`). Non tocca il codice: legge, misura, scrive un documento.
 *
 * Perché esiste: i due file sono lunghi (7,7k e 14,5k righe) e ogni volta che si deve cambiare
 * qualcosa si parte da «dove sta?». La mappa risponde in una riga, invece di far rileggere il
 * file intero a chi lo apre (agente o persona). E soprattutto mostra i CONFINI: quali sezioni
 * esistono già, quali funzioni toccano le globali mutabili (quelle non si staccano facilmente).
 *
 * Uso:
 *   node scripts/mappa-dashboard.mjs            scrive docs/MAPPA.md
 *   node scripts/mappa-dashboard.mjs --stdout   lo stampa e basta
 *
 * Le righe citate sono valide al momento della generazione: per questo la mappa va rigenerata
 * dopo una modifica strutturale (sezione nuova, funzione nuova o rimossa). Il gate lo dice:
 * `media/test-mappa.mjs` fallisce se la mappa cita un nome, una sezione o una rotta che nel
 * sorgente non esiste più — così il documento non può invecchiare in silenzio.
 */
import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const RADICE = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Le definizioni di primo livello di `dashboard.mjs` (che sta a colonna zero). */
const RE_FUNZIONE = /^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/;
const RE_CONST_FN = /^const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\()/;
const RE_COSTANTE = /^const\s+([A-Z][A-Z0-9_]{2,})\s*=/;
const RE_GLOBALE = /^(?:let|var)\s+([A-Za-z_$][\w$]*)\s*(?:=|;)/;
const RE_SEZIONE = /^\/\/ ----/;
const RE_ROTTA = /url\.pathname === "(\/api\/[^"]*)"/;

/** Testo di una riga di sezione: `// ---- nome -------` → «nome». */
function nomeSezione(riga) {
  return riga
    .replace(/^\/\/ ----\s*/, "")
    .replace(/-{3,}\s*$/, "")
    .trim();
}

/** L'analisi di `dashboard.mjs`: sezioni, funzioni, costanti, globali, rotte. */
export function analizzaServer(testo) {
  const righe = testo.split("\n");
  const sezioni = [];
  const funzioni = [];
  const costanti = [];
  const globali = [];
  const rotte = [];

  righe.forEach((riga, i) => {
    const n = i + 1;
    if (RE_SEZIONE.test(riga)) {
      sezioni.push({ riga: n, nome: nomeSezione(riga) });
      return;
    }
    const f = riga.match(RE_FUNZIONE) || riga.match(RE_CONST_FN);
    if (f) {
      funzioni.push({ nome: f[1], riga: n });
      return;
    }
    const c = riga.match(RE_COSTANTE);
    if (c) {
      costanti.push({ nome: c[1], riga: n });
      return;
    }
    const g = riga.match(RE_GLOBALE);
    if (g) {
      globali.push({ nome: g[1], riga: n });
      return;
    }
  });

  // lunghezza di sezioni e funzioni: fino all'inizio del blocco successivo
  for (let i = 0; i < sezioni.length; i++) {
    const fine = i + 1 < sezioni.length ? sezioni[i + 1].riga - 1 : righe.length;
    sezioni[i].righe = fine - sezioni[i].riga + 1;
  }
  const inizioDefinizioni = [...funzioni.map((x) => x.riga), righe.length + 1];
  funzioni.forEach((fn, i) => {
    const successive = inizioDefinizioni.filter((r) => r > fn.riga);
    fn.righe = (successive[0] ?? righe.length + 1) - fn.riga;
    fn.sezione = ultimaSezione(sezioni, fn.riga)?.nome || "—";
  });
  costanti.forEach((c) => {
    c.sezione = ultimaSezione(sezioni, c.riga)?.nome || "—";
  });

  // rotte API: ogni `url.pathname === "/api/..."`
  righe.forEach((riga, i) => {
    for (const m of riga.matchAll(/url\.pathname === "(\/api\/[^"]*)"/g)) {
      rotte.push({ percorso: m[1], riga: i + 1 });
    }
  });

  // chi tocca ogni globale mutabile: le funzioni che la nominano dentro il proprio corpo.
  // La riga di ogni indice si legge da una tabella precalcolata (un carattere = una voce):
  // senza, 50 globali × decine di occorrenze × 170k caratteri sarebbero un secondo di CPU.
  const rigaDi = new Uint32Array(testo.length);
  {
    let n = 1;
    for (let i = 0; i < testo.length; i++) {
      rigaDi[i] = n;
      if (testo[i] === "\n") n++;
    }
  }
  for (const g of globali) {
    const re = new RegExp(`\\b${g.nome.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g");
    const citazioni = [...testo.matchAll(re)].length;
    const toccano = new Set();
    for (const m of testo.matchAll(re)) {
      const rigaOccorrenza = rigaDi[m.index];
      const fn = funzioni.find((f) => rigaOccorrenza >= f.riga && rigaOccorrenza < f.riga + f.righe);
      if (fn) toccano.add(fn.nome);
    }
    g.citazioni = citazioni;
    g.funzioni = [...toccano].sort();
  }

  return { sezioni, funzioni, costanti, globali, rotte, righe: righe.length };
}

/** Quante righe (1-based) ci sono prima dell'indice `carattere` nel testo. */
function contaRighe(testo, carattere) {
  let n = 1;
  for (let i = 0; i < carattere; i++) if (testo[i] === "\n") n++;
  return n;
}

function ultimaSezione(sezioni, riga) {
  let trovata = null;
  for (const s of sezioni) if (s.riga <= riga) trovata = s;
  return trovata;
}

/**
 * L'analisi di `dashboard.html`: i blocchi del documento e le funzioni del JavaScript del
 * frontend. Il codice può stare inline (dentro `<script>`, com'era fino al 25/12/2026) oppure
 * in un file a parte indicato da `<script src="/dashboard.js">`: nel secondo caso le funzioni si
 * contano NEL FILE, con le sue righe. `radice` serve a risolvere quel percorso.
 */
export function analizzaFrontend(html, radice = RADICE) {
  const righe = html.split("\n");
  const blocchi = [];
  const prendi = (apre, chiude, nome) => {
    const i = html.indexOf(apre);
    const j = html.indexOf(chiude, i + 1);
    if (i === -1 || j === -1) return;
    const da = contaRighe(html, i);
    const a = contaRighe(html, j);
    blocchi.push({ nome, da, a, righe: a - da + 1, testo: html.slice(i, j + chiude.length), inizio: i, fine: j });
  };
  prendi("<style", "</style>", "style");
  prendi("<script", "</script>", "script");
  const funzioni = [];
  const contaFunzioni = (testo, offset) => {
    testo.split("\n").forEach((riga, i) => {
      const f = riga.match(RE_FUNZIONE) || riga.match(RE_CONST_FN);
      if (f) funzioni.push({ nome: f[1], riga: offset + i });
    });
  };
  const bloccoScript = blocchi.find((b) => b.nome === "script");
  let scriptEsterno = null;
  if (bloccoScript) {
    const src = (bloccoScript.testo.match(/<script[^>]*\bsrc\s*=\s*["']([^"']+)["']/i) || [])[1];
    if (src) {
      const file = src.split("?")[0].replace(/^\//, "");
      const testo = readFileSync(join(radice, file), "utf8");
      scriptEsterno = { file, righe: testo.split("\n").length, kb: Math.round(Buffer.byteLength(testo) / 1024) };
      contaFunzioni(testo, 1);
    } else {
      contaFunzioni(bloccoScript.testo, bloccoScript.da);
    }
  }
  const totali = righe.length;
  const inBlocchi = blocchi.reduce((s, b) => s + b.righe, 0);
  return {
    blocchi: blocchi.map(({ testo, inizio, fine, ...resto }) => resto),
    funzioni,
    righe: totali,
    markup: totali - inBlocchi,
    scriptEsterno,
  };
}

/** I moduli di `media/` (esclusi i test): il codice già fuori dal monolite. */
export function analizzaModuli(radice = RADICE) {
  const dirMedia = join(radice, "media");
  const voci = readdirSync(dirMedia).filter((f) => f.endsWith(".mjs"));
  const moduli = [];
  const test = [];
  for (const f of voci.sort()) {
    const righe = readFileSync(join(dirMedia, f), "utf8").split("\n").length;
    (f.startsWith("test-") ? test : moduli).push({ file: f, righe });
  }
  return { moduli, test };
}

const PER_PREFISSO = (rotte) => {
  const m = new Map();
  for (const r of rotte) {
    const parte = r.percorso.split("/")[2] || "";
    m.set(parte, (m.get(parte) || 0) + 1);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
};

/** Il documento Markdown. `dati` è quello che serve al test per verificare l'integrità. */
export function genera(radice = RADICE) {
  const serverTesto = readFileSync(join(radice, "dashboard.mjs"), "utf8");
  const htmlTesto = readFileSync(join(radice, "dashboard.html"), "utf8");
  const s = analizzaServer(serverTesto);
  const f = analizzaFrontend(htmlTesto, radice);
  const mod = analizzaModuli(radice);
  // Il foglio di stile: dal 25/12/2026 il CSS non è più dentro dashboard.html ma in
  // dashboard.css (servito da /dashboard.css). Se c'è, la mappa lo dichiara.
  let cssEsterno = null;
  try {
    const cssTesto = readFileSync(join(radice, "dashboard.css"), "utf8");
    cssEsterno = { righe: cssTesto.split("\n").length, kb: Math.round(Buffer.byteLength(cssTesto) / 1024) };
  } catch {
    cssEsterno = null;
  }

  const L = [];
  L.push(
    "<!-- GENERATO da scripts/mappa-dashboard.mjs — non si modifica a mano: si rigenera con",
    "     `node scripts/mappa-dashboard.mjs`. Le righe valgono al momento della generazione;",
    "     nomi, sezioni, rotte e conteggi sono controllati dal gate (media/test-mappa.mjs), che",
    "     fallisce se questa mappa cita qualcosa che nel sorgente non c'è più. -->",
    "",
    "# Mappa della dashboard",
    "",
    `Generata il ${new Date().toISOString().slice(0, 10)} da \`scripts/mappa-dashboard.mjs\`.`,
    "",
    `- \`dashboard.mjs\` — **${s.righe} righe**, ${s.sezioni.length} sezioni, ${s.funzioni.length} funzioni di primo livello, ${s.costanti.length} costanti, ${s.globali.length} globali mutabili, ${s.rotte.length} rotte API`,
    `- \`dashboard.html\` — **${f.righe} righe**: ${f.blocchi.map((b) => `${b.righe} di \`${b.nome}\``).join(", ")}, ${f.markup} di markup; ${f.funzioni.length} funzioni nello script`,
    `- \`media/*.mjs\` — **${mod.moduli.length} moduli** di codice fuori dal monolite (${mod.test.length} file di test a parte)`,
    ...(cssEsterno
      ? [
          `- \`dashboard.css\` — **${cssEsterno.righe} righe** (${cssEsterno.kb} KB) di foglio di stile: il blocco CSS che prima stava dentro \`dashboard.html\`, servito da \`/dashboard.css\``,
    ...(f.scriptEsterno
      ? [
          `- \`${f.scriptEsterno.file}\` — **${f.scriptEsterno.righe} righe** (${f.scriptEsterno.kb} KB) di JavaScript del frontend: il blocco che prima stava dentro \`dashboard.html\`, servito da \`/${f.scriptEsterno.file}\``,
        ]
      : []),
        ]
      : []),
    "",
    "## Come si legge",
    "",
    "- **sezione** = i blocchi `// ---- nome ----` di `dashboard.mjs`: sono i confini naturali del file, non un'invenzione di questo documento",
    "- **righe** di una funzione o di una sezione = dalla sua prima riga fino all'inizio del blocco successivo",
    "- **chi la tocca** (per le globali) = le funzioni il cui corpo nomina quella variabile: una globale usata da dieci funzioni",
    "  è il motivo per cui quelle funzioni non si possono spostare in un modulo senza passarle lo stato",
    "",
    `## dashboard.mjs — sezioni (${s.sezioni.length})`,
    "",
    "| riga | righe | sezione |",
    "|---:|---:|---|",
  );
  for (const x of s.sezioni) L.push(`| ${x.riga} | ${x.righe} | ${x.nome} |`);

  L.push(
    "",
    `## dashboard.mjs — funzioni di primo livello (${s.funzioni.length})`,
    "",
    "| riga | righe | nome | sezione |",
    "|---:|---:|---|---|",
  );
  for (const x of [...s.funzioni].sort((a, b) => a.riga - b.riga)) {
    L.push(`| ${x.riga} | ${x.righe} | \`${x.nome}\` | ${x.sezione} |`);
  }

  L.push(
    "",
    `## dashboard.mjs — globali mutabili (${s.globali.length})`,
    "",
    "Le variabili di stato condiviso. Quante citazioni e quante funzioni le toccano: più sono, più",
    "quel pezzo di file è un blocco unico.",
    "",
    "| riga | nome | citazioni | funzioni che la toccano |",
    "|---:|---|---:|---|",
  );
  for (const g of [...s.globali].sort((a, b) => b.citazioni - a.citazioni)) {
    const nomi = g.funzioni.slice(0, 8).map((n) => `\`${n}\``);
    const resto = g.funzioni.length > 8 ? ` +${g.funzioni.length - 8}` : "";
    L.push(`| ${g.riga} | \`${g.nome}\` | ${g.citazioni} | ${nomi.join(", ") || "—"}${resto} |`);
  }

  L.push(
    "",
    `## dashboard.mjs — costanti di primo livello (${s.costanti.length})`,
    "",
    "| riga | nome | sezione |",
    "|---:|---|---|",
  );
  for (const c of [...s.costanti].sort((a, b) => a.riga - b.riga)) {
    L.push(`| ${c.riga} | \`${c.nome}\` | ${c.sezione} |`);
  }

  L.push("", `## dashboard.mjs — rotte API (${s.rotte.length})`, "", "Per prefisso:", "");
  for (const [prefisso, n] of PER_PREFISSO(s.rotte)) L.push(`- \`/api/${prefisso}\` — ${n}`);
  L.push("", "| riga | percorso |", "|---:|---|");
  for (const r of [...s.rotte].sort((a, b) => a.riga - b.riga)) L.push(`| ${r.riga} | \`${r.percorso}\` |`);

  L.push("", "## dashboard.html — i blocchi", "", "| blocco | da riga | a riga | righe |", "|---|---:|---:|---:|");
  for (const b of f.blocchi) {
    if (b.nome === "script" && f.scriptEsterno) continue; // la riga vera è quella del file, sotto
    L.push(`| \`${b.nome}\` | ${b.da} | ${b.a} | ${b.righe} |`);
  }
  if (f.scriptEsterno) L.push(`| \`script\` (in \`${f.scriptEsterno.file}\`) | 1 | ${f.scriptEsterno.righe} | ${f.scriptEsterno.righe} |`);
  if (cssEsterno) L.push(`| \`style\` (in \`dashboard.css\`) | 1 | ${cssEsterno.righe} | ${cssEsterno.righe} |`);
  L.push(`| markup | — | — | ${f.markup} |`);

  L.push("", `### frontend — funzioni del JavaScript (${f.funzioni.length})`, "", "| riga | nome |", "|---:|---|");
  for (const x of f.funzioni) L.push(`| ${x.riga} | \`${x.nome}\` |`);

  L.push("", `## media/*.mjs — i moduli già fuori dal monolite (${mod.moduli.length})`, "", "| file | righe |", "|---|---:|");
  for (const m of [...mod.moduli].sort((a, b) => b.righe - a.righe)) L.push(`| \`media/${m.file}\` | ${m.righe} |`);

  L.push(
    "",
    `### Test (${mod.test.length} file)`,
    "",
    mod.test.map((t) => `\`${t.file.replace(/^test-|\.mjs$/g, "")}\``).join(" · "),
    "",
  );

  return {
    markdown: L.join("\n"),
    dati: {
      sezioni: s.sezioni.map((x) => x.nome),
      funzioni: s.funzioni.map((x) => x.nome),
      costanti: s.costanti.map((x) => x.nome),
      globali: s.globali.map((x) => x.nome),
      rotte: s.rotte.map((x) => x.percorso),
      funzioniFrontend: f.funzioni.map((x) => x.nome),
      righeServer: s.righe,
      righeFrontend: f.righe,
      moduli: mod.moduli.length,
      cssEsterno: cssEsterno ? cssEsterno.righe : 0,
      scriptEsterno: f.scriptEsterno ? f.scriptEsterno.righe : 0,
    },
  };
}

// ---------------------------------------------------------------- CLI
// Solo quando lo script è lanciato a mano: importarlo (per il test) non deve scrivere niente.
const eseguitoDirettamente =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (eseguitoDirettamente) {
  const argv = process.argv.slice(2);
  const uscita = argv.includes("--stdout");
  const { markdown, dati } = genera();

  if (uscita) {
    process.stdout.write(markdown);
  } else {
    const dest = join(RADICE, "docs", "MAPPA.md");
    writeFileSync(dest, markdown);
    console.log(
      `scritta ${dest}: ${dati.sezioni.length} sezioni, ${dati.funzioni.length} funzioni, ` +
        `${dati.globali.length} globali, ${dati.rotte.length} rotte, ${dati.moduli} moduli`,
    );
  }
}
