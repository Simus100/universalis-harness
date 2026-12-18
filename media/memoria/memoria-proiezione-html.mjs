/**
 * Genera la proiezione come file HTML autonomo, come l'atlante.
 *
 * PERCHÉ UN FILE E NON SOLO LA VISTA DELLA DASHBOARD: questo file si apre da `file://`, si
 * scarica, si manda a qualcuno e funziona senza server — e resta la fotografia di un momento
 * preciso della memoria (i dati sono incorporati). Il codice del disegno è UNO SOLO: si legge
 * `proiezione-vista.mjs` da disco e lo si incorpora. Se il disegno cambia, cambia in un punto.
 */
import { join } from "node:path";
import { readFile, stat } from "node:fs/promises";
import { MEM_DIR, scriviAtomico, ROOT, oggi } from "./memoria-core.mjs";
import { proiezione } from "./memoria-proiezione.mjs";

const PROIEZIONE_HTML = join(MEM_DIR, "proiezione.html");

const PAGINA = (dati, codice, meta) => `<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Proiezione della memoria · Universalis Harness</title>
<meta name="description" content="La memoria a lungo termine dell'harness come nuvola di punti: ogni punto è un frammento, la distanza è la somiglianza di significato.">
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #05070c; color: #e2e8f0; min-height: 100vh; display: flex; flex-direction: column;
         font: 15px/1.55 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  header { padding: 18px 20px 12px; border-bottom: 1px solid rgba(148,163,184,.16); }
  h1 { margin: 0; font-size: 19px; letter-spacing: -.01em; }
  .sotto { color: #94a3b8; font-size: 13px; margin-top: 4px; }
  .numeri { display: flex; gap: 18px; flex-wrap: wrap; margin-top: 10px; font-size: 12.5px; color: #cbd5e1; }
  .numeri b { color: #fff; font-variant-numeric: tabular-nums; }
  .barra { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 8px 14px; border-bottom: 1px solid rgba(148,163,184,.16); background: #080d16; }
  .barra button { display: inline-flex; align-items: center; gap: 6px; min-height: 34px; padding: 6px 12px; border-radius: 9px;
                  border: 1px solid rgba(148,163,184,.28); background: #0e1420; color: #cbd5e1; font-size: 13px; cursor: pointer; }
  .barra button:hover { border-color: rgba(148,163,184,.5); color: #fff; }
  .barra button[aria-pressed=true] { border-color: #5b9dff; color: #fff; }
  .barra .nota { margin-left: auto; color: #64748b; font-size: 11.5px; }
  main { display: flex; flex: 1 1 auto; min-height: 0; }
  #tela { flex: 1; min-width: 0; display: block; touch-action: none; cursor: grab; }
  aside { width: 306px; flex: 0 0 306px; overflow-y: auto; padding: 14px 16px 24px;
          border-left: 1px solid rgba(148,163,184,.16); background: #0a0f18; }
  aside h2 { font-size: 11px; letter-spacing: .12em; text-transform: uppercase; color: #64748b; margin: 16px 0 8px; }
  aside h2:first-child { margin-top: 0; }
  input[type=search] { width: 100%; padding: 8px 10px; border-radius: 8px; border: 1px solid rgba(148,163,184,.28);
                       background: #0e1420; color: #e2e8f0; font-size: 13px; }
  input[type=search]:focus-visible { outline: 2px solid #5b9dff; outline-offset: 1px; }
  .pill { display: inline-flex; align-items: center; gap: 6px; margin: 0 6px 6px 0; padding: 5px 10px;
          border-radius: 999px; border: 1px solid rgba(148,163,184,.28); background: #0e1420;
          color: #cbd5e1; font-size: 12px; cursor: pointer; }
  .pill[aria-pressed=true] { border-color: currentColor; color: #fff; background: #14203340; }
  .pill .led { width: 8px; height: 8px; border-radius: 50%; background: currentColor; opacity: .85; }
  .pill[aria-pressed=false] { opacity: .45; }
  #dettaglio { font-size: 12.5px; color: #cbd5e1; }
  #dettaglio .titolo { font-size: 14px; color: #fff; font-weight: 600; margin-bottom: 2px; }
  #dettaglio .dove { color: #64748b; font-size: 11.5px; margin-bottom: 8px; }
  #dettaglio .testo { color: #94a3b8; background: #0e1420; border: 1px solid rgba(148,163,184,.14);
                      border-radius: 8px; padding: 8px 10px; margin: 6px 0; max-height: 120px; overflow: hidden; }
  #dettaglio ul { list-style: none; margin: 6px 0; padding: 0; }
  #dettaglio li { padding: 6px 8px; border-radius: 7px; margin-bottom: 4px; background: rgba(148,163,184,.06); cursor: pointer; }
  #dettaglio li:hover { background: rgba(148,163,184,.14); }
  #dettaglio li b { color: #fff; font-weight: 600; }
  #dettaglio .sim { float: right; color: #64748b; font-variant-numeric: tabular-nums; }
  .vuoto { color: #64748b; font-size: 12.5px; }
</style>
</head>
<body>
<header>
  <h1>Proiezione della memoria</h1>
  <div class="sotto">ogni punto è un frammento · la distanza è la somiglianza di significato · il colore è l'ambito</div>
  <div class="numeri" id="numeri"></div>
</header>
<div class="barra">
  <button id="bModo" type="button">🏝 isolotti</button>
  <button id="bAdatta" type="button" title="Rivedi tutto">⤢</button>
  <button id="bIn" type="button" title="Avvicina">＋</button>
  <button id="bOut" type="button" title="Allontana">−</button>
  <button id="bGira" type="button" title="Rotazione automatica (solo 3D)">↻</button>
  <button id="bPng" type="button" title="Salva come PNG">⬇ png</button>
  <span class="nota" id="nota"></span>
</div>
<main>
  <canvas id="tela"></canvas>
  <aside>
    <h2>Cerca</h2>
    <input type="search" id="cerca" placeholder="titolo o file…" autocomplete="off">
    <h2>Ambiti</h2>
    <div id="ambiti"></div>
    <h2>Dettaglio</h2>
    <div id="dettaglio"><div class="vuoto">clicca un punto per vederne il contenuto e i vicini per significato.</div></div>
  </aside>
</main>
<script type="module">
${codice}
const DATI = ${JSON.stringify(dati)};
(function () {
  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const $ = (id) => document.getElementById(id);

  const numeri = $("numeri");
  numeri.innerHTML =
    "<span><b>" + DATI.n + "</b> frammenti</span>" +
    "<span>t-SNE 2D · PCA 3D</span>" +
    "<span>generato " + esc("${meta.generato}") + "</span>";

  const tela = $("tela");
  const vista = createProiezione({
    canvas: tela,
    dati: DATI,
    onSelect: (p) => seleziona(p),
  });

  // legenda ambiti
  const amb = $("ambiti");
  const conto = {};
  for (const p of DATI.punti) conto[p.ambito] = (conto[p.ambito] || 0) + 1;
  for (const [id, n] of Object.entries(conto).sort((a, b) => b[1] - a[1])) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "pill";
    b.setAttribute("aria-pressed", "true");
    b.style.color = coloreAmbito(id);
    b.innerHTML = '<span class="led"></span>' + esc(ETICHETTE_AMBITO[id] || id) + " <em>" + n + "</em>";
    b.onclick = () => {
      vista.toggleAmbito(id);
      b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") === "true" ? "false" : "true");
    };
    amb.appendChild(b);
  }

  async function seleziona(p) {
    const d = $("dettaglio");
    d.innerHTML =
      '<div class="titolo">' + esc(p.titolo || p.file) + "</div>" +
      '<div class="dove">' + esc(ETICHETTE_AMBITO[p.ambito] || p.ambito) + " · " + esc(p.file) + "</div>" +
      '<div class="vuoto">carico i vicini…</div>';
    try {
      const r = await fetch("/api/memoria/simili?id=" + encodeURIComponent(p.id) + "&k=12");
      const simili = r.ok ? await r.json() : [];
      if (simili.length) {
        const indici = simili.map((s) => DATI.punti.findIndex((x) => x.id === s.id)).filter((i) => i >= 0);
        vista.evidenziaVicini(indici);
      }
      d.innerHTML =
        '<div class="titolo">' + esc(p.titolo || p.file) + "</div>" +
        '<div class="dove">' + esc(ETICHETTE_AMBITO[p.ambito] || p.ambito) + " · " + esc(p.file) + "</div>" +
        (simili.length ? "<h2>Vicini per significato</h2><ul>" + simili.slice(0, 8).map((s) =>
          '<li data-id="' + esc(s.id) + '"><span class="sim">' + (s.similarita * 100).toFixed(0) + "%</span><b>" + esc(s.titolo) + "</b><br><span class=dove>" + esc(s.file) + "</span></li>"
        ).join("") + "</ul>" : '<div class="vuoto">nessun vicino trovato.</div>');
      d.querySelectorAll("li[data-id]").forEach((li) => {
        li.onclick = () => {
          const id = li.getAttribute("data-id");
          const pt = DATI.punti.find((x) => String(x.id) === id);
          if (pt) {
            const scelto = vista.selezionaPerId(pt.id);
            if (scelto) seleziona(scelto);
          }
        };
      });
    } catch (e) {
      d.innerHTML = '<div class="titolo">' + esc(p.titolo || p.file) + "</div><div class=vuoto>vicini non caricabili.</div>";
    }
  }

  const bModo = $("bModo");
  function aggiornaModo() {
    const m = vista.vista.modo;
    bModo.innerHTML = m === "2d" ? "🏝 isolotti" : "🌐 globale";
    bModo.setAttribute("aria-pressed", m === "3d" ? "true" : "false");
    bModo.title = m === "2d" ? "t-SNE 2D: gli isolotti di contenuto simile. Clic per la PCA 3D" : "PCA 3D: la struttura globale. Clic per gli isolotti";
    $("bGira").style.display = m === "3d" ? "" : "none";
  }
  bModo.onclick = () => { vista.toggleModo(); aggiornaModo(); };
  $("bAdatta").onclick = () => vista.adatta();
  $("bIn").onclick = () => vista.zoom(1.25);
  $("bOut").onclick = () => vista.zoom(0.8);
  $("bGira").onclick = () => vista.toggleRotazione();
  $("bPng").onclick = () => vista.salvaPNG();
  $("cerca").addEventListener("input", (e) => vista.cerca(e.target.value));
  $("nota").textContent = DATI.n + " punti";
  aggiornaModo();
})();
</script>
</body>
</html>
`;

/** Scrive `media/memoria/proiezione.html`: dati incorporati, codice incorporato, zero rete. */
export async function scriviProiezione({ silenzioso = true } = {}) {
  const dati = await proiezione();
  if (!dati.ok) return { ok: false, motivo: dati.motivo || "proiezione non disponibile" };
  const codice = await readFile(join(MEM_DIR, "proiezione-vista.mjs"), "utf8");
  const html = PAGINA(dati, codice.trim(), { generato: new Date().toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" }) });
  await scriviAtomico(PROIEZIONE_HTML, html);
  const info = await stat(PROIEZIONE_HTML);
  const esito = { ok: true, file: "media/memoria/proiezione.html", kb: Math.round(info.size / 1024), n: dati.n, generato: dati.generato };
  if (!silenzioso) console.log(`[memoria] proiezione: ${esito.file} (${esito.kb} KB, ${esito.n} punti)`);
  return esito;
}

export { ROOT, oggi };
