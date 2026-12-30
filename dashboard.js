const $ = (id) => document.getElementById(id);

/* ---- sessione scaduta / accesso sospeso ---------------------------------
 * Tutte le chiamate dell'app passano da fetch: se il cookie di sessione non è più valido (o
 * l'accesso è temporaneamente sospeso dopo troppi tentativi) la risposta è 401/429 e le
 * singole funzioni non se ne accorgerebbero: la UI resterebbe muta con i dati vecchi a
 * schermo. Qui si mostra una barra con il motivo reale e il collegamento alla pagina di
 * accesso, in un punto solo e senza toccare le decine di chiamate esistenti. */
(function () {
  const original = window.fetch.bind(window);
  let shownAt = 0;
  function bar(message, { login = "/login", label = "Accedi di nuovo", warn = false } = {}) {
    let el = document.getElementById("authBar");
    if (!el) {
      el = document.createElement("div");
      el.id = "authBar";
      document.body.appendChild(el);
    }
    el.classList.toggle("warn", !!warn);
    const text = document.createElement("span");
    text.textContent = message;
    const link = document.createElement("a");
    link.href = login;
    link.textContent = label;
    el.replaceChildren(text, link);
    el.hidden = false;
  }
  window.fetch = async (...args) => {
    const res = await original(...args);
    if (res.status !== 401 && res.status !== 429) return res;
    let path = "";
    try {
      const target = args[0];
      path = new URL(typeof target === "string" ? target : target.url, location.origin).pathname;
    } catch { /* richiesta non ispezionabile: nessuna barra */ }
    if (!path.startsWith("/api/")) return res;
    const now = Date.now();
    if (now - shownAt < 3000) return res; // una sola barra per ondata di errori
    shownAt = now;
    const data = await res.clone().json().catch(() => null);
    if (res.status === 401) {
      bar(data?.error || "sessione scaduta: esegui di nuovo l'accesso");
    } else {
      const secs = data?.retryAfter ?? (Number(res.headers.get("retry-after")) || 0);
      bar(`troppi tentativi di accesso: riprova tra ${secs}s`, { label: "Vai alla pagina di accesso", warn: true });
    }
    return res;
  };
})();
const chat = $("chatView");
/** Bolle presenti a schermo ma non ancora nella lista dei messaggi nota (messaggio appena
 *  inviato, risposta in corso): vedi refreshTailActions() e l'handler "state". */
let localMsgs = 0;

/* ============================ CHAT ============================ */
/** Messaggio assistant in corso: `wrap` è il contenitore, `assistant`/`thinking` puntano
 *  all'ULTIMO blocco di testo/pensiero, `tools` associa l'id della chiamata alla card.
 *  I blocchi sono figli di `wrap` e restano nell'ordine reale di arrivo (pensiero, testo,
 *  tool, testo, …): è questo che rende lo streaming identico alla vista ricaricata. */
let cur = { wrap: null, who: null, assistant: null, thinking: null, tools: new Map() };
/** Riporta allo stato iniziale il messaggio in corso. Un semplice `{assistant,thinking}`
 *  lascerebbe `cur.tools`/`cur.wrap` a `undefined` e farebbe fallire `endToolCard`. */
function resetCur() { cur = { wrap: null, who: null, assistant: null, thinking: null, tools: new Map() }; }
let startedAt = Date.now();
let stateRoot = null;
let attachments = [];
let lastContext = null, compacting = false;
// costo dell'ultimo turno: differenza fra il totale a inizio turno e quello a fine turno
let turnoBaseCosto = null, ultimoTurnoCosto = 0;
let subagentsAvailable = false, subagentsEnabled = false;
// Decision_M: il servizio si accende dal menu «servizi» e NON sta accesa sempre (un modello
// da 4B su CPU costa ~5,7 GB di RAM e qualche secondo a richiesta). Questo flag serve solo
// alla UI: il gate vero dei tool sta sul server (applyToolGate).
let decisionMReady = false;

/**
 * Numeri compatti e leggibili per la barra di stato.
 * `1234` → `1,2k`, `18134300` → `18,1M`, con la virgola decimale italiana (prima si
 * leggeva `18134.3k`, che costringe a contare le cifre).
 */
function fmt(n) {
  if (n == null || !Number.isFinite(Number(n))) return "–";
  const num = Number(n);
  const abs = Math.abs(num);
  const uno = (v) => v.toFixed(1).replace(".", ",").replace(/,0$/, "");
  /* Le cifre significative calano con la grandezza: `12,4k` dice qualcosa, `253k` anche,
     `286,1k` no. Serve anche a far stare le nove voci su una riga senza troncare. */
  if (abs < 1000) return String(Math.round(num));
  if (abs < 10_000) return uno(num / 1000) + "k";
  if (abs < 1_000_000) return Math.round(num / 1000) + "k";
  return uno(num / 1_000_000) + "M";
}
/** Percorso compatto per la barra: ultimo segmento, il resto diventa «…» (il percorso intero resta nel title). */
function fmtPath(p) {
  if (!p) return "–";
  const parti = String(p).split("/").filter(Boolean);
  return parti.length <= 1 ? String(p) : "…/" + parti[parti.length - 1];
}
/** Costo in dollari: i decimali seguono l'ordine di grandezza, non sono sempre quattro. */
function fmtCost(n) {
  const v = Number(n) || 0;
  const d = v === 0 ? 2 : v < 0.01 ? 4 : v < 1 ? 3 : 2;
  return "$" + v.toFixed(d).replace(".", ",");
}
function fmtDur(ms) { const s = Math.floor(ms/1000), m = Math.floor(s/60), h = Math.floor(m/60); return h > 0 ? `${h}h ${m%60}m` : m > 0 ? `${m}m ${s%60}s` : `${s}s`; }
function nearBottom() { return chat.scrollHeight - chat.scrollTop - chat.clientHeight < 90; }
function autoscroll(force) { if (force || nearBottom()) chat.scrollTop = chat.scrollHeight; }

/**
 * Autoscroll differito a un frame.
 *
 * Lo streaming emette centinaia di delta al secondo: chiamare `autoscroll` a ogni delta
 * legge `scrollHeight`/`clientHeight` (layout forzato) per ogni token e con turni ricchi di
 * tool la pagina si impunta. Si accoda una sola lettura per frame: l'esperienza resta
 * fluida e lo scorrimento non perde colpi.
 */
let scrollScheduled = false;
function scheduleAutoscroll() {
  if (scrollScheduled) return;
  scrollScheduled = true;
  const run = () => { scrollScheduled = false; autoscroll(false); };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
  else setTimeout(run, 0);
}

function renderStats(st) {
  startedAt = st.startedAt ?? startedAt;
  $("s-model").textContent = st.model.id;
  $("s-model").title = st.model.provider + " · " + (st.model.name || "");
  $("s-think").textContent = st.thinking.level;
  const c = st.context || {};
  lastContext = c;
  const pct = c.percent != null ? Math.round(c.percent) : null;
  $("s-ctx").textContent = (c.estimated ? "~" : "") + (c.tokens != null ? fmt(c.tokens) : "–") + "/" + (c.window ? fmt(c.window) : "–") + (pct != null ? " · " + pct + "%" : "");
  $("s-ctx").title = c.estimated
    ? "stima dopo la compattazione: il conteggio reale arriva con la prossima risposta"
    : "";
  const bar = $("s-ctxbar");
  bar.style.width = (pct != null ? Math.min(100, pct) : 0) + "%";
  bar.style.background = pct == null ? "var(--green)" : pct < 60 ? "var(--green)" : pct < 85 ? "var(--yellow)" : "var(--red)";
  /* Oltre l'85% il colore non basta: serve la parola, con il comando da usare. */
  const warn = $("s-ctxwarn");
  if (warn) {
    const alto = pct != null && pct >= 85;
    warn.hidden = !alto;
    warn.textContent = alto ? "alto · valuta /compact" : "";
  }
  $("s-tokens").textContent = "↑ " + fmt(st.tokens.input) + " · ↓ " + fmt(st.tokens.output);
  $("s-cache").textContent = fmt(st.tokens.cacheRead) + " · " + fmt(st.tokens.cacheWrite) +
    (st.cache && st.cache.missedCost > 0.000001 ? "  −" + fmtCost(st.cache.missedCost) : "");
  /* Lo spreco di cache è l'indicatore che dice se il prefisso si è rotto: senza il numero,
     «ho ottimizzato il contesto» resta una promessa. Il segno meno è il costo sprecato. */
  $("s-cache").title = st.cache && st.cache.missedTokens != null
    ? "letti dalla cache · scritti in cache" +
      (st.cache.missedTokens > 0
        ? " · sprecati " + fmt(st.cache.missedTokens) + " token in " + st.cache.missCount +
          " turni (" + fmtCost(st.cache.missedCost) + "): erano già nel prompt precedente e sono stati rifatturati"
        : " · nessuno spreco rilevato")
    : "";
  $("s-cost").textContent = fmtCost(st.cost);
  /* Costo dell'ultimo turno: si registra il totale all'inizio del turno e si mostra la
     differenza alla fine. Il server manda solo il cumulativo. */
  if (st.streaming) {
    if (turnoBaseCosto == null) turnoBaseCosto = Number(st.cost) || 0;
  } else if (turnoBaseCosto != null) {
    ultimoTurnoCosto = Math.max(0, (Number(st.cost) || 0) - turnoBaseCosto);
    turnoBaseCosto = null;
  }
  if ($("s-costturn")) $("s-costturn").textContent = ultimoTurnoCosto > 0 ? "ultimo turno " + fmtCost(ultimoTurnoCosto) : "";
  $("s-git").textContent = st.gitBranch || "–";
  $("s-cwd").textContent = fmtPath(st.cwd);
  $("s-cwd").title = st.cwd;
  $("s-time").textContent = fmtDur(Date.now() - startedAt);

  stateRoot = st.root || stateRoot;
  if (st.mediaRel !== undefined && st.mediaRel !== null) mediaRel = st.mediaRel;
  // selettore del modello: l'elenco vero arriva dallo stato (i modelli usabili in questo
  // momento), non da due <option> scritte a mano nel markup
  const ms = $("modelSel");
  if (ms) {
    const list = Array.isArray(st.models) ? st.models : [];
    // L'etichetta è il NOME commerciale (arriva dallo stato), il valore resta l'id: così il
    // selettore dice «Gemini 3.8 Flash» invece di `gemini-3.8-flash`, e la scelta continua a
    // funzionare con le sessioni salvate e con /model.
    const ids = list.map((m) => `${m.id}|${m.label || ""}`).join(",");
    if (list.length && ms.dataset.opts !== ids) {
      ms.dataset.opts = ids;
      ms.replaceChildren(
        ...list.map((m) => {
          const o = document.createElement("option");
          o.value = m.id;
          o.textContent = m.label || m.id;
          o.title = `${m.id} · ${m.provider}`;
          return o;
        }),
      );
    }
    if (st.model?.id && ms.value !== st.model.id) ms.value = st.model.id;
  }
  const ts = $("thinkSel");
  if (ts) {
    const opts = st.thinking.supported.join(",");
    if (ts.dataset.opts !== opts) { ts.dataset.opts = opts; ts.innerHTML = st.thinking.supported.map(l => `<option value="${l}">${l}</option>`).join(""); }
    ts.value = st.thinking.level;
  }
  renderSubagent(st);
  renderAskToggle(st);
  renderDecisionM(st);
  renderTimestral(st);
  renderGoogle(st);
  renderFeatCount();
}

function setPill(el, on, label) {
  el.classList.toggle("on", on);
  el.disabled = !el.dataset.avail || el.dataset.avail === "0";
  el.innerHTML = `<span class="led"></span>${label}`;
}

function renderSubagent(st) {
  const s = st.subagents || {};
  subagentsAvailable = !!s.available;
  subagentsEnabled = !!s.enabled;
  const b = $("subagentToggle");
  b.dataset.avail = subagentsAvailable ? "1" : "0";
  setPill(b, subagentsEnabled, subagentsEnabled ? "subagent ON" : "subagent");
  const maxInput = $("subagentMax");
  maxInput.disabled = !subagentsAvailable;
  if (document.activeElement !== maxInput && String(s.maxSpawns) !== maxInput.value) maxInput.value = s.maxSpawns ?? 3;
}

/**
 * Pulsante delle domande all'utente: acceso = il tool `ask_user` è inviato al modello.
 * Spento = il tool viene tolto dalla lista (meno contesto, e nessuna domanda che nessuno
 * risponderebbe). La scelta è ricordata dal server, quindi resta anche dopo un ricaricamento.
 */
function renderAskToggle(st) {
  const a = st?.ask || {};
  const b = $("askToggle");
  if (!b) return;
  const disponibile = a.available !== false;
  const on = disponibile && a.enabled !== false && a.toolActive !== false;
  b.dataset.avail = disponibile ? "1" : "0";
  b.disabled = !disponibile;
  setPill(b, on, on ? "domande ON" : "domande");
  b.title = disponibile
    ? on
      ? "Le domande all'utente sono attive: l'agente può chiedere e attendere la risposta. Clicca per spegnere."
      : "Domande spente: il tool non viene inviato al modello. Clicca per riaccendere."
    : "Domande disattivate all'avvio del servizio (DASH_ASK=off)";
}

/**
 * Riga «Decision_M» del menu «servizi»: acceso o spento, quanto occupa, su che porta e con che
 * modello. Il testo resta breve (il pannello è largo ~300 px) e non promette numeri che non
 * vengono dallo stato reale del servizio.
 */
function renderDecisionM(st) {
  const r = (st && st.decision_m) || {};
  const b = $("decisionMToggle");
  const info = $("decisionMInfo");
  if (!b) return;
  // disponibile = feature attiva nell'harness E installazione completa (venv + pesi)
  const avail = r.available !== false && r.installed !== false;
  // Feature disattivata all'avvio (DASH_DECISION_M=off, es. istanze senza il modello locale):
  // la riga sparisce dal menu. Un interruttore che non può fare nulla è solo rumore — e su
  // un'istanza ospite non deve nemmeno suggerire che si possa accendere un modello da 5,7 GB.
  const riga = b.closest ? b.closest(".feat-row") : null;
  if (riga) riga.hidden = r.available === false;
  const on = avail && !!r.enabled;
  const ready = !!(on && r.process && r.process.ready);
  decisionMReady = ready;
  b.dataset.avail = avail ? "1" : "0";
  setPill(b, ready, ready ? "Decision_M ON" : on ? "Decision_M…" : "Decision_M");
  if (info) {
    if (r.available === false) info.textContent = "disattivata all'avvio";
    else if (r.installed === false) info.textContent = "non installata";
    else if (!on) info.textContent = "spento · ~5,7 GB quando acceso";
    else if (!ready) info.textContent = "caricamento del modello…";
    else {
      const gb = r.process && r.process.rssMb ? ` · ${(r.process.rssMb / 1024).toFixed(1)} GB` : "";
      info.textContent = `${r.size} ${r.quant} · :${r.port}${gb}`;
    }
  }
  b.title =
    r.available === false
      ? "Decision_M è disattivata all'avvio del servizio (DASH_DECISION_M=off)"
      : r.installed === false
        ? `Decision_M non è installata: manca ${(r.missing || []).join(", ")}`
        : on
          ? "Decision_M acceso: clicca per fermarlo e liberare la RAM"
          : "Decision_M spento: clicca per accendere il decisore locale (~5,7 GB di RAM, qualche secondo a richiesta)";
}

/**
 * Riga «Timestral» del menu «servizi»: interruttore dei tool di previsione, taglia del modello e
 * stato REALE del servizio condiviso. I numeri mostrati (RAM, latenza) vengono dalle misure su
 * questa macchina, non da una stima: se il servizio è fermo si vede, e non si finge che funzioni.
 */
function renderTimestral(st) {
  const r = (st && st.timestral) || {};
  const b = $("timestralToggle");
  const info = $("timestralInfo");
  const sel = $("timestralSize");
  if (!b) return;
  const riga = b.closest ? b.closest(".feat-row") : null;
  if (riga) riga.hidden = r.available === false;
  if (r.available === false) return;
  // Tre casi distinti, e la UI deve distinguerli:
  //  - libero: l'utente accende e spegne quando vuole
  //  - bloccato (DASH_TIMESTRAL_LOCK=on): decide l'amministratore, l'interruttore è di sola lettura
  //  - assente (DASH_TIMESTRAL=off): la riga non c'è proprio (gestito sopra)
  const bloccato = !!r.locked;
  b.dataset.avail = bloccato ? "0" : "1";
  setPill(b, !!r.enabled, bloccato ? "Timestral 🔒" : "Timestral");
  if (sel && sel.options.length === 0) {
    // le taglie arrivano dallo stato (con la RAM misurata), non da un elenco scritto due volte
    for (const [id, m] of Object.entries(r.taglie || {})) {
      const o = document.createElement("option");
      o.value = id;
      o.textContent = id;
      o.title = `${m.rss_picco_mb} MB di picco · caricamento ${m.load_s} s · ${m.nota || ""}`;
      sel.appendChild(o);
    }
  }
  if (sel && r.size) sel.value = r.size;
  if (sel) sel.disabled = bloccato;
  if (info) {
    const stato = !r.enabled
      ? "spento: l'agente non prevede"
      : r.caricato
        ? `${r.taglia || r.size} · in memoria (${Math.round(r.ram_processo_mb || 0)} MB)`
        : `${r.taglia || r.size} · si carica alla prima previsione`;
    info.textContent = bloccato ? `${stato} · deciso da chi gestisce il server` : stato;
  }
  b.title = bloccato
    ? `Timestral: questa istanza non cambia da sé l'uso delle previsioni (DASH_TIMESTRAL_LOCK=on) — ora è ${r.enabled ? "acceso" : "spento"}, taglia ${r.taglia || r.size} decisa dall'amministratore.`
    : r.enabled
      ? "Timestral acceso: l'agente può prevedere serie temporali. Clicca per togliere i tool (il servizio resta disponibile per la vista)."
      : "Timestral spento: i tool di previsione non vengono inviati all'agente.";
}

/** Interruttore dei tool di Timestral: non spegne il servizio (è condiviso da tutte le istanze). */
async function toggleTimestral() {
  const r = (lastState || {}).timestral || {};
  const on = !r.enabled;
  const info = $("timestralInfo");
  if (info) info.textContent = on ? "accendo…" : "spengo…";
  const j = await postJSON("/api/timestral", { enabled: on });
  lastState = Object.assign({}, lastState, { timestral: Object.assign({}, r, { enabled: !!j.enabled, toolActive: !!j.toolActive }) });
  renderTimestral(lastState);
}

/** Cambio taglia: il servizio scarica il modello attuale e carica quello scelto. */
async function cambiaTagliaTimestral(size) {
  const r0 = (lastState || {}).timestral || {};
  if (r0.locked) return; // la taglia occupa RAM della macchina: con il lock non si tocca
  const info = $("timestralInfo");
  if (info) info.textContent = `carico ${size}…`;
  const j = await postJSON("/api/timestral", { size });
  if (j.error && info) info.textContent = "taglia non cambiata";
  void fetch("/api/timestral").then((x) => x.json()).then((s) => renderTimestral({ timestral: Object.assign({}, s, { size: s.size }) })).catch(() => {});
}

/**
 * Google: una chiave, due capacità. La UI deve dire SUBITO perché un interruttore è spento:
 * «manca la chiave» e «l'utente l'ha spento» sono due cose diverse, e la prima si risolve da
 * «🔑 chiavi» in un clic. Per questo la riga resta visibile anche senza chiave.
 */
function renderGoogle(st) {
  const g = (st && st.google) || {};
  const chiave = !!g.chiave;
  const bd = $("googleDecisioneToggle");
  const bi = $("immaginiToggle");
  const inD = $("googleInfo");
  const inI = $("immaginiInfo");
  if (bd) {
    bd.dataset.avail = chiave ? "1" : "0";
    setPill(bd, !!(chiave && g.decisione && g.decisione.attivo), "classificatore");
    bd.title =
      "Classificatore Google (Gemini Decision 1): probabilità calibrate per domande sì/no, scelta e punteggio. " +
      "Nessun processo da accendere, ~0,3 s per risposta, zero token di output; si pagano solo i token dell'input.";
  }
  if (inD) {
    inD.textContent = !chiave
      ? "manca la chiave Google → inseriscila in 🔑 chiavi"
      : g.decisione && g.decisione.attivo
        ? "Gemini Decision 1 acceso · 0 token di uscita"
        : "spento: l'agente non ha il tool gemini_decision";
  }
  if (bi) {
    bi.dataset.avail = chiave ? "1" : "0";
    setPill(bi, !!(chiave && g.immagini && g.immagini.attivo), "immagini");
  }
  if (inI) {
    const im = (g.immagini || {});
    const cat = Array.isArray(im.catalogo) ? im.catalogo : [];
    const def = cat.find((m) => m.id === (im.modello || im.default));
    inI.textContent = !chiave
      ? "manca la chiave Google → inseriscila in 🔑 chiavi"
      : im.attivo
        ? `default: ${def ? def.nome : im.modello}${def && def.costo_usd != null ? ` · ~$${def.costo_usd.toFixed(3)}/immagine` : ""}`
        : "spento: l'agente non ha il tool genera_immagine";
  }
}

async function toggleGoogleDecisione() {
  const g = (lastState || {}).google || {};
  await postJSON("/api/providers", { decisione: !(g.decisione && g.decisione.attivo) });
}
async function toggleImmagini() {
  const g = (lastState || {}).google || {};
  await postJSON("/api/immagini", { attivo: !(g.immagini && g.immagini.attivo) });
}

async function toggleAsk() {
  const a = (lastState || {}).ask || {};
  const on = !(a.available !== false && a.enabled !== false);
  await postJSON("/api/ask", { enabled: on });
}

/**
 * Interruttore di Decision_M: acceso = il processo parte, il modello carica e i tool
 * entrano nella lista inviata all'agente; spento = processo terminato e RAM liberata.
 * L'avvio dura decine di secondi, quindi la UI si mette subito in «caricamento…» e lascia
 * che sia il ciclo di stato del server (ogni 5 s) a dire quando è pronto.
 */
async function toggleDecisionM() {
  const r = (lastState || {}).decision_m || {};
  const on = !r.enabled;
  const btn = $("decisionMToggle");
  const info = $("decisionMInfo");
  if (btn) btn.classList.add("on");
  if (info) info.textContent = on ? "avvio e caricamento del modello…" : "arresto…";
  try {
    await postJSON("/api/decision_m", { enabled: on });
  } finally {
    // lo stato definitivo arriva dal server (evento state o ciclo di aggiornamento)
    void fetch("/api/decision_m")
      .then((r2) => (r2.ok ? r2.json() : null))
      .then((s) => {
        if (s) renderDecisionM({ decision_m: s });
      })
      .catch(() => {});
  }
}

async function postJSON(url, payload) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok && j.error) alert(j.error);
  return j;
}

async function toggleSubagents() {
  if (!subagentsAvailable) return;
  const next = !subagentsEnabled;
  if (next && !confirm("Attivare i subagent?\n\n⚠️ Ogni subagent è una sessione separata e AUMENTA il consumo di token/costo.\n\nAttivare?")) return;
  await postJSON("/api/subagents", { enabled: next });
}
async function setSubagentMax(value) {
  let n = parseInt(value, 10);
  if (!Number.isFinite(n)) n = 3;
  n = Math.max(1, Math.min(64, n));
  $("subagentMax").value = n;
  await postJSON("/api/subagents", { maxSpawns: n });
}
/* ==================== rappresentazioni visive (SVG) in chat ====================
 *
 * Il modello può rispondere con un blocco Markdown il cui linguaggio è `svg`:
 *
 *     ```svg
 *     <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">…</svg>
 *     ```
 *
 * Al posto del codice si mostra il DISEGNO, nel punto esatto del messaggio. L'SVG è contenuto
 * non attendibile e viene trattato come tale:
 *  1) sanitizzazione con lo STESSO modulo del server (`/media/svg-sanitize.mjs`), che
 *     ricostruisce un documento nuovo da una whitelist rigida (niente script, eventi,
 *     foreignObject, DTD, CSS, riferimenti di rete);
 *  2) controllo di benformatezza con DOMParser (difesa in profondità);
 *  3) resa in un elemento <img> con Blob URL: un SVG caricato come immagine non esegue
 *     script e non scarica risorse esterne. Mai innerHTML, mai SVG nel DOM.
 * Se il documento è incompleto, invalido o rifiutato si mostra il codice COME TESTO con una
 * breve indicazione: la chat non si interrompe.
 *
 * Durante lo streaming un blocco viene reso solo quando è COMPLETO (fence di chiusura
 * arrivata); fino a quel momento resta testo.
 */

/** Linguaggio del blocco Markdown che contiene un disegno. */
const SVG_FENCE_LANG = "svg";
/** Linguaggi del blocco che contiene il PERCORSO di un'immagine da mostrare in chat.
 *  Solo file locali: un URL remoto non viene caricato (niente richieste verso terzi dal browser di
 *  chi legge, niente immagini che spariscono o cambiano sotto), e il formato viene verificato dai
 *  magic number prima di servire i byte. */
const IMG_FENCE_LANGS = new Set(["img", "image", "foto"]);
/** Linguaggi del blocco che contiene il PERCORSO di un video da mostrare in chat.
 *  Solo file locali, come immagini e PDF: i byte arrivano da /api/video, che serve anche le
 *  richieste parziali (Range) — senza quelle la barra del tempo non funziona. */
const VIDEO_FENCE_LANGS = new Set(["video", "mp4", "filmato"]);
/** Linguaggi del blocco che contiene il PERCORSO di un documento PDF da mostrare in chat.
 *  Come per le immagini: solo file locali, formato verificato dai magic number dal server, e
 *  le pagine arrivano da /api/pdf (mai un visualizzatore di terze parti). */
const PDF_FENCE_LANGS = new Set(["pdf", "documento"]);

/** Tipo del blocco dal linguaggio della fence: un solo posto decide chi disegna cosa. */
function tipoBlocco(lang) {
  if (lang === SVG_FENCE_LANG) return "svg";
  if (VIDEO_FENCE_LANGS.has(lang)) return "video";
  if (PDF_FENCE_LANGS.has(lang)) return "pdf";
  if (IMG_FENCE_LANGS.has(lang)) return "img";
  return null;
}

/** Card del blocco (il tipo lo assegna la scansione). */
function makeBlockCard(tipo, code, err) {
  if (tipo === "svg") return makeSvgCard(code, err);
  if (tipo === "video") return makeVideoCard(code, err);
  if (tipo === "pdf") return makePdfCard(code, err);
  return makeImgCard(code, err);
}
/** Elementi che l'anteprima accetta (secondo controllo, oltre al sanitizzatore). */
const SVG_PREVIEW_TAGS = new Set([
  "svg", "g", "defs", "title", "desc", "path", "rect", "circle", "ellipse", "line",
  "polyline", "polygon", "text", "tspan", "linearGradient", "radialGradient", "stop", "clipPath",
]);

/** Testo visibile di una bolla: i segmenti di testo più il codice dei disegni.
 *  Serve a chi legge il messaggio in corso (notifica di fine risposta, stop): il codice SVG
 *  è ancora parte del messaggio, anche se a schermo è sostituito dall'anteprima. */
function bubbleText(bubble) {
  if (!bubble) return "";
  return [...bubble.querySelectorAll(".mdtext, .mdsvgsrc")].map((el) => el.textContent).join("");
}

/** Coda di testo di una bolla: lo span in cui arrivano i delta e da cui si estraggono i blocchi. */
const bubbleTails = new WeakMap();

function newTextSpan(bubble, text = "") {
  const span = document.createElement("span");
  span.className = "mdtext";
  span.textContent = text;
  bubble.appendChild(span);
  return span;
}

function makeTextTail(bubble, text = "") {
  const el = newTextSpan(bubble, text);
  const tail = { el, text, searched: 0, pending: null };
  bubbleTails.set(bubble, tail);
  return tail;
}

/** Prossima fence di apertura (``` o più) a partire da `from`.
 *  L'apertura tollera fino a 3 spazi di indentazione (fence dentro un elenco: è Markdown
 *  valido, e la chiusura li accettava già: l'asimmetria faceva restare il disegno come codice)
 *  e la coda di riga `\r` di un testo con fine riga CRLF. */
function findOpenFence(text, from) {
  const re = /(^|\n)([ \t]{0,3})(`{3,})([^\n]*?)[ \t]*(\n|$)/g;
  re.lastIndex = Math.max(0, from);
  const m = re.exec(text);
  if (!m) return null;
  return {
    start: m.index + m[1].length + m[2].length,
    lang: m[4].trim().toLowerCase(),
    bodyStart: m.index + m[0].length,
  };
}

/** Fence di chiusura (riga di soli backtick, almeno tre) a partire da `from`.
 *  Il `\r?` prima del fine riga è necessario: senza, una chiusura arrivata con CRLF non veniva
 *  riconosciuta e la scansione proseguiva fino alla PROSSIMA riga di soli backtick, inghiottendo
 *  dentro il blocco i paragrafi (e i disegni) che seguivano. */
function findCloseFence(text, from) {
  const re = /(^|\n)[ \t]{0,3}(`{3,})[ \t]*\r?(?=\n|$)/g;
  re.lastIndex = Math.max(0, from);
  const m = re.exec(text);
  if (!m) return null;
  return { index: m.index + m[1].length, end: m.index + m[0].length };
}

/**
 * Fin dove si può avanzare il cursore di scansione dopo una ricerca a vuoto.
 *
 * Una fence può arrivare A PEZZI nei delta dello streaming (`…\n``` e poi `` `svg\n ``): se dopo
 * una ricerca a vuoto si saltasse a `text.length`, i backtick già letti resterebbero INDIETRO
 * rispetto al cursore e la fence non verrebbe più trovata — il blocco `svg` restava codice fino
 * al reload della pagina (difetto segnalato: «l'SVG non appare, vedo solo il codice scritto»).
 * Quindi si riparte dall'inizio dell'ultima riga, dove una fence ancora incompleta può stare.
 * Il taglio a 4096 caratteri evita di ri-scansionare a ogni delta una riga molto lunga (un
 * blocco di codice su una riga, un `<path d="…">`): oltre quella soglia non può esserci né
 * un'apertura (`` ```linguaggio ``) né una chiusura (soli backtick) valida.
 */
function svgScanFloor(text) {
  const inizioRiga = text.lastIndexOf("\n") + 1;
  return Math.max(0, Math.min(inizioRiga, text.length - 4096));
}

/**
 * Estrae dalla coda i blocchi `svg` COMPLETI e li sostituisce con le anteprime.
 * Il testo che precede ogni blocco resta in uno span; dopo il blocco si apre uno span nuovo.
 * Con `final = true` (fine stream o messaggio salvato) un blocco mai chiuso diventa codice +
 * indicazione dell'errore, invece di restare testo per sempre.
 */
function flushSvgBlocks(bubble, tail, final = false) {
  for (let guard = 0; guard < 64; guard++) {
    if (tail.pending) {
      // la prima ricerca parte dall'inizio del blocco; i tentativi successivi (streaming)
      // riprendono dagli ultimi caratteri già visti, senza ri-scansionare tutto il blocco
      const from = tail.pending.scannedTo ?? tail.pending.bodyStart;
      const close = findCloseFence(tail.text, from);
      if (!close) {
        tail.pending.scannedTo = Math.max(tail.pending.bodyStart, svgScanFloor(tail.text));
        if (!final) return;
        const corpo = tail.text.slice(tail.pending.bodyStart);
        const perche = tail.pending.tipo === "img"
          ? "blocco immagine non chiuso (manca la fence ``` di chiusura)"
          : tail.pending.tipo === "video"
            ? "blocco video non chiuso (manca la fence ``` di chiusura)"
            : tail.pending.tipo === "pdf"
              ? "blocco documento non chiuso (manca la fence ``` di chiusura)"
              : "blocco SVG non chiuso (manca la fence ``` di chiusura)";
        bubble.appendChild(makeBlockCard(tail.pending.tipo, corpo, perche));
        tail.el.textContent = tail.text.slice(0, tail.pending.fenceStart);
        tail.text = "";
        tail.pending = null;
        tail.searched = 0;
        tail.el = newTextSpan(bubble, "");
        bubbleTails.set(bubble, tail);
        return;
      }
      const code = tail.text.slice(tail.pending.bodyStart, close.index);
      const before = tail.text.slice(0, tail.pending.fenceStart);
      const rest = tail.text.slice(close.end);
      tail.el.textContent = before;
      bubble.appendChild(makeBlockCard(tail.pending.tipo, code, null));
      tail.el = newTextSpan(bubble, rest);
      tail.text = rest;
      tail.pending = null;
      tail.searched = 0;
      bubbleTails.set(bubble, tail);
      continue;
    }
    const open = findOpenFence(tail.text, tail.searched);
    if (!open) {
      tail.searched = svgScanFloor(tail.text);
      tail.el.textContent = tail.text;
      return;
    }
    if (!tipoBlocco(open.lang)) {
      // blocco di codice di altro linguaggio: si salta l'intero blocco, così un ```svg
      // citato dentro un blocco js non viene scambiato per un disegno
      const close = findCloseFence(tail.text, open.bodyStart);
      tail.searched = close ? close.end : svgScanFloor(tail.text);
      tail.el.textContent = tail.text;
      continue;
    }
    tail.pending = {
      fenceStart: open.start,
      bodyStart: open.bodyStart,
      tipo: tipoBlocco(open.lang),
    };
    tail.el.textContent = tail.text; // in attesa: il blocco resta visibile come testo
  }
}

/** Aggiunge un delta di testo alla bolla (streaming). */
function appendBubbleText(bubble, delta) {
  let tail = bubbleTails.get(bubble);
  if (!tail || !tail.el.isConnected) tail = makeTextTail(bubble, "");
  tail.text += delta;
  tail.el.textContent = tail.text;
  // percorso rapido: senza backtick non c'è nessun blocco da estrarre
  if (tail.text.includes("```") || tail.pending) flushSvgBlocks(bubble, tail, false);
}

/* ---------- markdown dei messaggi: tabelle e testo leggibile ----------
   Fino a ieri il testo dell'assistente arrivava nella bolla come TESTO PURO (`textContent` +
   `white-space: pre-wrap`): una tabella markdown si vedeva come righe di pipe, e la sua
   leggibilità dipendeva dalla larghezza della finestra. Qui c'è un convertitore VOLUTAMENTE
   piccolo (niente dipendenze) che copre quello che serve leggere in chat: tabelle, titoli, liste,
   citazioni, codice in linea, grassetto/corsivo, righe orizzontali, link.
   Sicurezza: tutto il testo viene escapato PRIMA di qualunque markup; i soli tag che compaiono
   sono quelli costruiti qui (p, h1-h4, ul, ol, li, table, blockquote, pre, code, strong, em, a, hr).
   I blocchi ``` non li vede quasi mai: le fence speciali (svg/img/pdf/video) sono già diventate
   card prima di questa funzione.
*/
const MD_ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const mdEsc = (s) => String(s).replace(/[&<>"']/g, (c) => MD_ESC[c]);

/** Il testo «merita» il convertitore? Se non c'è nessun costrutto, si lascia com'è: meno rischio. */
function sembraMarkdown(text) {
  const t = String(text || "");
  if (/\|\s*:?-{2,}/.test(t)) return true;                 // riga separatrice di tabella
  if (/^\s*\|.*\|\s*$/m.test(t) && /\|/.test(t)) return true;
  if (/```/.test(t)) return true;
  if (/^\s{0,3}#{1,6}\s+\S/m.test(t)) return true;
  if (/^\s{0,3}([-*+]|\d+\.)\s+\S/m.test(t)) return true;
  if (/^\s{0,3}>\s?\S/m.test(t)) return true;
  if (/\*\*[^*\n]+\*\*|`[^`\n]+`|~~[^~\n]+~~/.test(t)) return true;
  if (/\[[^\]\n]+\]\((https?:\/\/|mailto:|\/)/.test(t)) return true;
  return false;
}

/** Inline: codice, grassetto, corsivo, barrato, link. Il testo è già escapato. */
function mdInline(testo) {
  let s = mdEsc(testo);
  s = s.replace(/`([^`]+)`/g, (_, c) => `<code>${c}</code>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, "$1<em>$2</em>");
  s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  s = s.replace(/\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:|\/)[^)\s]+)\)/g,
    (_, txt, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${txt}</a>`);
  return s;
}

/** Una riga di tabella → celle. Le pipe dentro `codice` non separano (era il caso dei comandi). */
function mdCelle(riga) {
  const r = String(riga).trim().replace(/^\|/, "").replace(/\|$/, "");
  const celle = [];
  let cur = "", inCode = false;
  for (let i = 0; i < r.length; i += 1) {
    const ch = r[i];
    if (ch === "`") inCode = !inCode;
    if (ch === "|" && !inCode) { celle.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  celle.push(cur.trim());
  return celle;
}

/** Allineamento dichiarato dalla riga separatrice (`:---`, `---:`, `:---:`). */
function mdAllinea(sep) {
  return sep.map((c) => {
    const s = c.trim();
    if (/^:-+:$/.test(s)) return "center";
    if (/^-+:$/.test(s)) return "right";
    return "left";
  });
}

/**
 * Markdown → HTML. Restituisce SOLO HTML costruito qui, con il testo escapato.
 * Le tabelle diventano `<div class="md-table-wrap">` (scorre da sola, non allarga la bolla) e ogni
 * cella porta `data-label` con l'intestazione: sotto i 620px la tabella diventa un elenco di
 * schede «campo: valore», che è l'unico modo leggibile su un telefono.
 */
function mdRender(text) {
  const righe = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let i = 0;
  const paragrafo = [];
  const chiudiParagrafo = () => {
    if (!paragrafo.length) return;
    out.push(`<p>${paragrafo.join("<br>")}</p>`);
    paragrafo.length = 0;
  };

  while (i < righe.length) {
    const riga = righe[i];

    // blocco di codice residuo (le fence speciali sono già state trasformate in card)
    if (/^\s*```/.test(riga)) {
      chiudiParagrafo();
      const corpo = [];
      i += 1;
      while (i < righe.length && !/^\s*```/.test(righe[i])) { corpo.push(righe[i]); i += 1; }
      i += 1; // fence di chiusura
      out.push(`<pre class="md-pre"><code>${mdEsc(corpo.join("\n"))}</code></pre>`);
      continue;
    }

    // tabella: intestazione + riga separatrice
    // la riga separatrice deve contenere almeno una pipe: senza, `---` è una riga orizzontale
    if (/\|/.test(riga) && i + 1 < righe.length && /\|/.test(righe[i + 1]) &&
        /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(righe[i + 1])) {
      chiudiParagrafo();
      const intest = mdCelle(riga);
      const allinea = mdAllinea(mdCelle(righe[i + 1]));
      i += 2;
      const corpo = [];
      while (i < righe.length && /\|/.test(righe[i]) && righe[i].trim() !== "") { corpo.push(mdCelle(righe[i])); i += 1; }
      const th = intest.map((c, k) => `<th${allinea[k] && allinea[k] !== "left" ? ` style="text-align:${allinea[k]}"` : ""}>${mdInline(c)}</th>`).join("");
      const tr = corpo.map((celle) => {
        const tds = intest.map((_, k) => {
          const c = celle[k] === undefined ? "" : celle[k];
          const all = allinea[k] && allinea[k] !== "left" ? ` style="text-align:${allinea[k]}"` : "";
          return `<td${all} data-label="${mdEsc(intest[k])}">${mdInline(c)}</td>`;
        }).join("");
        return `<tr>${tds}</tr>`;
      }).join("");
      out.push(`<div class="md-table-wrap"><table class="md-table"><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table></div>`);
      continue;
    }

    // titoli
    const h = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(riga);
    if (h) {
      chiudiParagrafo();
      const liv = Math.min(4, h[1].length);
      out.push(`<h${liv} class="md-h">${mdInline(h[2].trim())}</h${liv}>`);
      i += 1;
      continue;
    }

    // riga orizzontale
    if (/^\s{0,3}(-{3,}|\*{3,}|_{3,})\s*$/.test(riga) && !paragrafo.length) {
      out.push("<hr class=\"md-hr\">");
      i += 1;
      continue;
    }

    // citazione
    if (/^\s{0,3}>\s?/.test(riga)) {
      chiudiParagrafo();
      const corpo = [];
      while (i < righe.length && /^\s{0,3}>\s?/.test(righe[i])) { corpo.push(righe[i].replace(/^\s{0,3}>\s?/, "")); i += 1; }
      out.push(`<blockquote class="md-quote">${mdInline(corpo.join(" "))}</blockquote>`);
      continue;
    }

    // liste (non ordinate e ordinate)
    if (/^\s{0,3}([-*+]|\d+\.)\s+\S/.test(riga)) {
      chiudiParagrafo();
      const ordinata = /^\s{0,3}\d+\./.test(riga);
      const voci = [];
      while (i < righe.length && /^\s{0,3}([-*+]|\d+\.)\s+\S/.test(righe[i])) {
        voci.push(righe[i].replace(/^\s{0,3}([-*+]|\d+\.)\s+/, ""));
        i += 1;
      }
      const tag = ordinata ? "ol" : "ul";
      out.push(`<${tag} class="md-list">${voci.map((v) => `<li>${mdInline(v)}</li>`).join("")}</${tag}>`);
      continue;
    }

    // riga vuota = fine paragrafo
    if (!riga.trim()) { chiudiParagrafo(); i += 1; continue; }

    paragrafo.push(mdInline(riga.trim()));
    i += 1;
  }
  chiudiParagrafo();
  return out.join("");
}

/** Sostituisce il testo di un elemento con la sua resa markdown (solo se c'è qualcosa da rendere). */
function mdApplica(el, text) {
  if (!el || !sembraMarkdown(text)) return false;
  el.innerHTML = mdRender(text);
  el.classList.add("mdhtml");
  return true;
}

/** Rendering completo del testo di una bolla (messaggi salvati e ricaricati). */
function renderRichText(bubble, text) {
  bubble.textContent = "";
  const tail = makeTextTail(bubble, "");
  tail.text = text || "";
  tail.el.textContent = tail.text;
  if (tail.text.includes("```")) flushSvgBlocks(bubble, tail, true);
  // dopo l'estrazione delle card, ciò che resta è testo: se contiene markdown (tabelle, elenchi,
  // grassetti) si rende. Senza questo, una tabella arrivava a schermo come righe di `|`.
  for (const el of bubble.querySelectorAll(".mdtext")) mdApplica(el, el.textContent);
}

/**
 * Chiusura del turno: niente resta appeso allo streaming.
 * - un blocco aperto (fence di chiusura mai arrivata) diventa codice + motivo dell'errore;
 * - una coda in cui il cursore di scansione si era fermato oltre una fence parziale viene
 *   ri-scansionata DALL'INIZIO: il testo è ancora integrale nella coda, quindi il blocco
 *   completo viene finalmente reso come anteprima (senza aspettare il reload della pagina).
 */
function finalizeSvgStreaming() {
  if (!cur.wrap) return;
  for (const bubble of cur.wrap.querySelectorAll(".bubble")) {
    const tail = bubbleTails.get(bubble);
    if (!tail) continue;
    if (tail.pending) { flushSvgBlocks(bubble, tail, true); continue; }
    if (tail.searched > 0 && tail.text.includes("```")) {
      tail.searched = 0;
      flushSvgBlocks(bubble, tail, true);
    }
  }
  // A turno concluso il markdown si può rendere: durante lo streaming il testo resta testo
  // (i delta arrivano a pezzi e un convertitore a ogni carattere rifarebbe il lavoro da capo).
  for (const bubble of cur.wrap.querySelectorAll(".bubble")) {
    for (const el of bubble.querySelectorAll(".mdtext")) mdApplica(el, el.textContent);
  }
}

/* ---- Blob URL: creati per l'anteprima e revocati appena non servono più ---- */
const svgBlobUrls = new Map(); // url → elemento che lo mostra

function registerBlobUrl(url, el) {
  svgBlobUrls.set(url, el);
  return url;
}
function revokeBlobUrl(url) {
  if (!url) return;
  const el = svgBlobUrls.get(url);
  svgBlobUrls.delete(url);
  if (zoomState && zoomState.url === url) closeSvgZoom();
  try { URL.revokeObjectURL(url); } catch { /* già revocato */ }
  void el;
}
/** Revoca i Blob URL i cui elementi non sono più nel documento. */
function revokeDetachedBlobs() {
  for (const [url, el] of [...svgBlobUrls]) if (!el.isConnected) revokeBlobUrl(url);
}
/** Revoca i Blob URL delle anteprime contenute in un sottoalbero rimosso dal DOM. */
function revokeBlobsIn(root) {
  if (!root) return;
  for (const [url, el] of [...svgBlobUrls]) if (root === el || (root.contains && root.contains(el))) revokeBlobUrl(url);
}
function revokeAllBlobs() {
  for (const url of [...svgBlobUrls.keys()]) revokeBlobUrl(url);
}

/* ---- caricamento pigro del sanitizzatore (stesso modulo del server) ----
 * Il modulo arriva dalla stessa origine e passa dall'autenticazione: se la sessione è scaduta,
 * se la rete è giù o se il server non ha ancora la rotta, l'import fallisce. Prima quel
 * fallimento restava in `svgSanitizerPromise` per tutta la vita della pagina: OGNI disegno
 * successivo mostrava «sanitizzatore non disponibile» anche dopo il rientro, e l'unico modo
 * per rivedere un diagramma era ricaricare la pagina. Ora il fallimento vale per il singolo
 * tentativo: si azzera la promessa e il disegno dopo riprova. */
let svgSanitizerPromise = null;
function loadSvgSanitizer() {
  if (svgSanitizerPromise) return svgSanitizerPromise;
  const tentativo = import("/svg-sanitize.mjs")
    .then((m) => (m && typeof m.sanitizeSvg === "function" ? m : null))
    .catch(() => null);
  svgSanitizerPromise = tentativo;
  tentativo.then((mod) => {
    if (!mod && svgSanitizerPromise === tentativo) svgSanitizerPromise = null;
  });
  return tentativo;
}
/* Tornata la connessione, il prossimo disegno non deve pagare l'errore di prima. */
window.addEventListener("online", () => {
  svgSanitizerPromise = null;
});

/** Secondo controllo, nel browser: il documento è ben formato e usa solo elementi noti. */
function domCheckSvg(svg) {
  if (typeof DOMParser !== "function") return null;
  let doc;
  try {
    doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  } catch {
    return "documento SVG non analizzabile";
  }
  if (doc.getElementsByTagName("parsererror").length) return "documento SVG non ben formato";
  const root = doc.documentElement;
  if (!root || root.nodeName !== "svg") return "manca l'elemento radice <svg>";
  for (const el of doc.getElementsByTagName("*")) {
    if (!SVG_PREVIEW_TAGS.has(el.nodeName)) return `elemento <${el.nodeName}> non consentito`;
  }
  return null;
}

/**
 * Card di un'immagine: il blocco ```img contiene un PERCORSO (relativo alla root della dashboard)
 * e, dalle righe successive, una didascalia.
 *
 *     ```img
 *     media/foto.jpg
 *     La facciata del palazzo, ripresa da sud
 *     ```
 *
 * Perché serve: senza questo, per vedere una foto l'utente deve aprire la card del file e cliccare
 * «apri»; con questo l'immagine è *nella risposta*, nel punto in cui l'agente ne parla. La sicurezza
 * sta nel server: il formato è verificato dai magic number (un .png che è in realtà HTML viene
 * rifiutato con un motivo), l'SVG è rimandato al blocco dedicato che passa dal sanitizzatore, e i
 * byte arrivano dalla stessa origine con l'autenticazione già presente.
 */
function makeImgCard(code, forcedError) {
  const righe = String(code || "")
    .split("\n")
    .map((r) => r.trim())
    .filter(Boolean);
  let percorso = (righe.shift() || "").replace(/^[`'"](.*)[`'"]$/s, "$1").trim();
  const didascalia = righe.join(" ").trim();
  const fig = document.createElement("figure");
  fig.className = "imgfig";

  const head = document.createElement("div");
  head.className = "imghead";
  const lbl = document.createElement("span");
  lbl.className = "imglbl";
  lbl.textContent = "immagine";
  const nome = document.createElement("span");
  nome.className = "imgnome";
  nome.textContent = percorso.split("/").pop() || "(percorso mancante)";
  nome.title = percorso;
  const meta = document.createElement("span");
  meta.className = "imgmeta";
  const acts = document.createElement("div");
  acts.className = "imgacts";
  head.append(lbl, nome, meta, acts);

  const box = document.createElement("div");
  box.className = "imgbox";
  const wait = document.createElement("span");
  wait.className = "imgwait";
  wait.textContent = "carico l'anteprima…";
  box.appendChild(wait);
  const img = document.createElement("img");
  // `loading="lazy"` va bene, MA l'immagine non deve essere `hidden`: Chrome non carica
  // un'immagine invisibile, e con `hidden` + `lazy` si creava un vicolo cieco (diventava
  // visibile solo al caricamento, che non partiva mai: l'anteprima restava «carico…» per
  // sempre). Resta quindi nel flusso, con il testo di attesa sopra finché non è pronta.
  img.loading = "lazy";
  img.decoding = "async";
  img.alt = didascalia || nome.textContent;
  box.appendChild(img);

  const cap = document.createElement("div");
  cap.className = "imgcap";
  cap.textContent = didascalia;
  cap.hidden = !didascalia;
  const err = document.createElement("div");
  err.className = "imgerr";
  if (didascalia) box.setAttribute("aria-label", didascalia);

  fig.append(head, box, cap, err);

  const mkBtn = (testo, titolo, fn, disabled) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = testo;
    b.title = titolo;
    b.disabled = !!disabled;
    b.onclick = fn;
    acts.appendChild(b);
    return b;
  };
  const btnZoom = mkBtn("⤢ ingrandisci", "Apri l'immagine a schermo intero", () => openViewer(percorso), true);
  const btnDl = mkBtn("⬇ scarica", "Scarica il file originale", () => {
    if (percorso) window.location = downloadUrl(percorso);
  }, true);
  const btnCopia = mkBtn("⧉ copia percorso", "Copia il percorso negli appunti", async () => {
    const okk = await copyText(percorso);
    btnCopia.textContent = okk ? "✓ percorso copiato" : "✗ non copiato";
    setTimeout(() => (btnCopia.textContent = "⧉ copia percorso"), 1500);
  });
  void btnZoom;
  void btnDl;

  const fallisci = (messaggio) => {
    fig.classList.add("err");
    err.textContent = messaggio;
    wait.remove();
    btnZoom.disabled = true;
    btnDl.disabled = true;
  };

  if (forcedError) fallisci(forcedError);
  else if (!percorso) fallisci("il blocco ```img non contiene un percorso di file");
  else
    (async () => {
      try {
        const r = await fetch(`/api/image?meta=1&path=${encodeURIComponent(percorso)}`);
        const j = await r.json().catch(() => ({}));
        if (!fig.isConnected) return;
        if (!r.ok || !j.ok) {
          fallisci(j.error || `non riesco a mostrare «${percorso}»`);
          return;
        }
        percorso = j.path || percorso;
        meta.textContent = `${j.mime.replace("image/", "")} · ${fmtSize(j.size)}`;
        btnZoom.disabled = false;
        btnDl.disabled = false;
        img.onload = () => {
          wait.remove();
          meta.textContent = `${img.naturalWidth}×${img.naturalHeight} px · ${j.mime.replace("image/", "")} · ${fmtSize(j.size)}`;
        };
        img.onerror = () => fallisci(`il file «${percorso}» non è visualizzabile in chat`);
        // il clic sull'immagine apre il lettore a schermo intero (galleria inclusa)
        img.onclick = () => openViewer(percorso);
        img.src = `/api/image?path=${encodeURIComponent(percorso)}`;
        if (j.tooBig) {
          // troppo grande per l'anteprima: i byte non li serviamo, ma il file resta apribile
          fallisci(
            `immagine di ${fmtSize(j.size)}, oltre il limite per l'anteprima (${fmtSize(j.maxBytes)}): aprila dai file o scaricala`,
          );
          btnDl.disabled = false;
          img.onclick = null;
        }
      } catch (e2) {
        if (fig.isConnected) fallisci(`errore di rete: ${e2?.message || e2}`);
      }
    })();

  return fig;
}

/**
 * Card di un video: il blocco ```video contiene un PERCORSO e, dalle righe successive, una
 * didascalia.
 *
 *     ```video
 *     media/render.mp4
 *     Il video di presentazione, 12 secondi
 *     ```
 *
 * I byte arrivano da /api/video, che serve anche le richieste parziali: la barra del tempo
 * funziona quindi anche su un file grande, senza scaricarlo tutto.
 *
 * Il video NON parte da solo: una chat che si mette a suonare da sola è un difetto, non una
 * funzione. Se il formato non è riproducibile nel browser (mkv, o un .mov ProRes) la card lo
 * dice e lascia il download, invece di lasciare un riquadro nero che sembra un guasto.
 */
function makeVideoCard(code, forcedError) {
  const righe = String(code || "")
    .split("\n")
    .map((r) => r.trim())
    .filter(Boolean);
  let percorso = (righe.shift() || "").replace(/^[`'"](.*)[`'"]$/s, "$1").trim();
  const didascalia = righe.join(" ").trim();

  const fig = document.createElement("figure");
  fig.className = "imgfig vidfig";

  const head = document.createElement("div");
  head.className = "imghead";
  const lbl = document.createElement("span");
  lbl.className = "imglbl";
  lbl.textContent = "video";
  const nome = document.createElement("span");
  nome.className = "imgnome";
  nome.textContent = percorso.split("/").pop() || "(percorso mancante)";
  nome.title = percorso;
  const meta = document.createElement("span");
  meta.className = "imgmeta";
  const acts = document.createElement("div");
  acts.className = "imgacts";
  head.append(lbl, nome, meta, acts);

  const box = document.createElement("div");
  box.className = "imgbox";
  const wait = document.createElement("span");
  wait.className = "imgwait";
  wait.textContent = "carico il video…";
  box.appendChild(wait);
  // Il video resta nel flusso (niente `hidden`): con un elemento invisibile il caricamento
  // dei metadati non parte in modo affidabile, ed è lo stesso vicolo cieco che ha reso
  // necessario il commento su `img` più sopra. Il testo di attesa sta sopra, in colonna,
  // e sparisce quando arrivano i metadati.
  const video = document.createElement("video");
  video.controls = true;
  video.preload = "metadata"; // i metadati sì, i byte no: non si scarica un filmato per sbaglio
  video.playsInline = true;
  box.appendChild(video);

  const nota = document.createElement("div");
  nota.className = "vidnota";

  const cap = document.createElement("div");
  cap.className = "imgcap";
  cap.textContent = didascalia;
  cap.hidden = !didascalia;
  const err = document.createElement("div");
  err.className = "imgerr";
  if (didascalia) box.setAttribute("aria-label", didascalia);

  fig.append(head, box, cap, nota, err);

  const mkBtn = (testo, titolo, fn, disabled) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = testo;
    b.title = titolo;
    b.disabled = !!disabled;
    b.onclick = fn;
    acts.appendChild(b);
    return b;
  };
  // ingrandire un video in chat non ha senso: lo si apre in una scheda, dove sta tutto
  const btnApri = mkBtn("⤢ schermo pieno", "Apri il video in una scheda", () => {
    if (percorso) window.open(`/api/video?path=${encodeURIComponent(percorso)}`, "_blank", "noopener");
  }, true);
  const btnDl = mkBtn("⬇ scarica", "Scarica il file originale", () => {
    if (percorso) window.location = downloadUrl(percorso);
  }, true);
  const btnCopia = mkBtn("⧉ copia percorso", "Copia il percorso negli appunti", async () => {
    const okk = await copyText(percorso);
    btnCopia.textContent = okk ? "✓ percorso copiato" : "✗ non copiato";
    setTimeout(() => (btnCopia.textContent = "⧉ copia percorso"), 1500);
  });

  const fmtDurata = (s) => {
    if (!Number.isFinite(s) || s <= 0) return "";
    const tot = Math.round(s);
    return `${Math.floor(tot / 60)}:${String(tot % 60).padStart(2, "0")}`;
  };

  const fallisci = (messaggio) => {
    fig.classList.add("err");
    err.textContent = messaggio;
    wait.remove();
    video.remove();
    btnApri.disabled = true;
    btnDl.disabled = true;
  };

  if (forcedError) fallisci(forcedError);
  else if (!percorso) fallisci("il blocco ```video non contiene un percorso di file");
  else
    (async () => {
      try {
        const r = await fetch(`/api/video?meta=1&path=${encodeURIComponent(percorso)}`);
        const j = await r.json().catch(() => ({}));
        if (!fig.isConnected) return;
        if (!r.ok || !j.ok) {
          fallisci(j.error || `non riesco a mostrare «${percorso}»`);
          return;
        }
        percorso = j.path || percorso;
        nome.textContent = j.name || nome.textContent;
        nome.title = percorso;
        meta.textContent = `${j.mime.replace("video/", "")} · ${fmtSize(j.size)}`;
        btnApri.disabled = false;
        btnDl.disabled = false;
        if (!j.playable) {
          // formato che Chrome non riproduce: dichiararlo è meglio che mostrare un riquadro nero
          fallisci(`${j.nota || "questo formato non si riproduce nel browser"}: scaricalo per vederlo`);
          btnDl.disabled = false;
          return;
        }
        video.onloadedmetadata = () => {
          if (!fig.isConnected) return;
          wait.remove();
          const durata = fmtDurata(video.duration);
          const dim = video.videoWidth ? `${video.videoWidth}×${video.videoHeight} px · ` : "";
          meta.textContent = `${durata ? `${durata} · ` : ""}${dim}${j.mime.replace("video/", "")} · ${fmtSize(j.size)}`;
          if (j.nota) {
            nota.textContent = j.nota;
            nota.classList.add("on");
          }
        };
        video.onerror = () =>
          fallisci(`il browser non riproduce «${percorso}» (${j.mime}): scaricalo per vederlo`);
        video.src = `/api/video?path=${encodeURIComponent(percorso)}`;
      } catch (e2) {
        if (fig.isConnected) fallisci(`errore di rete: ${e2?.message || e2}`);
      }
    })();

  return fig;
}

/**
 * Card di un documento PDF: il blocco ```pdf contiene un PERCORSO e, dalle righe successive,
 * una didascalia.
 *
 *     ```pdf
 *     media/cartella/fattura.pdf
 *     La fattura di marzo, con il dettaglio delle voci
 *     ```
 *
 * Mostra la PRIMA pagina resa dal server (PNG) e dice quante pagine sono: il documento si apre poi
 * nel lettore a pagine. Un PDF che non contiene testo (una scansione) lo dichiara: in quel caso
 * l'agente lo guarda come immagine, pagina per pagina.
 */
function makePdfCard(code, forcedError) {
  const righe = String(code || "")
    .split("\n")
    .map((r) => r.trim())
    .filter(Boolean);
  let percorso = (righe.shift() || "").replace(/^[`'"](.*)[`'"]$/s, "$1").trim();
  const didascalia = righe.join(" ").trim();
  const fig = document.createElement("figure");
  fig.className = "imgfig";

  const head = document.createElement("div");
  head.className = "imghead";
  const lbl = document.createElement("span");
  lbl.className = "imglbl";
  lbl.textContent = "documento";
  const nome = document.createElement("span");
  nome.className = "imgnome";
  nome.textContent = percorso.split("/").pop() || "(percorso mancante)";
  nome.title = percorso;
  const meta = document.createElement("span");
  meta.className = "imgmeta";
  const acts = document.createElement("div");
  acts.className = "imgacts";
  head.append(lbl, nome, meta, acts);

  const box = document.createElement("div");
  box.className = "imgbox";
  const wait = document.createElement("span");
  wait.className = "imgwait";
  wait.textContent = "carico la prima pagina…";
  box.appendChild(wait);
  const img = document.createElement("img");
  img.loading = "lazy";
  img.decoding = "async";
  img.alt = didascalia || `prima pagina di ${nome.textContent}`;
  box.appendChild(img);

  const cap = document.createElement("div");
  cap.className = "imgcap";
  cap.textContent = didascalia;
  cap.hidden = !didascalia;
  const err = document.createElement("div");
  err.className = "imgerr";
  if (didascalia) box.setAttribute("aria-label", didascalia);
  fig.append(head, box, cap, err);

  const mkBtn = (testo, titolo, fn, disabled) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = testo;
    b.title = titolo;
    b.disabled = !!disabled;
    b.onclick = fn;
    acts.appendChild(b);
    return b;
  };
  const btnApri = mkBtn("⤢ apri il documento", "Leggi il PDF pagina per pagina", () => openPdfViewer(percorso), true);
  const btnDl = mkBtn("⬇ scarica", "Scarica il PDF originale", () => {
    if (percorso) window.location = downloadUrl(percorso);
  }, true);
  const btnTesto = mkBtn("≡ testo", "Mostra il percorso del documento per farlo leggere all'agente", () => {}, true);
  btnTesto.remove();
  const btnCopia = mkBtn("⧉ copia percorso", "Copia il percorso negli appunti", async () => {
    const okk = await copyText(percorso);
    btnCopia.textContent = okk ? "✓ percorso copiato" : "✗ non copiato";
    setTimeout(() => (btnCopia.textContent = "⧉ copia percorso"), 1500);
  });
  const fallisci = (messaggio) => {
    fig.classList.add("err");
    err.textContent = messaggio;
    wait.remove();
    btnApri.disabled = true;
    img.removeAttribute("src");
  };

  if (forcedError) fallisci(forcedError);
  else if (!percorso) fallisci("il blocco ```pdf non contiene un percorso di file");
  else
    (async () => {
      try {
        const r = await fetch(`/api/pdf?meta=1&path=${encodeURIComponent(percorso)}`);
        const j = await r.json().catch(() => ({}));
        if (!fig.isConnected) return;
        if (!r.ok || !j.pdf) {
          fallisci(j.error || `non riesco ad aprire «${percorso}» come PDF`);
          btnDl.disabled = false;
          return;
        }
        percorso = j.path || percorso;
        const pagine = j.pagine ? `${j.pagine} ${j.pagine === 1 ? "pagina" : "pagine"}` : "documento";
        meta.textContent = `${pagine} · ${fmtSize(j.size)}`;
        btnDl.disabled = false;
        if (!j.leggibile) {
          // es. strumenti di sistema assenti su questo server: il file resta scaricabile
          fallisci(j.error || "documento non leggibile su questo server");
          btnApri.disabled = false;
          return;
        }
        btnApri.disabled = false;
        if (j.testoDisponibile === false) {
          meta.textContent = `${pagine} · ${fmtSize(j.size)} · senza testo: si legge come immagine`;
        }
        img.onload = () => {
          wait.remove();
          img.onclick = () => openPdfViewer(percorso);
        };
        img.onerror = () => fallisci(`non riesco a rendere la prima pagina di «${nome.textContent}»`);
        img.onclick = () => openPdfViewer(percorso);
        img.src = `/api/pdf?path=${encodeURIComponent(percorso)}&pagina=1&dpi=90`;
      } catch (e2) {
        if (fig.isConnected) fallisci(`errore di rete: ${e2?.message || e2}`);
      }
    })();

  return fig;
}

/** Nome file per il download, dedotto dal <title> del disegno. */
function slugFromTitle(title) {
  const base = String(title || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return (base || "disegno") + ".svg";
}

/**
 * Crea la card di un disegno. Parte come «preparo l'anteprima», poi diventa immagine
 * (sanificata) oppure codice + motivo dell'errore: in nessun caso la chat si interrompe.
 */
function makeSvgCard(code, forcedError) {
  const fig = document.createElement("figure");
  fig.className = "svgfig";
  const head = document.createElement("div");
  head.className = "svghead";
  const lbl = document.createElement("span");
  lbl.className = "svglbl";
  lbl.textContent = "disegno SVG";
  const acts = document.createElement("div");
  acts.className = "svgacts";
  const mkBtn = (label, title, act, fn) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.dataset.act = act;
    if (title) b.title = title;
    b.onclick = fn;
    acts.appendChild(b);
    return b;
  };
  const box = document.createElement("div");
  box.className = "svgbox";
  const wait = document.createElement("span");
  wait.className = "svgwait";
  wait.textContent = "preparo l'anteprima…";
  box.appendChild(wait);
  const img = document.createElement("img");
  img.loading = "lazy";
  img.decoding = "async";
  img.alt = "";
  box.appendChild(img); // resta invisibile finché non c'è il Blob URL
  const pre = document.createElement("pre");
  pre.className = "mdsvgsrc";
  pre.hidden = true;
  pre.textContent = code;
  const warn = document.createElement("div");
  warn.className = "svgwarn";
  warn.hidden = true;
  fig.appendChild(head);
  fig.appendChild(box);
  fig.appendChild(warn);
  fig.appendChild(pre);
  head.appendChild(lbl);
  head.appendChild(acts);

  const state = { raw: code, svg: null, url: null, title: "", error: forcedError || null, img };
  fig._svg = state;

  const btnZoom = mkBtn("⤢ ingrandisci", "Apri il disegno a schermo intero", "zoom", () => openSvgZoom(state));
  const btnCode = mkBtn("‹› mostra codice", "Mostra il codice SVG come testo", "code", () => {
    pre.hidden = !pre.hidden;
    btnCode.textContent = pre.hidden ? "‹› mostra codice" : "‹› nascondi codice";
  });
  const btnCopy = mkBtn("⧉ copia SVG", "Copia il codice SVG sanitizzato", "copy", async () => {
    const okCopy = await copyText(state.svg || state.raw);
    btnCopy.textContent = okCopy ? "✓ copiato" : "✗ non copiato";
    setTimeout(() => (btnCopy.textContent = "⧉ copia SVG"), 1500);
  });
  const btnDl = mkBtn("⬇ scarica SVG", "Scarica il disegno come file .svg", "download", () => downloadSvg(state));
  btnZoom.disabled = true;
  btnDl.disabled = true;

  // se la struttura non è utilizzabile (streaming mai chiuso) si mostra subito l'errore
  if (forcedError) showSvgCardError(fig, state, forcedError, true);
  else hydrateSvgCard(fig, state).catch(() => { /* resa già gestita */ });
  return fig;
}

/** Sanitizza il codice e prepara l'anteprima (immagine con Blob URL). */
async function hydrateSvgCard(fig, state) {
  const mod = await loadSvgSanitizer();
  if (!fig.isConnected) return;
  if (!mod || typeof mod.sanitizeSvg !== "function") {
    // Il motivo cambia il rimedio: offline si aspetta la rete, altrimenti quasi sempre è la
    // sessione da rinnovare. In ogni caso si offre «riprova» senza ricaricare la pagina.
    const perche =
      navigator.onLine === false
        ? "sei offline"
        : "il modulo non si è caricato (sessione scaduta o server non raggiungibile)";
    showSvgCardError(fig, state, `sanitizzatore non disponibile: ${perche}`, false, () => {
      fig.classList.remove("err");
      state.error = null;
      const box = fig.querySelector(".svgbox");
      if (box) {
        box.textContent = "";
        const wait = document.createElement("span");
        wait.className = "svgwait";
        wait.textContent = "riprovo l'anteprima…";
        box.appendChild(wait);
        if (state.img) box.appendChild(state.img);
      }
      const pre = fig.querySelector(".mdsvgsrc");
      if (pre) pre.hidden = true;
      loadSvgSanitizer().then(() => hydrateSvgCard(fig, state).catch(() => {}));
    });
    return;
  }
  const res = mod.sanitizeSvg(state.raw);
  if (!res.ok) {
    showSvgCardError(fig, state, res.error, false);
    return;
  }
  const domErr = domCheckSvg(res.svg);
  if (domErr) {
    showSvgCardError(fig, state, domErr, false);
    return;
  }
  state.svg = res.svg;
  state.title = res.title || "";
  state.warnings = res.warnings || [];
  // «Mostra codice» espone la versione SANITIZZATA (la stessa dell'anteprima e del download),
  // sempre come testo: mai HTML generato dal modello.
  const pre = fig.querySelector(".mdsvgsrc");
  if (pre) pre.textContent = res.svg;
  let url;
  try {
    url = URL.createObjectURL(new Blob([res.svg], { type: "image/svg+xml;charset=utf-8" }));
  } catch {
    showSvgCardError(fig, state, "impossibile preparare l'anteprima nel browser", false);
    return;
  }
  state.url = url;
  const box = fig.querySelector(".svgbox");
  const img = state.img;
  registerBlobUrl(url, img);
  img.alt = state.title || "disegno SVG prodotto dall'agente";
  img.onerror = () => {
    revokeBlobUrl(url);
    state.url = null;
    showSvgCardError(fig, state, "il disegno non è visualizzabile (documento SVG non valido per il browser)", false);
  };
  img.onload = () => {
    const wait = box.querySelector(".svgwait");
    if (wait) wait.remove();
    if (state.warnings.length) {
      const w = fig.querySelector(".svgwarn");
      w.hidden = false;
      w.textContent = `alcuni elementi non consentiti sono stati rimossi: ${state.warnings.slice(0, 3).join("; ")}`;
    }
  };
  img.src = url;
  setSvgButtons(fig, { zoom: false, download: false });
}

/** Abilita/disabilita i pulsanti della card per nome d'azione. */
function setSvgButtons(fig, patch) {
  for (const [act, disabled] of Object.entries(patch)) {
    const b = fig.querySelector(`.svgacts button[data-act="${act}"]`);
    if (b) b.disabled = !!disabled;
  }
}

/** Stato d'errore: si mostra il codice (testo) e il motivo, senza toccare il resto della chat.
 *  `retry`, se presente, aggiunge un pulsante per ritentare la resa della stessa card. */
function showSvgCardError(fig, state, message, codeVisible, retry) {
  fig.classList.add("err");
  state.error = message;
  const box = fig.querySelector(".svgbox");
  box.textContent = "";
  const note = document.createElement("div");
  note.className = "svgerr";
  note.textContent = `anteprima non disponibile: ${message}`;
  if (typeof retry === "function") {
    const again = document.createElement("button");
    again.type = "button";
    again.className = "svgretry";
    again.textContent = "↻ riprova";
    again.title = "Riprova a preparare l'anteprima di questo disegno";
    again.onclick = retry;
    note.appendChild(document.createTextNode(" "));
    note.appendChild(again);
  }
  const pre = fig.querySelector(".mdsvgsrc");
  if (pre) pre.hidden = false;
  box.appendChild(note);
  setSvgButtons(fig, { zoom: true, code: true, download: true, copy: false });
  void codeVisible;
}

/** Copia negli appunti, con ripiego per contesti senza Clipboard API (http, iframe). */
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const done = document.execCommand("copy");
      ta.remove();
      return !!done;
    } catch {
      return false;
    }
  }
}

/** Scarica la versione SANITIZZATA del disegno (mai il codice grezzo). */
function downloadSvg(state) {
  if (!state.svg) return false;
  let url = state.url;
  let temp = false;
  if (!url || !svgBlobUrls.has(url)) {
    try {
      url = URL.createObjectURL(new Blob([state.svg], { type: "image/svg+xml;charset=utf-8" }));
      temp = true;
    } catch {
      return false;
    }
  }
  const a = document.createElement("a");
  a.href = url;
  a.download = slugFromTitle(state.title);
  document.body.appendChild(a);
  a.click();
  a.remove();
  if (temp) setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}

/* ---- vista ingrandita ---- */
let zoomState = null;

function openSvgZoom(state) {
  if (!state.url) return;
  const box = $("svgZoom");
  if (!box) return;
  const img = box.querySelector("img");
  img.src = state.url;
  img.alt = state.title || "disegno SVG prodotto dall'agente";
  box.hidden = false;
  zoomState = state;
}

function closeSvgZoom() {
  const box = $("svgZoom");
  if (!box || box.hidden) { zoomState = null; return; }
  const img = box.querySelector("img");
  img.removeAttribute("src");
  box.hidden = true;
  zoomState = null;
}

/** Pulsanti e chiusura della vista ingrandita (una sola registrazione, all'avvio). */
function initSvgZoom() {
  const box = $("svgZoom");
  if (!box) return;
  box.addEventListener("click", (e) => {
    const act = e.target instanceof Element ? e.target.closest("[data-zoom]")?.dataset.zoom : null;
    if (act === "close") return closeSvgZoom();
    if (act === "copy" && zoomState) copyText(zoomState.svg || zoomState.raw);
    if (act === "download" && zoomState) downloadSvg(zoomState);
    if (!act && e.target === box) closeSvgZoom(); // clic sullo sfondo
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && zoomState) {
      e.stopPropagation();
      closeSvgZoom();
    }
  });
}

function renderMessages(messages) {
  // il DOM viene ricostruito dalla lista ricevuta: non ci sono più bolle "locali" da proteggere
  localMsgs = 0;
  revokeAllBlobs(); // le anteprime stanno per essere distrutte: i Blob URL vanno liberati
  chat.innerHTML = "";
  const list = messages || [];
  if (!list.length) { chat.innerHTML = '<div class="empty"><div class="empty-ico" aria-hidden="true"></div>Scrivi un messaggio per iniziare…</div>'; }
  const lastUserIdx = list.map((m, i) => (m.role === "user" ? i : -1)).filter((i) => i >= 0).pop() ?? -1;
  const lastAsstIdx = list.map((m, i) => (m.role === "assistant" ? i : -1)).filter((i) => i >= 0).pop() ?? -1;
  const busy = $("dot").classList.contains("on");
  for (let idx = 0; idx < list.length; idx++) {
    const m = list[idx];
    const wrap = document.createElement("div");
    wrap.className = "msg " + m.role;
    const who = document.createElement("div"); who.className = "who";
    const roleLabel = m.role === "user" ? "tu" : "pi";
    who.textContent = m.ts ? `${roleLabel} · ${new Date(m.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : roleLabel;
    wrap.appendChild(who);
    if (m.role === "user") {
      if (m.images && m.images.length) {
        const imgs = document.createElement("div"); imgs.className = "imgs";
        for (const im of m.images) { const img = document.createElement("img"); img.src = `data:${im.mime};base64,${im.data}`; img.loading = "lazy"; imgs.appendChild(img); }
        wrap.appendChild(imgs);
      }
      if (m.attachments && m.attachments.length) {
        for (const a of m.attachments) {
          const chip = document.createElement("button"); chip.type = "button"; chip.className = "atchip";
          chip.textContent = "📎 " + a.name;
          if (a.path) chip.onclick = () => openInEditor(a.path);
          wrap.appendChild(chip);
        }
      }
    }
    if (m.role === "assistant" && m.error) { const e = document.createElement("div"); e.className = "tool err"; e.textContent = "⚠️ " + m.error; wrap.appendChild(e); }
    if (m.role === "assistant" && Array.isArray(m.blocks)) {
      // Ricostruzione fedele all'ordine dei blocchi: la vista ricaricata è identica a quella
      // in streaming (pensiero, testo e tool ciascuno al proprio posto). Con la resa
      // precedente (thinking, tutti i tool, tutto il testo) un turno pieno di `bash`
      // mostrava il testo solo in fondo, dopo decine di card.
      for (const bl of m.blocks) {
        if (bl.type === "thinking") {
          if (bl.text) wrap.appendChild(thinkingBlock(bl.text));
        } else if (bl.type === "text") {
          if (bl.text) {
            const b = document.createElement("div"); b.className = "bubble";
            wrap.appendChild(b);
            renderRichText(b, bl.text);
          }
        } else if (bl.type === "tool") {
          // Domanda all'utente: si ricostruisce interattiva (o con le risposte già date),
          // così la vista ricaricata mostra la domanda E la risposta.
          if (bl.ask) {
            const card = makeAskCard({ ...bl.ask, id: bl.id }, askResolution(bl.id, bl.ask.result));
            wrap.appendChild(askDedupe(bl.id, card));
            continue;
          }
          // il tool si mostra come gli altri: la card scaricabile gli sta accanto, sotto
          const td = toolCard({ name: bl.name, summary: bl.command ? String(bl.command).slice(0, 90) : "", statico: true });
          wrap.appendChild(td);
        }
      }
    } else if (m.role === "assistant") {
      // fallback per payload senza `blocks` (compatibilità)
      if (m.thinking) wrap.appendChild(thinkingBlock(m.thinking));
      if (m.tools && m.tools.length) {
        for (const t of m.tools) {
          // (compatibilità) come sopra: la card del file arriva in fondo al messaggio
          wrap.appendChild(toolCard({ name: t.name, summary: t.command ? String(t.command).slice(0, 90) : "", statico: true }));
        }
      }
      // payload senza `blocks` (compatibilità): stesso trattamento dei blocchi di testo
      const b = document.createElement("div"); b.className = "bubble";
      wrap.appendChild(b);
      renderRichText(b, m.text || "");
    } else {
      const b = document.createElement("div"); b.className = "bubble"; b.textContent = m.text; wrap.appendChild(b);
    }

    // file prodotti/letti dai tool + eventuali percorsi citati nel testo → card con “scarica”
    if (m.role === "assistant") {
      // file toccati dai tool + percorsi citati nel testo: il server conferma quali
      // esistono e la card si disegna solo su quelli (con il percorso normalizzato)
      const toolPaths = (m.tools || []).map((t) => t.path).filter(Boolean);
      wrap.appendChild(fileCardsBox(toolPaths, m.text));
    }
    wrap.appendChild(
      msgActions(m, {
        copy: !!m.text,
        edit: idx === lastUserIdx && !busy,
        regen: idx === lastAsstIdx && !busy,
      }),
    );
    chat.appendChild(wrap);
  }
  if (partialAfterAbort) appendAbortedPartial(list);
  if (cmdNotices.length) {
    const empty = chat.querySelector(".empty");
    if (empty) empty.remove();
    for (const n of cmdNotices) chat.appendChild(cmdNoticeEl(n));
  }
  // NON si forza lo scroll a ogni ridisegno: chi sta leggendo un punto precedente non deve
  // essere riportato in fondo a ogni evento di stato. Si scende solo se si era già in fondo
  // (il cambio chat forza lo scroll in fondo esplicitamente, in reloadMessages).
  chat.setAttribute("aria-busy", "false");
  autoscroll(false);
}

/** Barra di azioni sotto un messaggio: copia / modifica / rigenera. */
function msgActions(m, { copy, edit, regen } = {}) {
  const bar = document.createElement("div");
  bar.className = "msgacts";
  const mk = (label, cls, fn, title) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mact" + (cls ? " " + cls : "");
    b.textContent = label;
    if (title) b.title = title;
    b.onclick = fn;
    bar.appendChild(b);
    return b;
  };
  if (copy) {
    mk("⧉ copia", "", async (e) => {
      try {
        await navigator.clipboard.writeText(m.text || "");
        e.target.textContent = "✓ copiato";
        setTimeout(() => (e.target.textContent = "⧉ copia"), 1500);
      } catch {
        e.target.textContent = "✗ non copiato";
      }
    }, "Copia il testo del messaggio");
  }
  // Lettura ad alta voce: solo per le risposte dell'assistente (è quello che si riascolta) e solo
  // se c'è testo. Il player si apre QUI, sotto il messaggio: il contesto resta sotto gli occhi.
  if (m.role === "assistant" && (m.text || "").trim()) {
    const ttsBox = document.createElement("div");
    ttsBox.className = "msgacts-tts";
    ttsBox.hidden = true;
    mk("🔊 ascolta", "", () => {
      ttsBox.hidden = false;
      ttsPlayerInline(ttsBox, { testo: m.text, titolo: "risposta" });
    }, "Leggi ad alta voce questa risposta (voce del server, offline)");
    bar.appendChild(ttsBox);
  }
  if (edit) mk("✎ modifica", "", () => startEditMessage(m.text), "Modifica questo messaggio e riparti da qui");
  if (regen) mk("↻ rigenera", "danger", regenerateLast, "Genera di nuovo l'ultima risposta");
  return bar;
}

/** Bolla dell'ultima risposta interrotta con ⏹ (testo già ricevuto, non salvato). */
function appendAbortedPartial(list) {
  const pt = (partialAfterAbort.text || "").trim();
  const lt = (partialAfterAbort.thinking || "").trim();
  if (!pt && !lt) return;
  const lastA = [...(list || [])].reverse().find((m) => m.role === "assistant");
  const lastText = (lastA?.text || "").trim();
  if (lastText && pt && (lastText === pt || lastText.endsWith(pt.slice(-60)))) return;
  const wrap = document.createElement("div");
  wrap.className = "msg assistant aborted";
  const who = document.createElement("div");
  who.className = "who";
  who.textContent = "pi · interrotta";
  wrap.appendChild(who);
  if (lt) {
    wrap.appendChild(thinkingBlock(lt));
  }
  const b = document.createElement("div");
  b.className = "bubble";
  b.textContent = pt;
  wrap.appendChild(b);
  const tag = document.createElement("div");
  tag.className = "tool";
  const tagNome = document.createElement("span");
  tagNome.className = "tname";
  tagNome.textContent = "generazione interrotta";
  const tagNota = document.createElement("span");
  tagNota.className = "tsum";
  tagNota.textContent = "testo non salvato nella sessione";
  tag.append(tagNome, tagNota);
  wrap.appendChild(tag);
  chat.appendChild(wrap);
}
function basenameOf(p) { return String(p).split("/").filter(Boolean).pop() || String(p); }
function downloadUrl(p) { return "/api/download?path=" + encodeURIComponent(p); }

/* ---- percorsi citati e card dei file ------------------------------------
 * Un percorso citato non è un file finché il server non lo conferma: la chat può citare
 * `media/report.md`, `/root/pi-harness/media/report.md`, `report.md` o anche una cartella.
 * Qui si estraggono i candidati e si chiede a `/api/resolve-files` quale esiste davvero, con
 * il percorso normalizzato (relativo alla root della dashboard) che scarica e apre il file
 * giusto. La risposta del server è la sola che può produrre una card: spariti i tasti che
 * puntavano a una cartella o a un file mai esistito. */
const fileResolveCache = new Map();   // candidato -> { at, item|null }
const fileResolvePending = new Map(); // richiesta in corso -> Promise
const RESOLVE_TTL_MS = 120000;

/** Possibili percorsi dentro un testo libero (assoluti e relativi, con o senza cartella). */
function extractPaths(text) {
  if (!text) return [];
  // gli URL non sono percorsi di file: si tolgono prima di cercare
  const src = text.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, " ");
  const out = new Set();
  // Percorsi assoluti. NON si filtra sul prefisso della root: al primissimo disegno della
  // chat `stateRoot` può non essere ancora arrivato, e i percorsi assoluti andrebbero persi.
  // Chi decide se un percorso è un file vero (e dentro la root) è il server.
  for (const m of src.match(/(?<![\w.-])\/(?:[\w.@+-]+\/)*[\w.@+-]+/g) || []) out.add(m);
  // relativi con almeno una cartella (media/report.md, pi-harness/media/report.md) e nomi
  // con estensione (report.md): la risoluzione al file reale la fa il server
  for (const m of src.match(/(?:[\w.@+-]+\/)+[\w.@+-]+\.[A-Za-z][A-Za-z0-9]{0,7}/g) || []) out.add(m);
  for (const m of src.match(/[\w.@+-]+\.[A-Za-z][A-Za-z0-9]{0,7}/g) || []) out.add(m);
  // cartelle citate con la barra finale (media/backups/): non sono file, si scaricano .zip
  for (const m of src.match(/(?:[\w.@+-]+\/){2,}/g) || []) out.add(m);
  const clean = [];
  for (const p of out) {
    const s = p.replace(/[.,;:)\]}'"]+$/, "");
    // niente glob, niente resti di markdown tipo "**file.md**"
    if (!s || /[*?{}\[\]]/.test(s)) continue;
    if (!/\.[A-Za-z][A-Za-z0-9]{0,7}$/.test(s) && !s.includes("/")) continue;
    clean.push(s);
  }
  return [...new Set(clean)].slice(0, 40);
}
/** Chiede al server quali candidati esistono davvero (con cache breve, anche in gruppo). */
async function resolvePaths(inputs) {
  const wanted = [];
  for (const raw of inputs || []) {
    const p = String(raw || "");
    if (!p) continue;
    const hit = fileResolveCache.get(p);
    if (hit && Date.now() - hit.at < RESOLVE_TTL_MS) continue;
    if (!wanted.includes(p)) wanted.push(p);
  }
  if (wanted.length) {
    const key = wanted.join("\n");
    let req = fileResolvePending.get(key);
    if (!req) {
      req = fetch("/api/resolve-files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paths: wanted }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          const items = data && Array.isArray(data.items) ? data.items : [];
          for (const it of items) fileResolveCache.set(it.input, { at: Date.now(), item: it.ok ? it : null });
          // chi non compare nella risposta non è un file: si ricorda anche questo, per non
          // riprovare a ogni ridisegno della chat
          for (const p of wanted) if (!fileResolveCache.has(p)) fileResolveCache.set(p, { at: Date.now(), item: null });
        })
        .catch(() => { /* rete assente: nessuna card, meglio di una card che non scarica */ })
        .finally(() => fileResolvePending.delete(key));
      fileResolvePending.set(key, req);
    }
    await req;
  }
  const found = [];
  const seen = new Set();
  for (const raw of inputs || []) {
    const it = fileResolveCache.get(String(raw || ""))?.item;
    if (!it || seen.has(it.path)) continue;
    seen.add(it.path);
    found.push(it);
  }
  return found;
}

/** Riempie di card il contenitore riservato: la posizione è già quella giusta, l'esito arriva dopo. */
async function fillFileCards(box, inputs) {
  if (!box || !inputs || !inputs.length) return;
  const items = await resolvePaths(inputs);
  if (!items.length) { box.remove(); return; }
  for (const it of items) box.appendChild(fileCard(it));
}

/** Card di un file o di una cartella: «apri» e «scarica» (le cartelle si scaricano come .zip). */
function fileCard(info) {
  const it = typeof info === "string" ? { path: info, name: basenameOf(info), type: "file" } : info || {};
  const path = it.path;
  const name = it.name || basenameOf(path);
  const isDir = it.type === "dir";
  const card = document.createElement("div"); card.className = "filecard";
  const ic = document.createElement("span"); ic.className = "fic"; ic.textContent = isDir ? "📁" : "📄";
  // Immagine: al posto dell'icona una MINIATURA vera, cliccabile, che apre il lettore a schermo
  // intero. È il modo più diretto per «riportare una foto in chat»: la si vede subito, senza aprire
  // l'editor. Se il file non è un'immagine leggibile la miniatura resta l'icona di prima.
  // Nota: l'elemento si sceglie PRIMA di aggiungerlo alla card — `ic.replaceWith(thumb)` su un
  // nodo non ancora nel DOM non fa nulla, e la miniatura spariva (difetto trovato dal test).
  let primo = ic;
  if (!isDir && isImage(path)) {
    const thumb = document.createElement("img");
    thumb.className = "fthumb";
    thumb.loading = "lazy";
    thumb.decoding = "async";
    thumb.alt = name;
    thumb.title = "Apri " + name + " a schermo intero";
    thumb.onclick = () => openViewer(path);
    thumb.onerror = () => { thumb.className = "fic"; thumb.textContent = "📄"; thumb.onclick = null; };
    thumb.src = `/api/image?path=${encodeURIComponent(path)}`;
    primo = thumb;
  }
  const meta = document.createElement("div"); meta.className = "fmeta";
  const nm = document.createElement("div"); nm.className = "fname"; nm.textContent = name;
  const pp = document.createElement("div"); pp.className = "fpath";
  pp.textContent = it.size != null && !isDir ? `${path} · ${fmtSize(it.size)}` : path;
  pp.title = path;
  meta.appendChild(nm); meta.appendChild(pp);
  const openBtn = document.createElement("button"); openBtn.type = "button"; openBtn.className = "fbtn";
  openBtn.textContent = isDir ? "cartella" : isImage(path) ? "vedi grande" : "apri";
  openBtn.onclick = () => {
    if (isDir) { showTab("files"); loadDir(path); }
    else if (isImage(path)) openViewer(path);
    else if (isPdf(path)) openPdfViewer(path);
    else openInEditor(path);
  };
  const dlName = isDir ? name + ".zip" : name;
  const dl = document.createElement("a"); dl.className = "fbtn dl";
  dl.textContent = isDir ? "⬇ zip" : "⬇ scarica";
  // niente attributo `download`: il nome del file lo decide il server con
  // Content-Disposition (coerente per file e .zip), e il download non viene annullato
  // dai browser che lo considerano una navigazione
  dl.href = downloadUrl(path);
  dl.title = (isDir ? `Scarica la cartella come ${dlName}` : `Scarica ${name}`) + ` (${path})`;
  card.appendChild(primo); card.appendChild(meta); card.appendChild(openBtn);
  // File leggibile (capitolo .md, appunti .txt): accanto ad «apri» c'è «🎧 leggi», perché
  // ascoltare un capitolo è un uso diverso dall'aprirlo per correggerlo.
  if (!isDir && isTestoLeggibile(path)) {
    const leggi = document.createElement("button");
    leggi.type = "button";
    leggi.className = "fbtn";
    leggi.textContent = "🎧 leggi";
    leggi.title = `Leggi «${name}» ad alta voce (voce neurale sul server)`;
    leggi.onclick = () => ttsApriLettore({ path, titolo: name });
    card.appendChild(leggi);
  }
  card.appendChild(dl);
  return card;
}

/** Contenitore (con posizione riservata) delle card di un messaggio. Senza file confermati sparisce. */
function fileCardsBox(toolPaths, text) {
  const box = document.createElement("div"); box.className = "filecards";
  const tools = [...new Set((toolPaths || []).filter(Boolean))];
  const cited = extractPaths(text || "").filter((p) => !tools.includes(p));
  fillFileCards(box, [...tools, ...cited]);
  return box;
}

function appendUserMessage(text, attachments) {
  const empty = chat.querySelector(".empty"); if (empty) empty.remove();
  const wrap = document.createElement("div");
  wrap.className = "msg user";
  const who = document.createElement("div"); who.className = "who";
  who.textContent = "tu · " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  wrap.appendChild(who);
  if (attachments && attachments.length) {
    for (const a of attachments) {
      const chip = document.createElement("button"); chip.type = "button"; chip.className = "atchip";
      chip.textContent = "📎 " + a.name;
      if (a.path) chip.onclick = () => openInEditor(a.path);
      wrap.appendChild(chip);
    }
  }
  const b = document.createElement("div"); b.className = "bubble"; b.textContent = text;
  wrap.appendChild(b);
  chat.appendChild(wrap);
  localMsgs++;      // bolla presente a schermo ma non ancora nella lista dei messaggi nota
  autoscroll(false);
}

/* ---- bolla assistant in streaming: blocchi ordinati, non un contenitore unico ---- */

/** Tipo dell'ultimo blocco aggiunto alla bolla in corso (per sapere se accodare o aprire). */
function lastBlockKind() {
  if (!cur.wrap) return null;
  const kids = cur.wrap.children;
  const last = kids[kids.length - 1];
  if (!last) return null;
  // confronto su className (non classList): funziona anche dove className viene assegnato
  // direttamente, senza passare da classList.add.
  const cl = " " + String(last.className || "") + " ";
  if (/\bthinking\b/.test(cl)) return "thinking";
  if (/\bbubble\b/.test(cl)) return "text";
  if (/\btool\b/.test(cl)) return "tool";
  return null;
}

/** Apre un nuovo messaggio assistant (o riusa quello in corso). */
function newAssistantBubble() {
  const empty = chat.querySelector(".empty"); if (empty) empty.remove();
  const wrap = document.createElement("div"); wrap.className = "msg assistant";
  const wh = document.createElement("div"); wh.className = "who";
  wh.textContent = "pi · " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  wrap.appendChild(wh);
  chat.appendChild(wrap);
  localMsgs++;      // la risposta in corso non è ancora nella lista dei messaggi nota
  cur = { wrap, who: wh, assistant: null, thinking: null, tools: new Map() };
  autoscroll(true);
}

/** Blocco di testo: si accoda al precedente solo se è l'ultimo figlio. */
function ensureTextBlock() {
  if (lastBlockKind() !== "text") cur.assistant = null;
  if (!cur.assistant) {
    const b = document.createElement("div"); b.className = "bubble"; b.textContent = "";
    cur.wrap.appendChild(b); cur.assistant = b;
  }
  return cur.assistant;
}

/**
 * Blocco di pensiero: chiuso di default, con una riga di sintesi (▸ pensiero · 1,2k caratteri).
 * Prima era sempre aperto e arrivava a 40vh: la risposta finiva fuori schermo. Il testo del
 * corpo continua ad aggiornarsi in streaming anche quando è chiuso.
 */
function thinkingBlock(testo = "") {
  const box = document.createElement("div");
  box.className = "thinking";
  const head = document.createElement("button");
  head.type = "button";
  head.className = "thead";
  head.setAttribute("aria-expanded", "false");
  const caret = document.createElement("span");
  caret.className = "tcaret";
  caret.setAttribute("aria-hidden", "true");
  caret.textContent = "▸";
  const label = document.createElement("span");
  label.className = "tlabel";
  label.textContent = "pensiero";
  const meta = document.createElement("span");
  meta.className = "tmeta";
  head.append(caret, label, meta);
  const corpo = document.createElement("div");
  corpo.className = "tbody";
  corpo.textContent = testo;
  meta.textContent = fmt(corpo.textContent.length) + " caratteri";
  head.addEventListener("click", () => {
    const aperto = box.classList.toggle("aperto");
    head.setAttribute("aria-expanded", String(aperto));
  });
  box.append(head, corpo);
  return box;
}

/** Blocco di pensiero del messaggio in corso: stesso criterio del testo. */
function ensureThinkingBlock() {
  if (lastBlockKind() !== "thinking") cur.thinking = null;
  if (!cur.thinking) {
    const box = thinkingBlock();
    cur.wrap.appendChild(box);
    cur.thinking = box;
  }
  return cur.thinking;
}

/**
 * Nota del gate automatico (es. «subagent attivato per questo turno»). Sta qui e non in una card
 * del tool perché non è una chiamata al tool: è una decisione del SISTEMA, e va letta come si
 * legge il pensiero — con il motivo e con i numeri su cui è stata presa.
 */
function notaBlock(n = {}) {
  const box = document.createElement("div");
  box.className = "nota" + (n.on === false ? " off" : "");
  const head = document.createElement("div");
  head.className = "nhead";
  head.textContent = n.on === false ? "🔎 subagent non attivato" : "🔎 subagent attivato automaticamente";
  const corpo = document.createElement("div");
  corpo.className = "nbody";
  const righe = [];
  if (n.motivo) righe.push("motivo: " + n.motivo);
  if (n.on !== false) {
    righe.push(
      "misura: " + fmt(n.letture ?? 0) + " letture e " + fmt(n.caratteri ?? 0) + " caratteri di risultati nel turno precedente",
    );
    righe.push("prezzo: due schemi in più nel prefisso (in cache, ≈5,7k token) · resa: una sintesi al posto delle letture");
  }
  corpo.textContent = righe.join("\n");
  box.append(head, corpo);
  return box;
}

/**
 * Card di una chiamata al tool: nome in monospaziato, sintesi, esito con **parola** (non solo
 * un simbolo) e durata misurata dal client, che è l'unico a sapere quanto è durata davvero.
 */
function toolCard(info = {}) {
  const card = document.createElement("div");
  card.className = "tool" + (info.status === "error" ? " err" : "");
  const nome = document.createElement("span");
  nome.className = "tname";
  // gli eventi SSE portano `toolName`, i messaggi salvati `name`: si accettano entrambi
  nome.textContent = info.name || info.toolName || "tool";
  card.appendChild(nome);
  if (info.summary) {
    card.appendChild(Object.assign(document.createElement("span"), { className: "tsum", textContent: info.summary }));
  }
  const esito = info.status === "error" ? "errore" : info.status === "ok" ? "fatto" : info.statico ? "" : "corso";
  const state = document.createElement("span");
  state.className = "tstate";
  state.dataset.esito = esito;
  state.textContent = esito === "corso" ? "in corso…" : esito;
  card.appendChild(state);
  if (esito === "corso") card.dataset.inizio = String(Date.now());
  return card;
}

/** Card di una chiamata al tool, dentro il messaggio (non più orfana in fondo alla chat). */
function appendToolCard(info = {}) {
  if (!cur.wrap) newAssistantBubble();
  const card = toolCard(info);
  cur.wrap.appendChild(card);
  if (info.id && cur.tools) cur.tools.set(info.id, card);
  // il prossimo testo/pensiero apre un nuovo blocco SOTTO la card
  cur.assistant = null; cur.thinking = null;
  scheduleAutoscroll();
  return card;
}

/** Chiude la card del tool (esito + durata). Correla per id, con ripiego sull'ultima in corso. */
function endToolCard(info = {}) {
  let card = info.id ? cur.tools?.get(info.id) : null;
  if (!card) {
    const cards = cur.wrap ? [...cur.wrap.querySelectorAll(".tool")] : [];
    card = [...cards].reverse().find((c) => c.querySelector(".tstate")?.dataset.esito === "corso") || null;
  }
  if (!card) return;
  if (info.isError) card.classList.add("err");
  const state = card.querySelector(".tstate");
  if (!state) return;
  const inizio = Number(card.dataset.inizio) || 0;
  const ms = inizio ? Date.now() - inizio : 0;
  const durata = ms >= 1000 ? (ms / 1000).toFixed(1).replace(".", ",") + " s" : ms ? ms + " ms" : "";
  state.dataset.esito = info.isError ? "errore" : "fatto";
  state.textContent = (info.isError ? "errore" : "fatto") + (durata ? " · " + durata : "");
}

/* Un file creato/letto durante la risposta: la card scaricabile entra nel messaggio in corso,
 * accanto alla card del tool che l'ha toccato (o in fondo, se il tool non è più reperibile).
 * Il percorso viene fatto confermare al server, quindi il tasto punta al file vero. */
function attachStreamFile(path, toolCard) {
  // se il turno non ha ancora aperto una bolla (il modello è andato dritto al tool) la si
  // apre qui: altrimenti la card del file si perderebbe fino al prossimo ricaricamento
  if (!cur.wrap) newAssistantBubble();
  if (!cur.wrap) return;
  const box = fileCardsBox([path], "");
  if (toolCard && toolCard.parentNode === cur.wrap) toolCard.after(box);
  else cur.wrap.appendChild(box);
  scheduleAutoscroll();
}

/* =============== DOMANDE INTERATTIVE ALL'UTENTE (tool `ask_user`) ===============
   La domanda è una CARD dentro il messaggio, dove l'agente l'ha posta (stesso principio delle
   card dei tool): non un dialog modale, non una riga in fondo alla chat. Da qui l'utente
   risponde e il tool — che sta aspettando dentro la chiamata — riparte da solo.
   Lo stato vive sul server: al reload la card si ricostruisce dai messaggi + da /api/state,
   quindi domanda E risposta restano nel transcript (`media/ricerca-domande-interattive-*`). */
let askPending = new Map(); // id -> { questions, context, timeoutAt, … }   (attese)
let askDone = new Map();    // id -> { status, answers, reason, ms }        (esiti)
const askTimers = new Map();
const ASK_LABEL = {
  answered: "risposto",
  declined: "saltata",
  cancelled: "annullata",
  expired: "tempo scaduto",
  rejected: "non posta",
  unknown: "esito non registrato",
};

const cssEsc = (s) => (window.CSS && CSS.escape ? CSS.escape(String(s)) : String(s).replace(/["\\]/g, "\\$&"));
const askCardById = (id) => document.querySelector(`.ask[data-ask-id="${cssEsc(id)}"]`);
const askCardsById = (id) => [...document.querySelectorAll(`.ask[data-ask-id="${cssEsc(id)}"]`)];

/**
 * Tiene UNA sola card per domanda.
 *
 * La stessa domanda può essere disegnata due volte: dai messaggi salvati (pi salva il messaggio
 * dell'assistente con la chiamata al tool PRIMA che il tool finisca) e dallo snapshot del turno
 * in corso dopo una riconnessione. Con due card, la risposta ne aggiornava una sola e l'altra
 * restava «in attesa» per sempre: un pezzo di interfaccia che mente. Qui si eliminano i doppioni.
 */
function askDedupe(id, keep) {
  for (const el of askCardsById(id)) if (el !== keep) el.remove();
  return keep;
}

/** Riallinea le mappe con lo stato del server (usato all'apertura e a ogni evento "state"). */
function applyAskState(ask) {
  if (!ask || typeof ask !== "object") return;
  if (Array.isArray(ask.pending)) {
    const ids = new Set(ask.pending.map((p) => p.id));
    for (const id of [...askPending.keys()]) if (!ids.has(id)) askPending.delete(id);
    for (const p of ask.pending) askPending.set(p.id, p);
  }
  if (Array.isArray(ask.resolved)) for (const r of ask.resolved) askDone.set(r.id, r);
  updateWaitingText();
}

/** Testo della barra di stato: se l'agente aspetta una risposta lo si dice, altrimenti
 *  l'utente crede che la dashboard si sia bloccata (è l'attesa che si confonde col guasto). */
function updateWaitingText() {
  const el = $("streamTxt");
  if (!el || !$("dot").classList.contains("on")) return;
  el.textContent = askPending.size ? "in attesa della tua risposta…" : "working…";
}

/** Esito da mostrare: oggetto risolto, `null` = in attesa, `undefined` = non registrato. */
function askResolution(id, explicit) {
  if (explicit) return explicit;
  if (askDone.has(id)) return askDone.get(id);
  if (askPending.has(id)) return null;
  return undefined;
}

/** Costruisce la card. `resolution`: null = interattiva, oggetto = esito, undefined = ignoto. */
function makeAskCard(spec, resolution) {
  const card = document.createElement("div");
  card.className = "ask";
  card.dataset.askId = spec.id || "";

  const head = document.createElement("div");
  head.className = "ask-head";
  const ico = document.createElement("span");
  ico.className = "ask-ico";
  ico.textContent = resolution ? "🗨" : "❓";
  const title = document.createElement("span");
  title.textContent = (spec.questions || []).length > 1 ? "Domande per te" : "Domanda per te";
  head.append(ico, title);
  const timer = document.createElement("span");
  timer.className = "ask-timer";
  head.appendChild(timer);
  card.appendChild(head);

  if (spec.context) {
    const c = document.createElement("div");
    c.className = "ask-context";
    c.textContent = spec.context;
    card.appendChild(c);
  }

  const answersById = new Map(((resolution && resolution.answers) || []).map((a) => [a.id, a]));
  for (const q of spec.questions || []) {
    const box = document.createElement("div");
    box.className = "ask-q";
    box.dataset.qid = q.id;
    const h = document.createElement("div");
    h.className = "ask-qh";
    h.textContent = q.header || "";
    const t = document.createElement("div");
    t.className = "ask-qt";
    t.textContent = q.question || "";
    const opts = document.createElement("div");
    opts.className = "ask-opts";
    for (const o of q.options || []) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "ask-opt" + (q.multiSelect ? " multi" : "");
      b.setAttribute("aria-pressed", "false");
      b.dataset.label = o.label;
      const mark = document.createElement("span");
      mark.className = "ask-mark";
      mark.textContent = "✓";
      const body = document.createElement("span");
      const lb = document.createElement("span");
      lb.className = "ask-lb";
      lb.textContent = o.label;
      body.appendChild(lb);
      if (o.description) {
        const desc = document.createElement("span");
        desc.className = "ask-desc";
        desc.textContent = o.description;
        body.appendChild(desc);
      }
      b.append(mark, body);
      b.onclick = () => {
        const multi = q.multiSelect === true;
        const on = b.getAttribute("aria-pressed") === "true";
        if (!multi) for (const other of opts.querySelectorAll(".ask-opt")) other.setAttribute("aria-pressed", "false");
        b.setAttribute("aria-pressed", multi ? (on ? "false" : "true") : on ? "false" : "true");
        const freeText = box.querySelector(".ask-other");
        if (freeText && b.getAttribute("aria-pressed") === "true") freeText.value = "";
      };
      opts.appendChild(b);
    }
    box.append(h, t, opts);
    const other = document.createElement("input");
    other.className = "ask-other";
    other.type = "text";
    other.maxLength = 2000;
    other.placeholder = "Altro / rispondi a parole tue…";
    other.addEventListener("input", () => {
      if (other.value.trim()) for (const b of opts.querySelectorAll(".ask-opt")) b.setAttribute("aria-pressed", "false");
    });
    box.appendChild(other);

    if (resolution) box.appendChild(askSummaryRow(q, answersById.get(q.id), resolution));
    card.appendChild(box);
  }

  const actions = document.createElement("div");
  actions.className = "ask-actions";
  const send = document.createElement("button");
  send.type = "button";
  send.className = "ask-send";
  send.textContent = "Invia risposte";
  send.onclick = () => askSend(card, "accept");
  const skip = document.createElement("button");
  skip.type = "button";
  skip.className = "ask-skip";
  skip.textContent = "Salta / decidi tu";
  skip.title = "L'agente prosegue con il suo miglior giudizio";
  skip.onclick = () => askSend(card, "decline");
  const note = document.createElement("span");
  note.className = "ask-note";
  note.textContent = "Il turno è sospeso in attesa di te.";
  actions.append(send, skip, note);
  card.appendChild(actions);

  if (resolution) askSetResolved(card, resolution);
  else if (resolution === undefined) askSetUnknown(card);
  else {
    const timeoutAt = spec.timeoutAt || askPending.get(spec.id)?.timeoutAt;
    if (timeoutAt) startAskTimer(card, timeoutAt);
  }
  return card;
}

/** Riga di riepilogo domanda → risposta (resta nel transcript anche per saltate/scadute). */
function askSummaryRow(q, answer, resolution) {
  const row = document.createElement("div");
  row.className = "ask-row";
  const k = document.createElement("span");
  k.className = "ask-k";
  k.textContent = q.header || q.id;
  const v = document.createElement("span");
  v.className = "ask-v";
  const picked = answer ? [...(answer.selected || []), answer.other].filter(Boolean).join(" | ") : "";
  if (picked) v.textContent = picked;
  else if (answer && answer.skipped) v.textContent = "— (saltata)";
  else if (resolution.status === "expired") v.textContent = "— nessuna risposta (tempo scaduto)";
  else if (resolution.status === "cancelled") v.textContent = "— annullata";
  else if (resolution.status === "rejected") v.textContent = "— domanda non posta";
  else v.textContent = "—";
  row.append(k, v);
  return row;
}

/** Trasforma la card in «risolta»: stato esplicito, opzioni disattivate, risposte leggibili. */
function askSetResolved(card, resolution) {
  const id = card.dataset.askId;
  const t = askTimers.get(id);
  if (t) { clearInterval(t); askTimers.delete(id); }
  card.classList.add("done", "disabled");
  card.querySelectorAll("button, input").forEach((el) => (el.disabled = true));
  const head = card.querySelector(".ask-head");
  if (head) {
    head.querySelector(".ask-ico").textContent = "🗨";
    const old = head.querySelector(".ask-status");
    if (old) old.remove();
    const pill = document.createElement("span");
    pill.className = "ask-status " + (resolution.status === "answered" ? "ok" : resolution.status === "rejected" ? "no" : "");
    pill.textContent = ASK_LABEL[resolution.status] || resolution.status;
    head.appendChild(pill);
  }
  const note = card.querySelector(".ask-note");
  if (note) note.textContent = resolution.reason || "";
  card.dataset.askStatus = resolution.status;
}

/** Esito non registrato (turno vecchio, riavvio): non si finge un'attesa che non esiste. */
function askSetUnknown(card) {
  card.classList.add("done", "disabled");
  card.querySelectorAll("button, input").forEach((el) => (el.disabled = true));
  const head = card.querySelector(".ask-head");
  if (head) {
    head.querySelector(".ask-ico").textContent = "🗨";
    const pill = document.createElement("span");
    pill.className = "ask-status";
    pill.textContent = ASK_LABEL.unknown;
    head.appendChild(pill);
  }
  const note = card.querySelector(".ask-note");
  if (note) note.textContent = "nessuna risposta registrata per questa domanda";
}

/** Conto alla rovescia: senza, un'attesa lunga sembra un blocco. */
function startAskTimer(card, timeoutAt) {
  const el = card.querySelector(".ask-timer");
  if (!el) return;
  const id = card.dataset.askId;
  const tick = () => {
    const left = Math.max(0, Number(timeoutAt) - Date.now());
    const s = Math.round(left / 1000);
    el.textContent = left > 0 ? `⏳ ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "⏳ tempo scaduto";
    if (left <= 0) { const t = askTimers.get(id); if (t) { clearInterval(t); askTimers.delete(id); } }
  };
  const old = askTimers.get(id);
  if (old) clearInterval(old);
  askTimers.set(id, setInterval(tick, 1000));
  tick();
}

/** Aggiunge la card al messaggio in corso, in coda ai blocchi già presenti. */
function appendAskCard(spec) {
  // se la domanda è già a schermo (messaggi salvati) non se ne aggiunge una seconda
  const esistente = askCardsById(spec.id)[0];
  if (esistente) return askDedupe(spec.id, esistente);
  if (!cur.wrap) newAssistantBubble();
  if (!cur.wrap) return null;
  const card = makeAskCard(spec, askResolution(spec.id));
  cur.wrap.appendChild(card);
  // il testo che verrà dopo si accoda SOTTO la domanda (come per le card dei tool)
  cur.assistant = null;
  cur.thinking = null;
  scheduleAutoscroll();
  return card;
}

/** Aggiorna una card già a schermo con il suo esito. Idempotente (anche SSE + risposta HTTP). */
function askCardResolve(id, resolution) {
  const cards = askCardsById(id);
  if (!cards.length) return;
  const card = cards[0];
  if (card.classList.contains("done")) {
    askDedupe(id, card);
    return;
  }
  const spec = askPending.get(id) || { id, questions: null };
  const questions = spec.questions?.length ? spec.questions : askQuestionsFromCard(card);
  const done = makeAskCard({ ...spec, id, questions }, resolution);
  card.replaceWith(done);
  askDedupe(id, done);
}

/** Recupera le domande dal DOM (per le card ricostruite senza specifica, es. vecchi segmenti). */
function askQuestionsFromCard(card) {
  return [...card.querySelectorAll(".ask-q")].map((box) => ({
    id: box.dataset.qid || "",
    header: box.querySelector(".ask-qh")?.textContent || "",
    question: box.querySelector(".ask-qt")?.textContent || "",
    options: [...box.querySelectorAll(".ask-opt")].map((b) => ({
      label: b.dataset.label || "",
      description: b.querySelector(".ask-desc")?.textContent || "",
    })),
    multiSelect: box.querySelector(".ask-opt.multi") !== null,
  }));
}

/** Risposte raccolte dalla card. Le domande lasciate vuote tornano come "skipped". */
function collectAskAnswers(card) {
  return [...card.querySelectorAll(".ask-q")].map((box) => {
    const selected = [...box.querySelectorAll('.ask-opt[aria-pressed="true"]')].map((b) => b.dataset.label);
    const other = (box.querySelector(".ask-other")?.value || "").trim();
    return { id: box.dataset.qid || "", selected, other: other || null, skipped: !selected.length && !other };
  });
}

/** Invio delle risposte (`accept`) o salto (`decline`) al server, che risveglia il tool. */
async function askSend(card, action) {
  const id = card.dataset.askId;
  if (!id) return;
  const note = card.querySelector(".ask-note");
  const buttons = [...card.querySelectorAll("button")];
  buttons.forEach((b) => (b.disabled = true));
  if (note) note.textContent = "invio…";
  const answers = action === "decline" ? null : collectAskAnswers(card);
  try {
    const body = action === "decline" ? { id, action: "decline" } : { id, action: "accept", answers };
    const r = await fetch("/api/ask/respond", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `errore ${r.status}`);
    // l'esito definitivo arriva anche via SSE: qui si anticipa per reattività
    const status = d.status || (action === "decline" ? "declined" : "answered");
    const resolution = askDone.get(id) || { status, answers, reason: "risposta dell'utente" };
    askDone.set(id, resolution);
    askPending.delete(id);
    askCardResolve(id, resolution);
    updateWaitingText();
  } catch (err) {
    buttons.forEach((b) => (b.disabled = false));
    if (note) note.textContent = "non inviata: " + (err?.message || err);
  }
}

/* Gli eventi delle domande sono registrati accanto agli altri listener SSE (dopo `new EventSource`),
   perché qui la connessione non esiste ancora. */

function appendText(d) {
  if (!cur.wrap) newAssistantBubble();
  appendBubbleText(ensureTextBlock(), d);
  scheduleAutoscroll();
}
function appendThinking(d) {
  if (!cur.wrap) newAssistantBubble();
  const box = ensureThinkingBlock();
  const corpo = box.querySelector(".tbody");
  if (!corpo) return;
  corpo.textContent += d;
  const meta = box.querySelector(".tmeta");
  if (meta) meta.textContent = fmt(corpo.textContent.length) + " caratteri";
  scheduleAutoscroll();
}

/** Testo/pensiero complessivo del messaggio in corso (per stop e notifiche). */
function currentAssistantText() {
  return cur.wrap ? [...cur.wrap.querySelectorAll(".bubble")].map((b) => bubbleText(b)).join("") : "";
}
function currentThinkingText() {
  return cur.wrap ? [...cur.wrap.querySelectorAll(".thinking")].map((t) => t.textContent).join("\n") : "";
}

/**
 * Ricostruisce il messaggio in corso dai segmenti inviati dal server.
 * È il riallineamento dopo una riconnessione: sovrascrivere l'intero messaggio rende
 * l'operazione idempotente (i delta già applicati non si duplicano) e conserva la
 * posizione dei tool, che il solo testo concatenato non può ricostruire.
 */
function renderStreamSegments(segments) {
  if (!cur.wrap) newAssistantBubble();
  if (!cur.wrap) return;
  for (const el of [...cur.wrap.children]) {
    if (el === cur.who) continue;
    revokeBlobsIn(el); // le anteprime appena rimosse non devono tenere in vita i Blob URL
    cur.wrap.removeChild(el);
  }
  cur.assistant = null; cur.thinking = null; cur.tools = new Map();
  const streamPaths = new Set();
  for (const s of segments || []) {
    if (s.kind === "thinking") {
      const t = thinkingBlock(s.text || "");
      cur.wrap.appendChild(t); cur.thinking = t;
    } else if (s.kind === "text") {
      const b = document.createElement("div"); b.className = "bubble";
      cur.wrap.appendChild(b); cur.assistant = b;
      renderRichText(b, s.text || "");
    } else if (s.kind === "tool") {
      // Le domande all'utente tornano come card, non come riga «🔧 ask_user»: dopo una
      // riconnessione l'agente sta ancora aspettando, e la card deve poter ricevere la risposta.
      if (s.ask) {
        // Se la domanda è già disegnata dai messaggi salvati, NON se ne aggiunge una copia:
        // due card per la stessa domanda = una resta «in attesa» anche dopo la risposta.
        if (s.id && askCardById(s.id)) continue;
        const spec = {
          id: s.id,
          questions: s.ask.questions,
          context: s.ask.context,
          timeoutAt: askPending.get(s.id)?.timeoutAt ?? null,
        };
        const askCard = askDedupe(s.id, makeAskCard(spec, askResolution(s.id)));
        cur.wrap.appendChild(askCard);
        if (s.id) cur.tools.set(s.id, askCard);
        continue;
      }
      const card = toolCard({ name: s.name, summary: s.summary, status: s.status, statico: true });
      cur.wrap.appendChild(card);
      if (s.id) cur.tools.set(s.id, card);
      if (s.path) streamPaths.add(s.path);
    }
  }
  if (streamPaths.size) cur.wrap.appendChild(fileCardsBox([...streamPaths], ""));
  scheduleAutoscroll();
}

function setStatus(on) {
  $("dot").classList.toggle("on", on);
  $("streamTxt").textContent = on ? "working…" : "idle";
  if (on) updateWaitingText();
  $("send").hidden = on;
  $("stop").hidden = !on;
  $("send").disabled = on;
  if ($("compactBtn")) $("compactBtn").disabled = on || compacting;
  if (!on) { finalizeSvgStreaming(); revokeDetachedBlobs(); resetCur(); }
}

/**
 * Stato della connessione SSE, mostrato in barra di stato.
 * Non è un dettaglio estetico: quando lo stream cade la chat smette di aggiornarsi, e senza un
 * segnale l'utente crede che l'harness si sia bloccato e ricarica la pagina (difetto segnalato:
 * «vedo solo i comandi e non vedo la catena di pensiero né nulla, a meno che non faccia refresh»).
 */
function setConnState(lost) {
  const el = $("connTxt");
  if (!el) return;
  el.textContent = lost ? "⚠ riconnessione…" : "";
  el.title = lost
    ? "stream caduto: la dashboard si riconnette e riallinea da sola, la risposta non va persa"
    : "";
}

/* ----------------------------------------------------------------------------------------
 * Connessione SSE — creata da UNA funzione, e RICREABILE su sospetto di morte silenziosa.
 *
 * Perché serve: se lo stream muore in modo silenzioso (half-open: il socket resta aperto ma
 * non arriva più nulla) il browser NON emette `error`, quindi non ritenta da solo e la chat
 * resta congelata per sempre: il testo si ferma a metà, l'indicatore continua a dire
 * «working…» col pulsante ⏹ stop a schermo, e l'ultimo pezzo della risposta non arriva più
 * (difetto segnalato: «non vedo l'ultimo pezzo… rimane come se pensasse… devo fare F5»).
 *
 * Le due difese:
 *   1. `streamLost` — segna una caduta vera (errore di trasporto) e obbliga al riallineamento
 *      dalla verità del server, invece di fidarsi dei delta che sono andati persi.
 *   2. watchdog di inattività — il server manda un EVENTO `heartbeat` ogni 20 s (prima era
 *      un commento SSE `: ka`, che il browser scarta senza avvisare: `lastEventAt` restava
 *      fermo e il watchdog ricreava la connessione ogni ~50 s a ogni attesa silenziosa):
 *      se il silenzio supera SSE_SILENCE_MS mentre un turno è in corso (o dopo una caduta),
 *      si chiede lo stato via HTTP e, se il turno è ancora vivo, si ricrea la connessione.
 *      Il listener sotto registra il battito: aggiorna `lastEventAt` e non tocca il DOM.
 * I listener sono registrati una volta in `esHandlers` e riapplicati a ogni nuova connessione.
 * ---------------------------------------------------------------------------------------- */
let es = null;
let lastEventAt = Date.now();
let streamLost = false;      // stream caduto: ciò che è a schermo può essere incompleto
const esHandlers = [];
const SSE_SILENCE_MS = 45000;   // 2 battiti mancati (il battito è di 20 s) = stream sospetto
const WATCHDOG_MS = 5000;

/** Registra un listener sulla connessione corrente, aggiornando il battito a ogni evento. */
function esOn(type, fn) {
  const wrapped = (e) => { lastEventAt = Date.now(); fn(e); };
  esHandlers.push([type, wrapped]);
  es.addEventListener(type, wrapped);
}

/** Ricrea la connessione applicando gli stessi listener (per lo stream morto in silenzio). */
function connectEvents() {
  const vecchia = es;
  es = new EventSource("/events");
  for (const [t, f] of esHandlers) es.addEventListener(t, f);
  if (vecchia) { try { vecchia.close(); } catch {} }
  lastEventAt = Date.now();
}

es = new EventSource("/events");

/**
 * Riallinea il DOM alla verità del server, senza mai cancellare testo più fresco di quello
 * salvato. Il vincolo è quello documentato accanto all'evento `state`: a turno in corso il
 * ridisegno cancellerebbe la risposta appena arrivata, quindi si ridisegna solo se il turno è
 * finito oppure se il testo salvato è almeno lungo quanto quello a schermo.
 */
function applyServerTruth(st) {
  if (typeof st.streaming === "boolean") setStatus(st.streaming);
  let ridisegnato = false;
  if (Array.isArray(st.messages)) {
    const salvato = st.messages.filter((m) => m.role === "assistant").map((m) => m.content || "").join("");
    const aSchermo = currentAssistantText();
    if (!st.streaming || salvato.length >= aSchermo.length) {
      const cambiata = !!(st.sessionId && st.sessionId !== currentSessionId);
      if (st.sessionId) currentSessionId = st.sessionId;
      currentMessages = st.messages;
      localMsgs = 0;
      loadedSessionId = st.sessionId || loadedSessionId;
      chat.setAttribute("aria-busy", "false");
      if (cambiata) resetCur();
      renderMessages(currentMessages);
      ridisegnato = true;
    }
  }
  if (!st.streaming) {
    streamLost = false;
    setConnState(false);
  }
  return ridisegnato;
}

/** Chiede lo stato al server e riallinea. Ritorna true se il server dice «turno in corso». */
async function resyncFromServer() {
  let st = null;
  try {
    const r = await fetch("/api/state");
    if (!r.ok) return false;
    st = await r.json();
  } catch {
    return false;
  }
  applyServerTruth(st);
  return !!st.streaming;
}

/* Watchdog: se il canale tace oltre la soglia mentre un turno è in corso (o dopo una caduta),
   la chat è probabilmente congelata. Si chiede la verità al server e, se il turno è ancora
   vivo, si ricrea la connessione: senza questo, lo stream half-open resta morto per sempre. */
setInterval(() => {
  const silenzio = Date.now() - lastEventAt;
  if (silenzio < SSE_SILENCE_MS) return;
  const inCorso = $("dot").classList.contains("on");
  if (!inCorso && !streamLost) return;
  resyncFromServer().then((ancoraInCorso) => {
    // readyState 2 = CLOSED: questa connessione non ritenterà mai più da sola (close() esplicito,
    // o il browser ha rinunciato). Senza ricrearla, il turno SUCCESSIVO non arriverebbe più.
    // Negli altri casi si ricrea solo se il turno è ancora in corso e il silenzio persiste
    // (stream zombie: socket aperto, nessun dato, nessun `error`).
    if (es.readyState === 2) connectEvents();
    else if (ancoraInCorso && Date.now() - lastEventAt >= SSE_SILENCE_MS) connectEvents();
  });
}, WATCHDOG_MS);
/** Messaggi della conversazione attiva: arrivano dalla GET iniziale / si aggiornano quando lo
 *  stato li include, e vengono ricostruiti nella chat da renderMessages(). */
let currentMessages = [];
/** Al cambio chat la vista va messa SUBITO nello stato "sto caricando": senza questo la
 *  conversazione precedente resta a schermo per 1-2 secondi e sembra che il cambio di chat
 *  non abbia funzionato (difetto segnalato e misurato: contenuto nuovo a ~2,3 s). */
function showChatLoading() {
  chat.setAttribute("aria-busy", "true");
  revokeAllBlobs();
  chat.innerHTML = '<div class="empty chat-loading"><span class="spin" aria-hidden="true"></span>carico la conversazione…</div>';
}

/** Di quante bolle il DOM è più avanti rispetto alla lista dei messaggi nota (currentMessages).
 *  Le bolle del messaggio appena inviato e della risposta in corso stanno solo nel DOM: l'evento
 *  di stato di fine risposta NON deve ridisegnare la chat con la lista vecchia, altrimenti
 *  cancella la risposta appena arrivata (difetto verificato: la risposta restava nel file di
 *  sessione ma spariva dalla schermata a fine generazione). */
/** Aggiunge i pulsanti di azione all'ultima bolla (e li toglie alla precedente) senza
 *  ricostruire la conversazione. */
function refreshTailActions() {
  const msgs = [...chat.querySelectorAll(".msg")];
  const last = msgs[msgs.length - 1];
  if (!last) return;
  for (const m of msgs.slice(0, -1)) {
    for (const b of m.querySelectorAll(".mact")) if (b.textContent.includes("rigenera")) b.remove();
  }
  if (last.querySelector(".msgacts")) return;
  const busy = $("dot").classList.contains("on");
  const text = bubbleText(last.querySelector(".bubble"));
  last.appendChild(
    last.classList.contains("assistant")
      ? msgActions({ role: "assistant", text }, { copy: !!text, regen: !busy })
      : msgActions({ role: "user", text }, { copy: !!text, edit: !busy }),
  );
}

/* Caricamento dei messaggi: UNA sola richiesta per volta, riuso di quella in volo e scarto
 * delle risposte superate. Prima l'evento SSE "state" e il ritorno del POST
 * /api/sessions/open ne lanciavano DUE (2 x 1,6 MB per un solo cambio chat) e la risposta più
 * lenta poteva sovrascrivere la vista mostrando i messaggi della chat sbagliata. */
let chatEpoch = 0;
let loadingId = 0;
let loadingSession = null;
let loadingPromise = null;
let loadedSessionId = null;   // sessione i cui messaggi sono effettivamente a schermo

/** Rilegge i messaggi della sessione attiva (lo stato "leggero" non li porta con sé). */
function reloadMessages() {
  const wanted = currentSessionId ?? null;
  // i messaggi di questa sessione sono già a schermo (o una richiesta è in volo per lei): basta
  if (wanted && loadedSessionId === wanted) return Promise.resolve();
  if (loadingPromise && loadingSession === wanted) return loadingPromise;
  const epoch = ++chatEpoch;
  const id = ++loadingId;
  loadingSession = wanted;
  loadingPromise = (async () => {
    try {
      const r = await fetch("/api/state");
      if (!r.ok) return;
      const st = await r.json();
      if (epoch !== chatEpoch) return;                                      // superata da un caricamento più recente
      if (st.sessionId && currentSessionId && st.sessionId !== currentSessionId) return; // payload di un'altra sessione
      if (Array.isArray(st.messages)) currentMessages = st.messages;
      if (st.sessionId) currentSessionId = st.sessionId;
      lastState = { ...(lastState || {}), ...st };
      resetCur();
      loadedSessionId = st.sessionId || wanted;
      chat.setAttribute("aria-busy", "false");
      renderMessages(currentMessages);
      renderStats(st);
      autoscroll(true);
    } catch {
      /* niente */
    } finally {
      if (loadingId === id) { loadingPromise = null; loadingSession = null; }
    }
  })();
  return loadingPromise;
}

// Il battito del server (evento vero, non commento SSE): serve SOLO a dire «lo stream è
// vivo»; `esOn` aggiorna `lastEventAt`, quindi il watchdog non confonde un'attesa lunga
// (modello che non risponde ancora, tool silenzioso) con un canale morto.
esOn("heartbeat", () => {});

esOn("state", (e) => {
  const st = JSON.parse(e.data);
  // Prima di tutto le domande pendenti/esiti: lo stato del server è la verità, e la card
  // deve essere disegnata nello stesso passaggio che ridisegna i messaggi.
  applyAskState(st.ask);
  // Il primo evento di ogni connessione (e gli stati completi) PORTANO i messaggi: si usano
  // quelli, senza chiedere di nuovo la stessa cosa al server. Gli aggiornamenti successivi
  // sono "leggeri" (senza messaggi) e non devono svuotare la chat.
  const conMessaggi = Array.isArray(st.messages);
  if (conMessaggi) currentMessages = st.messages;
  lastState = st;
  const cambiata = !!(st.sessionId && st.sessionId !== currentSessionId);
  if (cambiata) {
    currentSessionId = st.sessionId;
    resetCur();
    if (conMessaggi) {
      localMsgs = 0;
      loadedSessionId = st.sessionId;
      chat.setAttribute("aria-busy", "false");
      renderMessages(currentMessages);
    } else {
      showChatLoading();
      reloadMessages();
    }
  }
  sessionsData.current = st.sessionId || sessionsData.current;
  // Lo stato del server è la verità anche sul fatto che una risposta sia in corso: se durante
  // una disconnessione la risposta è finita (o ne è partita un'altra), il dot non deve restare
  // fermo su «working…» per sempre.
  if (typeof st.streaming === "boolean" && st.streaming !== $("dot").classList.contains("on")) {
    setStatus(st.streaming);
  }
  renderStats(st);
  if (!cambiata) {
    // Dopo una caduta dello stream il DOM può essere indietro (i delta finali non sono mai
    // arrivati, e a turno finito il server non manda più lo snapshot): si riallinea dalla
    // verità del server invece di fidarsi di quello che è a schermo.
    if (streamLost) {
      if (conMessaggi) applyServerTruth(st);
      else void resyncFromServer();
    }
    // Con una risposta appena scritta dallo stream il DOM è più aggiornato della lista nota:
    // ridisegnarlo la cancellerebbe. Si aggiornano solo i pulsanti dell'ultima bolla.
    // Se il turno è ANCORA in corso non si aggiungono azioni: finirebbero in mezzo al
    // messaggio, sopra il testo che deve ancora arrivare.
    else if (localMsgs > 0) { if (!$("dot").classList.contains("on")) refreshTailActions(); }
    else renderMessages(currentMessages);
  }
  // la lista è già in sessionsData (evento "sessions"): basta ridisegnarla, nessun refetch
  renderSessions();
});

esOn("sessions", (e) => {
  sessionsData = JSON.parse(e.data);
  // si ridisegna anche a drawer chiuso: altrimenti il badge "● attiva" resta quello vecchio
  // e l'utente, riaprendo la lista, vede la chat sbagliata marcata come attiva.
  renderSessions();
});
esOn("text_delta", (e) => appendText(JSON.parse(e.data).delta));
esOn("thinking_delta", (e) => appendThinking(JSON.parse(e.data).delta));
// Traccia del gate automatico dei subagent: appare PRIMA del pensiero e della risposta (l'evento
// parte quando il turno viene inviato), così si legge il perché della scelta insieme al lavoro.
esOn("subagent_auto", (e) => {
  let d; try { d = JSON.parse(e.data); } catch { d = {}; }
  if (!cur.wrap) newAssistantBubble();
  cur.wrap.appendChild(notaBlock(d));
  cur.thinking = null;
  cur.assistant = null;
  scheduleAutoscroll();
});
// La card del tool entra DENTRO il messaggio in corso, nell'ordine reale: prima veniva
// appesa in fondo alla chat, fuori dal messaggio. Con un turno pieno di `bash` l'utente
// vedeva solo una colonna di «🔧 bash …» e il testo/pensiero restava sopra, fuori vista
// (sembrava bloccato; il refresh lo ricostruiva perché legge la sessione salvata).
esOn("tool_start", (e) => {
  let d; try { d = JSON.parse(e.data); } catch { d = {}; }
  appendToolCard(d);
});
esOn("tool_end", (e) => {
  let d; try { d = JSON.parse(e.data); } catch { d = {}; }
  endToolCard(d);
  // il file appena scritto/letto si può scaricare SUBITO: niente più card solo dopo il reload
  if (d.path) attachStreamFile(d.path, d.toolCallId ? cur.tools?.get(d.toolCallId) : null);
});
// Domande interattive: il server è la verità (pendenti ed esiti), la card a schermo si adegua.
// La domanda viene inserita nel messaggio in corso, all'altezza in cui l'agente l'ha posta.
esOn("ask_request", (e) => {
  let d; try { d = JSON.parse(e.data); } catch { return; }
  askPending.set(d.id, d);
  updateWaitingText();
  const existing = askCardById(d.id);
  // già a schermo dai messaggi salvati: si tiene quella (niente doppioni)
  if (existing) askDedupe(d.id, existing);
  else if (cur.wrap || $("dot").classList.contains("on")) appendAskCard(d);
});
esOn("ask_resolved", (e) => {
  let d; try { d = JSON.parse(e.data); } catch { return; }
  askDone.set(d.id, d);
  askPending.delete(d.id);
  askCardResolve(d.id, d);
  updateWaitingText();
});
esOn("status", (e) => {
  const d = JSON.parse(e.data);
  if (d.compacting !== undefined) { compacting = !!d.compacting; renderCompactBtn(); }
  if (d.streaming === undefined) return;
  const wasWorking = $("dot").classList.contains("on");
  if (wasWorking && !d.streaming) {
    const txt = currentAssistantText() || partialAfterAbort?.text || "";
    notifyDone(txt);
  }
  setStatus(!!d.streaming);
});
/**
 * Riallineamento della risposta in corso. Il server manda i SEGMENTI (pensiero/testo/tool)
 * nell'ordine reale: si ricostruisce l'intero messaggio, quindi il riallineamento è
 * idempotente (niente testo duplicato dal replay) e i tool restano al loro posto.
 * `text`/`thinking` restano accettati per compatibilità (client o test più vecchi).
 */
esOn("stream_snapshot", (e) => {
  let d;
  try { d = JSON.parse(e.data); } catch { return; }
  if (Array.isArray(d.segments)) { renderStreamSegments(d.segments); return; }
  const testo = typeof d.text === "string" ? d.text : "";
  const think = typeof d.thinking === "string" ? d.thinking : "";
  if (!testo && !think) return;
  const segs = [];
  if (think) segs.push({ kind: "thinking", text: think });
  if (testo) segs.push({ kind: "text", text: testo });
  renderStreamSegments(segs);
});
esOn("open", () => { if (!streamLost) setConnState(false); });
// EventSource emette un evento chiamato «error» anche per i guasti di TRASPORTO: in quel caso
// e.data è undefined e non c'è nessun errore applicativo da mostrare. Trattarlo come errore del
// modello era il difetto n.1: mandava la UI in idle e azzerava cur.assistant, così le card dei
// tool continuavano ad arrivare mentre testo e thinking sparivano fino al refresh della pagina.
esOn("error", (e) => {
  // Guasto di TRASPORTO (e.data non è definito): la connessione è caduta davvero e i delta
  // finali possono essere andati persi. `streamLost` obbliga al riallineamento quando lo
  // stream torna (o quando se ne accorge il watchdog).
  if (e.data === undefined) { streamLost = true; setConnState(true); return; }
  try { $("err").textContent = JSON.parse(e.data).message; } catch {}
  setStatus(false);
});
esOn("files_touch", () => { if (document.body.dataset.tab === "files") refreshDir(); });
// Il progetto è cambiato (anche da un'altra scheda/dispositivo): la vista 📦 e le stelle nel
// file manager si riallineano senza ricaricare la pagina.
esOn("progetto", (e) => {
  try {
    progettoCache = JSON.parse(e.data);
  } catch {
    progettoCache = null;
  }
  if (document.body.dataset.tab === "progetto") renderProgetto();
  if (document.body.dataset.tab === "files") refreshDir();
});

/* live view del browser: frame, url, stato e controllo */
esOn("browser_frame", (e) => {
  if (document.body.dataset.tab !== "live") return; // non renderizzare se non si sta guardando
  try {
    liveRenderFrame(JSON.parse(e.data));
  } catch {}
});

/* la risposta dell'agente arriva anche nella chat live, così si capisce cosa sta facendo */
esOn("text_delta", (e) => {
  if (document.body.dataset.tab !== "live") return;
  try {
    const d = JSON.parse(e.data).delta;
    if (!liveAgentMsg) liveAgentMsg = liveChatPush("agent", "");
    liveAgentMsg.text += d;
    liveChatRender();
  } catch {}
});
esOn("tool_start", (e) => {
  if (document.body.dataset.tab !== "live") return;
  try {
    liveChatPush("tool", JSON.parse(e.data).toolName + "…");
  } catch {}
});
esOn("status", (e) => {
  if (document.body.dataset.tab !== "live") return;
  try {
    const st = JSON.parse(e.data);
    if (st.streaming) liveSetStreaming(true);
    else liveSetStreaming(false);
  } catch {}
});
esOn("error", (e) => {
  if (document.body.dataset.tab !== "live") return;
  try {
    liveChatPush("err", JSON.parse(e.data).message || "errore");
  } catch {}
});
esOn("browser_url", (e) => {
  try {
    const j = JSON.parse(e.data);
    const bar = $("liveUrlBar");
    if (j.url && bar && document.activeElement !== bar) bar.value = j.url;
  } catch {}
});
esOn("browser_live", (e) => {
  try { applyLive(JSON.parse(e.data).state, null); } catch {}
});
esOn("browser_control", (e) => {
  try { applyLive(null, JSON.parse(e.data).mode); } catch {}
});
esOn("browser_live_error", (e) => {
  try { $("liveStats").textContent = "⚠ " + (JSON.parse(e.data).message || "errore live view"); } catch {}
});
esOn("goals", (e) => {
  try { goals = JSON.parse(e.data).goals || []; } catch { goals = []; }
  if (document.body.dataset.tab === "goals") renderGoals();
});
// La memoria si è mossa: una chat è stata chiusa (il suo episodio è stato archiviato), è finito
// un turno di lavoro, è passato il giro periodico o si è premuto «ricostruisci». Prima lo si
// scopriva solo ricaricando la pagina — cioè la vista mentiva per omissione. La vista aperta si
// rilegge, e la chiusura di una chat si annuncia: è il momento in cui l'utente vuole sapere che
// il contenuto NON si è perso.
esOn("memoria", (e) => {
  let d = {};
  try { d = JSON.parse(e.data) || {}; } catch { /* payload illeggibile: si aggiorna comunque */ }
  if (document.body.dataset.tab === "memoria") caricaMemoria();
  if (d.errore || d.errori?.length) toast("🗄 archivio della chat incompleto: " + (d.errore || d.errori.join(" | ")), "err");
  else if (d.motivo === "chat chiusa" && d.episodi) toast(`🗄 chat precedente archiviata: ${d.episodi} episod${d.episodi === 1 ? "io" : "i"}, ${d.nodi ?? "?"} nodi in memoria`, "ok");
});
esOn("schedule", (e) => {
  try {
    const d = JSON.parse(e.data);
    crons = d.schedules || [];
    cronRunning = d.running || null;
  } catch { /* ignore */ }
  if (document.body.dataset.tab === "cron") renderCrons();
});
esOn("schedule_run", (e) => {
  let ev;
  try { ev = JSON.parse(e.data); } catch { return; }
  if (ev.status === "start") {
    cronRunning = ev.id;
    if (document.body.dataset.tab === "cron") renderCrons();
    return;
  }
  cronRunning = null;
  notifySchedule(ev);
  loadCrons();
});

/* ---- input & allegati ---- */
const input = $("input");
function autosize() { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, window.innerHeight * 0.4) + "px"; }
input.addEventListener("input", autosize);

function renderChips() {
  const el = $("attachChips"); el.innerHTML = "";
  if (uploadInCorso > 0) {
    const c = document.createElement("span");
    c.className = "chip carico";
    c.textContent = uploadInCorso === 1 ? "⏳ carico il file…" : `⏳ carico ${uploadInCorso} file…`;
    el.appendChild(c);
  }
  attachments.forEach((a, i) => {
    const chip = document.createElement("span"); chip.className = "chip";
    if (a.previewUrl) { const img = document.createElement("img"); img.src = a.previewUrl; chip.appendChild(img); }
    else chip.appendChild(document.createTextNode("📎"));
    const nm = document.createElement("span"); nm.textContent = a.name; chip.appendChild(nm);
    const x = document.createElement("button"); x.type = "button"; x.textContent = "✕";
    x.onclick = () => { if (a.previewUrl) URL.revokeObjectURL(a.previewUrl); attachments.splice(i, 1); renderChips(); };
    chip.appendChild(x);
    el.appendChild(chip);
  });
}
$("attachBtn").onclick = () => $("attachInput").click();

/* ---- un solo percorso per allegare, qualunque sia il gesto ----
   File scelto dal disco, immagine incollata dalla clipboard, file trascinato nella finestra:
   sono lo stesso lavoro (carica, leggi il mime vero, metti in `attachments`) e devono passare
   dalla stessa funzione. Tre copie divergono, e quella usata meno si rompe prima. */
let uploadInCorso = 0;
const TETTO_ALLEGATO = 32 * 1024 * 1024;

/** Estensione dal mime della clipboard (che a volte è vuoto o generico). */
function estensioneDaMime(mime) {
  const m = String(mime || "").toLowerCase();
  if (m.includes("jpeg") || m.includes("jpg")) return "jpg";
  if (m.includes("webp")) return "webp";
  if (m.includes("gif")) return "gif";
  if (m.includes("avif")) return "avif";
  if (m.includes("png")) return "png";
  return "png";
}

/** Nome leggibile per ciò che arriva senza nome (uno screenshot incollato). */
function nomeDaClipboard(file, i = 0) {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  const quando = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  return `screenshot-${quando}${i ? `-${i + 1}` : ""}.${estensioneDaMime(file.type)}`;
}

async function allegaFiles(elenco) {
  const files = [...(elenco || [])].filter(Boolean);
  if (!files.length) return;
  // se il gesto arriva da un'altra vista, si torna in chat: è lì che finiranno gli allegati
  if (document.body.dataset.tab !== "chat" && typeof showTab === "function") showTab("chat");
  uploadInCorso += files.length;
  renderChips();
  try {
    for (const [i, f] of files.entries()) {
      if (f.size > TETTO_ALLEGATO) {
        alert(`${f.name || "file"}: troppo grande (max ${TETTO_ALLEGATO / 1048576} MB)`);
        continue;
      }
      const nome = f.name && f.name !== "image.png" && !/^blob:?/.test(f.name) ? f.name : nomeDaClipboard(f, i);
      try {
        const r = await fetch(`/api/chat/upload?name=${encodeURIComponent(nome)}`, { method: "POST", body: f });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) {
          alert(j.error || "upload fallito");
          continue;
        }
        const item = { path: j.path, name: j.name, mime: j.mime, image: j.image };
        if (j.image && f.size < 4_000_000) item.previewUrl = URL.createObjectURL(f);
        attachments.push(item);
      } catch {
        alert("errore di rete durante l'upload");
      } finally {
        uploadInCorso = Math.max(0, uploadInCorso - 1);
        renderChips();
      }
    }
  } finally {
    uploadInCorso = 0;
    renderChips();
  }
}

$("attachInput").onchange = (e) => {
  const files = [...e.target.files];
  e.target.value = "";
  void allegaFiles(files);
};

/* ---- incolla: uno screenshot negli appunti diventa un allegato ----
   Il caso d'uso è «catturo lo schermo (⌘/Ctrl+Shift+4) e incollo qui». Gli appunti possono
   contenere PIÙ immagini e anche testo: si allegano le immagini e, se c'è del testo, lo si
   lascia incollare normalmente nel campo (per questo il preventDefault scatta solo con file). */
document.addEventListener("paste", (e) => {
  const items = [...(e.clipboardData?.items || [])];
  const files = items
    .filter((it) => it.kind === "file" && String(it.type).startsWith("image/"))
    .map((it) => it.getAsFile())
    .filter(Boolean);
  if (!files.length) return;
  e.preventDefault();
  void allegaFiles(files);
});

/* ---- trascina e rilascia nella finestra ----
   Il contatore serve perché dragenter/dragleave arrivano anche passando sopra i figli: senza,
   il velo lampeggia a ogni elemento attraversato. Si accetta solo un trascinamento di FILE. */
let dragProfondita = 0;
const trascinaFile = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
const spegniVelo = () => {
  dragProfondita = 0;
  document.body.classList.remove("dragging-files");
};
document.addEventListener("dragenter", (e) => {
  if (!trascinaFile(e)) return;
  e.preventDefault();
  dragProfondita += 1;
  document.body.classList.add("dragging-files");
});
document.addEventListener("dragover", (e) => {
  if (!trascinaFile(e)) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
});
document.addEventListener("dragleave", (e) => {
  if (!trascinaFile(e)) return;
  dragProfondita = Math.max(0, dragProfondita - 1);
  if (!dragProfondita) document.body.classList.remove("dragging-files");
});
document.addEventListener("drop", (e) => {
  const files = e.dataTransfer?.files;
  if (!files || !files.length) return;
  e.preventDefault();
  spegniVelo();
  void allegaFiles(files);
});
window.addEventListener("blur", spegniVelo);

async function send() {
  const text = input.value.trim();
  if (!text && !attachments.length) return;
  $("err").textContent = ""; input.value = ""; autosize();
  const atts = attachments.slice();
  const editing = editingLast;
  pushHist(text);
  maybeAskNotify();
  partialAfterAbort = null;
  if (editing) cancelEdit(true);
  if (!editing) appendUserMessage(text, atts);
  newAssistantBubble(); setStatus(true);
  try {
    const r = editing
      ? await fetch("/api/messages/edit", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text, attachments: atts.map(a => ({ path: a.path, name: a.name, mime: a.mime })) }),
        })
      : await fetch("/api/prompt", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text, attachments: atts.map(a => ({ path: a.path, name: a.name, mime: a.mime })) }),
        });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      $("err").textContent = j.error || "errore";
      setStatus(false);
      if (editing) startEditMessage(text); // non perdere la modifica
      else { input.value = text; autosize(); }
      return;
    }
    for (const a of atts) if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
    attachments = attachments.filter(a => !atts.includes(a));
    renderChips();
  } catch { $("err").textContent = "connessione persa"; setStatus(false); }
}
$("send").onclick = send;
$("stop").onclick = stopStream;
input.addEventListener("keydown", (e) => {
  if (cmdKeydown(e)) return;
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); return; }
  if (e.altKey) return;
  if (histArrows(e)) return;
});
input.addEventListener("input", cmdOnInput);
$("subagentToggle").onclick = toggleSubagents;
$("subagentMax").addEventListener("change", (e) => setSubagentMax(e.target.value));
$("askToggle").addEventListener("click", () => toggleAsk());
$("decisionMToggle")?.addEventListener("click", () => toggleDecisionM());
$("timestralToggle")?.addEventListener("click", () => toggleTimestral());
$("timestralSize")?.addEventListener("change", (e) => cambiaTagliaTimestral(e.target.value));
$("modelSel").onchange = (e) => postJSON("/api/model", { id: e.target.value });
$("thinkSel").onchange = (e) => postJSON("/api/thinking", { level: e.target.value });

/* Suggerimento del campo di scrittura: su telefono il campo è stretto (restano ~180px fra
   le icone e il pulsante) e il testo lungo andava a capo, allargando il composer di due
   righe proprio dove serve spazio per la conversazione. Lì il suggerimento si accorcia;
   tornando su schermo largo ricompare quello completo. */
(function suggerimentoCampo() {
  const campo = $("input");
  if (!campo) return;
  const lungo = campo.placeholder;
  const corto = "Scrivi un prompt…";
  const stretto = window.matchMedia("(max-width: 760px)");
  const applica = () => {
    if (campo.placeholder !== corto && campo.placeholder !== lungo) return; // già sostituito da altri
    campo.placeholder = stretto.matches ? corto : lungo;
  };
  applica();
  stretto.addEventListener?.("change", applica);
})();

/* ============================ COMANDI SLASH ============================ */
// Digitando "/" compare la palette: i comandi NON vanno al modello, vengono
// eseguiti sull'harness (POST /api/command) o nell'interfaccia. Il catalogo
// arriva dal server, così i valori ammessi (livelli di thinking, modelli,
// goal, pianificazioni) sono sempre quelli veri.

let lastState = null;      // ultimo stato ricevuto, per ri-renderizzare
let cmdNotices = [];       // esiti dei comandi mostrati in chat
// Schede raggiungibili con `/tab <nome>`: una sola fonte per il comando, la palette e i test.
// (Vive qui, dentro il blocco dei comandi, perché è il comando a usarla.)
const TAB_NAMES = ["chat", "files", "goals", "cron", "skills", "progetto", "agenda", "live"];
let cmdCatalog = null;     // catalogo dal server
let cmdLoadedAt = 0;
let cmdByKey = new Map();  // nome/alias -> comando
let cmdItems = [];         // voci mostrate nella palette
let cmdSel = 0;
let cmdMode = "command";   // "command" | "option" | "hint"
let cmdParamIdx = 0;
let cmdQuery = "";
let cmdSuppressed = false; // Esc: non riaprire finché il testo cambia
let cmdSuppressedFor = null; // testo al momento dell'Esc
let cmdOpen = false;       // la palette sta intercettando i tasti?

const cmdPanel = $("cmdPanel");
const cmdList = $("cmdList");

async function loadCommandCatalog(force) {
  if (!force && cmdCatalog && Date.now() - cmdLoadedAt < 60_000) return cmdCatalog;
  try {
    const r = await fetch("/api/commands");
    const j = await r.json();
    if (!r.ok || !j.commands) return cmdCatalog;
    cmdCatalog = j;
    cmdLoadedAt = Date.now();
    cmdByKey = new Map();
    for (const c of j.commands) {
      cmdByKey.set(c.name, c);
      for (const a of c.aliases || []) cmdByKey.set(a, c);
    }
    return cmdCatalog;
  } catch {
    return cmdCatalog;
  }
}

function cmdScore(cmd, q) {
  const query = String(q || "").toLowerCase();
  if (!query) return 1;
  let best = 0;
  for (const n of [cmd.name, ...(cmd.aliases || [])]) {
    if (n === query) best = Math.max(best, 100);
    else if (n.startsWith(query)) best = Math.max(best, 80 - n.length);
    else if (n.includes(query)) best = Math.max(best, 50 - n.length);
    else if (isSubsequenceOf(query, n)) best = Math.max(best, 20 - n.length);
  }
  if (!best && (cmd.desc || "").toLowerCase().includes(query)) best = 10;
  return best;
}
function isSubsequenceOf(needle, hay) {
  let i = 0;
  for (const ch of hay) { if (ch === needle[i]) i++; if (i === needle.length) return true; }
  return needle.length > 0 && i === needle.length;
}

/** Divide il testo in token chiusi + token in corso (rispetta le virgolette). */
function cmdSplitTokens(text) {
  const closed = [];
  let cur = "", started = false, quote = null;
  for (const ch of text) {
    if (quote) { if (ch === quote) quote = null; else cur += ch; }
    else if (ch === '"' || ch === "'") { quote = ch; started = true; }
    else if (/\s/.test(ch)) { if (started || cur) { closed.push(cur); cur = ""; started = false; } }
    else { cur += ch; started = true; }
  }
  return { closed, current: cur, openQuote: !!quote, trailingSpace: /\s$/.test(text) };
}

function cmdQuoteValue(v) { return /[\s"']/.test(v) ? '"' + String(v).replace(/"/g, '') + '"' : v; }

/** Costruisce la riga di comando completando il parametro corrente. */
function cmdBuildLine(name, closed, value) {
  const parts = closed.map(cmdQuoteValue);
  if (value !== null && value !== undefined && value !== "") parts.push(cmdQuoteValue(value));
  return "/" + name + (parts.length ? " " + parts.join(" ") : "") + (value ? " " : "");
}

/** Analizza l'input corrente e decide cosa mostrare nella palette. */
function cmdAnalyze() {
  const value = input.value;
  if (cmdSuppressed || !value.startsWith("/") || value.includes("\n")) return { open: false };
  const rest = value.slice(1);
  // /skill:nome è un comando nativo di pi (espande la skill): non va nella palette
  if (/^skill:/.test(rest)) return { open: false };
  const sp = rest.search(/\s/);
  if (sp === -1) {
    const q = rest.toLowerCase();
    const all = (cmdCatalog?.commands || []);
    const items = all
      .map((c) => ({ kind: "command", cmd: c, score: cmdScore(c, q) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.cmd.name.localeCompare(b.cmd.name))
      .slice(0, 40);
    return { open: true, mode: "command", query: q, items };
  }
  const name = rest.slice(0, sp).toLowerCase();
  const cmd = cmdByKey.get(name);
  const argsText = rest.slice(sp + 1);
  const { closed, current } = cmdSplitTokens(argsText);
  if (!cmd) return { open: true, mode: "hint", query: "", name, items: [], hint: `comando sconosciuto: /${name}` };
  const param = (cmd.params || [])[closed.length];
  if (!param) {
    const extra = (cmd.params || []).length;
    return {
      open: true, mode: "hint", name, items: [], paramIdx: closed.length,
      hint: extra ? `argomenti completi — Invio esegue /${cmd.name}` : `Invio esegue /${cmd.name}`,
    };
  }
  const opts = (param.options || []).filter((o) => !current || String(o.id).toLowerCase().startsWith(current.toLowerCase()) || String(o.id).toLowerCase().includes(current.toLowerCase()));
  if (opts.length) {
    return { open: true, mode: "option", name, cmd, paramIdx: closed.length, closed, current, items: opts.map((o) => ({ kind: "option", opt: o })) };
  }
  const free = param.rest || param.kind === "text" || (param.kind === "number" && !param.options);
  return {
    open: true, mode: "hint", name, cmd, paramIdx: closed.length, closed, current, items: [],
    hint: free ? (param.hint ? `${param.label}: ${param.hint} — Invio esegue` : "testo libero — Invio esegue") : `nessun valore per ${param.label}`,
  };
}

function cmdClose() { cmdOpen = false; cmdPanel.hidden = true; cmdItems = []; cmdList.innerHTML = ""; }

function cmdRender(analysis) {
  if (!analysis.open) return cmdClose();
  cmdMode = analysis.mode;
  cmdParamIdx = analysis.paramIdx ?? 0;
  cmdQuery = analysis.query ?? analysis.current ?? "";
  $("cmdHint").textContent = cmdMode === "option"
    ? "↑/↓ scegli · Tab/Invio completa · Esc chiude"
    : cmdMode === "hint"
      ? (analysis.hint || "Invio esegue il comando")
      : "↑/↓ scegli · Tab completa · Invio esegue · Esc chiude";
  $("cmdTitle").textContent = cmdMode === "command" ? "comandi" : "/" + analysis.name;
  cmdItems = analysis.items || [];
  if (cmdSel >= cmdItems.length) cmdSel = Math.max(0, cmdItems.length - 1);
  if (cmdSel < 0) cmdSel = 0;
  $("cmdCount").textContent = cmdItems.length ? `${cmdItems.length} voci` : "";
  cmdList.innerHTML = "";
  if (!cmdItems.length) {
    const d = document.createElement("div");
    d.className = "cmdempty";
    d.textContent = analysis.hint || (analysis.query ? `nessun comando per “${analysis.query}”` : "scrivi per filtrare…");
    cmdList.appendChild(d);
    cmdPanel.hidden = false;
    cmdOpen = true;
    return;
  }
  const groups = cmdCatalog?.groups || [];
  let lastGroup = null;
  cmdItems.forEach((it, i) => {
    if (cmdMode === "command") {
      const gid = it.cmd.group;
      if (gid !== lastGroup) {
        lastGroup = gid;
        const g = document.createElement("div");
        g.className = "cmdgroup";
        g.textContent = (groups.find((x) => x.id === gid)?.label) || gid || "";
        cmdList.appendChild(g);
      }
    }
    const row = document.createElement("button");
    row.type = "button";
    row.className = "cmditem" + (i === cmdSel ? " sel" : "");
    row.setAttribute("role", "option");
    row.dataset.idx = i;
    const nm = document.createElement("span");
    nm.className = "cname";
    nm.textContent = cmdMode === "command" ? "/" + it.cmd.name : String(it.opt.id);
    row.appendChild(nm);
    if (cmdMode === "command") {
      if (it.cmd.argsHint) { const a = document.createElement("span"); a.className = "cargs"; a.textContent = it.cmd.argsHint; row.appendChild(a); }
      const d = document.createElement("span"); d.className = "cdesc"; d.textContent = it.cmd.desc; row.appendChild(d);
      if (it.cmd.client) { const b = document.createElement("span"); b.className = "cbadge"; b.textContent = "ui"; row.appendChild(b); }
    } else {
      const l = document.createElement("span"); l.className = "cargs"; l.textContent = it.opt.label !== it.opt.id ? it.opt.label : ""; row.appendChild(l);
    }
    row.onmousedown = (e) => { e.preventDefault(); cmdSel = i; cmdAccept(); };
    cmdList.appendChild(row);
  });
  cmdPanel.hidden = false;
  cmdOpen = true;
}

/**
 * Applica la voce selezionata.
 *  - `how: "enter"`    = Invio/click: esegue se il comando è gia' scritto per
 *                         intero e non serve un argomento obbligatorio;
 *                         altrimenti completa e lascia scrivere.
 *  - `how: "complete"` = Tab: completa sempre, non esegue mai.
 */
function cmdAccept({ how = "enter" } = {}) {
  const analysis = cmdAnalyze();
  if (!analysis.open) return false;
  const enter = how === "enter";

  if (cmdMode === "command") {
    const it = cmdItems[cmdSel];
    if (!it) return false;
    const c = it.cmd;
    const typed = input.value.slice(1).trim().toLowerCase();
    const exact = typed === c.name || (c.aliases || []).includes(typed);
    const required = (c.params || []).filter((p) => !p.optional);
    if (!enter || !exact) {
      // completa il nome: con lo spazio solo se servono argomenti
      input.value = "/" + c.name + (required.length ? " " : "");
      autosize();
      cmdSel = 0;
      cmdRefresh();
      return true;
    }
    return cmdExecute();
  }

  if (cmdMode === "option") {
    const it = cmdItems[cmdSel];
    if (!it) return false;
    input.value = cmdBuildLine(analysis.name, analysis.closed || [], String(it.opt.id));
    autosize();
    const after = (analysis.cmd?.params || []).slice((analysis.closed || []).length + 1);
    const needsMore = after.some((p) => !p.optional);
    if (!enter || needsMore) {
      cmdSel = 0;
      cmdRefresh();
      return true;
    }
    return cmdExecute();
  }

  // modalita' "hint": argomento libero o comando senza altri parametri
  return enter ? cmdExecute() : false;
}

function cmdRefresh() {
  cmdSel = Math.min(cmdSel, Math.max(0, cmdItems.length - 1));
  cmdRender(cmdAnalyze());
}

function cmdSetSelected(delta) {
  if (!cmdItems.length) return;
  cmdSel = (cmdSel + delta + cmdItems.length) % cmdItems.length;
  cmdRender(cmdAnalyze());
}

/** Gestione tasti: ritorna true se la palette ha consumato l'evento. */
function cmdKeydown(e) {
  if (!cmdOpen) return false;
  if (e.key === "ArrowDown") { e.preventDefault(); cmdSetSelected(1); return true; }
  if (e.key === "ArrowUp") { e.preventDefault(); cmdSetSelected(-1); return true; }
  if (e.key === "Tab") { e.preventDefault(); cmdAccept({ how: "complete" }); return true; }
  if (e.key === "Escape") { e.preventDefault(); cmdSuppressed = true; cmdSuppressedFor = input.value; cmdClose(); return true; }
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); cmdAccept(); return true; }
  return false;
}

function cmdNotice(line, text, ok) {
  cmdNotices.push({ ts: Date.now(), line, text: String(text || ""), ok: ok !== false });
  if (cmdNotices.length > 40) cmdNotices.splice(0, cmdNotices.length - 40);
  renderMessages(currentMessages);
}

function cmdNoticeEl(n) {
  const wrap = document.createElement("div");
  wrap.className = "msg cmd" + (n.ok ? "" : " err");
  const who = document.createElement("div");
  who.className = "who";
  who.textContent = "$ " + n.line + " · " + new Date(n.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  wrap.appendChild(who);
  const b = document.createElement("div");
  b.className = "bubble";
  b.textContent = n.text;
  wrap.appendChild(b);
  return wrap;
}

/** Aggiorna la palette mentre si scrive. */
function cmdOnInput() {
  const value = input.value;
  if (!value.startsWith("/") || (cmdSuppressedFor !== null && value !== cmdSuppressedFor)) {
    cmdSuppressed = false;
    cmdSuppressedFor = null;
  }
  if (!cmdCatalog) loadCommandCatalog().then(() => cmdRender(cmdAnalyze()));
  cmdSel = 0;
  cmdRender(cmdAnalyze());
}

/** Esegue la riga di comando scritta nell'input. */
async function cmdExecute() {
  const line = input.value.trim();
  if (!line) return true;
  const name = (/^\/(\S+)/.exec(line)?.[1] || "").toLowerCase();
  const cmd = cmdByKey.get(name);
  input.value = "";
  autosize();
  cmdClose();
  if (!cmd) {
    cmdNotice(line, `comando sconosciuto: /${name} — usa /help`, false);
    return true;
  }
  if (cmd.client) return runClientCommand(cmd, line);
  try {
    const r = await fetch("/api/command", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ line }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) {
      cmdNotice(line, j.error || "comando non riuscito", false);
    } else {
      cmdNotice(line, j.message || "fatto", true);
      if (j.notes && j.notes.length) for (const n of j.notes) cmdNotice(line, n, true);
    }
    if (j.state) refreshStateSoon();
    cmdLoadedAt = 0; // i valori ammessi possono essere cambiati
  } catch {
    cmdNotice(line, "connessione persa", false);
  }
  return true;
}

/** Ricarica lo stato dal server (oltre agli eventi SSE). */
async function refreshStateSoon() {
  try {
    const r = await fetch("/api/state");
    const st = await r.json();
    // Questa risposta è la più recente: invalida ogni caricamento ancora in volo, così una
    // risposta partita prima non può sovrascriverla.
    chatEpoch++;
    loadingPromise = null;
    loadingSession = null;
    lastState = st;
    if (st.sessionId) { currentSessionId = st.sessionId; loadedSessionId = st.sessionId; }
    renderStats(st);
    if (Array.isArray(st.messages)) currentMessages = st.messages;
    chat.setAttribute("aria-busy", "false");
    renderMessages(currentMessages);
  } catch { /* ignore */ }
}

/** Comandi che vivono nel browser. */
async function runClientCommand(cmd, line) {
  const arg = line.replace(/^\/\S+\s*/, "").trim();
  if (cmd.name === "help") {
    if (!arg) {
      const groups = cmdCatalog?.groups || [];
      const out = [];
      for (const g of groups) {
        const names = (cmdCatalog?.commands || []).filter((c) => c.group === g.id);
        if (!names.length) continue;
        out.push(`${g.label}:`);
        for (const c of names) out.push(`  ${c.usage} — ${c.desc}`);
      }
      cmdNotice("/help", out.join("\n") || "catalogo non disponibile", true);
    } else {
      const c = cmdByKey.get(arg.replace(/^\//, "").toLowerCase());
      if (!c) cmdNotice("/help " + arg, `comando sconosciuto: ${arg}`, false);
      else {
        const lines = [c.usage, c.desc];
        if (c.aliases?.length) lines.push(`alias: ${c.aliases.join(", ")}`);
        for (const p of c.params || []) {
          const opts = (p.options || []).map((o) => o.id).join(" | ");
          lines.push(`  ${p.optional || p.rest ? `[${p.name}]` : `<${p.name}>`}${opts ? `: ${opts}` : ""}`);
        }
        lines.push(c.client ? "eseguito nell'interfaccia" : "eseguito sull'harness");
        cmdNotice("/help " + arg, lines.join("\n"), true);
      }
    }
    return true;
  }
  if (cmd.name === "sessions") { openDrawer(); return true; }
  if (cmd.name === "export") { $("exportChat").onclick?.(); return true; }
  if (cmd.name === "skills") { showTab("skills"); return true; }
  if (cmd.name === "tab") {
    const t = arg.toLowerCase();
    if (!TAB_NAMES.includes(t)) {
      cmdNotice(line, "schede disponibili: " + TAB_NAMES.join(", "), false);
      return true;
    }
    showTab(t);
    cmdNotice(line, `scheda ${t} aperta`, true);
    return true;
  }
  if (cmd.name === "files") {
    showTab("files");
    if (arg) openInEditor(arg);
    cmdNotice(line, arg ? `files: apro ${arg}` : "scheda files aperta", true);
    return true;
  }
  if (cmd.name === "clear") {
    cmdNotices = [];
    renderMessages(currentMessages);
    return true;
  }
  return false;
}

// Carica il catalogo appena possibile, senza bloccare il primo render.
loadCommandCatalog().catch(() => {});

/* ============================ CHAT SESSIONS ============================ */
let sessionsData = { current: null, sessions: [] };
let currentSessionId = null;
const drawer = $("drawer"), backdrop = $("drawerBackdrop");

function openDrawer() { drawer.classList.add("open"); backdrop.classList.add("open"); loadSessions(); }
function closeDrawer() { drawer.classList.remove("open"); backdrop.classList.remove("open"); }
$("chatsBtn").onclick = openDrawer;
$("drawerClose").onclick = closeDrawer;
backdrop.onclick = closeDrawer;
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDrawer(); });

async function loadSessions() {
  try { const r = await fetch("/api/sessions"); sessionsData = await r.json(); renderSessions(); } catch { /* ignore */ }
}
function fmtWhen(d) {
  const dt = new Date(d); const now = new Date();
  const sameDay = dt.toDateString() === now.toDateString();
  if (sameDay) return dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return dt.toLocaleDateString([], { day: "2-digit", month: "2-digit" }) + " " + dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
function renderSessions() {
  const el = $("sessionList"); el.innerHTML = "";
  const list = sessionsData.sessions || [];
  if (!list.length) { el.innerHTML = '<div class="empty">Nessuna chat salvata</div>'; return; }
  for (const s of list) {
    // "attiva" = la chat corrente ADESSO: si guarda anche sessionsData.current, non solo il
    // campo `current` dell'ultimo payload (che può essere più vecchio del cambio appena fatto).
    const isCurrent = !!s.current || s.id === sessionsData.current;
    const item = document.createElement("div");
    item.className = "sitem" + (isCurrent ? " current" : "");
    const main = document.createElement("div"); main.className = "smain";
    main.tabIndex = 0; main.setAttribute("role", "button");
    const title = document.createElement("div"); title.className = "stitle";
    const txt = document.createElement("span"); txt.className = "txt"; txt.textContent = s.name || s.preview || "Nuova chat";
    title.appendChild(txt);
    if (isCurrent) { const b = document.createElement("span"); b.className = "sbadge"; b.textContent = "● attiva"; title.appendChild(b); }
    const meta = document.createElement("div"); meta.className = "smeta";
    meta.textContent = s.messageCount + " messaggi · " + fmtWhen(s.modified);
    main.appendChild(title); main.appendChild(meta);
    const open = () => openSessionById(s.id);
    main.onclick = open;
    main.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } };
    const acts = document.createElement("div"); acts.className = "sacts";
    const ren = document.createElement("button"); ren.type = "button"; ren.className = "sact"; ren.textContent = "✎ rinomina";
    ren.onclick = (e) => { e.stopPropagation(); renameSession(s); };
    const del = document.createElement("button"); del.type = "button"; del.className = "sact danger"; del.textContent = "🗑 elimina";
    del.onclick = (e) => { e.stopPropagation(); deleteSession(s); };
    acts.appendChild(ren); acts.appendChild(del);
    item.appendChild(main); item.appendChild(acts);
    el.appendChild(item);
  }
}
async function openSessionById(id) {
  // già attiva E già a schermo: niente da fare (se invece la chat è vuota/da caricare si ricarica)
  if (id === sessionsData.current && id === currentSessionId && currentMessages.length) { closeDrawer(); return; }
  // la conversazione precedente sparisce subito: al suo posto lo stato di caricamento
  showChatLoading();
  const res = await postJSON("/api/sessions/open", { id });
  if (!res || !res.sessionId) {
    // cambio non riuscito (es. 409 "risposta in corso"): si torna a mostrare la chat attiva
    chat.setAttribute("aria-busy", "false");
    renderMessages(currentMessages);
    return;
  }
  currentSessionId = res.sessionId;
  sessionsData.current = res.sessionId;
  renderSessions();
  closeDrawer();
  // la risposta è uno stato "leggero": i messaggi della conversazione aperta vanno letti
  await reloadMessages();
}
async function newChat() {
  showChatLoading();
  const res = await postJSON("/api/sessions/new", {});
  if (!res || !res.sessionId) {
    chat.setAttribute("aria-busy", "false");
    renderMessages(currentMessages);
    return;
  }
  currentSessionId = res.sessionId;
  sessionsData.current = res.sessionId;
  renderSessions();
  closeDrawer();
  await reloadMessages();
  if (!window.matchMedia("(max-width: 760px)").matches) input.focus();
}
async function renameSession(s) {
  const name = prompt("Nome della chat:", s.name || "");
  if (name === null) return;
  // si manda anche l'id: il drawer può rinominare una chat diversa da quella attiva
  await postJSON("/api/sessions/rename", { id: s.id, name });
}
async function deleteSession(s) {
  if (!confirm("Eliminare questa chat?\n\n" + (s.name || s.preview || s.id))) return;
  await postJSON("/api/sessions/delete", { id: s.id });
}
$("newChat").onclick = newChat;

/* ============================ FILES ============================ */
let currentDir = "";
let currentFile = null;
let filesLoaded = false;
let mediaRel = null;

const stats = $("stats");
if (window.matchMedia("(max-width: 760px)").matches) stats.classList.add("hidden");
// Statistiche: mostra/nascondi, anche da desktop, ricordando la scelta.
const STATS_KEY = "pi.statsHidden";
function applyStatsHidden() {
  const hidden = (() => {
    try { return localStorage.getItem(STATS_KEY) === "1"; } catch { return false; }
  })();
  $("stats").classList.toggle("hidden", hidden);
  const b = $("statsToggle");
  if (b) {
    b.title = hidden ? "Mostra statistiche" : "Nascondi statistiche";
    b.classList.toggle("off", hidden);
  }
}
$("statsToggle").onclick = () => {
  const nowHidden = !$("stats").classList.contains("hidden");
  try { localStorage.setItem(STATS_KEY, nowHidden ? "1" : "0"); } catch {}
  applyStatsHidden();
};
applyStatsHidden();

/* Il progetto serve al file manager (stelle sulle cartelle) e alla vista 📦: si legge una volta
   all'avvio e poi si aggiorna con l'evento SSE `progetto` o con le azioni dell'utente. */
(async function caricaProgetto() {
  try {
    const r = await fetch("/api/progetto");
    if (r.ok) progettoCache = await r.json();
  } catch {
    progettoCache = null;
  }
  if (document.body.dataset.tab === "files") refreshDir();
})();

/* ---------- vista «Previsioni» (Timestral) -------------------------------------------
   Il grafico NON è decorazione: la banda di incertezza è il messaggio. Per questo ogni livello
   ha un colore diverso per densità (95% tenue, 80% medio, 50% pieno) e la mediana è l'unica
   linea piena. Sopra il grafico c'è sempre la frase che dice che è una stima, perché un
   ventaglio disegnato bene sembra una promessa.
   Nessun dato viene inventato: se la fonte non ha date, l'asse x è il numero del passo. */
/* Tre fasce, tre livelli: il riempimento cresce verso il centro (dove il modello crede di più)
   e ogni fascia ha il PROPRIO bordo, perché su fondo scuro tre verdi con opacità simile
   diventano una macchia sola e l'incertezza non si legge più. */
/* Due palette, una sola logica di disegno: schermo = fondo scuro, report = fondo bianco.
   Un report stampato (o presentato in proiezione) su fondo scuro è illeggibile su carta e
   consuma toner: i grafici si ridisegnano nella palette chiara PRIMA della stampa, e le
   regole CSS delle card vengono riportate in chiaro dal foglio di stampa. */
const PREV_C_SCURO = { sfondo: "#0b0e14", hist: "#a3adc0", med: "#34d399", medChiaro: "#6ee7b7", deriva: "#8b5cff", azzurro: "#38bdf8", azzurroChiaro: "#7dd3fc", a95: "rgba(56,189,248,.07)", a80: "rgba(56,189,248,.15)", a50: "rgba(56,189,248,.28)", aBordo: "rgba(56,189,248,.45)", aBordo80: "rgba(125,211,252,.6)", b95: "rgba(52,211,153,.07)", b80: "rgba(52,211,153,.15)", b50: "rgba(52,211,153,.30)", bordo: "rgba(52,211,153,.35)", bordo80: "rgba(52,211,153,.55)", bordo50: "rgba(110,231,183,.65)", griglia: "#1c222b", asse: "#8a93a6", testo: "#eef2f9", soft: "#c6cfdd", giallo: "#fbbf24", rosso: "#fb7185", zona: "rgba(52,211,153,.045)", zonaSc: "rgba(96,165,250,.05)", alone: "#0b0e14" };
const PREV_C_CHIARO = { sfondo: "#ffffff", hist: "#4b5563", med: "#047857", medChiaro: "#059669", deriva: "#6d28d9", azzurro: "#0369a1", azzurroChiaro: "#0e7490", a95: "rgba(3,105,161,.06)", a80: "rgba(3,105,161,.13)", a50: "rgba(3,105,161,.22)", aBordo: "rgba(3,105,161,.40)", aBordo80: "rgba(14,116,144,.55)", b95: "rgba(4,120,87,.06)", b80: "rgba(4,120,87,.13)", b50: "rgba(4,120,87,.22)", bordo: "rgba(4,120,87,.35)", bordo80: "rgba(4,120,87,.5)", bordo50: "rgba(5,150,105,.6)", griglia: "#dfe4ea", asse: "#4b5563", testo: "#111827", soft: "#374151", giallo: "#b45309", rosso: "#b91c1c", zona: "rgba(4,120,87,.05)", zonaSc: "rgba(3,105,161,.05)", alone: "#ffffff" };
let PREV_C = PREV_C_SCURO;

/** Cambia palette e ridisegna i due grafici con i colori giusti per il supporto. */
function prevPalette(nome) {
  PREV_C = nome === "chiaro" ? PREV_C_CHIARO : PREV_C_SCURO;
}
let prevStato = null;      // ultimo GET /api/timestral
let prevRisultato = null;  // ultima previsione mostrata (per gli export)
let prevCaricata = false;

/** Numeri leggibili: 0,88511 non deve diventare 0,9 né 1. */
function prevNum(v, dec) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return "–";
  const n = Number(v);
  if (dec !== undefined) return n.toLocaleString("it-IT", { minimumFractionDigits: dec, maximumFractionDigits: dec });
  const a = Math.abs(n);
  if (a === 0) return "0";
  if (a < 0.01) return n.toPrecision(3).replace(".", ",");
  if (a < 1) return n.toFixed(4).replace(".", ",");
  if (a < 1000) return n.toFixed(2).replace(".", ",");
  return n.toLocaleString("it-IT", { maximumFractionDigits: 0 });
}
const prevPct = (v) => (Number.isFinite(Number(v)) ? `${Number(v) > 0 ? "+" : ""}${Number(v).toFixed(2).replace(".", ",")}%` : "–");

/**
 * Etichetta temporale leggibile: su una serie intraday la sola data non dice niente
 * («2026-10-26» per ogni barra di una giornata). Se la riga porta anche l'ora, si mostra
 * «26/10 14:15». È la differenza fra un timeframe a 15 minuti leggibile e uno illeggibile.
 */
function prevQuando(v) {
  const s = String(v || "");
  if (!s) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(s);
  if (!m) return s.slice(0, 10);
  // se si prevede a passi di un giorno o più grossi (perché la serie è stata raggruppata),
  // l'ora del punto non aggiunge niente: resta la data, nello stesso formato ISO dell'asse
  const u = prevUnitaSerie();
  if (["giorni", "settimane", "mesi", "trimestri", "anni"].includes(u)) return `${m[1]}-${m[2]}-${m[3]}`;
  return `${m[3]}/${m[2]} ${m[4]}:${m[5]}`;
}

/** Vero se la serie ha un passo più fine del giorno (barre intraday). */
function prevIntraday() {
  const g = prevGeo;
  if (!g || !g.dateTutte) return false;
  return g.dateTutte.some((d) => /\d{2}:\d{2}/.test(String(d || "")));
}

/** L'unità dell'orizzonte: quella della GRANULARITÀ scelta (il passo con cui si prevede),
 *  altrimenti quella dei dati. Se l'utente aggregata a settimane, «30» significa 30 settimane:
 *  l'etichetta accanto al numero deve dirlo PRIMA del calcolo, non dopo. */
function prevUnitaSerie() {
  const gr = prevGranScelta();
  if (gr) return gr.unita;
  const f = prevFrequenzaSerie();
  if (f.includes("minut")) return "minuti";
  if (f.includes("giorno")) return "giorni";
  if (f.includes("ora")) return "ore";
  if (f.includes("settiman")) return "settimane";
  if (f.includes("mese") || f.includes("mensil")) return "mesi";
  if (f.includes("trimestr")) return "trimestri";
  if (f.includes("ann")) return "anni";
  return "passi";
}

/** La frequenza dichiarata dalla serie scelta: serve alla granularità per sapere qual è il suo
 *  passo nativo (non si può ricampionare più fine di così). */
function prevFrequenzaSerie() {
  const v = ($("prevSerie") && $("prevSerie").value) || "";
  let f = "";
  if (v.startsWith("demo:")) {
    const d = ((prevStato && prevStato.demo) || []).find((x) => x.id === v.slice(5));
    f = d && d.frequenza ? String(d.frequenza).toLowerCase() : "";
  } else if (v.startsWith("csv:")) {
    // la frequenza di un CSV la dichiara chi l'ha importato, nei metadati accanto al file
    const nome = v.slice(4);
    const c = ((prevStato && prevStato.csv) || []).find((x) => x.nome === nome);
    f = c && c.meta && c.meta.frequenza ? String(c.meta.frequenza).toLowerCase() : "";
  }
  return f;
}

/* ---------- granularità: con che passo si prevede ----------
   Le scelte possibili vivono nel client condiviso (`GRANULARITA` in media/timestral-client.mjs) e
   arrivano dal server: la vista non le riscrive a mano, così non possono divergere dal motore di
   aggregazione. Qui si propongono solo quelle sensate per la serie scelta (mai più fini del suo
   passo) e si dice subito in che unità si sta parlando. */
function prevGranList() {
  return (prevStato && Array.isArray(prevStato.granularita) ? prevStato.granularita : []);
}

/** La granularità scelta, se non è «come i dati». */
function prevGranScelta() {
  if (!PREV_CTRL.granularita) return null;
  return prevGranList().find((g) => g.chiave === PREV_CTRL.granularita) || null;
}

/** Le opzioni di granularità sensate per la serie scelta: mai più fini del suo passo e mai
 *  così grosse da lasciare meno di 8 punti (il minimo del servizio). Il conteggio si conosce
 *  per le serie incluse (il server dichiara `punti`); per un CSV senza metadati si mostra
 *  l'opzione e sarà il motore a dire di no con un messaggio chiaro. */
function prevPopolaGranularita() {
  const sel = $("prevGran");
  if (!sel) return;
  const lista = prevGranList();
  const nativa = prevFrequenzaSerie();
  const nativaMs = prevPassoNativoMs(nativa);
  const puntiGrezzi = prevPuntiSerie();
  const opts = [`<option value="">come i dati${nativa ? ` (${escHtml(nativa.replace(/^1 /, ""))})` : ""}</option>`];
  for (const g of lista) {
    const troppoFina = nativaMs && g.ms < nativaMs * 0.9;
    const stimati = puntiGrezzi && nativaMs ? Math.round((puntiGrezzi * nativaMs) / g.ms) : null;
    const pochi = stimati !== null && stimati < 8;
    const extra = troppoFina ? " — i dati sono più radi" : pochi ? " — resterebbero troppo pochi punti" : stimati !== null ? ` · ${stimati} punti` : "";
    opts.push(`<option value="${escAttr(g.chiave)}"${troppoFina || pochi ? " disabled" : ""}>${escHtml(g.etichetta)}${escHtml(extra)}</option>`);
  }
  sel.innerHTML = opts.join("");
  // la scelta ricordata resta valida solo se quell'opzione esiste ANCORA e non è disabilitata
  const scelta = Array.from(sel.options).find((o) => o.value === PREV_CTRL.granularita);
  const valida = !!scelta && !scelta.disabled;
  sel.value = valida ? PREV_CTRL.granularita : "";
  if (!valida) PREV_CTRL.granularita = "";
  const agg = $("prevAgg");
  if (agg) {
    agg.hidden = !sel.value;            // aggregare o no: la scelta ha senso solo se si aggrega
    agg.value = PREV_CTRL.agg || "media";
  }
}

/** Quanti punti ha la serie scelta, quando il server lo sa dichiarare (serie incluse). */
function prevPuntiSerie() {
  const v = ($("prevSerie") && $("prevSerie").value) || "";
  if (!v.startsWith("demo:")) return null;
  const d = ((prevStato && prevStato.demo) || []).find((x) => x.id === v.slice(5));
  return d && Number.isFinite(Number(d.punti)) ? Number(d.punti) : null;
}

/** Stima del passo di una frequenza dichiarata (ms). Serve SOLO a disabilitare le opzioni
 *  impossibili nella tendina; la validazione vera la fa il motore di aggregazione, che se non
 *  trova la frequenza la misura sulle date e — se non può — rifiuta con un messaggio. */
function prevPassoNativoMs(frequenza) {
  const f = String(frequenza || "").toLowerCase();
  if (!f) return null;
  const n = Number(String((/(\d+(?:[.,]\d+)?)/.exec(f) || [])[1] || "1").replace(",", ".")) || 1;
  const base =
    /minut/.test(f) ? 60e3
    : /ora/.test(f) ? 36e5
    : /giorn/.test(f) ? 864e5
    : /settiman/.test(f) ? 6048e5
    : /trimestr/.test(f) ? 7889400000
    : /mese|mensil/.test(f) ? 2629800000
    : /ann/.test(f) ? 31557600000
    : null;
  return base ? base * n : null;
}

/** Le tre cose che l'utente deve vedere senza pensarci: unità, preset attivo, scelta ricordata. */
function prevAggiornaControlli() {
  const u = prevUnitaSerie();
  const el = $("prevUnita");
  if (el) el.textContent = u;
  const presets =
    u === "anni" ? [1, 2, 3, 5, 10]
    : u === "mesi" ? [3, 6, 12, 24]
    : u === "trimestri" ? [1, 2, 4, 8]
    : u === "settimane" ? [4, 12, 26, 52]
    : u === "ore" ? [24, 72, 168]
    : u === "minuti" ? [8, 32, 96]
    : [7, 30, 90];
  const box = $("prevPreset");
  if (box) {
    // i pulsanti si rigenerano con l'unità giusta; il gestore è sul contenitore, quindi restano vivi
    box.innerHTML = presets.map((n) => `<button class="ghost mini" type="button" data-h="${n}">${n}</button>`).join("");
  }
  const h = Number($("prevOrizzonte").value) || 30;
  for (const b of document.querySelectorAll("#prevPreset .mini")) b.classList.toggle("on", Number(b.dataset.h) === h);
}

/** Quando cambia l'unità (serie diversa) l'orizzonte di prima può non avere senso: 
 *  su una serie mensile «30» significherebbe due anni e mezzo. Si propone il primo preset. */
function prevOrizzonteAdatto() {
  const u = prevUnitaSerie();
  const h = Number($("prevOrizzonte").value) || 30;
  const sensato =
    u === "anni" ? h <= 10
    : u === "mesi" ? h <= 24
    : u === "trimestri" ? h <= 8
    : u === "settimane" ? h <= 104
    : u === "ore" ? h <= 720
    : u === "minuti" ? h <= 480
    : h <= 366;
  if (!sensato) {
    $("prevOrizzonte").value =
      u === "anni" ? 3 : u === "mesi" ? 12 : u === "trimestri" ? 4 : u === "settimane" ? 12 : u === "minuti" ? 32 : 72;
  }
}

/** La scelta di serie e orizzonte sopravvive alla chiusura della pagina: è lo stesso lavoro che
 *  l'utente stava guardando, non una preferenza di sistema. Resta nel browser, mai sul server. */
const PREV_LS = "harness.prev.scelta";
function prevSalvaScelta() {
  try {
    localStorage.setItem(PREV_LS, JSON.stringify({
      serie: $("prevSerie").value,
      orizzonte: $("prevOrizzonte").value,
      granularita: PREV_CTRL.granularita || "",
      agg: PREV_CTRL.agg || "media",
    }));
  } catch { /* modalità privata: si continua senza memoria */ }
}
function prevLeggiScelta() {
  try {
    return JSON.parse(localStorage.getItem(PREV_LS) || "null");
  } catch {
    return null;
  }
}

/** Granularità e aggregazione cambiano su cosa si fa la previsione: il grafico già disegnato resta
 *  quello di prima finché non si preme calcola. Meglio dirlo che applicarlo a metà. */
function prevAvvisaDaRicalcolare(campo) {
  const box = $("prevStato");
  if (!box || !prevRisultato) return;
  box.querySelector(".prev-ricalcola")?.remove();
  box.insertAdjacentHTML(
    "beforeend",
    `<span class="prev-ricalcola">cambiato: ${escHtml(campo)} — il grafico qui sotto è ancora quello di prima. Premi <b>calcola</b> per rifarlo.</span>`,
  );
}

async function caricaPrevisioni() {
  const stato = $("prevStato");
  try {
    const r = await fetch("/api/timestral");
    const st = await r.json();
    prevStato = st;
    if (!r.ok) throw new Error(st.error || `HTTP ${r.status}`);
    const serie = [
      // etichette corte: quello che distingue le serie è il soggetto e la frequenza, il resto è rumore
      // il nome della serie dice già soggetto e frequenza («Cambio USD/EUR (giornaliero)»):
      // si aggiunge solo ciò che il nome non dice, cioè se è un esempio
      ...(st.demo || []).map((d) => {
        const extra = d.sintetica && !/esempio/i.test(d.nome) ? " · esempio" : "";
        return { v: `demo:${d.id}`, t: `${d.nome}${extra}`, d };
      }),
      // un CSV può venire dall'agente (con fonte dichiarata) o essere stato caricato a mano:
      // la differenza si vede nell'elenco, perché cambia quanto ci si può fidare
      ...(st.csv || []).map((c) => ({
        v: `csv:${c.nome}`,
        t: `${c.meta && c.meta.nome ? c.meta.nome : c.nome}${c.meta ? " · importata" : " · tuo file"}`,
        d: null,
      })),
    ];
    const sel = $("prevSerie");
    const prima = sel.value;
    sel.innerHTML = serie.map((o) => `<option value="${escAttr(o.v)}">${escHtml(o.t)}</option>`).join("");
    if (prima && serie.some((o) => o.v === prima)) sel.value = prima;
    else {
      const scelta = prevLeggiScelta();
      if (scelta && scelta.serie && serie.some((o) => o.v === scelta.serie)) sel.value = scelta.serie;
      if (scelta && scelta.orizzonte) $("prevOrizzonte").value = scelta.orizzonte;
      if (scelta && typeof scelta.granularita === "string") PREV_CTRL.granularita = scelta.granularita;
      if (scelta && scelta.agg) PREV_CTRL.agg = scelta.agg;
    }
    prevPopolaGranularita();   // le granularità sensate dipendono dalla serie scelta
    prevAggiornaControlli();
    if (stato) {
      const tecnico = st.up
        ? `motore: Timestral ${st.taglia}, ${st.caricato ? `in memoria (${Math.round(st.ram_processo_mb || 0)} MB)` : "si carica alla prima previsione"} · ${serie.length} serie disponibili`
        : `il motore locale non risponde: chiedi a chi gestisce il server di avviarlo (servizio Timestral)`;
      // La guida resta quella del markup (spiega cosa fare); qui si aggiunge solo la riga tecnica.
      if (!prevRisultato) {
        $("prevStato").innerHTML =
          `<b>Previsioni su serie temporali</b> — scegli una serie e un orizzonte, poi premi <b>calcola</b>. ` +
          `La linea è il valore più probabile, la fascia è quanto il modello è incerto: è una <b>stima</b>, non una certezza.` +
          `<span class="prev-tecnico">${escHtml(tecnico)}</span>`;
      }
    }
    prevCaricata = true;
    // se la feature è spenta su questa istanza, il messaggio di permesso vince sullo stato tecnico
    prevBloccata();
    if (!$("prevCorpo").hidden && !prevRisultato) return;
  } catch (e) {
    $("prevStato").innerHTML = `Non riesco a leggere lo stato: ${escHtml(String(e.message || e))}`;
  }
}

/* ---------- grafico: finestra, scala, intervalli, media mobile, lettura del punto ----------
   Il ventaglio dice l'incertezza, ma per leggere un TREND servono altre leve: quanto passato
   guardare, se la scala è lineare o logaritmica (una serie che cresce in percentuale su una
   scala lineare sembra sempre accelerare), il rumore lisciato da una media mobile, e il valore
   esatto sotto il puntatore. Ognuna di queste cose cambia la conclusione che si trae dal disegno,
   quindi ognuna è un controllo esplicito invece di una scelta nascosta. */
/* `finestra: -1` = AUTOMATICO: si mostra tanta storia quanta ne serve a dare spazio alla
   previsione (circa 2,5 volte l'orizzonte). Prima il default era «tutto lo storico» e su una
   serie lunga il ventaglio diventava una fettina larga due pixel: il futuro c'era ma non si
   vedeva. */
const PREV_CTRL = { finestra: -1, log: false, bande: true, media: false, offset: 0, confronto: false, mediaFin: 0, granularita: "", agg: "media" };
let prevGeo = null; // geometria dell'ultimo disegno: serve al puntatore per dire cosa c'è sotto
let prevErroriOrizzonte = null; // errore storico per orizzonte breve/medio/lungo
let prevAnalisi = null;         // ultima analisi dei dati (serve all'export JSON)

function prevFinestraPunti() {
  const h = prevRisultato ? prevRisultato.series[0].median.length : 30;
  const punti = (prevRisultato && prevRisultato.storico) ? prevRisultato.storico.length : 0;
  const f = Number(PREV_CTRL.finestra);
  // automatico (o nessun risultato): storia proporzionata all'orizzonte
  if (!Number.isFinite(f) || f < 0 || !prevCtrlScelta()) return Math.min(180, Math.max(30, Math.round(h * 2.5)));
  if (f === 0) return Math.min(400, punti || 180);
  return Math.min(f, punti || f);
}

/** Quanti punti si possono ancora scorrere indietro con la finestra attuale. */
function prevOffsetMax() {
  const punti = (prevRisultato && prevRisultato.storico) ? prevRisultato.storico.length : 0;
  return Math.max(0, punti - prevFinestraPunti());
}
/** Le finestre proposte parlano la lingua della serie: giorni, ore o passi. */
function prevOpzioniFinestra() {
  const u = prevUnitaSerie();
  const scale =
    u === "minuti" ? [30, 60, 120, 240, 480, 1440]
    : u === "ore" ? [12, 24, 48, 72, 168, 720]
    : u === "mesi" ? [3, 6, 12, 24, 60, 120]
    : u === "settimane" ? [4, 8, 12, 26, 52, 104]
    : u === "anni" ? [3, 5, 10, 20]
    : [7, 14, 30, 90, 180, 365];
  // Su una serie intraday «ultimi 30 minuti» sarebbe un numero di BARRE travestito da orologio:
  // meglio dire «ultimi 30 passi» e lasciare che sia l'asse del tempo a raccontare la durata.
  const et = (n) => (u === "minuti" ? `${n} passi` : `${n} ${u}`);
  const opts = scale.map((n) => `<option value="${n}">ultimi ${et(n)}</option>`).join("");
  return `<option value="-1">automatico</option>${opts}<option value="0">tutto lo storico</option>`;
}

function prevCtrlScelta() {
  return prevRisultato && !$("prevCorpo").hidden;
}

/** (Ri)disegna solo il grafico: cambiare una leva non deve ricalcolare la previsione.
 *  I gestori di puntatore/zoom NON si riagganciano qui: sono installati una volta sola sui
 *  contenitori (vedi prevInstallaNavigazione). Prima ogni ridisegno ne aggiungeva un altro,
 *  anche su window: dopo un po' di rotella la pagina rallentava e lo zoom diventava a scatti. */
function prevRidisegna() {
  if (!prevRisultato) return;
  $("prevSvgBox").innerHTML = prevGrafico(prevRisultato);
  $("prevTrend").innerHTML = prevTrendHtml(prevRisultato);
  prevAggiornaScenario(prevRisultato);
  prevAggiornaStriscia("modello");
  prevAggiornaZoomInfo();
}

/** Cambiare finestra (o ◀ ▶) è un comando esplicito: il dominio riparte dalla finestra scelta. */
function prevApplicaFinestra() {
  prevView = prevDominioDefault();
  prevRidisegna();
}

/** Solo il secondo grafico: si ridisegna da solo quando lo si zooma o lo si sposta. */
function prevRidisegnaScenario() {
  if (!prevRisultato || !prevScCache) return;
  $("prevSvgScenario").innerHTML = prevScenarioSvg(prevRisultato, prevScCache);
  prevAggiornaStriscia("scenario");
  prevAggiornaZoomInfo();
}

/**
 * Secondo grafico: lo scenario costruito dai dati. Si ricalcola insieme al primo (l'orizzonte
 * può cambiare) e si nasconde quando la serie è troppo corta per ricampionare qualcosa.
 */
function prevAggiornaScenario(out) {
  const box = $("prevScenarioBox");
  if (!box) return;
  const sc = prevScenario(out);
  prevScCache = sc;                    // riusato a ogni zoom senza ricalcolare i 400 percorsi
  if (!sc) {
    prevGeoSc = null;
    prevViewSc = { a: 0, b: null };
    prevAggiornaStriscia("scenario");
    // Con l'aggregazione lo scenario diventa spesso impossibile (bastano poche decine di punti
    // mensili): dirlo, invece di far sparire il pannello senza spiegazione.
    const punti = prevRisultato ? (prevRisultato.storico || []).length : 0;
    box.hidden = !prevRisultato;
    box.classList.toggle("vuoto", !!prevRisultato);
    $("prevSvgScenario").innerHTML = "";
    if (prevRisultato && $("prevScenarioNota")) {
      $("prevScenarioNota").innerHTML =
        `Scenario ricampionato non calcolabile: servono almeno 30 punti di storia e ${punti} non bastano. ` +
        `La stima del modello qui sopra resta valida — è solo il confronto «se il comportamento recente continuasse» ` +
        `che con così pochi punti non si può costruire. Per averlo, scegli una granularità più fine o una serie più lunga.`;
    }
    return;
  }
  box.classList.remove("vuoto");
  box.hidden = false;
  $("prevSvgScenario").innerHTML = prevScenarioSvg(out, sc);
  $("prevScenarioNota").innerHTML = prevScenarioNota(out, sc);
  prevAggiornaStriscia("scenario");
  // la legenda dichiara i parametri veri dello scenario: quante osservazioni, quale media
  const leg = $("prevScenarioLeg");
  if (leg) leg.textContent = `se il comportamento degli ultimi ${sc.K} passi continuasse · fasce 50 / 80 / 95% · linea gialla: media degli ultimi ${sc.W}`;
}

/* ---------------------------- NAVIGAZIONE DEI DUE GRAFICI ----------------------------
   I due grafici (la previsione del modello e lo scenario costruito dai dati) si guardano con
   gli stessi gesti, perché sono lo stesso gesto mentale:
     rotella ......... zoom ancorato al puntatore (Shift = passi larghi, Ctrl = passi fini)
     trascinamento ... ci si sposta nel tempo
     doppio clic ..... reset (si torna alla vista di partenza)
     frecce, + − 0 9 . spostamento, zoom, reset, «tutto»
     due dita ........ zoom su mobile
   Sotto ogni grafico c'è una STRISCIA con tutto il disegno e il riquadro di ciò che si sta
   guardando: è la bussola. Con lo zoom profondo su una serie lunga è facilissimo perdere la
   linea (e la domanda «dove sono?»), quindi la posizione si vede sempre e si torna con un clic.
   La scala verticale si ricalcola sui valori VISIBILI: per quanto si zoomi, la linea resta
   dentro il riquadro. Il dominio è in indici frazionari, così lo zoom è fluido.
   `b = null` significa «tutto». */
const PREV_NAV_MIN_PUNTI = 4;        // sotto quattro punti un grafico non dice più niente
let prevView = { a: 0, b: null };    // grafico del modello: indici 0..N-1 (storico + previsione)
let prevViewSc = { a: 0, b: null };  // scenario: indici 0..M-1 (storia mostrata + futuro)
let prevGeoSc = null;                // geometria dell'ultimo disegno dello scenario
let prevScCache = null;              // scenario calcolato (400 percorsi): non si rifà a ogni zoom
let prevDrag = null;                 // { ch, tipo: "grafico"|"striscia", x, a, b }
let prevNavAttivo = "modello";       // a quale grafico parlano pulsanti e tastiera
const prevRaf = Object.create(null); // disegni accodati (uno per grafico, con requestAnimationFrame)

function prevNTotale() {
  if (!prevRisultato) return 0;
  return (prevRisultato.storico || []).length + prevRisultato.series[0].median.length;
}
function prevNTotaleSc() {
  return prevScCache ? prevScCache.V + prevScCache.h : 0;
}

/** Dominio iniziale = la finestra scelta; poi l'utente è libero di zoomare e spostarsi. */
function prevDominioDefault() {
  const N = prevNTotale();
  if (!N) return { a: 0, b: null };
  const fin = Number(PREV_CTRL.finestra);
  if (!Number.isFinite(fin) || fin === 0) return { a: 0, b: null };
  if (fin < 0) {
    // automatico: ultimi passi proporzionati all'orizzonte, così la previsione occupa ~un terzo
    const auto = prevFinestraPunti();
    return { a: Math.max(0, N - auto), b: N - 1 };
  }
  const off = Math.min(PREV_CTRL.offset || 0, Math.max(0, N - fin));
  return { a: Math.max(0, N - off - fin), b: N - off - 1 };
}
function prevImpostaDominio() {
  prevView = prevDominioDefault();
  prevViewSc = { a: 0, b: null };    // lo scenario parte sempre da «tutto»: è il metro
  prevDrag = null;
}

/* Il registro dei due grafici: ciascuno sa dire quanti punti ha, dove sta guardando, come si
   ridisegna, dove scrive lo stato e dove sta la sua striscia. Le funzioni di navigazione qui
   sotto sono scritte UNA volta e funzionano per entrambi. */
const PREV_GRAFICI = {
  modello: {
    tot: prevNTotale,
    view: () => prevView,
    set: (v) => { prevView = v; },
    default: prevDominioDefault,
    geo: () => prevGeo,
    ridisegna: prevRidisegna,
    info: () => $("prevZoomInfo"),
    striscia: () => $("prevMini"),
    box: () => $("prevSvgBox"),
  },
  scenario: {
    tot: prevNTotaleSc,
    view: () => prevViewSc,
    set: (v) => { prevViewSc = v; },
    default: () => ({ a: 0, b: null }),
    geo: () => prevGeoSc,
    ridisegna: prevRidisegnaScenario,
    info: () => $("prevScZoomInfo"),
    striscia: () => $("prevMiniSc"),
    box: () => $("prevSvgScenario"),
  },
};

/** Lo stato del dominio di un grafico, con i limiti già calcolati. */
function navSpan(ch) {
  const G = PREV_GRAFICI[ch];
  const N = G.tot();
  const spanMax = Math.max(1, N - 1);
  const v = G.view();
  const a = Math.min(Math.max(0, v.a), spanMax);
  const b = v.b === null ? spanMax : Math.min(spanMax, Math.max(a + 0.001, v.b));
  return { a, b, N, spanMax, spanMin: Math.min(PREV_NAV_MIN_PUNTI, spanMax) };
}

/** Scrive il dominio, con i vincoli: non si esce dai dati, non si scende sotto i 4 punti,
 *  non si supera il tutto (e «tutto» torna a essere `b = null`, così reset e clic coincidono). */
function navApplica(ch, na, nb) {
  const { N, spanMax, spanMin } = navSpan(ch);
  if (!N) return;
  let span = Math.min(spanMax, Math.max(spanMin, nb - na));
  if (Math.abs(nb - na - span) > 1e-9) { const c = (na + nb) / 2; na = c - span / 2; nb = c + span / 2; }
  if (na < 0) { nb -= na; na = 0; }
  if (nb > spanMax) { na -= nb - spanMax; nb = spanMax; }
  na = Math.max(0, na); nb = Math.min(spanMax, nb);
  PREV_GRAFICI[ch].set(na <= 0.001 && nb >= spanMax - 0.001 ? { a: 0, b: null } : { a: na, b: nb });
}

/** Il disegno è accodato: la rotella può sparare dieci eventi mentre il browser ne mostra uno. */
function navDisegna(ch) {
  if (prevRaf[ch]) return;
  prevRaf[ch] = requestAnimationFrame(() => {
    prevRaf[ch] = null;
    PREV_GRAFICI[ch].ridisegna();
  });
}

/** Zoom attorno a un punto (in indici) del grafico `ch`. */
function navZoomAt(ch, centro, fattore) {
  const { a, b, spanMax, spanMin } = navSpan(ch);
  if (!spanMax) return;
  const span = Math.max(0.0001, b - a);
  const c = Math.min(b, Math.max(a, centro));
  const nuovo = Math.min(spanMax, Math.max(spanMin, span * fattore));
  navApplica(ch, c - (c - a) * (nuovo / span), c + (b - c) * (nuovo / span));
  navDisegna(ch);
}

function navPan(ch, deltaIndici) {
  const { a, b } = navSpan(ch);
  navApplica(ch, a + deltaIndici, b + deltaIndici);
  navDisegna(ch);
}

/** Porta il centro della vista su un punto (clic sulla striscia). */
function navCentra(ch, centro) {
  const { a, b } = navSpan(ch);
  const meta = (b - a) / 2;
  navApplica(ch, centro - meta, centro + meta);
  navDisegna(ch);
}

function navReset(ch) { PREV_GRAFICI[ch].set(PREV_GRAFICI[ch].default()); navDisegna(ch); }
function navTutto(ch) { PREV_GRAFICI[ch].set({ a: 0, b: null }); navDisegna(ch); }
function navZoomPasso(ch, dentro) {
  const { a, b } = navSpan(ch);
  navZoomAt(ch, (a + b) / 2, dentro ? 1 / 1.35 : 1.35);
}

/** «Dove sono»: punti visibili, date agli estremi, e se lo zoom è arrivato al limite. */
function navInfo(ch) {
  const el = PREV_GRAFICI[ch].info();
  const g = PREV_GRAFICI[ch].geo();
  if (!el) return;
  if (!g) { el.textContent = "—"; return; }
  const da = Math.max(0, Math.floor(g.a)), al = Math.min(g.N - 1, Math.ceil(g.b));
  const d0 = g.dataDi ? g.dataDi(da) : null;
  const d1 = g.dataDi ? g.dataDi(al) : null;
  const limite = g.b - g.a <= PREV_NAV_MIN_PUNTI + 0.001;   // zoom al massimo consentito
  el.textContent = `${Math.round(al - da + 1)} punti${d0 ? ` · ${d0}` : ""}${d1 ? ` → ${d1}` : ""}${limite ? " · dettaglio massimo" : ""}`;
  el.classList.toggle("limite", limite);
}

/**
 * La striscia sotto il grafico: tutto il disegno in miniatura e, sopra, il riquadro visibile.
 * Clic o trascinamento = ci si sposta. Serve a non perdere la rotta: con il solo zoom, dopo
 * tre colpi di rotella su una serie da 900 punti non si sa più dove si è finiti.
 */
function prevMiniSvg(ch) {
  const g = PREV_GRAFICI[ch].geo();
  if (!g || !Array.isArray(g.serieMini) || g.serieMini.length < 2) return "";
  const W = 900, H = 44, pad = 5;
  const N = g.N;
  const xm = (i) => pad + (i / Math.max(1, N - 1)) * (W - 2 * pad);
  const vals = g.serieMini.filter((v) => Number.isFinite(v));
  if (!vals.length) return "";
  let min = Math.min(...vals), max = Math.max(...vals);
  if (!(max > min)) { min -= 1; max += 1; }
  const pd = (max - min) * 0.12; min -= pd; max += pd;
  const ym = (v) => pad + (H - 2 * pad) * (1 - (v - min) / (max - min));
  let d = "", penna = false;
  g.serieMini.forEach((v, i) => {
    if (!Number.isFinite(v)) { penna = false; return; }
    d += `${penna ? "L" : "M"}${xm(i).toFixed(1)} ${ym(v).toFixed(1)}`;
    penna = true;
  });
  const { a, b } = navSpan(ch);
  const x1 = xm(a), x2 = xm(b);
  const corte = g.L > 0 ? `<line class="mm-corte" x1="${xm(g.L - 1).toFixed(1)}" y1="0" x2="${xm(g.L - 1).toFixed(1)}" y2="${H}"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Dove sei nel grafico: trascina per spostarti">
      <rect class="mm-tela" x="0" y="0" width="${W}" height="${H}" rx="6"/>
      ${corte}
      <path class="mm-serie" d="${d}"/>
      <rect class="mm-win" x="${x1.toFixed(1)}" y="1" width="${Math.max(3, x2 - x1).toFixed(1)}" height="${H - 2}" rx="3"/>
    </svg>`;
}

function prevAggiornaStriscia(ch) {
  const el = PREV_GRAFICI[ch].striscia();
  if (!el) return;
  const svg = prevMiniSvg(ch);
  el.innerHTML = svg;
  el.hidden = !svg;
  el.title = svg ? "Dove sei: trascina il riquadro per spostarti, clic per saltare in un punto" : "";
}

/** Il mirino del puntatore: le stesse etichette nei due grafici, con classi (non id) così
 *  la funzione di puntatore è una sola e vale per entrambi. */
function prevCursoreMarkup(g) {
  return `<g class="nav-cursor" opacity="0">
        <line class="nav-cross-x" x1="0" y1="${g.mt}" x2="0" y2="${g.H - g.mb}" stroke="${PREV_C.asse}" stroke-dasharray="3 3"/>
        <line class="nav-cross-y" x1="${g.ml}" y1="0" x2="${g.W - g.mr}" y2="0" stroke="${PREV_C.asse}" stroke-dasharray="3 3"/>
        <rect class="nav-tag-y prev-axis-bg" rx="4" width="62" height="18" x="${g.W - g.mr + 2}" y="0"/>
        <text class="nav-tag-y-t prev-axis-y" x="${g.W - g.mr + 6}" y="13"></text>
        <rect class="nav-tag-x prev-axis-bg" rx="4" width="96" height="18" x="0" y="${g.H - g.mb + 2}"/>
        <text class="nav-tag-x-t prev-axis-x" x="4" y="${g.H - g.mb + 15}"></text>
      </g>`;
}

/** Il grafico: storico, opzionalmente lisciato, ventaglio dei quantili, mediana. */
function prevGrafico(out) {
  const s0 = out.series[0];
  const h = s0.median.length;
  const tutto = out.storico || [];
  const L = tutto.length;
  const N = L + h;
  const dom = navSpan("modello");
  const a = dom.a;
  const b = Math.max(a + 0.001, dom.b);
  const dateTutte = out.date && out.date[0] ? out.date[0] : null;
  const W = 900, H = 380, ml = 62, mr = 66, mt = 14, mb = 34;

  const x = (i) => ml + ((i - a) / (b - a)) * (W - ml - mr);
  const dentro = (i) => i >= a - 1 && i <= b + 1;                 // un punto fuori per lato
  const valoriVisibili = [];
  const storicoVis = [];
  for (let i = Math.max(0, Math.floor(a)); i <= Math.min(N - 1, Math.ceil(b)); i += 1) {
    if (i < L) { valoriVisibili.push(tutto[i]); storicoVis.push(i); }
    else { const k = i - L; valoriVisibili.push(s0.median[k], s0.q05[k], s0.q95[k]); }
  }
  if (!valoriVisibili.length) valoriVisibili.push(0);
  const usaLog = PREV_CTRL.log && Math.min(...valoriVisibili.filter((v) => Number.isFinite(v))) > 0;
  let min = Math.min(...valoriVisibili), max = Math.max(...valoriVisibili);
  if (!Number.isFinite(min) || !Number.isFinite(max) || min === max) { min -= 1; max += 1; }
  const pad = (max - min) * 0.08;
  min -= pad; max += pad;
  const T = (v) => (usaLog ? Math.log(v) : v);
  const tmin = T(min), tmax = T(max);
  const y = (v) => mt + (H - mt - mb) * (1 - (T(v) - tmin) / (tmax - tmin));

  // serie storica visibile (linea + eventuali punti)
  const pathStorico = storicoVis.map((i, k) => `${k ? "L" : "M"}${x(i).toFixed(1)} ${y(tutto[i]).toFixed(1)}`).join(" ");
  const media = (() => {
    if (!PREV_CTRL.media || storicoVis.length < 6) return null;
    const w = Number(PREV_CTRL.mediaFin) > 1 ? Math.min(Number(PREV_CTRL.mediaFin), storicoVis.length) : Math.max(3, Math.round(storicoVis.length / 12));
    return storicoVis.map((_, k) => {
      const idx = Math.max(0, k - w + 1);
      const pezzo = storicoVis.slice(idx, k + 1).map((i) => tutto[i]);
      return pezzo.reduce((s1, v1) => s1 + v1, 0) / pezzo.length;
    });
  })();

  /* Confronto col periodo precedente: la finestra di storico SUBITO PRIMA di quella guardata,
     allineata per posizione e riportata sulla stessa scala verticale — si confronta la FORMA del
     movimento, non il livello (prezzi diversi schiaccerebbero il disegno). La casella c'era già
     ma non disegnava niente: la frase «confronto attivo» adesso è vera. */
  const pathConfronto = (() => {
    if (!PREV_CTRL.confronto || !L) return "";
    const da = Math.max(0, Math.floor(a)), al = Math.min(L - 1, Math.ceil(b));
    const n = al - da + 1;
    const p0 = da - n;
    if (n < 3 || p0 < 0) return "";
    const pezzo = tutto.slice(p0, da);
    if (pezzo.length < 3 || !pezzo.every((v) => Number.isFinite(v) && (!usaLog || v > 0))) return "";
    const pmin = Math.min(...pezzo), pmax = Math.max(...pezzo);
    if (!(pmax > pmin)) return "";
    const riscala = usaLog
      ? (v) => Math.exp(tmin + ((Math.log(v) - Math.log(pmin)) / (Math.log(pmax) - Math.log(pmin))) * (tmax - tmin))
      : (v) => min + ((v - pmin) / (pmax - pmin)) * (max - min);
    return pezzo.map((v, k) => `${k ? "L" : "M"}${x(da + k).toFixed(1)} ${y(riscala(v)).toFixed(1)}`).join(" ");
  })();

  // ventaglio della previsione (solo la parte dentro il dominio)
  const kMin = Math.max(0, Math.floor(a) - L), kMax = Math.min(h - 1, Math.ceil(b) - L);
  /* Il ventaglio si AGGANCIA all'ultimo valore osservato. Senza questo punto la fascia
     cominciava un passo dopo la fine dello storico (buco largo un passo, visto sulla serie
     dell'oro con orizzonte 22): sembrava nascere dal nulla e non si capiva da quale prezzo
     partiva l'incertezza. Qui il prezzo di partenza è quello vero, e la fascia si apre a
     imbuto da lì. */
  const cerniera = L > 0 && kMax >= kMin && a <= L - 1 ? { px: x(L - 1), py: y(tutto[L - 1]) } : null;
  const pol = (lo, hi) => {
    if (kMax < kMin) return "";
    const su = [], giu = [];
    if (cerniera) su.push(`${cerniera.px.toFixed(1)},${cerniera.py.toFixed(1)}`);
    for (let k = kMin; k <= kMax; k += 1) su.push(`${x(L + k).toFixed(1)},${y(hi[k]).toFixed(1)}`);
    for (let k = kMax; k >= kMin; k -= 1) giu.push(`${x(L + k).toFixed(1)},${y(lo[k]).toFixed(1)}`);
    if (cerniera) giu.push(`${cerniera.px.toFixed(1)},${cerniera.py.toFixed(1)}`);
    return su.concat(giu).join(" ");
  };
  const puntiMediana = kMax >= kMin
    ? (cerniera ? [[cerniera.px, cerniera.py]] : []).concat(
        Array.from({ length: kMax - kMin + 1 }, (_, j) => [x(L + kMin + j), y(s0.median[kMin + j])]))
    : [];
  const pathMediana = puntiMediana.length > 1
    ? puntiMediana.map(([px, py], j) => `${j ? "L" : "M"}${px.toFixed(1)} ${py.toFixed(1)}`).join(" ")
    : "";
  /* I punti della stima centrale, non solo la linea: una linea continua fra pochi passi sembra
     «una retta tracciata», mentre la previsione è un valore calcolato passo per passo. Con i
     pallini si vede dove cadono i punti di calcolo e quanto sono fitti (uno per barra/giorno). */
  const palliniMediana = PREV_CTRL.bande && puntiMediana.length > 1 && puntiMediana.length <= 61
    ? puntiMediana.slice(cerniera ? 1 : 0)
        .map(([px, py]) => `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="2.1" fill="${PREV_C.medChiaro}" stroke="${PREV_C.alone}" stroke-width=".9"/>`)
        .join("")
    : "";
  /* Il prolungamento del trend recente: il confronto che manca quando la stima centrale sembra
     ignorare l'andamento. La mediana di un modello probabilistico NON estrapola la pendenza —
     dice dove il modello crede che si fermerà il prezzo. Il tratteggio dice dove finirebbe se il
     movimento degli ultimi passi continuasse con la stessa pendenza. Le due linee divergono
     spesso: è la risposta alla domanda «perché la previsione è piatta?», messa nel disegno. */
  const pathDeriva = (() => {
    if (!pathMediana || L < 6) return "";
    const k = Math.min(14, L - 1);
    const pend = (tutto[L - 1] - tutto[L - k - 1]) / k;
    const punti = [[cerniera ? cerniera.px : x(L - 1), y(tutto[L - 1])]];
    for (let kk = kMin; kk <= kMax; kk += 1) punti.push([x(L + kk), y(tutto[L - 1] + pend * (kk + 1))]);
    return punti.map(([px, py], j) => `${j ? "L" : "M"}${px.toFixed(1)} ${py.toFixed(1)}`).join(" ");
  })();

  const tacche = [];
  for (let i = 0; i <= 4; i += 1) {
    const t = tmin + ((tmax - tmin) * i) / 4;
    tacche.push(usaLog ? Math.exp(t) : t);
  }
  const griglia = tacche.map((v) => `<line x1="${ml}" y1="${y(v).toFixed(1)}" x2="${W - mr}" y2="${y(v).toFixed(1)}" stroke="${PREV_C.griglia}"/>
      <text x="${W - mr + 6}" y="${(y(v) + 4).toFixed(1)}" font-size="11" fill="${PREV_C.asse}">${escHtml(prevNum(v))}</text>`).join("\n      ");

  // tacche dell'asse tempo: 4 etichette distribuite nel dominio visibile
  const taccheX = [];
  for (let j = 0; j <= 3; j += 1) {
    const i = Math.round(a + ((b - a) * j) / 3);
    const et = i < L
      ? (dateTutte && dateTutte[i] ? prevQuando(dateTutte[i]) : `−${L - i}`)
      : `+${i - L + 1}`;
    taccheX.push(`<text x="${x(i).toFixed(1)}" y="${H - 12}" font-size="11" fill="${PREV_C.asse}" text-anchor="${j === 0 ? "start" : j === 3 ? "end" : "middle"}">${escHtml(et)}</text>`);
  }

  const divisione = (a <= L - 1 && b >= L - 1)
    ? `<line x1="${x(L - 1).toFixed(1)}" y1="${mt}" x2="${x(L - 1).toFixed(1)}" y2="${H - mb}" stroke="${PREV_C.griglia}" stroke-dasharray="3 4"/>`
    : "";
  // La zona della previsione è marcata: senza, il ventaglio si confonde con lo storico
  const zonaFuturo = (a <= L - 1 && b >= L - 1)
    ? `<rect x="${x(L - 1).toFixed(1)}" y="${mt}" width="${Math.max(0, W - mr - x(L - 1)).toFixed(1)}" height="${H - mt - mb}" fill="${PREV_C.zona}"/>
       <text x="${Math.max(x(L - 1) + 8, ml + 4).toFixed(1)}" y="${mt + 14}" font-size="10" letter-spacing="1" fill="${PREV_C.med}" opacity=".85">PREVISIONE</text>`
    : "";
  const bande = PREV_CTRL.bande && pathMediana
    ? `<polygon points="${pol(s0.q05, s0.q95)}" fill="${PREV_C.b95}" stroke="${PREV_C.bordo}" stroke-width="1" stroke-dasharray="4 3"/>
      <polygon points="${pol(s0.q10, s0.q90)}" fill="${PREV_C.b80}" stroke="${PREV_C.bordo80}" stroke-width="1"/>
      <polygon points="${pol(s0.q25, s0.q75)}" fill="${PREV_C.b50}" stroke="${PREV_C.bordo50}" stroke-width="1"/>`
    : "";
  const puntiStorico = storicoVis.length <= 60
    ? storicoVis.map((i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(tutto[i]).toFixed(1)}" r="2" fill="${PREV_C.hist}"/>`).join("")
    : "";

  // geometria per il puntatore e per la navigazione (la stessa forma per entrambi i grafici)
  prevGeo = {
    chiave: "modello",
    W, H, ml, mr, mt, mb, N, L, a, b, x, y, T, usaLog, tutto, s: s0, h,
    dateTutte, storicoVis,
    // la serie completa del disegno in una riga: serve alla striscia (minimappa)
    serieMini: tutto.concat(s0.median),
    // etichetta dell'asse del tempo e valore sotto il puntatore
    dataDi: (i) => (i < L
      ? (dateTutte && dateTutte[i] ? prevQuando(dateTutte[i]) : `passo −${L - i}`)
      : `+${i - L + 1} ${prevUnitaSerie()}`),
    dato: (i) => {
      const ii = Math.max(0, Math.min(N - 1, i));
      if (ii < L) return { valore: tutto[ii], sotto: "dato osservato" };
      const k = ii - L;
      return { valore: s0.median[k], sotto: `intervallo 80%: ${prevNum(s0.q10[k])} – ${prevNum(s0.q90[k])}` };
    },
    // dominio di valore del disegno: serve a invertire la scala (verifiche, e chi legge il geo)
    min, max, tmin, tmax,
  };

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Grafico della serie, con zoom e spostamento${usaLog ? ", scala logaritmica" : ""}">
      <defs><clipPath id="prevClip"><rect x="${ml}" y="${mt}" width="${W - ml - mr}" height="${H - mt - mb}"/></clipPath></defs>
      <rect x="0" y="0" width="${W}" height="${H}" fill="${PREV_C.sfondo}"/>
      ${griglia}
      ${taccheX.join("")}
      ${zonaFuturo}
      ${divisione}
      <g clip-path="url(#prevClip)">
      ${bande}
      ${pathStorico ? `<path d="${pathStorico}" fill="none" stroke="${PREV_C.hist}" stroke-width="1.4" stroke-linejoin="round"/>` : ""}
      ${pathConfronto ? `<path d="${pathConfronto}" fill="none" stroke="${PREV_C.deriva}" stroke-width="1.3" stroke-dasharray="2 3" stroke-linejoin="round" opacity=".75"/>` : ""}
      ${puntiStorico}
      ${media ? `<path d="${media.map((v, k) => `${k ? "L" : "M"}${x(storicoVis[k]).toFixed(1)} ${y(v).toFixed(1)}`).join(" ")}" fill="none" stroke="${PREV_C.giallo}" stroke-width="1.8" stroke-linejoin="round" opacity=".85"/>` : ""}
      ${pathDeriva ? `<path d="${pathDeriva}" fill="none" stroke="${PREV_C.deriva}" stroke-width="1.6" stroke-dasharray="5 4" stroke-linejoin="round" opacity=".9"/>` : ""}
      ${pathMediana ? `<path d="${pathMediana}" fill="none" stroke="${PREV_C.med}" stroke-width="6" stroke-linejoin="round" opacity=".16"/>
      <path d="${pathMediana}" fill="none" stroke="${PREV_C.medChiaro}" stroke-width="2.6" stroke-linejoin="round"/>` : ""}
      ${palliniMediana}
      </g>
      <line x1="${ml}" y1="${H - mb}" x2="${W - mr}" y2="${H - mb}" stroke="${PREV_C.griglia}"/>
      <line x1="${W - mr}" y1="${mt}" x2="${W - mr}" y2="${H - mb}" stroke="${PREV_C.griglia}"/>
      ${prevCursoreMarkup(prevGeo)}
    </svg>`;
}

/* ---------- scenario «la storia si ripete»: l'altro grafico, quello che si capisce ----------
   Il modello dà una stima centrale quasi piatta e una fascia larghissima: guardando solo lui non
   si ricava un'indicazione su «che cosa è ragionevole aspettarsi». Accanto si disegna quindi un
   SECONDO scenario, costruito solo dai dati: si prendono i rendimenti passo-passo degli ultimi N
   passi, se ne ricampionano M percorsi (bootstrap con reimmissione, quindi con le code vere della
   serie, non una gaussiana) e se ne leggono i quantili. Non è «un modello migliore»: è il metro
   con cui giudicare la previsione — e la verifica storica dice quale dei due ha sbagliato meno.
   Il generatore ha un seme fisso: ridisegnando, il ventaglio non balla. */
function prevPrng(seme) {
  let s = (seme >>> 0) || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function prevScenario(out) {
  const s0 = out.series[0];
  const h = s0 ? s0.median.length : 0;
  const tutto = (out.storico || []).filter((v) => Number.isFinite(v));
  const L = tutto.length;
  if (!h || L < 30) return null;
  // rendimenti degli ultimi N passi (mai più di 120: oltre, «il comportamento recente» non è più recente)
  const K = Math.min(120, L - 1);
  const rend = [];
  for (let i = L - K; i < L; i += 1) {
    const a = tutto[i - 1], b = tutto[i];
    if (a !== 0) rend.push(b / a - 1);
  }
  if (rend.length < 20) return null;
  const ultimo = tutto[L - 1];
  const media = rend.reduce((x, y) => x + y, 0) / rend.length;
  const sigma = Math.sqrt(rend.reduce((x, r) => x + (r - media) ** 2, 0) / (rend.length - 1));
  const M = 400;
  const rnd = prevPrng(20261026);
  const percorsi = [];
  for (let m = 0; m < M; m += 1) {
    let v = ultimo;
    const p = [];
    for (let k = 0; k < h; k += 1) {
      v *= 1 + rend[Math.floor(rnd() * rend.length)];
      p.push(v);
    }
    percorsi.push(p);
  }
  // si ordina UNA volta per passo e si leggono tutti i quantili: con orizzonti lunghi
  // (366 passi) sette ordinamenti per passo sarebbero sette volte il lavoro necessario
  const perPasso = Array.from({ length: h }, (_, k) => percorsi.map((p) => p[k]).sort((x, y) => x - y));
  const quant = (k, q) => {
    const a = perPasso[k];
    const pos = (a.length - 1) * q;
    const lo = Math.floor(pos), hi = Math.ceil(pos);
    return lo === hi ? a[lo] : a[lo] + (a[hi] - a[lo]) * (pos - lo);
  };
  const serie = (q) => Array.from({ length: h }, (_, k) => quant(k, q));
  // la «media precedente»: media mobile degli ultimi W valori, il livello da cui si sta partendo
  const W = Math.min(20, L);
  const mm = tutto.slice(L - W).reduce((x, y) => x + y, 0) / W;
  // quanta storia mostrare per contesto: il doppio dell'orizzonte (almeno 30 punti). È anche
  // il dominio su cui si fa lo zoom: il secondo grafico non può mostrare più di così.
  const V = Math.min(L, Math.max(30, Math.round(h * 2)));
  return {
    h, L, tutto, ultimo, K: rend.length, media, sigma, W, mm, V, i0: L - V,
    q05: serie(0.05), q10: serie(0.1), q25: serie(0.25), q50: serie(0.5),
    q75: serie(0.75), q90: serie(0.9), q95: serie(0.95),
    mediaPerc: Array.from({ length: h }, (_, k) => percorsi.reduce((x, p) => x + p[k], 0) / M),
  };
}

/** Il disegno dello scenario: storico recente, ventaglio empirico, mediana e livello medio.
 *  È NAVIGABILE come il primo grafico: il dominio è in indici locali sul disegno
 *  (0..V-1 = storia mostrata, V..V+h-1 = futuro), la scala verticale si ricalcola su ciò che
 *  si vede — quindi la linea non esce mai dal riquadro — e la striscia qui sotto dice sempre
 *  dove si è. Tutto ciò che sta fuori dal dominio viene tagliato dal clip, non ricalcolato. */
function prevScenarioSvg(out, precalcolato = null) {
  const sc = precalcolato || prevScenario(out);
  if (!sc) return "";
  const { h, tutto, ultimo, mm, W, V, i0 } = sc;
  const M = V + h;                                      // punti disegnabili: storia + futuro
  const dom = navSpan("scenario");
  const a = dom.a;
  const b = Math.max(a + 0.001, dom.b);
  const date = (out.date && out.date[0]) || null;
  const Wd = 900, Hd = 210, ml = 62, mr = 66, mt = 12, mb = 26;
  const x = (i) => ml + ((i - a) / (b - a)) * (Wd - ml - mr);

  // dominio dei valori: SOLO quello che si vede (storia visibile + fasce del futuro visibile)
  const valori = [];
  for (let i = Math.max(0, Math.floor(a)); i <= Math.min(M - 1, Math.ceil(b)); i += 1) {
    if (i < V) valori.push(tutto[i0 + i]);
    else { const k = i - V; valori.push(sc.q05[k], sc.q50[k], sc.q95[k]); }
  }
  const finiti = valori.filter((v) => Number.isFinite(v));
  let min = finiti.length ? Math.min(...finiti) : 0;
  let max = finiti.length ? Math.max(...finiti) : 1;
  if (!(max > min)) { min -= 1; max += 1; }
  const pad = (max - min) * 0.08;
  min -= pad; max += pad;
  const y = (v) => mt + (Hd - mt - mb) * (1 - (v - min) / (max - min));

  const kMin = Math.max(0, Math.ceil(a - V));
  const kMax = Math.min(h - 1, Math.floor(b - V));
  const cern = (V > 0 && kMax >= kMin && a <= V - 1) ? { px: x(V - 1), py: y(ultimo) } : null;
  const pol = (lo, hi) => {
    if (kMax < kMin) return "";
    const su = [], giu = [];
    if (cern) su.push(`${cern.px.toFixed(1)},${cern.py.toFixed(1)}`);
    for (let k = kMin; k <= kMax; k += 1) su.push(`${x(V + k).toFixed(1)},${y(hi[k]).toFixed(1)}`);
    for (let k = kMax; k >= kMin; k -= 1) giu.push(`${x(V + k).toFixed(1)},${y(lo[k]).toFixed(1)}`);
    if (cern) giu.push(`${cern.px.toFixed(1)},${cern.py.toFixed(1)}`);
    return su.concat(giu).join(" ");
  };
  const traccia = (punti) => (punti.length > 1
    ? punti.map(([px, py], j) => `${j ? "L" : "M"}${px.toFixed(1)} ${py.toFixed(1)}`).join(" ")
    : "");
  const medPunti = (cern ? [[cern.px, cern.py]] : []).concat(
    Array.from({ length: Math.max(0, kMax - kMin + 1) }, (_, j) => [x(V + kMin + j), y(sc.q50[kMin + j])]));
  const pathMed = traccia(medPunti);
  const pathSem = traccia((cern ? [[cern.px, cern.py]] : []).concat(
    Array.from({ length: Math.max(0, kMax - kMin + 1) }, (_, j) => [x(V + kMin + j), y(sc.mediaPerc[kMin + j])])));
  const stoVis = [];
  for (let i = Math.max(0, Math.floor(a)); i <= Math.min(V - 1, Math.ceil(b)); i += 1) stoVis.push(i);
  const pathStorico = traccia(stoVis.map((i) => [x(i), y(tutto[i0 + i])]));

  const griglia = [0, 0.5, 1].map((f) => {
    const v = min + (max - min) * f;
    return `<line x1="${ml}" y1="${y(v).toFixed(1)}" x2="${Wd - mr}" y2="${y(v).toFixed(1)}" stroke="${PREV_C.griglia}"/>
      <text x="${Wd - mr + 6}" y="${(y(v) + 4).toFixed(1)}" font-size="11" fill="${PREV_C.asse}">${escHtml(prevNum(v))}</text>`;
  }).join("\n      ");

  // etichette del tempo nel dominio visibile: date per la storia, «+k» per il futuro
  const etichetta = (i) => {
    if (i < V) {
      const d = date && date[i0 + i];
      return d ? prevQuando(d) : `−${V - i}`;
    }
    return `+${i - V + 1}`;
  };
  const taccheX = [0, 1, 2, 3].map((j) => {
    const i = Math.round(a + ((b - a) * j) / 3);
    return `<text x="${x(i).toFixed(1)}" y="${Hd - 8}" font-size="10" fill="${PREV_C.asse}" text-anchor="${j === 0 ? "start" : j === 3 ? "end" : "middle"}">${escHtml(etichetta(i))}</text>`;
  }).join("");

  const zonaFuturo = (V > 0 && a <= V - 1 && b >= V - 1)
    ? `<rect x="${x(V - 1).toFixed(1)}" y="${mt}" width="${Math.max(0, Wd - mr - x(V - 1)).toFixed(1)}" height="${Hd - mt - mb}" fill="${PREV_C.zonaSc}"/>
       <line x1="${x(V - 1).toFixed(1)}" y1="${mt}" x2="${x(V - 1).toFixed(1)}" y2="${Hd - mb}" stroke="${PREV_C.griglia}" stroke-dasharray="3 4"/>
       <text x="${Math.max(x(V - 1) + 8, ml + 4).toFixed(1)}" y="${mt + 14}" font-size="10" letter-spacing="1" fill="${PREV_C.azzurroChiaro}" opacity=".9">SCENARIO</text>`
    : "";

  // il valore finale si scrive solo quando lo si sta guardando (altrimenti è un numero orfano)
  const fut = sc.q50[h - 1];
  const badge = kMax === h - 1
    ? `<rect x="${Math.min(x(V + h - 1), Wd - mr) - 66}" y="${(y(fut) - 10).toFixed(1)}" width="62" height="19" rx="4" fill="${PREV_C.alone}" opacity=".82"/>
       <text x="${Math.min(x(V + h - 1), Wd - mr) - 8}" y="${(y(fut) + 4).toFixed(1)}" font-size="12" fill="${PREV_C.testo}" text-anchor="end">${escHtml(prevNum(fut))}</text>`
    : "";

  // geometria per il puntatore/zoom e per la striscia: stessa forma del primo grafico
  prevGeoSc = {
    chiave: "scenario",
    W: Wd, H: Hd, ml, mr, mt, mb, N: M, L: V, a, b, x, y, usaLog: false,
    tutto, s: sc, h, min, max,
    serieMini: tutto.slice(i0).concat(sc.q50),
    dataDi: (i) => {
      const ii = Math.max(0, Math.min(M - 1, i));
      if (ii < V) { const d = date && date[i0 + ii]; return d ? prevQuando(d) : `passo −${V - ii}`; }
      return `+${ii - V + 1} ${prevUnitaSerie()}`;
    },
    dato: (i) => {
      const ii = Math.max(0, Math.min(M - 1, i));
      if (ii < V) return { valore: tutto[i0 + ii], sotto: "dato osservato" };
      const k = ii - V;
      return { valore: sc.q50[k], sotto: `scenario 80%: ${prevNum(sc.q10[k])} – ${prevNum(sc.q90[k])}` };
    },
  };

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Wd} ${Hd}" role="img" aria-label="Scenario costruito dai dati: andamento realistico del prezzo, con zoom e spostamento">
      <defs><clipPath id="prevClipSc"><rect x="${ml}" y="${mt}" width="${Wd - ml - mr}" height="${Hd - mt - mb}"/></clipPath></defs>
      <rect x="0" y="0" width="${Wd}" height="${Hd}" fill="${PREV_C.sfondo}"/>
      ${griglia}
      ${taccheX}
      ${zonaFuturo}
      <g clip-path="url(#prevClipSc)">
        <line x1="${ml}" y1="${y(mm).toFixed(1)}" x2="${Wd - mr}" y2="${y(mm).toFixed(1)}" stroke="${PREV_C.giallo}" stroke-width="1" stroke-dasharray="6 4" opacity=".7"/>
        ${pol(sc.q05, sc.q95) ? `<polygon points="${pol(sc.q05, sc.q95)}" fill="${PREV_C.a95}" stroke="${PREV_C.aBordo}" stroke-width="1" stroke-dasharray="4 3"/>` : ""}
        ${pol(sc.q10, sc.q90) ? `<polygon points="${pol(sc.q10, sc.q90)}" fill="${PREV_C.a80}" stroke="${PREV_C.aBordo80}" stroke-width="1"/>` : ""}
        ${pol(sc.q25, sc.q75) ? `<polygon points="${pol(sc.q25, sc.q75)}" fill="${PREV_C.a50}" stroke="${PREV_C.azzurroChiaro}" stroke-width="1" opacity=".9"/>` : ""}
        ${pathStorico ? `<path d="${pathStorico}" fill="none" stroke="${PREV_C.hist}" stroke-width="1.6" stroke-linejoin="round"/>` : ""}
        ${pathSem ? `<path d="${pathSem}" fill="none" stroke="${PREV_C.azzurro}" stroke-width="1.2" stroke-dasharray="2 3" opacity=".55"/>` : ""}
        ${pathMed ? `<path d="${pathMed}" fill="none" stroke="${PREV_C.azzurroChiaro}" stroke-width="2.6" stroke-linejoin="round"/>` : ""}
        <circle cx="${x(V - 1).toFixed(1)}" cy="${y(ultimo).toFixed(1)}" r="4" fill="${PREV_C.azzurroChiaro}"/>
      </g>
      ${cern ? `<text x="${cern.px.toFixed(1)}" y="${(cern.py + 18).toFixed(1)}" font-size="10" fill="${PREV_C.azzurroChiaro}" text-anchor="middle">oggi</text>` : ""}
      <line x1="${ml}" y1="${y(mm).toFixed(1)}" x2="${Wd - mr}" y2="${y(mm).toFixed(1)}" stroke="${PREV_C.giallo}" stroke-width="1" stroke-dasharray="6 4" opacity=".7"/>
      <rect x="${ml + 2}" y="${(y(mm) - 16).toFixed(1)}" width="126" height="14" rx="3" fill="${PREV_C.alone}" opacity=".78"/>
      <text x="${ml + 5}" y="${(y(mm) - 5).toFixed(1)}" font-size="10" fill="${PREV_C.giallo}" opacity=".9">media ultimi ${W}: ${escHtml(prevNum(mm))}</text>
      ${badge}
      ${prevCursoreMarkup(prevGeoSc)}
    </svg>`;
}

/** I numeri dello scenario in una riga: senza, il secondo grafico è solo un altro disegno. */
function prevScenarioNota(out, precalcolato = null) {
  const sc = precalcolato || prevScenario(out);
  if (!sc) return "";
  const ultimo = sc.q50[sc.h - 1];
  const varPct = sc.ultimo ? (100 * (ultimo - sc.ultimo)) / Math.abs(sc.ultimo) : null;
  return (
    `Se il comportamento degli ultimi <b>${sc.K} passi</b> continuasse (volatilità tipica ` +
    `${prevPct(100 * sc.sigma)} per passo), fra ${sc.h} ${escHtml(prevUnitaSerie())} il prezzo starebbe ` +
    `intorno a <b>${escHtml(prevNum(ultimo))}</b> (${prevPct(varPct)}), con l'80% degli scenari fra ` +
    `<b>${escHtml(prevNum(sc.q10[sc.h - 1]))}</b> e <b>${escHtml(prevNum(sc.q90[sc.h - 1]))}</b>. ` +
    `La linea gialla tratteggiata è la <b>media degli ultimi ${sc.W} passi</b>: dice da quale livello si parte, ` +
    `non dove si andrà. Scenario costruito ricampionando i rendimenti storici, senza il modello: confrontalo con la ` +
    `stima verde qui sopra — la verifica storica dice quale dei due sbaglia meno.`
  );
}


/** Cosa si è mosso nella finestra guardata: la frase che si cerca guardando il disegno. */
function prevTrendHtml(out) {
  const g = prevGeo;
  if (!g || !g.storicoVis || g.storicoVis.length < 2) return "";
  const st = g.storicoVis.map((i) => g.tutto[i]).filter((v) => Number.isFinite(v));
  if (st.length < 2) return "";
  const primo = st[0], ultimo = st[st.length - 1];
  const varPct = primo !== 0 ? (100 * (ultimo - primo)) / Math.abs(primo) : null;
  const u = prevUnitaSerie();
  const w = Math.max(3, Math.round(st.length / 12));
  const ultimaMedia = st.slice(-w).reduce((a, b) => a + b, 0) / Math.min(w, st.length);
  const sopra = ultimo >= ultimaMedia;
  const primoI = g.storicoVis[0], ultimoI = g.storicoVis[g.storicoVis.length - 1];
  const d0 = g.dateTutte && g.dateTutte[primoI] ? prevQuando(g.dateTutte[primoI]) : null;
  const d1 = g.dateTutte && g.dateTutte[ultimoI] ? prevQuando(g.dateTutte[ultimoI]) : null;
  return `<span>nella finestra: <b>${varPct === null ? "—" : prevPct(varPct)}</b>${d0 && d1 ? ` (${escHtml(d0)} → ${escHtml(d1)})` : ""}</span>` +
    `<span>ultimo valore <b>${sopra ? "sopra" : "sotto"}</b> la media delle ultime ${w} ${escHtml(u)}</span>` +
    `<span>${st.length} ${escHtml(u)} disegnati${g.usaLog ? " · scala logaritmica" : ""}${PREV_CTRL.confronto ? " · confronto: tratteggio rosa = periodo prima, riscalato" : ""}</span>`;
}

/** «Dove stai guardando»: punti visibili, date agli estremi, e l'avviso quando lo zoom è al limite. */
function prevAggiornaZoomInfo() {
  navInfo("modello");
  navInfo("scenario");
}

/** I gesti, scritti dove si guarda: senza, la navigazione resta un segreto per chi non li prova. */
function prevGestiNota() {
  return `<span class="prev-gesti">rotella o pizzico: zoom sul puntatore · trascinare: spostarsi nel tempo · ` +
    `doppio clic, <b>0</b> o «reset»: si torna alla vista di partenza · <b>9</b>: tutto · frecce: un passo · ` +
    `la striscia sotto ogni grafico dice sempre dove sei.</span>`;
}

/**
 * Puntatore, zoom e spostamento sui DUE grafici — installati UNA volta sola.
 *
 * Prima questa funzione si richiamava a ogni ridisegno e agganciava i gestori all'SVG (che
 * veniva ricreato) e anche a `window`: ogni colpo di rotella lasciava dietro un gestore in più,
 * e dopo qualche zoom la pagina rallentava. Adesso i gestori stanno sui contenitori, che non
 * vengono mai ricreati, e leggono la geometria corrente (`prevGeo` / `prevGeoSc`) a ogni evento.
 *
 * Gesti: muovendo il mouse mirino con il valore e le etichette sugli assi; rotella = zoom
 * ancorato al puntatore (Shift larghi, Ctrl fini); trascinamento = ci si sposta; doppio clic =
 * reset; due dita = zoom su mobile. La striscia sotto il grafico è la bussola: clic o
 * trascinamento portano la vista in quel punto.
 */
function prevInstallaNavigazione() {
  const CHIAVI = ["modello", "scenario"];

  const boxDi = (ch) => PREV_GRAFICI[ch].box();
  const geoDi = (ch) => PREV_GRAFICI[ch].geo();
  const svgDi = (ch) => { const b = boxDi(ch); return b ? b.querySelector("svg") : null; };
  const tipDi = (ch) => {
    const box = boxDi(ch);
    if (!box) return null;
    let tip = box.querySelector(".prev-tip");
    if (!tip) {
      tip = document.createElement("div");
      tip.className = "prev-tip";
      box.appendChild(tip);
    }
    return tip;
  };

  /** Indice (frazionario) sotto il puntatore, nello spazio dei dati del grafico. */
  const indiceDaEvento = (ch, e) => {
    const g = geoDi(ch), svg = svgDi(ch);
    if (!g || !svg) return null;
    const r = svg.getBoundingClientRect();
    if (!r.width) return null;
    const xv = ((e.clientX - r.left) / r.width) * g.W;
    const rel = (xv - g.ml) / Math.max(1, g.W - g.ml - g.mr);
    return g.a + rel * (g.b - g.a);
  };

  /** Indice corrispondente a una x della striscia (minimappa). */
  const indiceDaStriscia = (ch, e) => {
    const g = geoDi(ch), el = PREV_GRAFICI[ch].striscia();
    const svg = el && el.querySelector("svg");
    if (!g || !svg) return null;
    const r = svg.getBoundingClientRect();
    const W = 900, pad = 5;
    const xv = ((e.clientX - r.left) / r.width) * W;
    return ((xv - pad) / (W - 2 * pad)) * (g.N - 1);
  };

  function attivo(ch) { prevNavAttivo = ch; }

  function nascondi(ch) {
    const box = boxDi(ch), svg = svgDi(ch);
    if (box) { const t = box.querySelector(".prev-tip"); if (t) t.style.display = "none"; }
    if (svg) { const c = svg.querySelector(".nav-cursor"); if (c) c.setAttribute("opacity", "0"); }
  }

  function mirino(ch, iFraz, e) {
    const g = geoDi(ch), svg = svgDi(ch), box = boxDi(ch);
    if (!g || !svg || !box) return;
    const i = Math.max(0, Math.min(g.N - 1, Math.round(iFraz)));
    const gruppo = svg.querySelector(".nav-cursor");
    if (!gruppo) return;
    const info = g.dato(i);
    const px = g.x(i), py = g.y(info.valore);
    gruppo.setAttribute("opacity", "1");
    const cx = svg.querySelector(".nav-cross-x"), cy = svg.querySelector(".nav-cross-y");
    if (cx) { cx.setAttribute("x1", px.toFixed(1)); cx.setAttribute("x2", px.toFixed(1)); }
    if (cy) { cy.setAttribute("y1", py.toFixed(1)); cy.setAttribute("y2", py.toFixed(1)); }
    const tagY = svg.querySelector(".nav-tag-y"), tagYT = svg.querySelector(".nav-tag-y-t");
    if (tagY) tagY.setAttribute("y", Math.max(0, Math.min(g.H - 20, py - 9)).toFixed(1));
    if (tagYT) {
      tagYT.setAttribute("y", Math.max(12, Math.min(g.H - 8, py + 4)).toFixed(1));
      tagYT.textContent = prevNum(info.valore);
    }
    const etichetta = g.dataDi(i);
    const tagX = svg.querySelector(".nav-tag-x"), tagXT = svg.querySelector(".nav-tag-x-t");
    const lx = Math.max(g.ml, Math.min(g.W - g.mr - 98, px - 48));
    if (tagX) { tagX.setAttribute("x", lx.toFixed(1)); tagX.setAttribute("width", "96"); }
    if (tagXT) { tagXT.setAttribute("x", (lx + 5).toFixed(1)); tagXT.textContent = etichetta; }

    const tip = tipDi(ch);
    tip.innerHTML = `${escHtml(etichetta)} · <b>${prevNum(info.valore)}</b><br><span style="color:#8a93a6">${escHtml(info.sotto)}</span>`;
    tip.style.display = "block";
    const r = svg.getBoundingClientRect();
    const boxR = box.getBoundingClientRect();
    const xPx = ((e.clientX - r.left) / r.width) * boxR.width;
    tip.style.left = `${Math.min(Math.max(xPx, 70), boxR.width - 70)}px`;
    tip.style.top = `${Math.max(10, ((e.clientY - r.top) / r.height) * boxR.height - 10)}px`;
  }

  CHIAVI.forEach((ch) => {
    const box = boxDi(ch);
    if (!box) return;

    // il grafico che si sta guardando: a lui parlano pulsanti e tastiera
    box.addEventListener("pointerenter", () => attivo(ch));
    box.addEventListener("mousedown", () => attivo(ch));

    box.addEventListener("mousemove", (e) => {
      if (prevDrag) return;                       // durante il trascinamento il mirino non serve
      const i = indiceDaEvento(ch, e);
      if (i === null) { nascondi(ch); return; }
      mirino(ch, i, e);
    });
    box.addEventListener("mouseleave", () => { if (!prevDrag) nascondi(ch); });

    // rotella = zoom sul puntatore. Shift allarga il passo, Ctrl lo fa fine.
    box.addEventListener("wheel", (e) => {
      e.preventDefault();
      attivo(ch);
      const centro = indiceDaEvento(ch, e);
      if (centro === null) return;
      const passo = e.altKey || e.ctrlKey || e.metaKey ? 1.06 : e.shiftKey ? 1.5 : 1.18;
      navZoomAt(ch, centro, e.deltaY > 0 ? passo : 1 / passo);
    }, { passive: false });

    // trascinamento = ci si sposta nel tempo
    box.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      const svg = svgDi(ch);
      if (!svg) return;
      e.preventDefault();
      const { a, b } = navSpan(ch);
      prevDrag = { ch, tipo: "grafico", x: e.clientX, a, b, larghezza: svg.getBoundingClientRect().width };
      box.classList.add("trascinando");
      svg.classList.add("trascinando");
    });
    box.addEventListener("dblclick", () => navReset(ch));

    // touch: un dito sposta, due dita zoomano
    let t0 = null;
    box.addEventListener("touchstart", (e) => {
      attivo(ch);
      const { a, b } = navSpan(ch);
      if (e.touches.length === 1) t0 = { tipo: "pan", x: e.touches[0].clientX, a, b, larghezza: box.getBoundingClientRect().width };
      else if (e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX, dy = e.touches[0].clientY - e.touches[1].clientY;
        t0 = { tipo: "pinza", dist: Math.hypot(dx, dy), a, b, x: (e.touches[0].clientX + e.touches[1].clientX) / 2 };
      }
    }, { passive: true });
    box.addEventListener("touchmove", (e) => {
      if (!t0) return;
      e.preventDefault();
      if (e.touches.length === 1 && t0.tipo === "pan") {
        const delta = -((e.touches[0].clientX - t0.x) / Math.max(1, t0.larghezza)) * (t0.b - t0.a);
        navApplica(ch, t0.a + delta, t0.b + delta);
        navDisegna(ch);
      } else if (e.touches.length === 2 && t0.tipo === "pinza" && t0.dist) {
        const dx = e.touches[0].clientX - e.touches[1].clientX, dy = e.touches[0].clientY - e.touches[1].clientY;
        const fattore = t0.dist / Math.max(1, Math.hypot(dx, dy));
        const svg = svgDi(ch);
        const r = svg ? svg.getBoundingClientRect() : null;
        const rel = r ? ((t0.x - r.left) / Math.max(1, r.width)) : 0.5;
        const centro = t0.a + Math.min(1, Math.max(0, rel)) * (t0.b - t0.a);
        navZoomAt(ch, centro, fattore);
      }
    }, { passive: false });
    box.addEventListener("touchend", () => { t0 = null; }, { passive: true });
  });

  // la striscia: clic = salta lì, trascinamento = ci si sposta
  CHIAVI.forEach((ch) => {
    const el = PREV_GRAFICI[ch].striscia();
    if (!el) return;
    el.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || !geoDi(ch)) return;
      e.preventDefault();
      attivo(ch);
      prevDrag = { ch, tipo: "striscia" };
      const i = indiceDaStriscia(ch, e);
      if (i !== null) navCentra(ch, i);
    });
    el.addEventListener("touchstart", (e) => {
      if (!geoDi(ch) || !e.touches.length) return;
      attivo(ch);
      const i = indiceDaStriscia(ch, e.touches[0]);
      if (i !== null) navCentra(ch, i);
    }, { passive: true });
  });

  // trascinamento globale: i gestori sono qui, una volta sola, non uno per ridisegno
  window.addEventListener("mousemove", (e) => {
    if (!prevDrag) return;
    if (prevDrag.tipo === "striscia") {
      const i = indiceDaStriscia(prevDrag.ch, e);
      if (i !== null) navCentra(prevDrag.ch, i);
      return;
    }
    const span = prevDrag.b - prevDrag.a;
    const delta = -((e.clientX - prevDrag.x) / Math.max(1, prevDrag.larghezza)) * span;
    navApplica(prevDrag.ch, prevDrag.a + delta, prevDrag.b + delta);
    navDisegna(prevDrag.ch);
  });
  window.addEventListener("mouseup", () => {
    if (!prevDrag) return;
    const box = PREV_GRAFICI[prevDrag.ch].box();
    if (box) box.classList.remove("trascinando");
    const svg = svgDi(prevDrag.ch);
    if (svg) svg.classList.remove("trascinando");
    prevDrag = null;
  });
  // se il puntatore esce dal grafico con il tasto premuto, non si resta «appesi» al trascinamento
  window.addEventListener("blur", () => { prevDrag = null; });
}

/**
 * Decomposizione in tre strisce: trend, stagionale (somma dei cicli trovati), residuo.
 * Serve a vedere con gli occhi quello che le percentuali dicono: se il residuo è una riga
 * piatta, la serie è spiegata; se è un groviglio, il ciclo non basta.
 */
function prevDecompSvg(a) {
  const d = a.decomp;
  if (!d || !d.trend) return "";
  const N = d.trend.length;
  const W = 900, hRiga = 54, gap = 8, ml = 74, mr = 14;
  const strisce = [
    { nome: "trend", dati: d.trend, pct: d.forze.trend_pct, colore: "#8b5cff" },
    { nome: "stagionale", dati: d.stagionale, pct: (d.forze.stagionale_1_pct || 0) + (d.forze.stagionale_2_pct || 0), colore: PREV_C.giallo },
    { nome: "residuo", dati: d.residuo, pct: d.forze.residuo_pct, colore: PREV_C.asse },
  ];
  const H = strisce.length * (hRiga + gap) + 20;
  const x = (i) => ml + (i * (W - ml - mr)) / Math.max(1, N - 1);
  const righe = strisce.map((st, k) => {
    const y0 = k * (hRiga + gap) + 10;
    const v = st.dati;
    let min = Math.min(...v), max = Math.max(...v);
    if (!Number.isFinite(min) || !Number.isFinite(max) || min === max) { min -= 1; max += 1; }
    const y = (val) => y0 + hRiga - ((val - min) / (max - min)) * hRiga;
    const path = v.map((val, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(val).toFixed(1)}`).join(" ");
    return `<g>
      <text x="${ml - 8}" y="${y0 + hRiga / 2}" text-anchor="end" font-size="10" fill="${PREV_C.asse}">${st.nome}</text>
      <text x="${ml - 8}" y="${y0 + hRiga / 2 + 12}" text-anchor="end" font-size="9" fill="${PREV_C.asse}" opacity=".7">${st.pct}%</text>
      <line x1="${ml}" y1="${y0 + hRiga}" x2="${W - mr}" y2="${y0 + hRiga}" stroke="${PREV_C.griglia}"/>
      <path d="${path}" fill="none" stroke="${st.colore}" stroke-width="1.3" stroke-linejoin="round"/>
    </g>`;
  }).join("");
  const periodi = [d.periodo_1 ? `ciclo ${d.periodo_1}` : null, d.periodo_2 ? `+ ciclo ${d.periodo_2}` : null].filter(Boolean).join(" ");
  return `<div class="prev-decomp">
    <div class="prev-card-h">Decomposizione <span class="prev-legenda">trend · stagionale (${escHtml(periodi || "nessun ciclo riconosciuto")}) · residuo — quota di variabilità spiegata accanto a ogni riga</span></div>
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Decomposizione della serie in trend, stagionale e residuo">${righe}</svg>
  </div>`;
}

/** «Cosa dicono i dati»: aritmetica sulla serie, tenuta distinta dalla stima del modello. */
function prevInsightHtml(a) {
  const n = (v, d) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? "—" : (d === undefined ? prevNum(v) : Number(v).toFixed(d).replace(".", ",")));
  const pct = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? "—" : prevPct(v));
  const u = a.unita || "passi";
  const r2 = Number(a.tendenza_r2);
  const tipo = r2 >= 0.7 ? "tendenza netta" : r2 >= 0.3 ? "tendenza moderata" : "senza tendenza lineare";
  const rum = Number(a.rumore);
  const letturaRumore = !Number.isFinite(rum) ? "" : rum < 0.4 ? "movimento leggibile" : rum < 0.7 ? "abbastanza rumorosa" : "dominata dal rumore: la linea del modello dirà poco";
  const righe = [];
  righe.push(`<div class="prev-ins-riga"><span class="ico">${a.tendenza_per_passo >= 0 ? "↗" : "↘"}</span><span>${r2 >= 0.3 ? `<b>${tipo}</b>` : "<b>Nessuna tendenza lineare affidabile</b>"}: pendenza ${a.tendenza_per_passo >= 0 ? "+" : ""}${n(a.tendenza_per_passo)} per ${escHtml(u.replace(/i$/, "o"))}, R² ${n(r2, 2)} <span class="prev-badge ${r2 >= 0.5 ? "ok" : r2 >= 0.3 ? "" : "warn"}">${r2 >= 0.5 ? "spiega molto" : r2 >= 0.3 ? "spiega poco" : "non spiega quasi nulla"}</span></span></div>`);
  if (Number.isFinite(rum)) {
    const stagionale = a.ciclo && Number(a.ciclo.spiegato_pct) >= 40;
    const frase = stagionale
      ? `la variabilità viene soprattutto dalla <b>ciclicità</b> (spiega il ${n(a.ciclo.spiegato_pct)}%), non da rumore casuale: la media mobile la segue, il modello la riproduce se il ciclo è regolare`
      : `${escHtml(letturaRumore)}`;
    righe.push(`<div class="prev-ins-riga"><span class="ico">${stagionale ? "🔁" : rum < 0.5 ? "〰" : "🌪"}</span><span><b>${stagionale ? "Variabilità ciclica" : `Rumore ${n(rum, 2)} dei movimenti`}</b>: ${frase}. Variazione tipica ${a.volatilita_pct == null ? "—" : n(a.volatilita_pct) + "%"} per ${escHtml(u.replace(/i$/, "o"))}.</span></div>`);
  }
  righe.push(`<div class="prev-ins-riga"><span class="ico">${a.ciclo ? "🔁" : "•"}</span><span>${a.ciclo ? `<b>Ciclicità</b>: si ripete ogni <b>${a.ciclo.ogni} ${escHtml(u)}</b> (autocorrelazione ${n(a.ciclo.autocorrelazione, 2)}${a.ciclo.autocorrelazione < 0 ? ", in controfase" : ""})` : "Nessuna ciclicità riconoscibile ai periodi controllati"}</span></div>`);
  if (a.anomalie && a.anomalie.length) righe.push(`<div class="prev-ins-riga"><span class="ico">⚠</span><span><b>Valori anomali</b> (oltre 3 deviazioni standard): ${a.anomalie.slice(-3).map((x) => `${escHtml(x.data || x.posizione)} → ${n(x.valore)}`).join(" · ")}. Un valore anomalo pesa su tutto il grafico: verificalo prima di fidarti del trend.</span></div>`);
  const pat = a.pattern || {};
  if (pat.periodo_dominante) {
    const forte = Number(pat.forza_stagionale_pct) >= 50;
    righe.push(`<div class="prev-ins-riga"><span class="ico">📐</span><span><b>Ciclo dominante</b>: si ripete ogni <b>${pat.periodo_dominante} ${escHtml(u)}</b> e spiega il <b>${n(pat.forza_stagionale_pct, 1)}%</b> della variabilità — ${forte ? "regolarità forte: il modello può riprodurla" : "regolarità debole: il periodo è solo indicativo"}. Autocorrelazioni sopra la soglia (${n(pat.soglia_acf, 2)}): ${(pat.acf_significative || []).map((x) => `${x.lag} ${escHtml(u)} (r ${n(x.r, 2)})`).join(" · ") || "nessuna"}.</span></div>`);
    if (pat.simili && pat.simili.length) {
      const ver = pat.variazione_media_dopo_simili_pct;
      righe.push(`<div class="prev-ins-riga"><span class="ico">🧩</span><span><b>Configurazioni simili</b> (pattern): le ultime ${pat.finestra} ${escHtml(u)} somigliano a quelle di ${pat.simili.map((x) => escHtml(x.data || "")).join(", ")}. Nei ${pat.passi_dopo} passi successivi, in quei casi, la variazione fu in media <b>${prevPct(ver)}</b>. ${Number(pat.forza_stagionale_pct) >= 50 ? "Con una stagionalità così forte questa cifra riflette soprattutto <i>in che fase del ciclo</i> si trovava il punto, non una direzione." : ""} ${pat.simili.length < 3 ? "Pochi casi: è un indizio, non una statistica." : "Tre casi trovati: indizio, non una legge."}</span></div>`);
    }
  }
  const qualita = [];
  if (a.mancanti) qualita.push(`${a.mancanti} punti mancanti`);
  if (a.valori_fermi_pct > 20) qualita.push(`${n(a.valori_fermi_pct)}% dei passi senza variazione (serie piatta a tratti)`);
  righe.push(`<div class="prev-ins-riga"><span class="ico">🧮</span><span><b>Qualità dei dati</b>: ${a.punti} punti, ${escHtml(a.dal || "?")} → ${escHtml(a.al || "?")}${qualita.length ? ` · ${qualita.join(" · ")}` : " · nessun buco"}</span></div>`);
  return `<div class="prev-card-h">Cosa dicono i dati <span class="prev-legenda">calcolato sulla serie, non dal modello</span></div>
    <div class="prev-ins-grid">
      <div class="prev-num"><span class="k">variazione 1 ${escHtml(u.replace(/i$/, "o"))}</span><span class="v">${pct(a.variazione_1)}</span></div>
      <div class="prev-num"><span class="k">ultimi 7</span><span class="v">${pct(a.variazione_7)}</span></div>
      <div class="prev-num"><span class="k">ultimi 30</span><span class="v">${pct(a.variazione_30)}</span></div>
      <div class="prev-num"><span class="k">tutta la serie</span><span class="v">${pct(a.variazione_finestra)}</span></div>
      <div class="prev-num"><span class="k">minimo</span><span class="v">${n(a.minimo.valore)} <small>${escHtml(a.minimo.data || "")}</small></span></div>
      <div class="prev-num"><span class="k">massimo</span><span class="v">${n(a.massimo.valore)} <small>${escHtml(a.massimo.data || "")}</small></span></div>
      <div class="prev-num"><span class="k">mediana</span><span class="v">${n(a.mediana)}</span></div>
      <div class="prev-num"><span class="k">volatilità</span><span class="v">${a.volatilita_pct == null ? "—" : n(a.volatilita_pct) + "%"}</span></div>
    </div>
    <div class="prev-ins-letture">${righe.join("")}</div>
    ${prevDecompSvg(a)}
    ${(a.pattern && a.pattern.motif && a.pattern.motif.length) ? `<div class="prev-ins-letture">
      <div class="prev-ins-riga"><span class="ico">🔂</span><span><b>Forme che si ripetono</b> (matrix profile, finestre di ${a.pattern.finestra_motif} ${escHtml(u)}): ${a.pattern.motif.map((m2) => `${escHtml(m2.a || "")} ≈ ${escHtml(m2.b || "")} (distanza ${n(m2.distanza, 2)})`).join(" · ")}. Distanza bassa = la forma è quasi identica.</span></div>
      ${a.pattern.discord ? `<div class="prev-ins-riga"><span class="ico">❗</span><span><b>Pezzo più anomalo</b>: ${escHtml(a.pattern.discord.data || "")} (distanza ${n(a.pattern.discord.distanza, 2)} da ogni altra finestra): è il punto in cui la serie ha fatto qualcosa che non ha ripetuto.</span></div>` : ""}
    </div>` : ""}
    <div class="prev-tecnico">${escHtml(a.metodo || "")}</div>`;
}

/** L'analisi si chiede allo stesso endpoint della previsione: una volta per serie. */
async function prevCaricaInsight(corpo) {
  const card = $("prevInsight");
  try {
    const r = await fetch("/api/timestral/insight", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
    const a = await r.json();
    if (!r.ok) throw new Error(a.error || `HTTP ${r.status}`);
    prevAnalisi = a;
    card.innerHTML = prevInsightHtml(a);
    card.hidden = false;
  } catch (e) {
    card.hidden = true;
  }
}

/** Statistiche al passo `last` (1-based) lette dai quantili della serie completa.
 *  Servono perché al servizio si chiede l'orizzonte più lungo dei tre (per il confronto
 *  breve/medio/lungo), ma il grafico e i numeri devono fermarsi dove l'utente ha scelto. */
function prevStatsLocali(s0, last) {
  const i = Math.max(0, Math.min(s0.median.length, last) - 1);
  const ultimo = s0.last_observed;
  const liv = [0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95];
  const qs = [s0.q05[i], s0.q10[i], s0.q25[i], s0.median[i], s0.q75[i], s0.q90[i], s0.q95[i]];
  const med = s0.median[i];
  let p = null;
  if (ultimo != null) {
    if (ultimo <= qs[0]) p = 0.95;
    else if (ultimo >= qs[6]) p = 0.05;
    else for (let j = 0; j < 6; j += 1) {
      if (ultimo >= qs[j] && ultimo <= qs[j + 1]) {
        const t = (ultimo - qs[j]) / (qs[j + 1] - qs[j] || 1);
        p = 1 - (liv[j] + t * (liv[j + 1] - liv[j]));
        break;
      }
    }
  }
  return {
    median_end: med,
    q05_end: s0.q05[i],
    q95_end: s0.q95[i],
    band80_width_pct: med !== 0 ? Number((100 * (s0.q90[i] - s0.q10[i])) / Math.abs(med)) : null,
    p_rise_end: p == null ? null : Number(p.toFixed(3)),
    expected_change_end: ultimo == null ? null : med - ultimo,
    expected_change_end_pct: ultimo ? Number((100 * (med - ultimo)) / Math.abs(ultimo)) : null,
  };
}

/** I tre orizzonti, nell'unità della serie. Il «lungo» non è mai più corto di ciò che
 *  l'utente ha chiesto: se ha scelto 180 giorni, il lungo è 180. */
function prevOrizzonti(u, hRichiesto) {
  const base =
    u === "mesi" ? [["breve", 1, "1 mese"], ["medio", 3, "3 mesi"], ["lungo", 12, "12 mesi"]]
    : u === "ore" ? [["breve", 12, "12 ore"], ["medio", 48, "2 giorni"], ["lungo", 168, "1 settimana"]]
    : u === "settimane" ? [["breve", 4, "4 settimane"], ["medio", 13, "3 mesi"], ["lungo", 52, "1 anno"]]
    : u === "anni" ? [["breve", 1, "1 anno"], ["medio", 3, "3 anni"], ["lungo", 10, "10 anni"]]
    : [["breve", 7, "1 settimana"], ["medio", 30, "1 mese"], ["lungo", 90, "3 mesi"]];
  const out = base.map(([k, n2, lab]) => ({ k, n: n2, lab }));
  if ((Number(hRichiesto) || 0) > out[2].n) out[2] = { ...out[2], n: Number(hRichiesto), lab: `${hRichiesto} ${u}` };
  return out;
}

/** Cosa cambia guardando più lontano: tre orizzonti dalla STESSA previsione. */
function prevOrizzontiHtml(out) {
  // serve la previsione COMPLETA: il «lungo» sta oltre l'orizzonte disegnato
  const s0 = (out.full && out.full.series && out.full.series[0]) || out.series[0];
  const ultimo = s0.last_observed;
  const h = s0.median.length;
  const u = prevUnitaSerie();
  const tre = prevOrizzonti(u, Number($("prevOrizzonte").value) || h);
  const livelli = [0.05, 0.25, 0.5, 0.75, 0.95];
  const col = tre.map(({ k, n: passo, lab }) => {
    const i = Math.min(passo, h) - 1;
    const med = s0.median[i], lo = s0.q10[i], hi = s0.q90[i], lo95 = s0.q05[i], hi95 = s0.q95[i];
    const varPct = ultimo ? (100 * (med - ultimo)) / Math.abs(ultimo) : null;
    const vals = [s0.q05[i], s0.q25[i], s0.median[i], s0.q75[i], s0.q95[i]];
    let pr = null;
    if (ultimo != null) {
      if (ultimo <= vals[0]) pr = 0.95;
      else if (ultimo >= vals[4]) pr = 0.05;
      else for (let j = 0; j < 4; j += 1) {
        if (ultimo >= vals[j] && ultimo <= vals[j + 1]) {
          const t = (ultimo - vals[j]) / (vals[j + 1] - vals[j] || 1);
          pr = 1 - (livelli[j] + t * (livelli[j + 1] - livelli[j]));
          break;
        }
      }
    }
    const err = prevErroriOrizzonte && prevErroriOrizzonte[k];
    return `<div class="prev-oriz-col">
      <h4>${k} · ${escHtml(lab)}</h4>
      <div class="grande">${prevNum(med)}</div>
      <div class="riga">fascia probabile 80%: <b>${prevNum(lo)} – ${prevNum(hi)}</b></div>
      <div class="riga">fascia 95%: ${prevNum(lo95)} – ${prevNum(hi95)}</div>
      <div class="riga">variazione attesa: <b>${prevPct(varPct)}</b></div>
      <div class="riga">probabilità di salire: <b>${pr == null ? "—" : pr.toFixed(2).replace(".", ",")}</b></div>
      ${err ? `<div class="riga">errore storico: <b>${prevNum(err.mae_modello)}</b> <span>(«domani come oggi» ${prevNum(err.mae_naive)})</span></div>` : ""}
    </div>`;
  }).join("");
  return `<div class="prev-card-h">Tre orizzonti <span class="prev-legenda">dalla stessa previsione: cosa cambia guardando più lontano</span></div>
    <div class="prev-oriz-tre">${col}</div>`;
}

/**
 * Il verdetto in italiano corrente: tre frasi che dicono la stessa cosa dei numeri, per chi
 * non legge quantili tutti i giorni. Ogni frase nasce da una regola esplicita sui numeri già
 * calcolati (nessuna valutazione inventata) e il semaforo dice quanto fidarsi, non se salire
 * o scendere è bene: un aumento non è una buona notizia.
 */
function prevVerdettoHtml(out, errBasso) {
  const s0 = out.series[0];
  const st = s0.stats || {};
  const h = s0.median.length;
  const u = prevUnitaSerie();
  const uSing = u.replace(/i$/, "o");
  const meta = (out.meta && out.meta[0]) || {};
  const nome = escHtml(String(meta.nome || s0.name || "questa serie").replace(/\.(csv|txt)$/i, ""));
  const unita = meta.unita ? ` ${escHtml(meta.unita)}` : "";
  const med = st.median_end;
  const lo = s0.q10[h - 1], hi = s0.q90[h - 1];
  const lo95 = s0.q05[h - 1], hi95 = s0.q95[h - 1];
  const varPct = st.expected_change_end_pct;
  const p = Number(st.p_rise_end);
  const direzione = !Number.isFinite(varPct) ? "in linea con oggi" : varPct > 0.3 ? "in rialzo" : varPct < -0.3 ? "in calo" : "stabile";
  // L'ampiezza in percentuale ha senso solo se la fascia non attraversa lo zero: su valori
  // piccoli o a cavallo dello zero diventa un numero enorme e inutile (es. 223%).
  const attraversaZero = lo < 0 && hi > 0;
  const ampiezza = !attraversaZero && Math.abs(med) > 0 ? (Math.abs(hi - lo) / Math.abs(med)) * 100 : null;

  // semaforo: quanto è utilizzabile questa previsione
  let sem = { classe: "basso", testo: "da prendere con le molle" };
  const haVerifica = !!(errBasso && Number.isFinite(Number(errBasso.skill_mae_pct)));
  if (haVerifica) {
    const skill = Number(errBasso.skill_mae_pct);
    const cop = Number(errBasso.copertura80_pct);
    if (skill > 5 && cop >= 60 && cop <= 92) sem = { classe: "ok", testo: "affidabile su questa serie" };
    else if (skill > -5) sem = { classe: "medio", testo: "poco più di «domani come oggi»: usalo come indicazione" };
    else sem = { classe: "basso", testo: "meno affidabile di «domani come oggi»: non usarlo come previsione" };
  } else if (Number.isFinite(p)) {
    sem = { classe: "medio", testo: "affidabilità non ancora verificata" };
  }

  const frase1 =
    `Secondo il modello, fra <b>${h} ${escHtml(u)}</b> ${nome} sarà ${direzione}: ` +
    `<b>stima centrale ${prevNum(med)}${unita}</b>` +
    (Number.isFinite(varPct) ? ` (${prevPct(varPct)} rispetto a oggi)` : "") + ".";
  const frase2 =
    `La <b>fascia probabile all'80%</b> va da <b>${prevNum(lo)}</b> a <b>${prevNum(hi)}</b>` +
    (Number.isFinite(ampiezza) ? `, larga circa il ${prevNum(ampiezza, 0)}% del valore` : "") +
    `; quella al 95% da ${prevNum(lo95)} a ${prevNum(hi95)}. ` +
    (attraversaZero
      ? "La fascia attraversa lo zero: il modello non esclude affatto che il valore cambi segno, quindi la direzione qui conta poco."
      : Number.isFinite(ampiezza) && ampiezza > 25
        ? "È una fascia ampia: il futuro di questa serie è aperto, non una direzione."
        : "La fascia è contenuta per questa serie.");
  const frase3 =
    Number.isFinite(p)
      ? `Probabilità che a fine periodo sia più alto di oggi: <b>${p.toFixed(2).replace(".", ",")}</b> — ${p >= 0.6 ? "il modello propende per un rialzo" : p <= 0.4 ? "il modello propende per un calo" : "nessuna direzione netta"}.`
      : "";

  return `<div class="prev-card-h">In parole semplici <span class="prev-legenda">la stessa previsione, senza gergo</span></div>
    <div class="sem ${sem.classe}"><span class="pallino"></span>${escHtml(sem.testo)}</div>
    ${(out.storico || []).length < 40 ? `<div class="prev-avviso attenzione">Con <b>${(out.storico || []).length} punti</b> a questa granularità la stima è <b>debole</b>: il modello ha poco passato da cui imparare. Allarga la serie o scegli una granularità più fine.</div>` : ""}
    ${haVerifica ? "" : `<div class="frase"><button type="button" class="ghost mini" data-affidabilita title="Rifà la previsione sul passato e la confronta con «domani come oggi», la media mobile e la deriva: dice se di questa previsione ci si può fidare">calcola l'affidabilità</button> <span class="prev-legenda">verifica storica: se il modello sbaglia più di «domani come oggi», il valore centrale non va usato</span></div>`}
    <div class="frase">${frase1}</div>
    <div class="frase">${frase2}</div>
    ${frase3 ? `<div class="frase">${frase3}</div>` : ""}
    <div class="prev-tecnico">Ricorda: è una stima di un modello che non conosce notizie, decisioni di politica economica o eventi annunciati. Non è un consiglio finanziario.</div>`;
}

function prevNumeri(out) {
  const s = out.series[0];
  const st = s.stats || {};
  const h = s.median.length;
  const u = prevUnitaSerie();            // «giorni», «ore» o «passi»
  const ultimaData = (out.date && out.date[0] && out.date[0].length) ? out.date[0][out.date[0].length - 1] : null;
  const varPct = st.expected_change_end_pct;
  const direzione = Number.isFinite(Number(varPct)) ? (varPct > 0 ? "alto" : varPct < 0 ? "basso" : "") : "";
  const freccia = varPct > 0 ? " ↑" : varPct < 0 ? " ↓" : "";
  const p = Number(st.p_rise_end);
  const lettura = !Number.isFinite(p) ? "" : p >= 0.6 ? "il modello propende per un rialzo" : p <= 0.4 ? "il modello propende per un calo" : "nessuna direzione netta";
  return `
    <div class="prev-num"><span class="k">ultimo dato${ultimaData ? ` · ${escHtml(prevQuando(ultimaData))}` : ""}</span><span class="v">${prevNum(s.last_observed)} <small>${escHtml((out.meta && out.meta[0] && out.meta[0].unita) || "")}</small></span></div>
    <div class="prev-num ${direzione}"><span class="k">stima centrale fra ${h} ${escHtml(u)}</span><span class="v">${prevNum(st.median_end)}</span></div>
    <div class="prev-num ${direzione}"><span class="k">variazione attesa</span><span class="v">${prevPct(varPct)}${freccia}</span></div>
    <div class="prev-num"><span class="k">fascia probabile 80%</span><span class="v">${prevNum(s.q10[h - 1])} – ${prevNum(s.q90[h - 1])}</span><small class="nota-riga">dove il modello mette l'80% delle sue aspettative</small></div>
    <div class="prev-num"><span class="k">fascia 95%</span><span class="v">${prevNum(s.q05[h - 1])} – ${prevNum(s.q95[h - 1])}</span><small class="nota-riga">comprende anche gli scenari poco probabili</small></div>
    <div class="prev-num"><span class="k">probabilità di salire</span><span class="v">${Number.isFinite(p) ? p.toFixed(2).replace(".", ",") : "–"} <small>${escHtml(lettura)}</small></span></div>`;
}

function prevTabella(out) {
  const s = out.series[0];
  const h = s.median.length;
  const ogni = Math.max(1, Math.ceil(h / 12));
  const righe = [];
  for (let i = ogni - 1; i < h; i += ogni) {
    righe.push(`<tr><td>${i + 1}</td><td>${prevNum(s.median[i])}</td><td>${prevNum(s.q05[i])}</td><td>${prevNum(s.q95[i])}</td></tr>`);
  }
  // l'ultimo passo va sempre mostrato, ma solo se il ciclo non c'è già arrivato
  if ((h - 1) % ogni !== ogni - 1) righe.push(`<tr><td>${h}</td><td>${prevNum(s.median[h - 1])}</td><td>${prevNum(s.q05[h - 1])}</td><td>${prevNum(s.q95[h - 1])}</td></tr>`);
  return `<div class="prev-card-h">tutti i valori previsti <span class="prev-legenda">una riga ogni ${ogni} ${escHtml(prevUnitaSerie())}; «5%» e «95%» sono i bordi dell'intervallo</span></div>
    <table><thead><tr><th>${escHtml(prevUnitaSerie())}</th><th>stima</th><th>limite 5%</th><th>limite 95%</th></tr></thead><tbody>${righe.join("")}</tbody></table>`;
}

/** Il permesso della vista è lo stesso dei tool: se è spenta, non si calcola niente. */
function prevBloccata() {
  const t = (lastState || {}).timestral || {};
  const area = $("prevStato");
  if (t.available !== false && t.enabled === false) {
    if (area) {
      area.innerHTML = t.locked
        ? "<b>Le previsioni sono disattivate su questo account.</b> La scelta è di chi gestisce il server, perché il modello occupa memoria condivisa con gli altri account. Se ti servono, chiedine l'attivazione a chi amministra la macchina."
        : "<b>Le previsioni sono spente.</b> Si riaccendono dall'interruttore <b>Timestral</b> nel menu «servizi» qui sopra.";
    }
    return true;
  }
  return false;
}

async function prevEsegui() {
  if (prevBloccata()) return;
  const sel = $("prevSerie");
  const val = sel && sel.value;
  if (!val) { alert("Nessuna serie: carica un CSV con ＋ csv, oppure usa una serie inclusa."); return; }
  const hScelto = Math.max(1, Math.min(366, Number($("prevOrizzonte").value) || 30));
  // si chiede al modello l'orizzonte PIÙ LUNGO dei tre: breve e medio si leggono dentro la
  // stessa previsione, così i tre numeri sono coerenti fra loro (una sola inferenza)
  const h = Math.max(1, Math.min(366, Math.max(hScelto, prevOrizzonti(prevUnitaSerie(), hScelto)[2].n)));
  const corpo = { prediction_length: h };
  if (val.startsWith("demo:")) corpo.demo = [val.slice(5)];
  else corpo.csv = val.slice(4);
  // ricampionamento PRIMA del modello: è quello che decide di cosa si parla («un punto per
  // settimana»), quindi viaggia con la richiesta e il server lo applica alla serie intera
  if (PREV_CTRL.granularita) {
    corpo.granularita = PREV_CTRL.granularita;
    corpo.agg = PREV_CTRL.agg || "media";
  }
  $("prevStato").textContent = "calcolo la previsione…";
  $("prevPrevedi").disabled = true;
  try {
    const r = await fetch("/api/timestral/forecast", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
    const out = await r.json();
    if (!r.ok) throw new Error(out.error || `HTTP ${r.status}`);
    // lo storico arriva CON la previsione (ultimi 300 punti): il grafico disegna passato e
    // futuro nella stessa scala, senza una seconda chiamata che potrebbe vedere altri dati
    out.storico = Array.isArray(out.storico) ? out.storico[0] || [] : [];
    prevRisultato = out;
    $("prevTitolo").textContent = out.series[0].name;
    $("prevLegenda").textContent =
      "grigio: dati passati · verde: stima · fasce 50 / 80 / 95% (più chiara = più probabile) · tratteggio viola: prolungamento del trend recente";
    // Il servizio ha calcolato il lungo (per i tre orizzonti). Grafico, numeri e tabella si
    // fermano all'orizzonte che l'utente ha scelto: prima mostrava 90 giorni anche con 30.
    const pieno = out.series[0];
    if (pieno.median.length > hScelto) {
      const taglia = (a) => a.slice(0, hScelto);
      out.full = { series: [pieno], taglia: out.taglia };   // completo, per «tre orizzonti»
      out.series = [{
        ...pieno,
        median: taglia(pieno.median), q05: taglia(pieno.q05), q10: taglia(pieno.q10),
        q25: taglia(pieno.q25), q75: taglia(pieno.q75), q90: taglia(pieno.q90), q95: taglia(pieno.q95),
        stats: prevStatsLocali(pieno, hScelto),
      }];
    } else {
      out.full = out;
    }
    const meta = (out.meta && out.meta[0]) || {};
    const u2 = prevUnitaSerie();

    $("prevCorpo").hidden = false;                 // prima di disegnare: la finestra si calcola qui
    $("prevFinestra").innerHTML = prevOpzioniFinestra();
    $("prevFinestra").value = String(PREV_CTRL.finestra || 0); // coerente con ciò che si disegna
    prevImpostaDominio();                          // si parte dalla finestra scelta, poi si naviga
    $("prevSvgBox").innerHTML = prevGrafico(out);
    $("prevTrend").innerHTML = prevTrendHtml(out);
    prevAggiornaScenario(out);
    prevAggiornaZoomInfo();
    prevAggiornaStriscia("modello");

    $("prevVerdetto").innerHTML = prevVerdettoHtml(out);
    $("prevNumeri").innerHTML = prevNumeri(out);
    $("prevOrizzonti").innerHTML = prevOrizzontiHtml(out);
    $("prevOrizzonti").hidden = false;
    $("prevTabella").innerHTML = prevTabella(out);
    // l'analisi dei dati si calcola in parallelo e non blocca il grafico
    void prevCaricaInsight(corpo);
    $("prevNotaGrafico").innerHTML =
      "La linea verde è la stima più probabile (un punto per ogni passo previsto), la fascia dice quanto il modello è incerto. " +
      "Il tratteggio viola è dove arriverebbe il valore se il movimento degli ultimi passi continuasse con la stessa pendenza: " +
      "quando diverge dalla linea verde, il modello <b>non</b> sta scommettendo sulla continuazione del trend — e la verifica storica dice se ha ragione a non farlo." +
      prevGestiNota() +
      `<span class="prev-tecnico">Modello Timestral di Mistral, eseguito in locale — pesi con licenza Modified MIT. Non conosce notizie né eventi annunciati.</span>`;
    $("prevCorpo").hidden = false;
    $("prevStato").innerHTML =
      `<b>${escHtml(out.series[0].name)}</b> — stima per i prossimi ${out.series[0].median.length} ${escHtml(u2)}` +
      (meta.granularita
        ? ` · serie raggruppata a <b>${escHtml(meta.granularita.etichetta)}</b> (${escHtml(meta.granularita.agg === "somma" ? "somma" : meta.granularita.agg === "ultimo" ? "ultimo valore" : "media")} del periodo): ${meta.granularita.a} punti da ${meta.granularita.da}`
        : "") +
      (meta.fonte ? ` · dati: ${escHtml(String(meta.fonte).slice(0, 90))}${meta.sintetica ? " (serie di esempio)" : ""}` : "") +
      (meta.scartate ? ` · ${meta.scartate} righe del file non lette` : "") +
      `<span class="prev-tecnico">calcolato in ${String(out.latency_s).replace(".", ",")} s · modello Timestral ${out.taglia}</span>`;
    prevSalvaScelta();
    // niente scroll: il grafico appare subito sotto la barra dove sta il pulsante premuto
  } catch (e) {
    $("prevStato").textContent = `Previsione non riuscita: ${String(e.message || e)}`;
  } finally {
    $("prevPrevedi").disabled = false;
  }
}

/** Verifica storica: l'unico numero che dice se fidarsi. */
async function prevVerifica() {
  if (prevBloccata()) return;
  const sel = $("prevSerie");
  const val = sel && sel.value;
  if (!val) return;
  const card = $("prevBacktestCard");
  card.hidden = false;
  card.innerHTML = `<div class="prev-card-h">affidabilità — verifica storica in corso…</div><div class="prev-nota">il modello rifà la previsione sul passato e si confronta con «domani come oggi». Su una serie lunga ci vuole qualche secondo.</div>`;
  const hScelto = Math.max(1, Math.min(366, Number($("prevOrizzonte").value) || 30));
  const tre = prevOrizzonti(prevUnitaSerie(), hScelto);
  const fonte = val.startsWith("demo:") ? { demo: [val.slice(5)] } : { csv: val.slice(4) };
  if (PREV_CTRL.granularita) {
    fonte.granularita = PREV_CTRL.granularita;
    fonte.agg = PREV_CTRL.agg || "media";
  }
  try {
    // tre prove, una per orizzonte: l'affidabilità a 7 giorni non dice niente su quella a 90
    const risposte = await Promise.all(
      tre.map((o) =>
        fetch("/api/timestral/backtest", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...fonte, prediction_length: o.n, folds: 5 }),
        })
          .then((x) => x.json().then((j) => (x.ok ? { ...j, k: o.k, n: o.n } : { k: o.k, errore: j.error })))
          .catch((e) => ({ k: o.k, errore: String(e.message || e) })),
      ),
    );
    const validi = risposte.filter((x) => !x.errore);
    if (!validi.length) throw new Error(risposte[0]?.errore || "verifica non riuscita");
    prevErroriOrizzonte = Object.fromEntries(validi.map((x) => [x.k, x]));
    if (prevRisultato) {
      $("prevOrizzonti").innerHTML = prevOrizzontiHtml(prevRisultato);
      $("prevOrizzonti").hidden = false;
      // il semaforo del verdetto usa i numeri dell'affidabilità appena calcolati
      $("prevVerdetto").innerHTML = prevVerdettoHtml(prevRisultato, prevErroriOrizzonte && prevErroriOrizzonte.lungo);
    }
    const b = validi.find((x) => x.k === "lungo") || validi[validi.length - 1];
    const skill = Number(b.skill_mae_pct);
    const giudizio =
      !Number.isFinite(skill) ? "" :
      skill > 5
        ? ["", `La stima sbaglia il ${skill.toFixed(1).replace(".", ",")}% in meno di «domani come oggi»: su questa serie aggiunge informazione.`]
        : skill > -5
          ? ["attenzione", `La stima fa più o meno come «domani come oggi» (${prevPct(skill)}): il valore centrale non dice molto di più. Quello che aggiunge è l'intervallo di incertezza.`]
          : ["grave", `La stima fa peggio di «domani come oggi» (${prevPct(skill)}): su questa serie non usare il valore centrale come previsione, ma solo l'ampiezza dell'incertezza.`];
    const cop = Number(b.copertura80_pct);
    const calib =
      !Number.isFinite(cop) ? ["", ""] :
      cop < 70
        ? ["attenzione", `L'intervallo 80% ha contenuto il valore vero solo il ${String(cop).replace(".", ",")}% delle volte, invece dell'80% dichiarato: è troppo stretto. Non usarlo come soglia di sicurezza senza allargarlo.`]
        : cop > 92
          ? ["attenzione", `L'intervallo 80% ha contenuto il valore vero il ${String(cop).replace(".", ",")}% delle volte: è più largo del necessario, quindi dice meno di quanto potrebbe.`]
          : ["", `L'intervallo 80% ha contenuto il valore vero il ${String(cop).replace(".", ",")}% delle volte: promesso e mantenuto, ci si può ragionare.`];
    card.innerHTML = `
      <div class="prev-card-h">Affidabilità — confronto con i metodi semplici <span class="prev-legenda">${b.folds} prove sul passato, ${b.passi_per_fold} ${escHtml(prevUnitaSerie())} ciascuna · errore medio (MAE), più basso è meglio</span></div>
      <table class="prev-conf">
        <thead><tr><th>metodo</th><th>errore medio</th><th>RMSE</th><th>rispetto al migliore</th></tr></thead>
        <tbody>
          ${[["Timestral (questo modello)", b.mae_modello, b.rmse_modello], ["«domani come oggi» (naive)", b.mae_naive, b.rmse_naive], ["media mobile 7", b.mae_media_mobile, null], ["deriva (ultimo + pendenza)", b.mae_deriva, null]]
            .map(([nome, mae, rmse]) => {
              const migliore = mae === Math.min(b.mae_modello, b.mae_naive, b.mae_media_mobile, b.mae_deriva);
              const peggio = Math.max(b.mae_modello, b.mae_naive, b.mae_media_mobile, b.mae_deriva);
              return `<tr${migliore ? ' class="vincente"' : ""}><td>${escHtml(nome)}${migliore ? ' <span class="prev-badge ok">migliore</span>' : ""}</td><td>${prevNum(mae)}</td><td>${rmse == null ? "—" : prevNum(rmse)}</td><td>${prevPct(100 * (mae / peggio - 1))}</td></tr>`;
            }).join("")}
        </tbody>
      </table>
      <div class="prev-bt-fila">
        <div class="prev-num"><span class="k">MASE (1 = come il naive)</span><span class="v">${prevNum(b.mase, 2)}</span></div>
        <div class="prev-num"><span class="k">dentro l'intervallo 80%</span><span class="v">${prevNum(b.copertura80_pct, 1)}% <small>dichiarato 80%</small></span></div>
        <div class="prev-num"><span class="k">dentro l'intervallo 95%</span><span class="v">${prevNum(b.copertura95_pct, 1)}% <small>dichiarato 95%</small></span></div>
      </div>
      ${giudizio[0] || calib[0] ? "" : ""}
      <div class="prev-avviso ${giudizio[0]}">${escHtml(giudizio[1])}</div>
      ${calib[1] ? `<div class="prev-avviso ${calib[0]}">${escHtml(calib[1])}</div>` : ""}
      <div class="prev-tecnico">Metodo: ${b.folds} prove sul passato (${b.passi_per_fold} ${escHtml(prevUnitaSerie())} per prova, ${b.contesto} dati di contesto). L'errore è la distanza media fra stima e valore reale; la copertura è quanto spesso il valore vero è caduto nell'intervallo dichiarato.</div>`;
    // la card sta in fondo alla griglia: senza portarla in vista, premere «affidabilità» sembra
    // non fare niente (era uno dei motivi per cui il tasto risultava «sparito»)
    card.scrollIntoView({ block: "nearest", behavior: "smooth" });
  } catch (e) {
    card.hidden = false;
    card.innerHTML = `<div class="prev-card-h">Affidabilità — verifica storica</div><div class="prev-avviso grave">${escHtml(String(e.message || e))}</div>`;
    card.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
}

/**
 * CSV con storico e previsione AFFIANCATI: chi lo apre in un foglio di calcolo trova il
 * passato nella prima parte e la previsione nella seconda, con la colonna «tipo» a distinguerli.
 * Le date ci sono dove la fonte le ha; per il futuro non se ne inventano (colonna vuota + passo).
 */
function prevScaricaCsv() {
  if (!prevRisultato) return;
  const out = prevRisultato;
  const s = out.series[0];
  const storico = out.storico || [];
  const date = (out.date && out.date[0]) || null;
  const righe = ["tipo,data,passo,valore,mediana,q05,q10,q25,q75,q90,q95"];
  storico.forEach((v, i) => {
    righe.push(["osservato", date && date[i] ? String(date[i]).slice(0, 10) : "", "", v, "", "", "", "", "", "", ""].join(","));
  });
  for (let i = 0; i < s.median.length; i += 1) {
    righe.push(["previsione", "", i + 1, "", s.median[i], s.q05[i], s.q10[i], s.q25[i], s.q75[i], s.q90[i], s.q95[i]].join(","));
  }
  const nome = (out.meta && out.meta[0] && out.meta[0].nome) || s.name || "serie";
  const blob = new Blob([righe.join("\n") + "\n"], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `previsione-${String(nome).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** PNG del grafico come lo si sta guardando (zoom compreso): serve per una chat o un report. */
function prevScaricaPng() {
  const svg = $("prevSvgBox").querySelector("svg");
  if (!svg) return;
  const clone = svg.cloneNode(true);
  const cur = clone.querySelector(".nav-cursor");
  if (cur) cur.remove(); // il mirino non fa parte dell'immagine
  const dati = new XMLSerializer().serializeToString(clone);
  const img = new Image();
  imagenPng(img, dati);
}
function imagenPng(img, dati) {
  img.onload = () => {
    const scala = 2;
    const canvas = document.createElement("canvas");
    canvas.width = img.width * scala || 1800;
    canvas.height = img.height * scala || 760;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = PREV_C.sfondo;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((b) => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(b);
      a.download = `grafico-previsione-${new Date().toISOString().slice(0, 10)}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }, "image/png");
  };
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(dati);
}

/** JSON completo: dati, previsione, tre orizzonti, analisi. Per rielaborare senza rifare i conti. */
function prevScaricaJson() {
  if (!prevRisultato) return;
  const out = prevRisultato;
  const s = out.series[0];
  const dentro = (o) => Object.fromEntries(Object.entries(o || {}));
  const pacchetto = {
    generato_il: new Date().toISOString(),
    serie: (out.meta && out.meta[0] && out.meta[0].nome) || s.name,
    provenienza: dentro(out.meta && out.meta[0]),
    modello: { nome: "Timestral", taglia: out.taglia, esecuzione: "locale, CPU", licenza_pesi: "Modified MIT" },
    orizzonte: { passi: s.median.length, unita: prevUnitaSerie() },
    previsione: {
      mediana: s.median, q05: s.q05, q10: s.q10, q25: s.q25, q75: s.q75, q90: s.q90, q95: s.q95,
      quantili: out.quantile_levels, statistiche: s.stats,
    },
    storico: { valori: out.storico || [], date: (out.date && out.date[0]) || null },
    orizzonti: prevOrizzonti(prevUnitaSerie(), s.median.length).map((o) => {
      const i = Math.min(o.n, s.median.length) - 1;
      return { nome: o.k, passi: o.n, mediana: s.median[i], q10: s.q10[i], q90: s.q90[i], errore_storico: prevErroriOrizzonte ? prevErroriOrizzonte[o.k] || null : null };
    }),
    analisi: prevAnalisi || null,
    nota: "Stima probabilistica di un modello pre-addestrato (zero-shot): non è un fatto e non conosce notizie o eventi annunciati. Le probabilità derivano dai quantili e non sono calibrate.",
  };
  const blob = new Blob([JSON.stringify(pacchetto, null, 2)], { type: "application/json;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `previsione-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ---------- report PDF: tutte le sezioni in un documento impaginato ----------
   Il PDF lo produce il browser (finestra di stampa → «Salva come PDF»): è VETTORIALE, il testo
   resta selezionabile, e non dipende da una libreria da portare nel repository né da un browser
   headless sul server. Quello che fa questo codice è costruire il DOCUMENTO: intestazione con
   cosa si sta guardando e da dove vengono i dati, le sezioni nell'ordine in cui si leggono, i
   due grafici ridisegnati nella palette chiara, glossario aperto, nota metodologica in fondo.
   Se l'utente annulla la stampa non resta niente in giro (afterprint ripulisce). */

/** Un SVG della vista copiato per il report: cursore via, id unici (nel documento ce ne sono due). */
function prevSvgPerReport(markup, suffisso) {
  if (!markup) return "";
  const t = document.createElement("template");
  t.innerHTML = String(markup);
  const svg = t.content.querySelector("svg");
  if (!svg) return "";
  svg.querySelectorAll(".nav-cursor").forEach((n) => n.remove());
  return svg.outerHTML.replace(/prevClip(Sc)?/g, (_m, sc) => `prevClip${sc || ""}_${suffisso}`);
}

/** Il documento del report, in HTML autonomo (foglio di stampa in dashboard.html). */
function prevReportHtml() {
  const out = prevRisultato;
  if (!out) return "";
  const s0 = out.series[0];
  const meta = (out.meta && out.meta[0]) || {};
  const u = prevUnitaSerie();
  const h = s0.median.length;
  const gran = meta.granularita || null;
  const dati = out.date && out.date[0] ? out.date[0] : null;
  const primo = dati && dati[0] ? prevQuando(dati[0]) : null;
  const ultimo = dati && dati[dati.length - 1] ? prevQuando(dati[dati.length - 1]) : null;
  const nome = String(meta.nome || s0.name || "serie").replace(/\.(csv|txt)$/i, "");
  const quando = new Date().toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" });
  const come = (a) => (a === "somma" ? "somma" : a === "ultimo" ? "ultimo valore" : "media");

  // i grafici si costruiscono IN MEMORIA con la palette chiara: la vista a schermo non lampeggia
  const prima = PREV_C;
  let svg1 = "", svg2 = "";
  prevPalette("chiaro");
  try {
    svg1 = prevGrafico(out);
    if (prevScCache) svg2 = prevScenarioSvg(out, prevScCache);
  } finally {
    PREV_C = prima;
  }

  const pezzo = (id) => { const el = $(id); return el && !el.hidden ? el.innerHTML : ""; };
  const sez = (titolo, corpo, lunga = false) =>
    (corpo ? `<section class="prev-report-sezione${lunga ? " lunga" : ""}"><h2>${titolo}</h2>${corpo}</section>` : "");
  const legenda = $("prevLegenda") && $("prevLegenda").textContent ? $("prevLegenda").textContent : "";
  const scenarioVuoto = $("prevScenarioBox") && $("prevScenarioBox").classList.contains("vuoto");
  const scenarioNota = $("prevScenarioNota") ? $("prevScenarioNota").innerHTML : "";
  const glossario = (() => {
    const el = $("prevGlossario");
    if (!el) return "";
    const copia = el.cloneNode(true);
    copia.querySelector("summary")?.remove();
    return copia.innerHTML;
  })();
  const verificata = $("prevBacktestCard") && !$("prevBacktestCard").hidden;

  /* Le sezioni si costruiscono come elenco: serve sia a stamparle nell'ordine giusto sia a
     ricavarne l'indice in testa (una pagina di sintesi senza indice sembra un foglio qualunque). */
  const sezioni = [
    { titolo: "In parole semplici", corpo: pezzo("prevVerdetto") },
    { titolo: "I numeri", corpo: pezzo("prevNumeri") ? `<div class="prev-numeri">${pezzo("prevNumeri")}</div>` : "" },
    {
      titolo: "Previsione del modello",
      corpo: `<div class="prev-svgbox">${prevSvgPerReport(svg1, "a")}</div>` + (legenda ? `<p class="prev-report-dati">${escHtml(legenda)}</p>` : ""),
    },
    {
      titolo: "Andamento realistico (scenario ricampionato dai dati)",
      corpo: svg2 && !scenarioVuoto
        ? `<div class="prev-svgbox">${prevSvgPerReport(svg2, "b")}</div>${scenarioNota ? `<p class="prev-report-dati">${scenarioNota}</p>` : ""}`
        : `<p class="prev-report-nota">${scenarioNota || "Scenario non calcolabile con questa serie."}</p>`,
    },
    { titolo: "Tre orizzonti", corpo: pezzo("prevOrizzonti") },
    {
      titolo: "Affidabilità (verifica storica)",
      corpo: verificata ? pezzo("prevBacktestCard")
        : `<p class="prev-report-nota">Non ancora verificata su questa serie: nella vista «Previsioni» il pulsante
         <b>affidabilità</b> rifà la previsione sul passato e la confronta con i metodi semplici. Senza quel numero,
         la mediana qui sopra va letta come indicazione, non come previsione verificata.</p>`,
    },
    { titolo: "Cosa dicono i dati", corpo: pezzo("prevInsight") },
    { titolo: "Tutti i valori previsti", corpo: pezzo("prevTabella"), lunga: true },
    { titolo: "Come leggere questi numeri", corpo: glossario },
  ].filter((x) => x.corpo);
  const indice = sezioni.length > 3
    ? `<nav class="prev-report-indice"><b>In questo report</b><ol>${sezioni.map((x) => `<li>${escHtml(x.titolo)}</li>`).join("")}</ol></nav>`
    : "";

  return `<article>
      <header class="prev-report-sezione">
        <h1>Previsione — ${escHtml(nome)}</h1>
        <p class="prev-report-sub">Orizzonte <b>${h} ${escHtml(u)}</b>` +
          (gran ? ` · serie raggruppata a <b>${escHtml(gran.etichetta)}</b> (${escHtml(come(gran.agg))} del periodo: ${gran.a} punti da ${gran.da})` : "") +
          ` · modello Timestral ${escHtml(String(out.taglia || "28M"))}, locale, zero-shot</p>
        <p class="prev-report-dati">` +
          (meta.fonte ? `Dati: ${escHtml(String(meta.fonte))}` : "Dati: fonte non dichiarata") +
          (meta.unita ? ` · unità ${escHtml(String(meta.unita))}` : "") +
          (primo && ultimo ? ` · ${escHtml(primo)} → ${escHtml(ultimo)}` : "") +
          (meta.sintetica ? " · serie di esempio (sintetica)" : "") +
          ` · generato il ${escHtml(quando)}</p>
        <p class="prev-report-avviso">È una <b>stima probabilistica</b> di un modello pre-addestrato: mediana e
        quantili, non un fatto. Il modello non conosce notizie né eventi annunciati; le probabilità vengono
        dai quantili e non sono calibrate. Non è un consiglio finanziario.</p>
      </header>
      ${indice}
      ${sezioni.map((x) => sez(x.titolo, x.corpo, x.lunga)).join("\n      ")}
      <p class="prev-report-pie">Generato da Universalis Harness, vista «Previsioni», il ${escHtml(quando)}. I grafici
      sono vettoriali (si ingrandiscono senza perdere nitidezza). Modello Timestral di Mistral, pesi con licenza
      Modified MIT, eseguito in locale su CPU. Questa è una stima probabilistica: non è un fatto e non è un consiglio
      di investimento.</p>
    </article>`;
}

/**
 * Esporta il report completo. Il PDF è prodotto dal browser: si apre la stampa e la destinazione
 * da scegliere è «Salva come PDF». Perché così: un PDF stampato dal browser è vettoriale, con il
 * testo selezionabile e i grafici nitidi, e non richiede né una libreria PDF né un Chrome
 * headless sul server (provato: in questa VPS `--print-to-pdf` non termina, quindi quella via
 * sarebbe stata una funzione rotta a metà).
 */
function prevEsportaPdf() {
  if (!prevRisultato) {
    $("prevStato").innerHTML = `Per esportare il report serve prima una previsione: scegli una serie e premi <b>calcola</b>.`;
    return;
  }
  const html = prevReportHtml();
  if (!html) return;
  let box = $("prevReport");
  if (!box) {
    box = document.createElement("div");
    box.id = "prevReport";
    document.body.appendChild(box);
  }
  box.innerHTML = html;
  // il nome proposto per il file PDF è il titolo del documento, quindi va detto bene
  const slug = String((prevRisultato.meta && prevRisultato.meta[0] && prevRisultato.meta[0].nome) || prevRisultato.series[0].name || "serie")
    .replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase().slice(0, 40) || "serie";
  const titoloPrima = document.title;
  document.title = `previsione-${slug}-${prevRisultato.series[0].median.length}${prevUnitaSerie()}-${new Date().toISOString().slice(0, 10)}`;
  let timer = null;
  const pulisci = () => {
    window.removeEventListener("afterprint", pulisci);
    if (timer) clearTimeout(timer);
    box.innerHTML = "";
    document.title = titoloPrima;
  };
  window.addEventListener("afterprint", pulisci);
  // rete di sicurezza: se la stampa non emette afterprint (stampante virtuale, browser strani),
  // il report non resta appeso nel DOM per sempre
  timer = setTimeout(pulisci, 600000);
  $("prevStato").querySelectorAll(".prev-ricalcola").forEach((n) => n.remove());
  $("prevStato").insertAdjacentHTML(
    "beforeend",
    `<span class="prev-ricalcola">report pronto: si apre la finestra di stampa — come destinazione scegli <b>«Salva come PDF»</b> (A4, colori chiari per la carta).</span>`,
  );
  void box.offsetHeight;   // il layout va calcolato prima che il browser fotografì la pagina
  window.print();
}

function prevScaricaSvg() {
  const svg = $("prevSvgBox").querySelector("svg");
  if (!svg) return;
  const doc = `<?xml version="1.0" encoding="UTF-8"?>\n${svg.outerHTML}`;
  const blob = new Blob([doc], { type: "image/svg+xml;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "previsione.svg";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** Caricamento di un CSV: validato dal server (righe scartate comprese) prima di salvarlo. */
async function prevCaricaFile(file) {
  if (!file) return;
  if (prevBloccata()) return;
  $("prevStato").textContent = `carico ${file.name}…`;
  try {
    const testo = await file.text();
    const r = await fetch(`/api/timestral/dati?nome=${encodeURIComponent(file.name)}`, {
      method: "POST",
      headers: { "Content-Type": "text/csv" },
      body: testo,
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    await caricaPrevisioni();
    const sel = $("prevSerie");
    const opt = [...sel.options].find((o) => o.value === `csv:${j.nome}`);
    if (opt) { sel.value = opt.value; await prevEsegui(); }
    $("prevStato").innerHTML = `<b>${escHtml(j.nome)}</b> caricato: ${j.punti} punti (separatore ${escHtml(j.separatore)}${j.scartate ? `, ${j.scartate} righe scartate` : ""}).`;
  } catch (e) {
    $("prevStato").textContent = `Caricamento non riuscito: ${String(e.message || e)}`;
  }
}

$("tabChat").onclick = () => showTab("chat");
$("tabFiles").onclick = () => showTab("files");
function showTab(name) {
  document.body.dataset.tab = name;
  // un pannello aperto non deve restare appeso sopra una vista diversa
  if (typeof applicaPannello === "function") {
    applicaPannello($("featPanel"), $("featBtn"), false);
    applicaPannello($("servPanel"), $("servBtn"), false);
  }
  $("filesView").hidden = name !== "files";
  $("goalsView").hidden = name !== "goals";
  $("cronView").hidden = name !== "cron";
  $("skillsView").hidden = name !== "skills";
  $("progettoView").hidden = name !== "progetto";
  $("agendaView").hidden = name !== "agenda";
  $("liveView").hidden = name !== "live";
  $("memoriaView").hidden = name !== "memoria";
  $("previsioniView").hidden = name !== "previsioni";
  $("immaginiView").hidden = name !== "immagini";
  $("chiaviView").hidden = name !== "chiavi";
  // la live view consuma banda: il flusso si ferma quando si lascia la vista
  if (name !== "live" && liveWatching) stopWatch();
  // e il browser torna al viewport che aveva prima (è anche quello dell'agente)
  if (name !== "live" && typeof liveRipristinaViewport === "function") liveRipristinaViewport();
  // il riquadro a schermo intero è un overlay: uscendo dalla vista deve sparire
  if (name !== "live") setSchermoIntero(false);
  if (name === "live") { openLive(); liveLogSuMisura(); }
  $("tabChat").classList.toggle("active", name === "chat");
  $("tabFiles").classList.toggle("active", name === "files");
  $("tabMemoria").classList.toggle("active", name === "memoria");
  // goal, cron e skill non sono schede: si aprono dal menu "features"
  const fg = $("featGoals"), fc = $("featCron"), fs = $("featSkills");
  if (fg) fg.classList.toggle("on", name === "goals");
  if (fc) fc.classList.toggle("on", name === "cron");
  if (fs) fs.classList.toggle("on", name === "skills");
  const fp = $("featProgetto"), fa = $("featAgenda"), fl = $("featLive");
  const fprev = $("featPrevisioni");
  const fimg = $("featImmagini"), fchiavi = $("featChiavi");
  if (fimg) fimg.classList.toggle("on", name === "immagini");
  if (fchiavi) fchiavi.classList.toggle("on", name === "chiavi");
  if (fprev) fprev.classList.toggle("on", name === "previsioni");
  if (name === "previsioni") { if (!prevCaricata) caricaPrevisioni(); else prevBloccata(); }
  // la vista immagini si rilegge a ogni apertura (il registro e la galleria cambiano da fuori,
  // per esempio quando è l'agente a generare)
  if (name === "immagini") void caricaImmagini();
  if (name === "chiavi") void caricaChiavi();
  if (fp) fp.classList.toggle("on", name === "progetto");
  if (fa) fa.classList.toggle("on", name === "agenda");
  if (fl) fl.classList.toggle("on", name === "live");
  if (name === "memoria") {
    // La vista si carica quando la si apre (non all'avvio: la dashboard deve partire leggera),
    // e si RILEGGE a ogni apertura: la memoria cambia da sé a fine turno, alla chiusura di una
    // chat e col giro periodico, quindi quello che si vedeva dieci minuti fa può essere vecchio.
    // Il disegno è deterministico: ricaricare non fa «saltare» il grafo sotto gli occhi.
    memoriaLoaded = true;
    caricaMemoria();
    // La PROIEZIONE è la lettura predefinita della memoria (la somiglianza si vede a colpo
    // d'occhio); il grafo delle relazioni resta a un clic. La prima volta si imposta il
    // layout giusto, poi basta ridisegnare: il canvas nascosto nel frattempo ha perso la
    // sua misura.
    if (!memoriaProInizializzata) {
      memoriaProInizializzata = true;
      impostaVistaMemoria(memoriaProModo);
    } else if (memoriaProModo === "proiezione") {
      if (!memoriaProVista) avviaProiezione();
      else window.requestAnimationFrame(() => memoriaProVista?.render());
    }
  }
  if (name === "progetto") { if (!progettoLoaded) { progettoLoaded = true; loadProgetto(); } else loadProgetto(); }
  if (name === "agenda") { if (!agendaLoaded) { agendaLoaded = true; loadAgenda(); } else loadAgenda(); }
  if (name === "files" && !filesLoaded) { filesLoaded = true; loadDir(""); }
  if (name === "goals") { if (!goalsLoaded) { goalsLoaded = true; loadGoals(); } else { renderGoals(); } }
  if (name === "cron") {
    if (!cronsLoaded) { cronsLoaded = true; loadCrons(); } else renderCrons();
    if (!goalsLoaded) { goalsLoaded = true; loadGoals(); }
  }
  if (name === "skills") { if (!skillsLoaded) { skillsLoaded = true; loadSkills(); } else { renderSkills(); } }
  if (name === "chat") autoscroll(false);
}
$("goalsBack").onclick = () => showTab("chat");
$("cronBack").onclick = () => showTab("chat");
$("skillsBack").onclick = () => showTab("chat");

// ---------- memoria a lungo termine: l'atlante del grafo ----------
// La vista NON parla con il modello: legge lo stesso grafo che usano i tool (media/memoria/)
// e lo disegna. Serve a te — per vedere cosa la memoria sa e dove è cieca — non all'agente.
let memoriaAtlante = null;
// Il modulo del disegno, tenuto da parte: contiene anche i due grafici che non sono il grafo
// (la riga del tempo e la matrice). Importarlo una volta sola evita due copie dello stesso codice.
let memoriaModulo = null;
let memoriaDati = null;
let memoriaLoaded = false;
let memoriaNodoScelto = null;

/**
 * L'istante in cui il grafo è stato costruito, nel fuso di chi guarda.
 * `generato` è ISO in UTC (`...T10:57:22.129Z`): tagliarlo a 16 caratteri mostrava «10:57» a
 * chi ha l'orologio alle 11:57, e la memoria sembrava ferma un'ora indietro. La data non si
 * inventa: se il valore non è una data valida si mostra com'è.
 */
function memQuando(iso) {
  const d = new Date(iso);
  if (!iso || isNaN(d)) return String(iso || "").slice(0, 16).replace("T", " ");
  return d.toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" });
}

async function caricaMemoria() {
  try {
    const r = await fetch("/api/memoria");
    if (!r.ok) throw new Error("HTTP " + r.status);
    memoriaDati = await r.json();
  } catch (e) {
    $("memNumeri").innerHTML = '<span class="mem-cieca">memoria non leggibile: ' + escHtml(String(e.message || e)) + "</span>";
    return;
  }
  renderMemoriaStato();
  await disegnaAtlante();
}

/** Il chip dei vettori nella barra della proiezione: quanti frammenti hanno il loro vettore. */
function coperturaProHtml(c) {
  if (!c) return "";
  if (c.mancanti > 0) {
    return '<span class="mem-cieca" title="Un frammento senza vettore non entra nella nuvola né nel decoder: aggiorna i vettori (pulsante 🧬)">'
      + c.vettori + "/" + c.frammenti + " con vettore · " + c.mancanti + " senza</span>";
  }
  const eta = c.giorni === 0 ? "aggiornati oggi" : c.giorni === null ? "" : "aggiornati " + c.giorni + " g fa";
  return '<span title="Ogni frammento dell\'indice ha il suo vettore">vettori ' + c.vettori + "/" + c.frammenti + (eta ? " · " + eta : "") + "</span>";
}

/** La riga dei vettori nella scheda dello stato: accusa il buco, non lo nasconde. */
function vettoriHtml(st) {
  const c = st?.embedding?.copertura;
  if (!c) return "";
  if (c.mancanti > 0) {
    return '<div class="mem-cieca" style="margin-top:4px" title="Indice e vettori si aggiornano con due comandi diversi: l\'indice da solo a fine sessione, i vettori a mano">'
      + c.mancanti + " framment" + (c.mancanti === 1 ? "o" : "i") + " su " + c.frammenti
      + " senza vettore: nuvola, decoder e ricerca semantica non " + (c.mancanti === 1 ? "lo" : "li") + " vedono</div>";
  }
  const eta = c.giorni === 0 ? "oggi" : c.giorni === null ? "" : c.giorni + " g fa";
  return '<div class="mem-vuoto" style="margin-top:4px">vettori ' + c.vettori + "/" + c.frammenti + (eta ? " · aggiornati " + eta : "") + "</div>";
}

function renderMemoriaStato() {
  const st = memoriaDati?.stato || {};
  const v = memoriaDati?.vista || {};
  const s = v.statistica || {};
  const cieca = (s.episodi_senza_decisione || 0) > 0 || (s.isolati || 0) > 0;
  const pezzi = [
    st.indice ? `<span><b>${st.indice.file}</b> file<br><b>${st.indice.frammenti}</b> frammenti</span>` : "<span>indice assente</span>",
    st.indice ? `<span><b>${st.episodi}</b> episodi<br><b>${st.indice.kb}</b> KB</span>` : "",
    v.esiste ? `<span><b>${v.nodi.length}</b> nodi<br><b>${v.archi.length}</b> relazioni</span>` : "",
    v.esiste ? `<span><b>${Object.keys(v.aree).length}</b> aree<br>${Object.keys(memoriaDati.link_rotti || []).length ? `<span class="mem-cieca">${memoriaDati.link_rotti.length} link rotti</span>` : "link ok"}</span>` : "",
  ].filter(Boolean);
  const buchi = v.esiste
    ? `<div class="mem-cieca ${cieca ? "" : "ok"}" style="margin-top:8px">${cieca
        ? `${s.episodi_senza_decisione || 0} episodi senza decisione · ${s.isolati || 0} nodi isolati`
        : "nessun buco rilevato"}</div>`
      + (st.da_aggiornare ? '<div class="mem-cieca" style="margin-top:4px">ci sono file modificati dopo l\'ultima indicizzazione: ricostruisci</div>' : "")
    : '<div class="mem-vuoto" style="margin-top:8px">Il grafo non esiste ancora: premi «ricostruisci».</div>';
  // I VETTORI: l'indice si ricostruisce da solo a fine sessione, i vettori no (si pagano).
  // Senza questo rigo un frammento senza vettore è invisibile alla nuvola, al decoder e alla
  // ricerca semantica — e niente lo diceva: la nuvola sembrava ferma «per magia».
  const cop = vettoriHtml(st);
  $("memNumeri").innerHTML = pezzi.join("") + buchi + cop;
  // «+N nuovi»: la memoria cresce di pochi nodi al giorno e il disegno si adatta allo schermo,
  // quindi senza un numero esplicito una memoria che lavora sembra ferma. Conta episodi e
  // decisioni di oggi e di ieri (gli artefatti non hanno una data: non possono essere «nuovi»).
  const nuovi = memoriaAtlante?.contaNuovi?.() ?? 0;
  $("memoriaHint").textContent = v.esiste
    ? `${v.nodi.length} nodi${nuovi ? ` · +${nuovi} nuovi` : ""} · ${v.esiti ?? ""}${memQuando(v.generato)}`
    : "memoria non ancora costruita";
}

async function disegnaAtlante() {
  const canvas = $("memCanvas");
  const v = memoriaDati?.vista;
  if (!v?.esiste) {
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    return;
  }
  if (!memoriaAtlante) {
    try {
      const mod = await import("/memoria/atlante.mjs");
      memoriaModulo = mod;
      memoriaAtlante = mod.createAtlante({
        canvas,
        dati: v,
        onSelect: (n) => apriNodoMemoria(n),
      });
      costruisciFiltriMemoria(v);
    } catch (e) {
      $("memDettaglio").innerHTML = '<span class="mem-cieca">atlante non caricabile: ' + escHtml(String(e.message || e)) + "</span>";
      return;
    }
  } else {
    memoriaAtlante.aggiorna(v);
    costruisciFiltriMemoria(v);
    riagganciaNodoMemoria();
  }
  aggiornaControlliMemoria();
  disegnaGraficiMemoria();
  const nuovi = memoriaAtlante.contaNuovi();
  $("memoriaHint").textContent = `${v.nodi.length} nodi${nuovi ? ` · +${nuovi} nuovi` : ""} · ${memQuando(v.generato)}`;
  $("memoriaHint").title = nuovi
    ? `${nuovi} nod${nuovi === 1 ? "o" : "i"} nuov${nuovi === 1 ? "o" : "i"} (episodio o decisione di oggi o di ieri): nel disegno hanno un anello chiaro`
    : "nessun episodio o decisione di oggi o di ieri: la memoria non si è mossa nelle ultime 48 ore";
}

/**
 * I controlli del disegno si adattano alla modalità: in mappa contano pan e zoom, in orbita
 * l'angolo. Tenere a schermo un pulsante che non fa nulla è peggio che non averlo — l'utente
 * crede che sia rotto.
 */
function aggiornaControlliMemoria() {
  const modo = memoriaAtlante?.vista?.modo || "mappa";
  const b = $("memoriaModo");
  if (b) {
    b.innerHTML = modo === "mappa" ? '🗺<span class="lbl-largo"> mappa</span>' : '🧊<span class="lbl-largo"> orbita</span>';
    b.title = modo === "mappa"
      ? "Stai vedendo la mappa 2D: strati in fasce, aree in colonne, pan e zoom. Clic per l'orbita 3D (tasto M)"
      : "Stai vedendo l'orbita 3D. Clic per la mappa 2D leggibile (tasto M)";
    b.setAttribute("aria-pressed", modo === "orbita" ? "true" : "false");
  }
  const gira = $("memoriaGira");
  if (gira) gira.hidden = modo !== "orbita";
}

/**
 * Il pannello laterale tiene il nodo che si stava leggendo. La memoria si muove da sé (fine
 * turno, chat chiusa, giro periodico) e la vista aperta si rilegge: quell'oggetto è allora del
 * grafo PRECEDENTE, e il suo indice non vale più perché i nodi nuovi possono entrare in mezzo.
 * Si riaggancia al nodo corrente per id — stesso nome, stessi collegamenti — e se il nodo non
 * esiste più lo dice, invece di mostrare una scheda orfana con i collegamenti di un altro.
 */
function riagganciaNodoMemoria() {
  if (!memoriaNodoScelto || !memoriaAtlante) return;
  const fresco = memoriaAtlante.nodi.find((n) => n.id === memoriaNodoScelto.id);
  if (fresco) {
    memoriaAtlante.seleziona(fresco.i);
    memoriaNodoScelto = fresco;
    return;
  }
  memoriaNodoScelto = null;
  $("memDettaglio").innerHTML = '<div class="mem-vuoto">Il nodo che stavi leggendo non è più nel grafo (la memoria è stata ricostruita).</div>';
}

/**
 * LA CRESCITA, LA MATRICE E I BUCHI: le tre letture che non sono il disegno.
 *
 * Perché accanto alla mappa e non dentro: la mappa risponde a «com'è fatta la memoria» (una
 * domanda), e queste rispondono alle altre tre che una mappa sola non può servire insieme —
 * «cosa è cambiato», «chi tocca cosa» e «dove sono i buchi». Ciascuna ha la sua forma: barre per
 * il tempo, una matrice per le adiacenze (niente linee che si incrociano), un elenco per il
 * lavoro da fare. Tutte cliccabili: una lettura che non porta a un nodo è decorazione.
 */
function disegnaGraficiMemoria() {
  if (!memoriaModulo || !memoriaDati?.vista?.esiste) return;
  const v = memoriaDati.vista;
  try {
    $("memTimeline").innerHTML = memoriaModulo.timelineSVG(v.nodi, { giorni: 30, larghezza: 264, altezza: 52 });
  } catch (e) {
    $("memTimeline").innerHTML = '<span class="mem-cieca">riga del tempo non disegnabile: ' + escHtml(String(e.message || e)) + "</span>";
  }
  try {
    const m = memoriaModulo.matriceSVG(v.nodi, v.archi, { limite: 24 });
    $("memMatrice").innerHTML = m.svg;
    const box = $("memMatrice");
    box.onclick = (ev) => {
      const r = ev.target?.getAttribute?.("data-r");
      if (r === null || r === undefined) return;
      const nodo = m.nodi[Number(r)];
      if (!nodo) return;
      const fresco = memoriaAtlante?.nodi.find((n) => n.id === nodo.id);
      if (!fresco) return;
      memoriaAtlante.seleziona(fresco.i);
      apriNodoMemoria(fresco);
      // Dalla matrice al disegno: se il nodo è fuori dall'inquadratura, lo si porta in vista.
      if (memoriaAtlante.vista.modo === "mappa") {
        const p = memoriaAtlante.m2s(fresco.posM);
        const c = $("memCanvas");
        if (p.x < 0 || p.y < 0 || p.x > c.clientWidth || p.y > c.clientHeight) memoriaAtlante.adatta();
      }
    };
  } catch (e) {
    $("memMatrice").innerHTML = '<span class="mem-cieca">matrice non disegnabile: ' + escHtml(String(e.message || e)) + "</span>";
  }
  renderMemoriaBuchi();
}

/**
 * I BUCHI DELLA MEMORIA, cliccabili.
 *
 * Il grafo mostra il lavoro fatto; i buchi (episodi senza decisione, nodi isolati, file che
 * tirano dentro mezzo progetto) sono la parte più utile da guardare, ed erano una riga rossa in
 * un angolo. Qui sono tre voci che si aprono in un elenco, e ogni nome porta al nodo nel disegno:
 * «si giudica un grafo dall'azione successiva a cui porta».
 */
function renderMemoriaBuchi() {
  const box = $("memBuchi");
  if (!box || !memoriaAtlante) return;
  const nodi = memoriaAtlante.nodi;
  const archi = memoriaDati?.vista?.archi || [];
  const conDecisione = new Set();
  for (const a of archi) {
    if (a.r !== "ha-deciso") continue;
    for (const i of [a.a, a.b]) if (nodi[i]?.s === "episodio") conDecisione.add(i);
  }
  const senzaDecisione = nodi.filter((n) => n.s === "episodio" && !conDecisione.has(n.i));
  const isolati = nodi.filter((n) => (n.g || 0) === 0);
  const hub = nodi.filter((n) => (n.g || 0) >= 30).sort((a, b) => (b.g || 0) - (a.g || 0));
  const voci = [
    {
      chiave: "decisione",
      testo: "episodi senza decisione",
      nota: "il «perché» non è registrato: la memoria ricorda cosa è successo, non cosa si è scelto",
      elenco: senzaDecisione,
    },
    {
      chiave: "hub",
      testo: "file che tirano dentro mezzo progetto",
      nota: "30 collegamenti o più: il grafo si legge intorno a loro",
      elenco: hub,
    },
    {
      chiave: "isolati",
      testo: "nodi isolati",
      nota: "nella memoria non hanno nessun collegamento",
      elenco: isolati,
    },
  ];
  box.innerHTML = "";
  for (const v of voci) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = v.elenco.length ? "" : "ok";
    b.innerHTML = `<span class="n">${v.elenco.length}</span> ${escHtml(v.testo)}`;
    b.title = v.nota + (v.elenco.length ? " · clic per l'elenco" : " · niente da fare");
    b.disabled = !v.elenco.length;
    let aperto = null;
    b.onclick = () => {
      if (aperto) {
        aperto.remove();
        aperto = null;
        return;
      }
      const d = document.createElement("div");
      d.className = "elenco";
      const massimo = 12;
      v.elenco.slice(0, massimo).forEach((n) => {
        const riga = document.createElement("button");
        riga.type = "button";
        riga.textContent = n.n.length > 46 ? n.n.slice(0, 45) + "…" : n.n;
        riga.title = n.n;
        riga.onclick = () => {
          const fresco = memoriaAtlante.nodi.find((x) => x.id === n.id);
          if (!fresco) return;
          memoriaAtlante.seleziona(fresco.i);
          apriNodoMemoria(fresco);
        };
        d.appendChild(riga);
      });
      if (v.elenco.length > massimo) {
        const altro = document.createElement("div");
        altro.className = "altro";
        altro.textContent = `…e altri ${v.elenco.length - massimo}`;
        d.appendChild(altro);
      }
      b.after(d);
      aperto = d;
    };
    box.appendChild(b);
  }
}

function costruisciFiltriMemoria(v) {
  const strati = $("memStrati");
  const aree = $("memAree");
  strati.innerHTML = "";
  aree.innerHTML = "";
  // Lo stato dei pulsanti è quello VERO del disegno, non «tutti accesi»: quando la memoria si
  // aggiorna da sé sotto gli occhi, gli strati che l'utente aveva spento devono restare spenti.
  const stratoAcceso = (id) => memoriaAtlante?.vista.stratiAttivi.has(id) ?? true;
  const areaAccesa = (id) => memoriaAtlante?.vista.areeAttive.has(id) ?? true;
  const relazioneAccesa = (id) => memoriaAtlante?.vista.relazioniAttive.has(id) ?? true;
  for (const [id, st] of Object.entries(v.strati || {})) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mem-pill";
    b.setAttribute("aria-pressed", stratoAcceso(id) ? "true" : "false");
    b.style.color = st.colore;
    b.innerHTML = '<span class="led"></span>' + escHtml(st.label);
    b.onclick = () => {
      memoriaAtlante?.toggleStrato(id);
      b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") === "true" ? "false" : "true");
    };
    strati.appendChild(b);
  }
  const conta = (a) => (v.nodi || []).filter((n) => n.a === a).length;
  for (const [id, ar] of Object.entries(v.aree || {})) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mem-pill";
    b.setAttribute("aria-pressed", areaAccesa(id) ? "true" : "false");
    b.style.color = ar.colore;
    b.innerHTML = '<span class="led"></span>' + escHtml(ar.label) + " <em>" + conta(id) + "</em>";
    b.onclick = () => {
      memoriaAtlante?.toggleArea(id);
      b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") === "true" ? "false" : "true");
    };
    aree.appendChild(b);
  }
  // Relazioni: pulsanti che accendono e spengono un tipo di legame. Con tutte le relazioni
  // accese il grafo è una rete sopraffina; spegnendone qualcuna si legge il resto.
  const legenda = $("memLegenda");
  legenda.innerHTML = "";
  for (const [id, r] of Object.entries(v.colori || {})) {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("aria-pressed", relazioneAccesa(id) ? "true" : "false");
    b.innerHTML = '<i style="background:' + r.colore + '"></i>' + escHtml(r.label);
    b.onclick = () => {
      memoriaAtlante?.toggleRelazione(id);
      b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") === "true" ? "false" : "true");
    };
    legenda.appendChild(b);
  }
}

async function apriNodoMemoria(n) {
  memoriaNodoScelto = n;
  const d = $("memDettaglio");
  const collegati = (memoriaAtlante?.vicini?.[n.i] || []).slice(0, 12);
  d.innerHTML =
    '<div class="titolo">' + escHtml(n.n) + "</div>" +
    '<div class="dove">' + escHtml((memoriaDati.vista.aree[n.a] || {}).label || n.a) + " · " +
    escHtml((memoriaDati.vista.strati[n.s] || {}).label || n.s) + (n.d ? " · " + escHtml(n.d) : "") +
    " · " + (n.g || 0) + " collegamenti</div>" +
    (n.f ? '<div class="dove"><code>' + escHtml(n.f) + "</code></div>" : "") +
    '<div class="mem-vuoto">carico la scheda…</div>';
  try {
    const r = await fetch("/api/memoria/nodo?nodo=" + encodeURIComponent(n.id));
    const dati = await r.json();
    const lista = (dati.scheda?.collegati || [])
      .map((c) => `<li><b>${escHtml(c.verso === "→" ? (memoriaDati.vista.colori[c.rel] || {}).label || c.rel : (memoriaDati.vista.colori[c.rel] || {}).inversa || c.rel)}</b> ${escHtml(c.nodo.n)}</li>`)
      .join("");
    d.innerHTML =
      '<div class="titolo">' + escHtml(n.n) + "</div>" +
      '<div class="dove">' + escHtml((memoriaDati.vista.aree[n.a] || {}).label || n.a) + " · " +
      escHtml((memoriaDati.vista.strati[n.s] || {}).label || n.s) + (n.d ? " · " + escHtml(n.d) : "") +
      " · " + (n.g || 0) + " collegamenti</div>" +
      (n.t ? '<div class="dove">' + escHtml(n.t.slice(0, 400)) + "</div>" : "") +
      (n.f ? '<div class="dove"><code>' + escHtml(n.f) + "</code></div>" : "") +
      (lista ? "<ul>" + lista + "</ul>" : '<div class="mem-vuoto">Nodo isolato: nella memoria non ha collegamenti.</div>') +
      (n.f && String(n.f).endsWith(".md") ? '<div style="margin-top:10px"><button class="ghost" type="button" id="memApriFile">apri il file</button></div>' : "");
    const apri = $("memApriFile");
    if (apri) apri.onclick = () => openInEditor(n.f);
  } catch (e) {
    d.innerHTML += '<div class="mem-cieca">scheda non leggibile: ' + escHtml(String(e.message || e)) + "</div>";
  }
  // I collegamenti si possono seguire: il pannello serve a questo, non a fare da etichetta.
  if (collegati.length && memoriaAtlante) {
    const elenco = document.createElement("ul");
    for (const c of collegati) {
      const altro = memoriaAtlante.nodi[c.verso];
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.className = "ghost";
      b.style.cssText = "font-size:11.5px;padding:2px 6px";
      b.textContent = altro.n;
      b.onclick = () => {
        memoriaAtlante.seleziona(c.verso);
        apriNodoMemoria(memoriaAtlante.nodi[c.verso]);
      };
      li.appendChild(b);
      elenco.appendChild(li);
    }
    d.appendChild(elenco);
  }
}

// Ricerca: filtra il disegno mentre si scrive, e con 3+ caratteri chiede al grafo i nodi
// pertinenti (nome + relazioni) per portarci sopra la selezione.
let memoriaTimer = null;
$("memCerca").addEventListener("input", (e) => {
  const testo = e.target.value.trim();
  memoriaAtlante?.cerca(testo);
  clearTimeout(memoriaTimer);
  memoriaTimer = setTimeout(async () => {
    if (testo.length < 3) { $("memRisultati").innerHTML = ""; return; }
    try {
      const r = await fetch("/api/memoria/grafo?q=" + encodeURIComponent(testo) + "&passi=1&budget=400");
      const d = await r.json();
      const nodi = (d.nodi || []).slice(0, 10);
      $("memRisultati").innerHTML = nodi.length
        ? nodi.map((n, i) => `<button type="button" data-i="${i}"><b>${escHtml(n.n)}</b><small>${escHtml((memoriaDati.vista.strati[n.s] || {}).label || n.s)}${n.f ? " · " + escHtml(n.f) : ""}</small></button>`).join("")
        : '<span class="mem-vuoto">nessun nodo con questi termini</span>';
      [...$("memRisultati").querySelectorAll("button")].forEach((b) => {
        b.onclick = () => {
          const n = nodi[Number(b.dataset.i)];
          const trovato = memoriaAtlante?.selezionaPerId(n.id);
          if (trovato) apriNodoMemoria(trovato);
        };
      });
    } catch { /* la ricerca non deve rompere la vista */ }
  }, 260);
});

$("memoriaBack").onclick = () => showTab("chat");
$("tabMemoria").onclick = () => showTab("memoria");
$("memoriaModo").onclick = () => { memoriaAtlante?.toggleModo(); aggiornaControlliMemoria(); };
$("memoriaAdatta").onclick = () => memoriaAtlante?.adatta();
$("memoriaZoomIn").onclick = () => memoriaAtlante?.zoom(1.25);
$("memoriaZoomOut").onclick = () => memoriaAtlante?.zoom(0.8);
$("memoriaLente").onclick = () => memoriaAtlante?.toggleLente();
$("memoriaGira").onclick = () => memoriaAtlante?.toggleRotazione();
$("memoriaPng").onclick = () => {
  const png = memoriaAtlante?.png();
  if (!png) return;
  const a = document.createElement("a");
  a.href = png;
  a.download = "atlante-memoria-" + new Date().toISOString().slice(0, 10) + ".png";
  a.click();
};
$("memoriaApri").onclick = () => window.open("/memoria", "_blank");
$("memoriaRic").onclick = async () => {
  const b = $("memoriaRic");
  const testo = b.textContent;
  b.disabled = true;
  b.textContent = "⏳ ricostruisco…";
  try {
    const r = await fetch("/api/memoria/ricostruisci", { method: "POST" });
    const d = await r.json();
    if (d.errori?.length) toast("ricostruzione con errori: " + d.errori.join(" | "), "err");
    memoriaLoaded = true;
    await caricaMemoria();
  } catch (e) {
    toast("ricostruzione non riuscita: " + String(e.message || e), "err");
  } finally {
    b.disabled = false;
    b.textContent = testo;
  }
};

// ---------- vista PROIEZIONE (nuvola di punti, stile TensorFlow Projector) ----------
// È un secondo modo di guardare la stessa memoria: non le relazioni (il grafo) ma la
// SOMIGLIANZA di significato fra i frammenti. Il disegno viene da /memoria/proiezione-vista.mjs.
let memoriaProVista = null;
let memoriaProModulo = null;
let memoriaProDati = null;
let memoriaProModo = "proiezione"; // "proiezione" (predefinita) | "grafo"
let memoriaProInizializzata = false;
let memoriaProSel = null;

function bottoneVistaPro(testo) {
  const b = $("memoriaVistaPro");
  if (!b) return;
  b.innerHTML = testo;
  b.setAttribute("aria-pressed", memoriaProModo === "proiezione" ? "true" : "false");
}

/** Mostra l'una o l'altra lettura: il grafo o la proiezione. I pulsanti della barra si
 * scambiano, così non resta a schermo un comando che non c'entra con ciò che si vede. */
function impostaVistaMemoria(modo) {
  memoriaProModo = modo;
  const pro = modo === "proiezione";
  const grafo = document.querySelector("#memoriaView > .mem-layout:not(#memProLayout)");
  if (grafo) grafo.hidden = pro;
  $("memProLayout").hidden = !pro;
  for (const id of ["memoriaModo", "memoriaAdatta", "memoriaZoomOut", "memoriaZoomIn", "memoriaLente", "memoriaGira", "memoriaPng", "memoriaApri", "memoriaRic"]) {
    const el = $(id);
    if (el) el.hidden = pro;
  }
  for (const id of ["memProIndietro", "memProAvanti", "memProModo", "memProAdatta", "memProZoomOut", "memProZoomIn", "memProGira", "memProPng", "memProApri", "memProCalcola"]) {
    const el = $(id);
    if (el) el.hidden = !pro;
  }
  bottoneVistaPro(pro ? '🗺<span class="lbl-largo"> grafo</span>' : '🌌<span class="lbl-largo"> proiezione</span>');
  if (pro) avviaProiezione();
  else if (memoriaAtlante) memoriaAtlante.render();
}

async function avviaProiezione() {
  const canvas = $("memProCanvas");
  const numeri = $("memProNumeri");
  try {
    if (!memoriaProModulo) memoriaProModulo = await import("/memoria/proiezione-vista.mjs");
  } catch (e) {
    numeri.innerHTML = '<span class="mem-cieca">modulo non caricabile: ' + escHtml(String(e.message || e)) + "</span>";
    return;
  }
  let d;
  try {
    d = await (await fetch("/api/memoria/proiezione")).json();
  } catch (e) {
    numeri.innerHTML = '<span class="mem-cieca">proiezione non leggibile: ' + escHtml(String(e.message || e)) + "</span>";
    return;
  }
  if (!d.ok) {
    numeri.innerHTML = '<span class="mem-cieca">' + escHtml(d.motivo || "proiezione non disponibile") + "</span>";
    return;
  }
  if (!memoriaProVista) {
    memoriaProVista = memoriaProModulo.createProiezione({
      canvas,
      dati: d,
      onSelect: (p) => selezionaFrammentoPro(p),
    });
  } else {
    memoriaProVista.aggiorna(d);
  }
  costruisciAmbitiPro(d);
  aggiornaControlliPro();
  numeri.innerHTML =
    "<span><b>" + d.n + "</b> frammenti</span>" +
    "<span>t-SNE 2D · PCA 3D</span>" +
    (d.valida === false ? '<span class="mem-cieca">da ricalcolare</span>' : "") +
    coperturaProHtml(d.copertura);
  memoriaProDati = d;
  const bv = $("memProVettori");
  if (bv) bv.hidden = !(d.copertura && d.copertura.mancanti > 0);
  window.requestAnimationFrame(() => memoriaProVista?.render());
}

function costruisciAmbitiPro(d) {
  const box = $("memProAmbiti");
  box.innerHTML = "";
  const conto = {};
  for (const p of d.punti || []) conto[p.ambito] = (conto[p.ambito] || 0) + 1;
  for (const [id, n] of Object.entries(conto).sort((a, b) => b[1] - a[1])) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mem-pill";
    b.setAttribute("aria-pressed", memoriaProVista?.vista.ambitiAttivi.has(id) ? "true" : "false");
    b.style.color = memoriaProModulo.coloreAmbito(id);
    b.innerHTML = '<span class="led"></span>' + escHtml(memoriaProModulo.ETICHETTE_AMBITO[id] || id) + " <em>" + n + "</em>";
    b.onclick = () => {
      memoriaProVista?.toggleAmbito(id);
      b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") === "true" ? "false" : "true");
    };
    box.appendChild(b);
  }
}

function aggiornaControlliPro() {
  const b = $("memProModo");
  if (!b || !memoriaProVista) return;
  const m = memoriaProVista.vista.modo;
  b.innerHTML = m === "2d" ? '🏝<span class="lbl-largo"> isolotti</span>' : '🌐<span class="lbl-largo"> globale</span>';
  b.setAttribute("aria-pressed", m === "3d" ? "true" : "false");
  b.title = m === "2d" ? "t-SNE 2D: gli isolotti di contenuto simile. Clic per la PCA 3D" : "PCA 3D: la struttura globale. Clic per gli isolotti";
  const g = $("memProGira");
  if (g) g.style.display = m === "3d" ? "" : "none";
}

// --- cronologia della navigazione (come le frecce di un browser) ---------------------------
// Esplorare è un cammino: si entra in un frammento, poi in un vicino, poi si torna indietro.
const memoriaProStoria = [];
let memoriaProStoriaIdx = -1;

function memorizzaNellaStoria(p) {
  if (memoriaProStoriaIdx >= 0 && memoriaProStoria[memoriaProStoriaIdx]?.id === p.id) return;
  memoriaProStoria.splice(memoriaProStoriaIdx + 1);
  memoriaProStoria.push({ id: p.id, titolo: p.titolo || p.file, file: p.file || "", ambito: p.ambito || "media" });
  if (memoriaProStoria.length > 60) memoriaProStoria.shift();
  memoriaProStoriaIdx = memoriaProStoria.length - 1;
  aggiornaStoriaPro();
}

function aggiornaStoriaPro() {
  const ind = $("memProIndietro"), av = $("memProAvanti");
  if (ind) ind.disabled = memoriaProStoriaIdx <= 0;
  if (av) av.disabled = memoriaProStoriaIdx < 0 || memoriaProStoriaIdx >= memoriaProStoria.length - 1;
}

function vaiNellaStoria(delta) {
  const i = memoriaProStoriaIdx + delta;
  if (i < 0 || i >= memoriaProStoria.length) return;
  memoriaProStoriaIdx = i;
  const voce = memoriaProStoria[i];
  aggiornaStoriaPro();
  const trovato = memoriaProVista?.selezionaPerId(voce.id);
  if (trovato) selezionaFrammentoPro(trovato, { daStoria: true });
}

/** Il vettore di un frammento come anteprima: una riga di barre (le 256 dimensioni) e i numeri
 *  che contano (norma, dimensioni più forti). Non è un grafico di dati: è la «firma» del punto. */
async function disegnaVettorePro(id, contenitore) {
  if (!contenitore) return;
  try {
    const r = await fetch("/api/memoria/frammento?id=" + encodeURIComponent(id));
    if (!r.ok) return;
    const f = await r.json();
    const v = f.vettore;
    if (!v?.valori?.length) return;
    const valori = v.valori;
    const max = valori.reduce((m, x) => Math.max(m, Math.abs(x)), 0) || 1;
    const n = valori.length;
    const gruppi = 64; // 64 barre: le 256 dimensioni a gruppi di 4 (media), leggibili a occhio
    const passo = n / gruppi;
    const barre = [];
    for (let g = 0; g < gruppi; g++) {
      let s = 0, c = 0;
      for (let i = Math.floor(g * passo); i < Math.floor((g + 1) * passo); i++) { s += valori[i]; c++; }
      barre.push(c ? s / c : 0);
    }
    const w = 240, h = 40, bw = w / gruppi;
    const c = document.createElement("canvas");
    c.width = w; c.height = h; c.style.width = "100%"; c.style.height = h + "px";
    const ctx = c.getContext("2d");
    ctx.fillStyle = "rgba(148,163,184,0.12)";
    ctx.fillRect(0, h / 2, w, 1);
    barre.forEach((val, i) => {
      // la radice della frazione: con la scala lineare le dimensioni «normali» restano
      // invisibili accanto alla più forte (misurata: la riga sembrava piatta)
      const a = Math.sqrt(Math.min(1, Math.abs(val) / max));
      const alto = (h / 2) * a;
      ctx.fillStyle = val >= 0 ? "rgba(56,189,248,0.85)" : "rgba(251,113,133,0.85)";
      ctx.fillRect(i * bw, val >= 0 ? h / 2 - alto : h / 2, Math.max(1, bw - 0.6), Math.max(1, alto));
    });
    const forti = valori.map((x, i) => [i, x]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 3);
    contenitore.innerHTML = "";
    contenitore.appendChild(c);
    const riga = document.createElement("div");
    riga.className = "dove";
    riga.style.marginTop = "2px";
    riga.textContent = "vettore: " + v.dim + " dimensioni · norma " + v.norma + " · più forti " +
      forti.map(([i, x]) => "d" + i + "=" + x.toFixed(2)).join("  ");
    contenitore.appendChild(riga);
  } catch { /* l'anteprima del vettore è un di più: se manca, il resto resta */ }
}

async function selezionaFrammentoPro(p, { daStoria = false } = {}) {
  const d = $("memProDettaglio");
  memoriaProSel = p;
  if (!daStoria) memorizzaNellaStoria(p);
  const et = memoriaProModulo?.ETICHETTE_AMBITO[p.ambito] || p.ambito;
  d.innerHTML =
    '<div class="titolo">' + escHtml(p.titolo || p.file) + "</div>" +
    '<div class="dove">' + escHtml(et) + " · " + escHtml(p.file) + "</div>" +
    '<div class="mem-vuoto">carico testo, vettore, parole e vicini…</div>';
  try {
    // Le PAROLE chi sono: i termini del frammento pesati con l'idf dell'indice (quanto sono
    // rari nel corpus). È l'anteprima che mancava: si vede di cosa parla senza aprirlo.
    const [rSim, rPar, rFra] = await Promise.all([
      fetch("/api/memoria/simili?id=" + encodeURIComponent(p.id) + "&k=12"),
      fetch("/api/memoria/parole?id=" + encodeURIComponent(p.id) + "&k=12"),
      fetch("/api/memoria/frammento?id=" + encodeURIComponent(p.id)),
    ]);
    const simili = rSim.ok ? await rSim.json() : [];
    const parole = rPar.ok ? (await rPar.json()).parole || [] : [];
    const frammento = rFra.ok ? await rFra.json() : null;
    const indici = simili.map((s) => memoriaProVista.punti.findIndex((x) => x.id === s.id)).filter((i) => i >= 0);
    memoriaProVista.evidenziaVicini(indici);
    const testo = frammento?.testo || "";
    d.innerHTML =
      '<div class="titolo">' + escHtml(p.titolo || p.file) + "</div>" +
      '<div class="dove">' + escHtml(et) + " · " + escHtml(p.file) + "</div>" +
      (testo
        ? '<div class="mem-testo" id="memProTesto">' + escHtml(testo.slice(0, 260)) + (testo.length > 260 ? "…" : "") + "</div>" +
          (testo.length > 260
            ? '<button class="ghost" id="memProTestoPiu" type="button" style="margin:2px 0 6px;font-size:11.5px">leggi tutto</button>'
            : "")
        : "") +
      '<div id="memProVettore" style="margin:4px 0 8px"></div>' +
      (parole.length
        ? '<div class="dove" style="margin-bottom:2px">parole che contano (idf):</div><div class="mem-parole">' +
          parole.map((x) => '<span class="mem-parola" title="peso ' + escHtml(x.peso) + '">' + escHtml(x.t) + "</span>").join("") + "</div>"
        : "") +
      (simili.length
        ? "<div class='dove'>vicini per significato (coseno):</div><ul>" + simili.slice(0, 8).map((s, i) =>
            '<li data-i="' + i + '"><div style="display:flex;justify-content:space-between;gap:8px"><b>' + escHtml(s.titolo || s.file) + '</b><span class="dove">' + Math.round(s.similarita * 100) + '%</span></div><div class="dove">' + escHtml(s.file) + "</div></li>"
          ).join("") + "</ul>"
        : '<div class="mem-vuoto">nessun vicino trovato.</div>');
    const leggi = $("memProTestoPiu");
    if (leggi) leggi.onclick = () => {
      $("memProTesto").textContent = testo;
      leggi.remove();
    };
    disegnaVettorePro(p.id, $("memProVettore"));
    d.querySelectorAll("li[data-i]").forEach((li) => {
      li.style.cursor = "pointer";
      li.onclick = () => {
        const s = simili[Number(li.dataset.i)];
        const trovato = memoriaProVista?.selezionaPerId(s.id);
        if (trovato) selezionaFrammentoPro(trovato);
      };
    });
    // La catena parte da sola: appena scegli un frammento la vedi, e ogni parametro che muovi la
    // rifà (senza premere nulla). Il pulsante «genera» resta per rifare a parità di parametri.
    programmaGenerazioneDec(true);
  } catch {
    d.innerHTML = '<div class="titolo">' + escHtml(p.titolo || p.file) + '</div><div class="mem-vuoto">vicini non caricabili.</div>';
  }
}

/**
 * IL DECODER — la parte che rende la memoria simile allo spazio interno di un LLM.
 * Dato il frammento scelto, chiede all'API la distribuzione sul «prossimo ricordo» (top-k,
 * top-p, temperatura, seed) e la catena campionata; la disegna e accende i punti sul canvas.
 */
// --- parametri del decoder: slider che aggiornano la catena in TEMPO REALE -------------------
// Ogni parametro si legge dal DOM, si mostra accanto allo slider e rimanda una richiesta
// (con debounce, annullando quella in volo): muovendo la temperatura si vede la catena cambiare
// sotto gli occhi, senza premere nulla.
let memoriaDecTimer = null;
let memoriaDecAbort = null;
let memoriaDecAttivo = false; // l'utente ha già generato: i cambi di parametro rifanno la catena

function leggiParametriDec() {
  const v = (id) => Number($(id).value);
  return {
    topk: v("memDecTopK"), topp: v("memDecTopP"), temp: v("memDecT"),
    passi: v("memDecPassi"), deriva: v("memDecDeriva"), rip: v("memDecRip"),
    seed: String($("memDecSeed").value ?? "7"),
  };
}

function mostraValoriDec() {
  const p = leggiParametriDec();
  const w = (id, testo) => { const el = $(id); if (el) el.textContent = testo; };
  w("memDecTopKV", String(p.topk));
  w("memDecTopPV", p.topp.toFixed(2));
  w("memDecTV", p.temp.toFixed(2));
  w("memDecPassiV", String(p.passi));
  w("memDecDerivaV", p.deriva.toFixed(2));
  w("memDecRipV", p.rip.toFixed(2));
}

/** Rimanda la generazione: 130 ms di quiete, poi una sola richiesta. */
function programmaGenerazioneDec(immediato = false) {
  clearTimeout(memoriaDecTimer);
  if (!memoriaProSel) return;
  if (immediato) generaDallaMemoria();
  else memoriaDecTimer = setTimeout(() => generaDallaMemoria(), 130);
}

async function generaDallaMemoria() {
  const esito = $("memDecEsito");
  const stato = $("memDecStato");
  if (!memoriaProSel) {
    esito.innerHTML = '<span class="mem-vuoto">Scegli prima un frammento sulla nuvola: il decoder parte da lì.</span>';
    return;
  }
  memoriaDecAttivo = true;
  mostraValoriDec();
  memoriaDecAbort?.abort();
  const ac = new AbortController();
  memoriaDecAbort = ac;
  const p = leggiParametriDec();
  const qs = new URLSearchParams({ id: String(memoriaProSel.id), ...p });
  stato.textContent = "calcolo…";
  try {
    const r = await fetch("/api/memoria/genera?" + qs.toString(), { signal: ac.signal });
    const d = await r.json();
    if (ac.signal.aborted) return;
    if (!d.ok) {
      esito.innerHTML = '<span class="mem-cieca">' + escHtml(d.motivo || "generazione non riuscita") + "</span>";
      return;
    }
    const punti = memoriaProVista?.punti || [];
    const indici = d.sequenza.map((s) => punti.findIndex((x) => x.id === s.id)).filter((i) => i >= 0);
    memoriaProVista?.evidenziaCatena(indici);
    const pr = d.parametri || {};
    const chip = (n, v) => '<span class="mem-parola">' + n + " " + escHtml(String(v)) + "</span>";
    esito.innerHTML =
      '<div class="mem-parole">' + chip("top-k", pr.topK) + chip("top-p", pr.topP) + chip("temp", pr.temperatura) + chip("passi", pr.passi) + chip("deriva", pr.deriva) + chip("seed", pr.seed) + "</div>" +
      (d.sequenza.length
        ? '<div class="dove">catena campionata:</div><ol class="mem-catena">' +
          d.sequenza.map((s, i) =>
            '<li data-id="' + escHtml(s.id) + '">' +
            '<span class="num">' + (i + 1) + '</span>' +
            '<span class="prob' + (s.prob < 0.15 ? " bassa" : "") + '">' + Math.round(s.prob * 100) + '%</span>' +
            '<span style="flex:1"><b>' + escHtml(s.titolo || s.file) + '</b><span class="dove"> · ' + escHtml(s.file) + '</span></span>' +
            "</li>"
          ).join("") + "</ol>"
        : '<div class="mem-vuoto">nessun passo: prova un top-k più alto o una temperatura maggiore.</div>') +
      (d.coda?.length
        ? '<details style="margin-top:8px"><summary class="dove">la distribuzione del primo passo (prima della scelta)</summary><ul>' +
          d.coda.slice(0, 8).map((c) =>
            '<li><b>' + escHtml(c.titolo || c.file) + '</b> <span class="dove">' + Math.round(c.prob * 100) + "% · cos " + escHtml(c.cos.toFixed(3)) + (c.tenuto ? "" : " · fuori nucleo") + "</span></li>"
          ).join("") + "</ul></details>"
        : "");
    esito.querySelectorAll("li[data-id]").forEach((li) => {
      li.onclick = () => {
        const trovato = memoriaProVista?.selezionaPerId(Number(li.dataset.id));
        if (trovato) selezionaFrammentoPro(trovato);
      };
    });
  } catch (e) {
    if (e?.name === "AbortError") return; // una richiesta più nuova ha preso il posto di questa
    esito.innerHTML = '<span class="mem-cieca">decoder non raggiungibile: ' + escHtml(String(e.message || e)) + "</span>";
  } finally {
    if (memoriaDecAbort === ac) {
      memoriaDecAbort = null;
      if (stato) stato.textContent = "";
    }
  }
}
$("memDecGenera").onclick = () => generaDallaMemoria();
$("memDecDado").onclick = () => {
  // un altro cammino: cambia solo il seme, i parametri restano quelli scelti
  $("memDecSeed").value = String(Math.floor(Math.random() * 1e6));
  generaDallaMemoria();
};
for (const id of ["memDecTopK", "memDecTopP", "memDecT", "memDecPassi", "memDecDeriva", "memDecRip", "memDecSeed"]) {
  const el = $(id);
  if (el) el.addEventListener("input", () => { mostraValoriDec(); programmaGenerazioneDec(); });

// --- navigazione dell'esplorazione: cronologia, tastiera, scorciatoie -----------------------
function deselezionaFrammentoPro() {
  memoriaProSel = null;
  memoriaProVista?.seleziona(null);
  memoriaProVista?.evidenziaVicini([]);
  const d = $("memProDettaglio");
  if (d) d.innerHTML = '<span class="mem-vuoto">Nessun frammento selezionato. Clicca un punto della nuvola: vedi testo, parole, vettore e vicini. Frecce ← → per la cronologia, «g» per la catena, «c» per centrare.</span>';
}
if ($("memProIndietro")) $("memProIndietro").onclick = () => vaiNellaStoria(-1);
if ($("memProAvanti")) $("memProAvanti").onclick = () => vaiNellaStoria(1);
aggiornaStoriaPro();

document.addEventListener("keydown", (e) => {
  if (document.body.dataset.tab !== "memoria") return;
  const lay = $("memProLayout");
  if (!lay || lay.hidden) return;
  const t = e.target;
  if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "ArrowLeft") { e.preventDefault(); vaiNellaStoria(-1); }
  else if (e.key === "ArrowRight") { e.preventDefault(); vaiNellaStoria(1); }
  else if (e.key === "Escape" && memoriaProSel) { e.preventDefault(); deselezionaFrammentoPro(); }
  else if (e.key === "g" || e.key === "G") { if (memoriaProSel) generaDallaMemoria(); }
  else if (e.key === "c" || e.key === "C") { if (memoriaProSel) memoriaProVista?.selezionaPerId(memoriaProSel.id); }
});
}
mostraValoriDec();

$("memoriaVistaPro").onclick = () => impostaVistaMemoria(memoriaProModo === "proiezione" ? "grafo" : "proiezione");
$("memProModo").onclick = () => { memoriaProVista?.toggleModo(); aggiornaControlliPro(); };
$("memProAdatta").onclick = () => memoriaProVista?.adatta();
$("memProZoomIn").onclick = () => memoriaProVista?.zoom(1.25);
$("memProZoomOut").onclick = () => memoriaProVista?.zoom(0.8);
$("memProGira").onclick = () => memoriaProVista?.toggleRotazione();
$("memProPng").onclick = () => memoriaProVista?.salvaPNG();
$("memProApri").onclick = () => window.open("/memoria/proiezione", "_blank");
$("memProCalcola").onclick = async () => {
  const b = $("memProCalcola");
  const t = b.innerHTML;
  b.disabled = true;
  b.innerHTML = "⏳ ricalcolo…";
  try {
    const r = await fetch("/api/memoria/proiezione/calcola", { method: "POST" });
    const d = await r.json();
    if (!d.ok) toast("proiezione non calcolata: " + (d.motivo || "errore"), "err");
    await avviaProiezione();
  } catch (e) {
    toast("proiezione non calcolata: " + String(e.message || e), "err");
  } finally {
    b.disabled = false;
    b.innerHTML = t;
  }
};
// «aggiorna vettori»: compare solo quando c'è un buco di copertura. È l'unica azione della
// scheda che chiama un'API a pagamento, quindi chiede conferma e dice quanto costa.
$("memProVettori").onclick = async () => {
  const quanti = memoriaProDati?.copertura?.mancanti ?? 0;
  if (!confirm("Aggiornare i vettori di " + quanti + " framment" + (quanti === 1 ? "o" : "i") + " (più quelli cambiati)?\n\nChiama l'API di embedding di Google: pochi centesimi e qualche secondo. Poi la proiezione va ricalcolata (⟳).")) return;
  const b = $("memProVettori");
  const t = b.innerHTML;
  b.disabled = true;
  b.innerHTML = "⏳ vettori…";
  try {
    const r = await fetch("/api/memoria/embedding/aggiorna", { method: "POST" });
    const d = await r.json();
    if (!d.ok) {
      toast("vettori non aggiornati: " + (d.motivo || "errore"), "err");
      return;
    }
    toast("vettori: " + d.calcolati + " calcolati su " + d.totale + " frammenti");
    await avviaProiezione();
    if (memoriaProDati?.valida === false) toast("ora premi ⟳ ricalcola: la nuvola è ancora quella di prima", "err");
    if (document.body.dataset.tab === "memoria") caricaMemoria();
  } catch (e) {
    toast("vettori non aggiornati: " + String(e.message || e), "err");
  } finally {
    b.disabled = false;
    b.innerHTML = t;
  }
};
$("memProCerca").addEventListener("input", (e) => memoriaProVista?.cerca(e.target.value));
// il canvas deve ridisegnarsi quando cambia la finestra, come l'atlante
window.addEventListener("resize", () => { if (memoriaProModo === "proiezione") memoriaProVista?.render(); });

function openInEditor(p) {
  let rel = String(p || "");
  if (!rel) return;
  if (rel.startsWith("/")) {
    if (stateRoot && (rel === stateRoot || rel.startsWith(stateRoot + "/"))) rel = rel.slice(stateRoot.length + 1);
    else { alert("Il file è fuori dalla root della dashboard."); return; }
  }
  showTab("files");
  openFile(rel);
}

function fmtSize(n) {
  if (n == null) return "";
  if (n < 1024) return n + " B";
  if (n < 1048576) return (n/1024).toFixed(1) + " KB";
  if (n < 1073741824) return (n/1048576).toFixed(1) + " MB";
  return (n/1073741824).toFixed(2) + " GB";
}
// join di un percorso mostrato dalla UI: con `DASH_FS_ROOT=/` la cartella corrente può essere
// assoluta e finire per `/` (la radice del disco), e `"/" + "/" + nome` darebbe `//nome`
const jr = (dir, name) => (!dir ? name : dir.endsWith("/") ? dir + name : dir + "/" + name);

function renderCrumbs(rel) {
  const el = $("crumbs"); el.innerHTML = "";
  // con il confine allargato (DASH_FS_ROOT=/) la radice del file manager è il disco:
  // «server» ci porta, «istanza» torna alla cartella della dashboard (es. /root)
  const radice = document.createElement("button");
  radice.type = "button"; radice.className = "crumb";
  radice.textContent = istanzaDir && istanzaDir !== "" ? "🖥 server" : "⌂ root";
  radice.title = "Radice del file manager";
  radice.onclick = () => loadDir("");
  el.appendChild(radice);
  if (istanzaDir && istanzaDir !== currentDir && !rel.startsWith(istanzaDir)) {
    const sep0 = document.createElement("span"); sep0.className = "csep"; sep0.textContent = "·"; el.appendChild(sep0);
    const casa = document.createElement("button");
    casa.type = "button"; casa.className = "crumb"; casa.textContent = "🏠 istanza";
    casa.title = "Cartella dell'istanza: " + istanzaDir;
    casa.onclick = () => loadDir(istanzaDir);
    el.appendChild(casa);
  }
  if (!rel) return;
  // i percorsi fuori dalla root dell'istanza si mostrano assoluti: il primo segmento
  // deve conservare la `/` iniziale, altrimenti il breadcrumb punterebbe dentro la root
  const assoluto = rel.startsWith("/");
  let acc = "";
  for (const p of rel.split("/").filter(Boolean)) {
    acc = assoluto ? acc + "/" + p : acc ? acc + "/" + p : p;
    const s = document.createElement("span"); s.className = "csep"; s.textContent = "/"; el.appendChild(s);
    const b = document.createElement("button"); b.type = "button"; b.className = "crumb"; b.textContent = p;
    const target = acc; b.onclick = () => loadDir(target); el.appendChild(b);
  }
}

function frow(icon, name, type, onClick, meta, extra) {
  const b = document.createElement("button");
  b.type = "button"; b.className = "frow" + (type === "dir" ? " dir" : "");
  b.innerHTML = `<span class="ic">${icon}</span><span class="nm"></span>`;
  b.querySelector(".nm").textContent = name;
  if (meta) { const m = document.createElement("span"); m.className = "meta"; m.textContent = meta; b.appendChild(m); }
  if (extra) b.appendChild(extra);
  b.onclick = onClick;
  return b;
}

/** Stella del progetto nella riga di una cartella: ☆ la aggiunge, ★ la toglie.
 *  Il click non deve aprire la cartella (stopPropagation), altrimenti marcare una cartella
 *  significa anche navigarci dentro. */
function stellaProgetto(fullRel) {
  // `progettoCache` arriva da /api/progetto: `cartelle` è un elenco di oggetti {path,label,…}.
  // Va normalizzato a percorsi, altrimenti ogni confronto fallisce e la stella resta vuota
  // anche sulle cartelle che SONO nel progetto (difetto visto in prova: ☆ su «media»).
  const nel = new Set((progettoCache?.cartelle || []).map((c) => (typeof c === "string" ? c : c?.path)).filter(Boolean));
  const dentro = nel.has(fullRel);
  const b = document.createElement("button");
  b.type = "button";
  b.className = "projstar" + (dentro ? " on" : "");
  b.textContent = dentro ? "★" : "☆";
  b.title = dentro
    ? `Togli «${fullRel}» dal progetto`
    : `Segna «${fullRel}» come cartella del progetto (la vedrà anche l'agente)`;
  b.setAttribute("aria-pressed", String(dentro));
  b.setAttribute("aria-label", b.title);
  b.onclick = async (e) => {
    e.stopPropagation();
    await progettoAzione(dentro ? "rimuovi" : "aggiungi", fullRel);
  };
  return b;
}

/** Chiama l'API del progetto e aggiorna le viste interessate. */
async function progettoAzione(azione, path) {
  try {
    const r = await fetch("/api/progetto", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ azione, path }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { toast(j.error || "operazione non riuscita", "err"); return null; }
    progettoCache = j;
    if (azione === "aggiungi") toast(`«${path}» aggiunta al progetto`, "ok");
    if (azione === "rimuovi") toast(`«${path}» tolta dal progetto`);
    return j;
  } catch (err) {
    toast("errore di connessione: " + (err?.message || err), "err");
    return null;
  }
}

async function loadDir(rel) {
  try {
    const r = await fetch("/api/files?path=" + encodeURIComponent(rel));
    const data = await r.json();
    if (!r.ok) { $("fileList").innerHTML = ""; return alert(data.error || "errore"); }
    currentDir = data.path || "";
    istanzaDir = data.istanza ?? istanzaDir;
    renderCrumbs(currentDir);
    const el = $("fileList"); el.innerHTML = "";
    if (data.parent !== null) el.appendChild(frow("↩", "..", "dir", () => loadDir(data.parent)));
    if (!data.entries.length) { const d = document.createElement("div"); d.className = "empty"; d.textContent = "cartella vuota"; el.appendChild(d); }
    for (const e of data.entries) {
      const isDir = e.type === "dir";
      const full = jr(currentDir, e.name);
      const icon = isDir ? "📁" : e.type === "link" ? "🔗" : isImage(e.name) ? "🖼" : isPdf(e.name) ? "🧾" : "📄";
      const meta = isDir ? "" : fmtSize(e.size);
      // le cartelle portano la stella del progetto (vedi stellaProgetto); i file di testo il
      // pulsantino 🎧, che legge ad alta voce SENZA aprire l'editor
      const extra = isDir ? stellaProgetto(full) : isTestoLeggibile(e.name) ? ttsPulsantino(full, e.name) : null;
      el.appendChild(frow(icon, e.name, e.type, () => (isDir ? loadDir(full) : openFile(full)), meta, extra));
    }
  } catch { alert("errore di connessione"); }
}
const refreshDir = () => loadDir(currentDir);

async function openFile(rel, line) {
  // le immagini vanno al lettore immagini, i PDF al lettore a pagine: nessuno dei due
  // si apre nell'editor di testo (che mostrerebbe byte illeggibili)
  if (!line && isImage(rel)) return openViewer(rel);
  if (!line && isPdf(rel)) return openPdfViewer(rel);
  try {
    const r = await fetch("/api/file?path=" + encodeURIComponent(rel));
    const j = await r.json();
    if (!r.ok) return alert(j.error || "errore");
    currentFile = j.path;
    $("eName").textContent = j.path;
    const ta = $("eContent");
    if (j.binary) {
      ta.value = ""; ta.disabled = true; $("eSave").disabled = true;
      $("eInfo").textContent = `File binario (${fmtSize(j.size)}) — non modificabile qui. Usa “scarica”.`;
    } else {
      ta.disabled = false;
      // Un file oltre il tetto di lettura si vede solo in parte: salvarlo dall'editor lo
      // RISCRIVEREBBE troncato, perdendo il resto. Si vieta il salvataggio e lo si dice.
      $("eSave").disabled = !!j.truncated;
      ta.value = j.content || "";
      $("eInfo").textContent = fmtSize(j.size) + (j.truncated ? " (troncato a 2 MB — salvataggio disabilitato: usa “scarica”)" : "") + " · " + new Date(j.mtime).toLocaleString();
    }
    $("editor").hidden = false;
    if (line) jumpToLine(line);
  } catch { alert("errore di connessione"); }
}

/** Porta il cursore (e la vista) sulla riga indicata dell'editor. */
function jumpToLine(line) {
  const ta = $("eContent");
  if (ta.disabled) return;
  const lines = ta.value.split("\n");
  const n = Math.max(1, Math.min(lines.length, Number(line) || 1));
  let pos = 0;
  for (let i = 0; i < n - 1; i++) pos += lines[i].length + 1;
  const end = pos + (lines[n - 1] || "").length;
  ta.focus();
  ta.setSelectionRange(pos, end);
  const lh = parseFloat(getComputedStyle(ta).lineHeight) || 20;
  ta.scrollTop = Math.max(0, (n - 1) * lh - ta.clientHeight / 3);
}
function closeEditor() { $("editor").hidden = true; currentFile = null; }

$("eBack").onclick = () => { closeEditor(); loadDir(currentDir); };
$("eSave").onclick = async () => {
  if (!currentFile) return;
  const r = await fetch("/api/file", { method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({ path: currentFile, content: $("eContent").value }) });
  const j = await r.json();
  if (!r.ok) return alert(j.error || "errore");
  $("eInfo").textContent = "✅ salvato · " + fmtSize(j.size) + " · " + new Date().toLocaleTimeString();
};
$("eRename").onclick = async () => {
  if (!currentFile) return;
  const old = currentFile.split("/").pop();
  const nn = prompt("Nuovo nome:", old); if (!nn || nn === old) return;
  const dir = currentFile.split("/").slice(0, -1).join("/");
  const to = jr(dir, nn);
  const send = (overwrite) => fetch("/api/file/rename", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ from: currentFile, to, ...(overwrite ? { overwrite: true } : {}) }),
  });
  // il server rifiuta (409) se la destinazione esiste: la sovrascrittura si chiede, non si subisce
  let r = await send(false);
  let j = await r.json().catch(() => ({}));
  if (r.status === 409) {
    if (!confirm((j.error || "La destinazione esiste già") + "\n\nSovrascrivere? Il contenuto attuale andrà perso.")) return;
    r = await send(true);
    j = await r.json().catch(() => ({}));
  }
  if (!r.ok) return alert(j.error || "errore");
  currentFile = j.path; $("eName").textContent = j.path;
};
$("eDelete").onclick = async () => {
  if (!currentFile) return;
  if (!confirm("Cancellare " + currentFile + " ?")) return;
  const r = await fetch("/api/file/delete", { method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({ path: currentFile }) });
  const j = await r.json();
  if (!r.ok) return alert(j.error || "errore");
  closeEditor(); loadDir(currentDir);
};
$("eDownload").onclick = () => { if (currentFile) window.location = "/api/download?path=" + encodeURIComponent(currentFile); };

/* ========================= LETTORE IMMAGINI ========================= */
/* Gli stessi byte del download esistente vengono letti come blob: nessuna
   nuova route sul server, quindi nessun riavvio del servizio. */
const IMG_MIME = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
  webp: "image/webp", bmp: "image/bmp", svg: "image/svg+xml", ico: "image/x-icon",
  avif: "image/avif",
};
const imgMime = (p) => IMG_MIME[String(p).split(".").pop().toLowerCase()] || "";
const isImage = (p) => !!imgMime(p);
/** Vero se il nome è un PDF: la verifica vera (magic number) la fa il server. */
const isPdf = (p) => /\.pdf$/i.test(String(p || ""));
/** Testo che ha senso ascoltare: capitoli Markdown e appunti in chiaro. */
const isTestoLeggibile = (p) => /\.(md|markdown|txt)$/i.test(String(p || ""));

/* ===================== LETTORE PDF (a pagine) =====================
 * Apre un PDF a tutto schermo: UNA pagina alla volta, resa dal server in PNG (/api/pdf),
 * con navigazione, zoom e scorrimento nativo (pinch compreso, perché l'immagine è larga quanto
 * serve e il contenitore scorre). Serve a leggere un documento senza installare nulla e senza
 * affidarlo a un visualizzatore di terze parti: il file non esce dalla root della dashboard.
 * Se il documento non ha testo (una scansione) l'anteprima resta valida: è un'immagine.
 */
let pDoc = { path: "", pagine: 0, pagina: 1, zoom: 1, dpi: 110 };

async function openPdfViewer(rel, pagina = 1) {
  $("pdfViewer").hidden = false;
  document.body.classList.add("v-open");
  pDoc = { path: rel, pagine: 0, pagina: Math.max(1, pagina | 0), zoom: 1, dpi: 110 };
  $("pName").textContent = String(rel).split("/").pop();
  $("pName").title = rel;
  $("pCount").textContent = "";
  $("pInfo").textContent = "carico il documento…";
  $("pImg").removeAttribute("src");
  try {
    const r = await fetch(`/api/pdf?meta=1&path=${encodeURIComponent(rel)}`);
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.pdf) {
      $("pInfo").innerHTML = `<b style="color:var(--red)">${escHtml(j.error || "non è un documento PDF leggibile")}</b>`;
      return;
    }
    pDoc.path = j.path || rel;
    pDoc.pagine = Number(j.pagine) || 0;
    pDoc.senzaTesto = j.testoDisponibile === false;
    if (!j.leggibile) {
      $("pInfo").innerHTML = `<b style="color:var(--red)">${escHtml(j.error || "documento non leggibile")}</b>`;
      return;
    }
    if (pDoc.pagina > (pDoc.pagine || 1)) pDoc.pagina = 1;
    await pMostra();
  } catch (e) {
    $("pInfo").innerHTML = `<b style="color:var(--red)">errore nel caricamento: ${escHtml(String(e?.message || e))}</b>`;
  }
}

/** Mostra la pagina corrente alla larghezza dello schermo moltiplicata per lo zoom. */
async function pMostra() {
  const img = $("pImg");
  const stage = $("pStage");
  const base = Math.max(200, (stage.clientWidth || 800) - 22);
  img.style.width = Math.round(base * pDoc.zoom) + "px";
  // il dpi cresce con lo zoom: ingrandire mostra più dettaglio, non pixel allargati
  pDoc.dpi = Math.min(200, Math.max(70, Math.round(110 * pDoc.zoom)));
  $("pCount").textContent = pDoc.pagine ? `${pDoc.pagina} di ${pDoc.pagine}` : "";
  $("pInfo").textContent = "carico la pagina…";
  const url = `/api/pdf?path=${encodeURIComponent(pDoc.path)}&pagina=${pDoc.pagina}&dpi=${pDoc.dpi}`;
  img.onload = () => {
    const senzaTesto = pDoc.senzaTesto ? " · senza testo: si legge come immagine" : "";
    $("pInfo").innerHTML =
      `pagina <b>${pDoc.pagina}</b> di <b>${pDoc.pagine || "?"}</b> · ${pDoc.dpi} dpi · ` +
      `<span title="${escHtml(pDoc.path)}">${escHtml(pDoc.path)}</span>${senzaTesto}`;
    // la pagina successiva si prepara in anticipo: con le frecce il cambio è immediato
    if (pDoc.pagina < pDoc.pagine) {
      const pre = new Image();
      pre.src = `/api/pdf?path=${encodeURIComponent(pDoc.path)}&pagina=${pDoc.pagina + 1}&dpi=${pDoc.dpi}`;
    }
  };
  img.onerror = () => {
    $("pInfo").innerHTML = '<b style="color:var(--red)">non riesco a rendere questa pagina</b>';
  };
  img.src = url;
  stage.scrollTop = 0;
}

function pVai(delta) {
  if (!pDoc.pagine) return;
  const n = Math.min(pDoc.pagine, Math.max(1, pDoc.pagina + delta));
  if (n === pDoc.pagina) return;
  pDoc.pagina = n;
  pMostra();
}

function pZoom(fattore) {
  const nuova = Math.min(3, Math.max(0.5, pDoc.zoom * fattore));
  if (Math.abs(nuova - pDoc.zoom) < 0.01) return;
  pDoc.zoom = nuova;
  pMostra();
}

function pAdatta() {
  pDoc.zoom = 1;
  pMostra();
}

function closePdfViewer() {
  $("pdfViewer").hidden = true;
  document.body.classList.remove("v-open");
  $("pImg").removeAttribute("src");
}

$("pBack").onclick = closePdfViewer;
$("pPrev").onclick = () => pVai(-1);
$("pNext").onclick = () => pVai(1);
$("pZoomIn").onclick = () => pZoom(1.25);
$("pZoomOut").onclick = () => pZoom(0.8);
$("pFit").onclick = pAdatta;
$("pDownload").onclick = () => {
  if (pDoc.path) window.location = downloadUrl(pDoc.path);
};
$("pFull").onclick = () => {
  const el = $("pdfViewer");
  try {
    if (!document.fullscreenElement) el.requestFullscreen?.();
    else document.exitFullscreen?.();
  } catch {
    /* su alcuni browser mobili non è permesso: pazienza, il pannello è già a tutto schermo */
  }
};

addEventListener("keydown", (e) => {
  if ($("pdfViewer").hidden) return;
  if (e.key === "Escape") {
    closePdfViewer();
    return;
  }
  if (e.key === "ArrowLeft" || e.key === "PageUp") pVai(-1);
  else if (e.key === "ArrowRight" || e.key === "PageDown") pVai(1);
  else if (e.key === "+" || e.key === "=") pZoom(1.25);
  else if (e.key === "-" || e.key === "_") pZoom(0.8);
  else if (e.key === "0" || e.key === "f" || e.key === "F") pAdatta();
});

/* ===================== LETTORE IMMAGINI (lightbox) =====================
 * Cosa fa: apre un'immagine a tutto schermo, mostra i metadati veri (pixel, peso, formato, data),
 * permette di passare alle ALTRE immagini della stessa cartella, di ingrandire (pulsanti, rotellina,
 * doppio clic, due dita), di ruotare, di andare in schermo intero e di scaricare o eliminare.
 *
 * La geometria è una sola: l'immagine è posizionata con `transform: translate(x,y) scale(s)`
 * dentro uno stage `overflow: hidden` — così pan e zoom seguono il dito e la pagina sotto non si
 * muove. `fit()` calcola la scala che adatta l'immagine allo stage; 1:1 e 2× sono scale esplicite.
 */
let viewerPath = null;
let viewerList = [];      // immagini della cartella corrente (galleria)
let viewerIndex = -1;
let vScale = 1, vFit = true, vRot = 0, vX = 0, vY = 0;
let vNatural = { w: 0, h: 0 };
let vMime = "", vPeso = 0, vData = 0;
let vPuntatori = new Map();  // dita/mouse attivi sullo stage (pan e pizzico)
let vPinchBase = null;       // stato iniziale del gesto a due dita
let vUltimoTap = 0;
let vFull = false;

function vStageBox() {
  const st = $("vStage");
  return { w: st.clientWidth, h: st.clientHeight };
}

/** Scala di «adatta»: l'immagine sta dentro lo stage (mai ingrandita oltre il 100%). */
function vFitScale() {
  const { w, h } = vStageBox();
  if (!vNatural.w || !vNatural.h || !w || !h) return 1;
  const ruotata = vRot % 180 !== 0;
  const larg = ruotata ? vNatural.h : vNatural.w;
  const alt = ruotata ? vNatural.w : vNatural.h;
  return Math.min(1, w / larg, h / alt);
}
function vApplica() {
  const img = $("vImg");
  if (!img) return;
  const s = vFit ? vFitScale() : vScale;
  // Con la rotazione dispari larghezza e altezza si scambiano: il centraggio ne tiene conto.
  const ruotata = vRot % 180 !== 0;
  const larg = (ruotata ? vNatural.h : vNatural.w) * s;
  const alt = (ruotata ? vNatural.w : vNatural.h) * s;
  if (vFit) {
    const { w, h } = vStageBox();
    vX = (w - larg) / 2;
    vY = (h - alt) / 2;
  }
  // La rotazione avviene attorno all'angolo in alto a sinistra del box (transform-origin 0 0):
  // senza la compensazione qui sotto, a 90° e 180° l'immagine finisce fuori dallo stage.
  const compenso = { 0: [0, 0], 90: [vNatural.h * s, 0], 180: [vNatural.w * s, vNatural.h * s], 270: [0, vNatural.w * s] }[vRot] || [0, 0];
  img.style.transform =
    `translate(${Math.round(vX + compenso[0])}px, ${Math.round(vY + compenso[1])}px) rotate(${vRot}deg) scale(${s})`;
  img.style.transformOrigin = "0 0";
  const b = $("vFit");
  if (b) b.textContent = vFit ? "adatta" : Math.round((vScale / (vFitScale() || 1)) * 100) + "%";
}

function vClampPan() {
  const { w, h } = vStageBox();
  const s = vFit ? vFitScale() : vScale;
  const ruotata = vRot % 180 !== 0;
  const larg = (ruotata ? vNatural.h : vNatural.w) * s;
  const alt = (ruotata ? vNatural.w : vNatural.h) * s;
  // se l'immagine è più piccola dello stage resta centrata; altrimenti non si stacca dai bordi
  const minX = larg <= w ? (w - larg) / 2 : w - larg;
  const maxX = larg <= w ? (w - larg) / 2 : 0;
  const minY = alt <= h ? (h - alt) / 2 : h - alt;
  const maxY = alt <= h ? (h - alt) / 2 : 0;
  vX = Math.min(maxX, Math.max(minX, vX));
  vY = Math.min(maxY, Math.max(minY, vY));
}

/** Zoom verso un punto dello stage (il punto sotto il dito resta fermo). */
function vZoomA(nuovaScala, cx, cy) {
  const { w, h } = vStageBox();
  const s = vFit ? vFitScale() : vScale;
  const px = cx == null ? w / 2 : cx;
  const py = cy == null ? h / 2 : cy;
  const k = nuovaScala / s;
  vX = px - k * (px - vX);
  vY = py - k * (py - vY);
  vFit = false;
  vScale = Math.max(0.05, Math.min(16, nuovaScala));
  vClampPan();
  vApplica();
}

function vAdatta() {
  vFit = true;
  vApplica();
}

function vRuota() {
  vRot = (vRot + 90) % 360;
  vAdatta();
  vSetInfo();
}

/** Ciclo dei comodi tre stati: adatta → 1:1 → 2× → adatta. */
function vCicloZoom(cx, cy) {
  const fitS = vFitScale();
  if (vFit) return vZoomA(1, cx, cy);
  if (Math.abs(vScale - 1) < 0.01) return vZoomA(2, cx, cy);
  return vAdatta();
}

function vSetInfo(extra) {
  const el = $("vInfo");
  if (!el) return;
  const img = $("vImg");
  const pezzi = [];
  if (img && img.naturalWidth) pezzi.push(`<b>${vNatural.w}×${vNatural.h}</b> px`);
  pezzi.push(escHtml(vMime || ""));
  pezzi.push(escHtml(String(vPeso ? fmtSize(vPeso) : "—")));
  if (vData) pezzi.push(escHtml(new Date(vData).toLocaleString("it-IT")));
  if (vRot) pezzi.push(`ruotata ${vRot}°`);
  if (extra) pezzi.push(escHtml(extra));
  pezzi.push("<span style=\"opacity:.7\">rotellina o due dita per ingrandire · trascina per spostarti</span>");
  el.innerHTML = pezzi.join(" · ");
}
/** Immagini della cartella indicata: sono la galleria (frecce ← → e swipe). */
async function vCaricaGalleria(dir) {
  try {
    const r = await fetch("/api/files?path=" + encodeURIComponent(dir || ""));
    const j = await r.json();
    if (!r.ok) return [];
    return (j.entries || [])
      .filter((e) => e.type === "file" && isImage(e.name))
      .map((e) => jr(j.path || "", e.name))
      .sort((a, b) => a.localeCompare(b, "it", { numeric: true }));
  } catch {
    return [];
  }
}

async function openViewer(rel, lista) {
  $("viewer").hidden = false;
  document.body.classList.add("v-open");
  // la cartella dell'immagine: se non arriva una lista esplicita, la galleria è quella
  const dir = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
  viewerList = Array.isArray(lista) && lista.length ? lista : await vCaricaGalleria(dir);
  if (!viewerList.includes(rel)) viewerList = [...viewerList, rel];
  await vMostra(rel);
}

async function vMostra(rel) {
  const img = $("vImg");
  // le dimensioni note si azzerano: appartengono all'immagine precedente e restare con quelle
  // mostrerebbe pixel sbagliati fino alla fine del caricamento
  vNatural = { w: 0, h: 0 };
  $("vName").textContent = rel.split("/").pop();
  $("vName").title = rel;
  viewerIndex = viewerList.indexOf(rel);
  const n = viewerList.length;
  $("vCount").textContent = n > 1 ? `${viewerIndex + 1} di ${n}` : "";
  vRot = 0;
  vFit = true;
  // I byte arrivano da /api/image: il formato è verificato dai magic number, non dall'estensione.
  // Il primo caricamento passa da ?meta=1 per sapere PESO e FORMATO veri (e per avere il motivo
  // esatto se il file non è un'immagine o è troppo grande per l'anteprima).
  $("vInfo").textContent = "carico…";
  try {
    const mr = await fetch(`/api/image?meta=1&path=${encodeURIComponent(rel)}`);
    const mj = await mr.json().catch(() => ({}));
    if (!mr.ok || !mj.ok) {
      $("vInfo").innerHTML = `<b style="color:var(--red)">${escHtml(mj.error || "non è un'immagine leggibile")}</b>`;
      img.removeAttribute("src");
      return;
    }
    vMime = mj.mime || "";
    vPeso = mj.size || 0;
    vData = mj.mtime || 0;
    viewerPath = mj.path || rel;
    img.alt = rel.split("/").pop();
    img.onload = () => {
      vNatural = { w: img.naturalWidth, h: img.naturalHeight };
      vAdatta();
      vSetInfo(vPeso > 8 * 1024 * 1024 ? "immagine grande: l'anteprima può essere lenta" : "");
      // la successiva si prepara in anticipo: con le frecce il cambio è immediato
      const dopo = viewerList[viewerIndex + 1];
      if (dopo) { const pre = new Image(); pre.src = `/api/image?path=${encodeURIComponent(dopo)}`; }
    };
    img.onerror = () => { $("vInfo").innerHTML = '<b style="color:var(--red)">questo file non sembra un\'immagine leggibile</b>'; };
    img.src = `/api/image?path=${encodeURIComponent(rel)}`;
  } catch (err) {
    $("vInfo").innerHTML = `<b style="color:var(--red)">errore nel caricamento: ${escHtml(String(err?.message || err))}</b>`;
  }
}

function vVai(delta) {
  if (viewerList.length < 2) return;
  const i = (viewerIndex + delta + viewerList.length) % viewerList.length;
  vMostra(viewerList[i]);
}

function closeViewer() {
  $("viewer").hidden = true;
  document.body.classList.remove("v-open");
  const img = $("vImg");
  img.removeAttribute("src");
  img.style.transform = "";
  vPuntatori.clear();
  vPinchBase = null;
  if (vFull) setVFull(false);
  if (viewerPath) {
    // teniamo allineata la vista file (e la galleria) a ciò che si è appena visto
    currentDir = currentDir || "";
  }
  viewerPath = null;
  viewerList = [];
  viewerIndex = -1;
  vRot = 0;
}

function setVFull(on) {
  const box = $("viewer");
  vFull = on;
  if (!box) return;
  if (on && box.requestFullscreen) box.requestFullscreen().catch(() => { vFull = false; });
  else if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => {});
  const b = $("vFull");
  if (b) { b.textContent = on ? "⤡" : "⛶"; b.title = on ? "Esci da schermo intero (F)" : "Schermo intero (F)"; }
}

/* --- gesture sullo stage: pan con un dito, pizzico con due, doppio tap per lo zoom --- */
function vDistanza() {
  const [a, b] = [...vPuntatori.values()];
  return Math.hypot(a.x - b.x, a.y - b.y);
}
function vCentro() {
  const [a, b] = [...vPuntatori.values()];
  const r = $("vStage").getBoundingClientRect();
  return { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top };
}
$("vStage").addEventListener("pointerdown", (e) => {
  if ($("viewer").hidden) return;
  $("vStage").setPointerCapture?.(e.pointerId);
  vPuntatori.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: vX, y0: vY, cx: e.clientX, cy: e.clientY });
  if (vPuntatori.size === 2) {
    vPinchBase = { d: vDistanza(), scala: vFit ? vFitScale() : vScale };
  }
  $("vStage").classList.add("panning");
});
$("vStage").addEventListener("pointermove", (e) => {
  const p = vPuntatori.get(e.pointerId);
  if (!p) return;
  const prima = [...vPuntatori.values()];
  p.x = e.clientX;
  p.y = e.clientY;
  if (vPuntatori.size === 1) {
    if (vFit) vZoomA(vFitScale(), null, null); // uscire da «adatta» per poter spostare
    vX = p.x0 + (e.clientX - p.cx);
    vY = p.y0 + (e.clientY - p.cy);
    vClampPan();
    vApplica();
    return;
  }
  if (vPuntatori.size === 2 && vPinchBase && prima.length === 2) {
    const c = vCentro();
    const d = vDistanza();
    if (vPinchBase.d > 0) vZoomA((vPinchBase.scala * d) / vPinchBase.d, c.x, c.y);
  }
});
function vRilascia(e) {
  if (!vPuntatori.has(e.pointerId)) return;
  const solo = vPuntatori.size === 1;
  vPuntatori.delete(e.pointerId);
  if (vPuntatori.size < 2) vPinchBase = null;
  if (!vPuntatori.size) $("vStage").classList.remove("panning");
  // doppio tap / doppio clic: cicla adatta → 1:1 → 2× (su telefono è il gesto che tutti provano)
  if (solo) {
    const ora = Date.now();
    if (ora - vUltimoTap < 320) {
      vUltimoTap = 0;
      const r = $("vStage").getBoundingClientRect();
      vCicloZoom(e.clientX - r.left, e.clientY - r.top);
    } else {
      vUltimoTap = ora;
    }
  }
}
$("vStage").addEventListener("pointerup", vRilascia);
$("vStage").addEventListener("pointercancel", vRilascia);
$("vStage").addEventListener("wheel", (e) => {
  if ($("viewer").hidden) return;
  e.preventDefault();
  const r = $("vStage").getBoundingClientRect();
  const s = vFit ? vFitScale() : vScale;
  vZoomA(s * (e.deltaY < 0 ? 1.12 : 0.89), e.clientX - r.left, e.clientY - r.top);
}, { passive: false });
// swipe orizzontale con un dito quando l'immagine è adattata: cambia immagine
let vSwipe = null;
$("vStage").addEventListener("touchstart", (e) => {
  if (e.touches.length === 1) vSwipe = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
  else vSwipe = null;
}, { passive: true });
$("vStage").addEventListener("touchend", (e) => {
  if (!vSwipe || !vFit) return;
  const t = e.changedTouches[0];
  const dx = t.clientX - vSwipe.x;
  const dy = t.clientY - vSwipe.y;
  const dt = Date.now() - vSwipe.t;
  vSwipe = null;
  if (dt < 600 && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) vVai(dx < 0 ? 1 : -1);
}, { passive: true });

$("vBack").onclick = () => { closeViewer(); loadDir(currentDir); };
$("vPrev").onclick = () => vVai(-1);
$("vNext").onclick = () => vVai(1);
$("vRotate").onclick = () => vRuota();
$("vFit").onclick = () => vCicloZoom();
$("vZoomIn").onclick = () => vZoomA((vFit ? vFitScale() : vScale) * 1.25);
$("vZoomOut").onclick = () => vZoomA((vFit ? vFitScale() : vScale) / 1.25);
$("vFull").onclick = () => setVFull(!vFull);
$("vNewTab").onclick = () => { if (viewerPath) window.open(`/api/image?path=${encodeURIComponent(viewerPath)}`, "_blank"); };
$("vDownload").onclick = () => { if (viewerPath) window.location = downloadUrl(viewerPath); };
$("vDelete").onclick = async () => {
  if (!viewerPath) return;
  const path = viewerPath;
  if (!confirm("Cancellare " + path + " ?")) return;
  const r = await fetch("/api/file/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path }) });
  const j = await r.json();
  if (!r.ok) return alert(j.error || "errore");
  const resta = viewerList.filter((p) => p !== path);
  if (!resta.length) { closeViewer(); loadDir(currentDir); return; }
  viewerList = resta;
  await vMostra(viewerList[Math.min(viewerIndex, resta.length - 1)]);
};
addEventListener("resize", () => { if (!$("viewer").hidden) vApplica(); });
addEventListener("keydown", (e) => {
  if ($("viewer").hidden) return;
  if (e.key === "Escape") { closeViewer(); loadDir(currentDir); return; }
  if (e.key === "ArrowLeft") vVai(-1);
  else if (e.key === "ArrowRight") vVai(1);
  else if (e.key === "+" || e.key === "=") $("vZoomIn").click();
  else if (e.key === "-" || e.key === "_") $("vZoomOut").click();
  else if (e.key === "0" || e.key === "f" || e.key === "F") { if (e.key === "0") vAdatta(); else setVFull(!vFull); }
  else if (e.key === "r" || e.key === "R") vRuota();
});

/* ===================== LETTURA AD ALTA VOCE (TTS) =====================
 * Il motore è sul SERVER (piper, offline, voci neurali italiane): il browser riceve UNA traccia
 * mp3 e i tempi di ogni paragrafo. Da lì vengono le due forme:
 *  - la BARRA sotto un messaggio, per riascoltare una risposta lunga (soprattutto da telefono);
 *  - il LETTORE a schermo intero per un capitolo .md, dove il paragrafo in ascolto si accende e
 *    si può saltare a un punto cliccandolo.
 *
 * Tre scelte che spiegano il codice sotto:
 *  1. la generazione è LUNGA (un capitolo: minuti) → il lavoro parte e si segue, non si aspetta;
 *  2. il primo ▶ lo preme SEMPRE una persona: su iOS un play() che arriva da un timer non parte,
 *     e una lettura che non parte sembra rotta;
 *  3. la velocità si applica con playbackRate, non rigenerando l'audio: la stessa traccia serve
 *     0,75× come 2×, e la cache resta valida.
 */
let ttsVociCache = null;
let ttsPrefs = { voce: "serena", velocita: 1 };
let ttsUltimoFile = "";
let ttsAttivo = null; // il player in uso: { tipo, manifest, indice, paragrafi, ... }
const VELOCITA = [0.75, 1, 1.25, 1.5, 1.75, 2];

const ttsAudio = () => $("ttsAudio");

function ttsTempo(s) {
  if (!Number.isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, "0")}`;
}

/** Nome del file da scaricare: titolo leggibile, codice breve della traccia, estensione vera. */
function ttsNomeDownload(manifest, titolo) {
  const base = String(titolo || "lettura")
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/[^\w\u00C0-\u024F .-]+/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .toLowerCase() || "lettura";
  const est = (/\.[a-z0-9]+$/i.exec(String(manifest?.audio || "")) || [".mp3"])[0];
  return `${base}-${String(manifest?.id || "").slice(0, 6)}${est}`;
}

/** Voci e preferenze dal server: una lettura sola, poi restano in memoria. */
async function ttsCarica(force) {
  if (ttsVociCache && !force) return { voci: ttsVociCache, prefs: ttsPrefs };
  const r = await fetch("/api/tts");
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "motore di lettura non disponibile");
  ttsVociCache = j.voci || [];
  ttsPrefs = j.prefs || ttsPrefs;
  ttsUltimoFile = j.prefs?.ultimoFile || "";
  return { voci: ttsVociCache, prefs: ttsPrefs, motore: j.motore };
}

/**
 * Pulsantino 🎧 della riga di file manager: legge il file ad alta voce senza aprirlo.
 * `stopPropagation` perché la riga intera apre l'editor: leggere non è modificare.
 */
function ttsPulsantino(rel, nome) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "projstar";
  b.textContent = "🎧";
  b.title = `Leggi «${rel}» ad alta voce`;
  b.setAttribute("aria-label", b.title);
  b.onclick = (e) => {
    e.stopPropagation();
    ttsApriLettore({ path: rel, titolo: nome || rel.split("/").pop() });
  };
  return b;
}

/** Menu «lettura» del pannello features: la voce preferita vale per tutti i lettori. */
async function ttsPopolaMenuFeatures() {
  const sel = $("ttsVoceSel");
  const ultimo = $("ttsUltimoBtn");
  if (!sel) return;
  try {
    await ttsCarica(true);
  } catch {
    sel.innerHTML = '<option value="">motore non disponibile</option>';
    return;
  }
  sel.innerHTML = ttsOpzioniVoci(ttsPrefs.voce);
  sel.onchange = () => {
    ttsPrefs.voce = sel.value;
    ttsSalvaPrefs();
    const v = (ttsVociCache || []).find((x) => x.id === sel.value);
    toast(`voce: ${v?.nome || sel.value}`, "ok");
  };
  if (ultimo) {
    ultimo.disabled = !ttsUltimoFile;
    ultimo.onclick = () => {
      setFeatPanel(false);
      if (!ttsUltimoFile) return toast("nessun file ancora letto", "err");
      ttsApriLettore({ path: ttsUltimoFile, titolo: ttsUltimoFile.split("/").pop() });
    };
  }
}

/** Menu delle voci: quelle non disponibili (modello mancante) restano visibili ma disattivate. */
function ttsOpzioniVoci(selezionata) {
  const voci = ttsVociCache || [];
  return voci
    .map((v) => `<option value="${escAttr(v.id)}"${v.id === selezionata ? " selected" : ""}${v.disponibile ? "" : " disabled"}>${escHtml(v.nome)}${v.disponibile ? "" : " — non installata"}</option>`)
    .join("");
}

function ttsMenuVelocita(selezionata) {
  return VELOCITA.map((v) => `<option value="${v}"${Math.abs(v - selezionata) < 0.01 ? " selected" : ""}>${v}×</option>`).join("");
}

/**
 * Genera la lettura di un testo (o di un file) e racconta l'avanzamento.
 * Ritorna il manifest, oppure null se qualcosa è andato storto (l'errore lo mostra `onStato`).
 */
async function ttsGenera({ testo, path, voce, onStato }) {
  let r;
  try {
    r = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ testo, path, voce }),
    });
  } catch (err) {
    onStato({ stato: "errore", testo: "il server non risponde: " + (err?.message || err) });
    return null;
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    onStato({ stato: "errore", testo: j.error || `errore ${r.status}` });
    return null;
  }
  onStato({ stato: "in-corso", fatti: 0, totali: 0 });
  for (let giro = 0; giro < 1200; giro++) {
    await new Promise((res) => setTimeout(res, 1500));
    const rr = await fetch(`/api/tts/job?chiave=${encodeURIComponent(j.chiave)}`);
    const jj = await rr.json().catch(() => ({}));
    if (!rr.ok) {
      onStato({ stato: "errore", testo: jj.error || "lavoro non più disponibile (server riavviato?)" });
      return null;
    }
    if (jj.stato === "pronto") {
      onStato({ stato: "pronto", manifest: jj.manifest });
      return jj.manifest;
    }
    if (jj.stato === "errore") {
      onStato({ stato: "errore", testo: jj.errore || "sintesi non riuscita" });
      return null;
    }
    onStato({ stato: "in-corso", fatti: jj.fatti, totali: jj.totali });
  }
  onStato({ stato: "errore", testo: "attesa troppo lunga: riprova con una voce più veloce (paola, riccardo)" });
  return null;
}

/** Ferma la lettura in corso e libera il player precedente (uno alla volta: due voci insieme no). */
function ttsFerma() {
  const a = ttsAudio();
  try {
    a.pause();
    a.removeAttribute("src");
    a.load();
  } catch {}
  if (ttsAttivo?.tipo === "inline") ttsAttivo.contenitore.hidden = true;
  if (ttsAttivo) ttsAttivo.fermo = true;
  ttsAttivo = null;
}

/**
 * Barra di lettura compatta, da mettere sotto un messaggio.
 * Il testo da leggere arriva dal messaggio stesso: nessun file da scegliere.
 */
function ttsPlayerInline(contenitore, { testo, titolo = "risposta" }) {
  ttsFerma();
  // `ttsFerma()` nasconde il contenitore del player che sta chiudendo: se è PROPRIO questo
  // (si è cliccato «ascolta» due volte sullo stesso messaggio) la barra appena creata resterebbe
  // invisibile e l'audio muto. Il contenitore si riapre DOPO aver fermato il vecchio player.
  contenitore.hidden = false;
  contenitore.innerHTML = "";
  const bar = document.createElement("div");
  bar.className = "ttsbar";
  bar.dataset.stato = "attesa";
  bar.innerHTML =
    '<button class="ttsplay" type="button" title="Ascolta / pausa" aria-label="Ascolta">▶</button>' +
    '<input class="ttsseek" type="range" min="0" max="1000" value="0" aria-label="Posizione nella lettura" />' +
    '<span class="ttstime">0:00 / 0:00</span>' +
    `<select class="ttsvoce" title="Voce" aria-label="Voce">${ttsOpzioniVoci(ttsPrefs.voce)}</select>` +
    `<select class="ttsvel" title="Velocità di lettura" aria-label="Velocità">${ttsMenuVelocita(ttsPrefs.velocita)}</select>` +
    '<a class="ttsdl" hidden download title="Scarica l&apos;audio di questa risposta" aria-label="Scarica l&apos;audio">⤓</a>' +
    '<span class="ttsstato">preparo la voce…</span>';
  contenitore.appendChild(bar);

  const ui = {
    tipo: "inline",
    contenitore,
    bar,
    play: bar.querySelector(".ttsplay"),
    seek: bar.querySelector(".ttsseek"),
    tempo: bar.querySelector(".ttstime"),
    stato: bar.querySelector(".ttsstato"),
    voce: bar.querySelector(".ttsvoce"),
    vel: bar.querySelector(".ttsvel"),
    dl: bar.querySelector(".ttsdl"),
    manifest: null,
    sorgente: { testo, titolo },
    fermo: false,
  };
  ui.play.disabled = true;
  ui.play.onclick = () => ttsAlterna(ui);
  ui.seek.oninput = () => {
    const a = ttsAudio();
    if (ui.manifest && Number.isFinite(a.duration)) a.currentTime = (Number(ui.seek.value) / 1000) * a.duration;
  };
  ui.voce.onchange = () => {
    ttsPrefs.voce = ui.voce.value;
    ttsSalvaPrefs();
    ttsRicarica(ui);
  };
  ui.vel.onchange = () => {
    ttsPrefs.velocita = Number(ui.vel.value);
    ttsAudio().playbackRate = ttsPrefs.velocita;
    ttsSalvaPrefs();
  };
  ttsAttivo = ui;
  ttsRicarica(ui);
  return ui;
}

/** (Ri)genera la lettura per un player: usata all'apertura e quando si cambia voce. */
async function ttsRicarica(ui) {
  ui.fermo = false;
  ui.play.disabled = true;
  ui.manifest = null;
  ui.bar.dataset.stato = "attesa";
  // niente scaricabile finché la traccia nuova non è pronta: il link della voce precedente
  // punterebbe a un audio che non è quello che si sta per ascoltare
  if (ui.dl) ui.dl.hidden = true;
  const manifest = await ttsGenera({
    ...ui.sorgente,
    voce: ttsPrefs.voce,
    onStato: (s) => {
      if (ui.fermo || ui !== ttsAttivo) return;
      if (s.stato === "in-corso") {
        ui.stato.textContent = s.totali
          ? `⏳ sintetizzo: ${s.fatti}/${s.totali} paragrafi…`
          : "⏳ preparo la voce…";
      } else if (s.stato === "errore") {
        ui.bar.dataset.stato = "errore";
        ui.stato.textContent = "✗ " + s.testo;
      }
    },
  });
  if (!manifest || ui.fermo || ui !== ttsAttivo) return;
  ttsMontalo(ui, manifest, { paragrafi: false });
}

/** Collega un manifest a un player: traccia pronta, comandi attivi. */
function ttsMontalo(ui, manifest, { paragrafi = false } = {}) {
  ui.manifest = manifest;
  const a = ttsAudio();
  a.src = manifest.url;
  a.playbackRate = ttsPrefs.velocita;
  ui.bar.dataset.stato = "pronto";
  ui.play.disabled = false;
  ui.stato.textContent = `${manifest.voceNome} · ${ttsTempo(manifest.durata)}${manifest.cache === "riusata" ? " · già pronta" : ""} — premi ▶`;
  // il lettore a schermo intero non ha barra di avanzamento né contatore (li mostra la sua barra
  // in alto): solo il player compatto in chat li ha, quindi si aggiornano se ci sono
  if (ui.tempo) ui.tempo.textContent = `0:00 / ${ttsTempo(manifest.durata)}`;
  // Scarica: si punta DIRETTAMENTE alla traccia in cache (`download` su stessa origine la salva
  // col nome dato). Niente copia in media/audio e niente chiamata a /api/tts/export: quella
  // esiste per il lettore a schermo intero, che vuole un file suo con un nome scelto.
  if (ui.dl) {
    ui.dl.href = manifest.url;
    ui.dl.download = ttsNomeDownload(manifest, ui.sorgente?.titolo);
    ui.dl.hidden = false;
  }
  if (paragrafi) ttsDisegnaParagrafi(ui);
}

/** Testo del capitolo a schermo, un paragrafo per riga, cliccabile per saltare lì. */
function ttsDisegnaParagrafi(ui) {
  const box = $("tText");
  box.innerHTML = "";
  ui.paragrafi = [];
  for (const s of ui.manifest.segmenti) {
    const p = document.createElement("p");
    p.className = "ttspar";
    const n = document.createElement("span");
    n.className = "ttsn";
    n.textContent = `${s.i + 1} · ${ttsTempo(s.inizio)}`;
    const t = document.createElement("span");
    t.textContent = s.testo;
    p.appendChild(n);
    p.appendChild(t);
    p.onclick = () => {
      // niente `ui.indice = s.i` a mano: l'indice lo ricalcola `ttsEvidenzia` dalla posizione,
      // altrimenti il confronto «indice invariato» salta l'aggiornamento della classe e resta
      // acceso il paragrafo precedente (difetto visto in prova)
      ttsAudio().currentTime = s.inizio + 0.01;
      ttsEvidenzia(ui);
      if (ttsAudio().paused) ttsAlterna(ui);
    };
    box.appendChild(p);
    ui.paragrafi.push(p);
  }
  $("tCount").textContent = `${ui.manifest.segmenti.length} paragrafi · ${ttsTempo(ui.manifest.durata)}`;
}

function ttsAlterna(ui) {
  const a = ttsAudio();
  if (!ui.manifest) return;
  if (a.paused) {
    // la traccia caricata è quella del player attivo? se no, si ricarica prima di suonare
    if (!String(a.src || "").includes(ui.manifest.id)) a.src = ui.manifest.url;
    a.playbackRate = ttsPrefs.velocita;
    a.play().then(() => {
      ui.play.textContent = "❚❚";
    }).catch((err) => {
      ui.bar.dataset.stato = "errore";
      ui.stato.textContent = "✗ non riesco a riprodurre: " + (err?.message || err);
    });
  } else {
    a.pause();
    ui.play.textContent = "▶";
  }
}

/** Individua il paragrafo in ascolto e, se serve, lo porta in vista. */
function ttsEvidenzia(ui) {
  if (!ui?.paragrafi?.length) return;
  const t = ttsAudio().currentTime;
  let idx = ui.indice ?? 0;
  const segs = ui.manifest.segmenti;
  // ricerca binaria: un capitolo ha centinaia di segmenti, e timeupdate scatta ~4 volte al secondo
  let lo = 0;
  let hi = segs.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (t < segs[mid].inizio) hi = mid - 1;
    else if (t >= segs[mid].fine) lo = mid + 1;
    else {
      idx = mid;
      break;
    }
  }
  if (idx === ui.indice) {
    // il paragrafo non è cambiato, ma il tempo sì: l'informazione di servizio si aggiorna lo stesso
    const info = $("tInfo");
    if (info && !/^(✗|traccia salvata|lettura finita)/.test(info.textContent || "")) {
      info.textContent = `paragrafo ${idx + 1} di ${segs.length} · ${ttsTempo(t)} / ${ttsTempo(ui.manifest.durata)}`;
    }
    return;
  }
  ui.paragrafi[ui.indice]?.classList.remove("on");
  ui.indice = idx;
  const el = ui.paragrafi[idx];
  if (el) {
    el.classList.add("on");
    // si segue la lettura solo se il paragrafo è uscito dalla vista: chi sta rileggendo un punto
    // sopra non viene strappato via a ogni paragrafo (stesso patto dell'autoscroll in chat)
    const stage = $("tStage");
    const r = el.getBoundingClientRect();
    const v = stage.getBoundingClientRect();
    if (r.top < v.top + 40 || r.bottom > v.bottom - 40) el.scrollIntoView({ block: "center", behavior: "smooth" });
  }
  $("tInfo").textContent = `paragrafo ${idx + 1} di ${segs.length} · ${ttsTempo(ttsAudio().currentTime)} / ${ttsTempo(ui.manifest.durata)}`;
}

/** Preferenze (voce e velocità) sul server: sopravvivono al riavvio e valgono per tutti i lettori. */
function ttsSalvaPrefs() {
  fetch("/api/tts/prefs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ voce: ttsPrefs.voce, velocita: ttsPrefs.velocita }),
  }).catch(() => {});
}

/**
 * Lettore a schermo intero per un capitolo: `path` (file sul server) oppure `testo`.
 * Il testo mostrato è QUELLO CHE SI SENTE (paragrafi già ripuliti dal markdown dal server):
 * quello che leggi è quello che ascolti, senza asterischi né backtick da indovinare.
 */
async function ttsApriLettore({ path, testo, titolo } = {}) {
  ttsFerma();
  try {
    await ttsCarica();
  } catch (err) {
    toast(err?.message || "motore di lettura non disponibile", "err");
    return;
  }
  const v = $("ttsViewer");
  v.hidden = false;
  $("tName").textContent = titolo || (path ? path.split("/").pop() : "lettura");
  $("tCount").textContent = "";
  $("tText").innerHTML = "";
  $("tInfo").textContent = "preparo la voce…";
  $("tVoce").innerHTML = ttsOpzioniVoci(ttsPrefs.voce);
  $("tRate").textContent = ttsPrefs.velocita + "×";
  $("tPlay").textContent = "▶";

  const ui = {
    tipo: "lettore",
    bar: $("ttsViewer").querySelector(".vbar"),
    play: $("tPlay"),
    stato: $("tInfo"),
    manifest: null,
    indice: -1,
    paragrafi: [],
    sorgente: { path, testo, titolo },
    fermo: false,
  };
  ttsAttivo = ui;
  const manifest = await ttsGenera({
    path,
    testo,
    voce: ttsPrefs.voce,
    onStato: (s) => {
      if (ui.fermo || ui !== ttsAttivo) return;
      if (s.stato === "in-corso") {
        $("tInfo").textContent = s.totali
          ? `⏳ sintetizzo: ${s.fatti}/${s.totali} paragrafi… (più la voce è curata, più ci vuole)`
          : "⏳ preparo la voce…";
      } else if (s.stato === "errore") {
        $("tInfo").textContent = "✗ " + s.testo;
      }
    },
  });
  if (!manifest || ui.fermo || ui !== ttsAttivo) return;
  ttsMontalo(ui, manifest, { paragrafi: true });
  $("tInfo").textContent = `${manifest.voceNome} · ${manifest.segmenti.length} paragrafi · ${ttsTempo(manifest.durata)} · ${manifest.cache === "riusata" ? "già pronta" : "generata ora"} — premi ▶`;
}

function ttsChiudiLettore() {
  const v = $("ttsViewer");
  v.hidden = true;
  if (ttsAttivo?.tipo === "lettore") ttsFerma();
}

// ---- eventi dell'elemento audio: uno solo per tutta la dashboard ----
(() => {
  const a = ttsAudio();
  a.addEventListener("timeupdate", () => {
    const ui = ttsAttivo;
    if (!ui?.manifest) return;
    const durata = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : ui.manifest.durata;
    if (ui.seek && ui.tempo) {
      ui.seek.value = String(Math.round((a.currentTime / durata) * 1000));
      ui.tempo.textContent = `${ttsTempo(a.currentTime)} / ${ttsTempo(durata)}`;
    }
    if (ui.tipo === "lettore") ttsEvidenzia(ui);
  });
  a.addEventListener("ended", () => {
    const ui = ttsAttivo;
    if (!ui) return;
    ui.play.textContent = "▶";
    if (ui.seek) ui.seek.value = "1000";
    if (ui.tipo === "lettore") $("tInfo").textContent = "lettura finita";
    else ui.stato.textContent = "lettura finita";
  });
  a.addEventListener("error", () => {
    const ui = ttsAttivo;
    if (!ui) return;
    const msg = "✗ traccia non riproducibile";
    if (ui.tipo === "lettore") $("tInfo").textContent = msg;
    else ui.stato.textContent = msg;
  });
})();

/** Salta di `delta` paragrafi (◀◀ / ▶▶ nel lettore). */
function ttsSalta(delta) {
  const ui = ttsAttivo;
  if (ui?.tipo !== "lettore" || !ui.manifest) return;
  const i = Math.max(0, Math.min(ui.manifest.segmenti.length - 1, (ui.indice ?? 0) + delta));
  ttsAudio().currentTime = ui.manifest.segmenti[i].inizio + 0.01;
  ttsEvidenzia(ui);
}

// ---- comandi del lettore ----
$("tBack").onclick = () => ttsChiudiLettore();
$("tPlay").onclick = () => ttsAlterna(ttsAttivo);
$("tPrev").onclick = () => ttsSalta(-1);
$("tNext").onclick = () => ttsSalta(1);
$("tSlow").onclick = () => ttsCambiaVelocita(-0.25);
$("tFast").onclick = () => ttsCambiaVelocita(0.25);
$("tVoce").onchange = () => {
  ttsPrefs.voce = $("tVoce").value;
  ttsSalvaPrefs();
  const ui = ttsAttivo;
  if (ui?.tipo === "lettore") {
    ttsFerma0(ui);
    ttsRicarica(ui);
  }
};
$("tFull").onclick = () => {
  const el = $("ttsViewer");
  if (!document.fullscreenElement) el.requestFullscreen?.().catch(() => {});
  else document.exitFullscreen?.().catch(() => {});
};
$("tExport").onclick = async () => {
  const ui = ttsAttivo;
  if (ui?.manifest?.id) {
    try {
      const r = await fetch("/api/tts/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: ui.manifest.id, nome: (ui.sorgente?.titolo || "lettura").replace(/\.[a-z]+$/i, "") }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "esportazione non riuscita");
      toast(`traccia salvata in ${j.path}`, "ok");
      $("tInfo").innerHTML = `traccia salvata: <b>${escHtml(j.path)}</b> — <a href="${escAttr(j.url)}">scarica</a>`;
    } catch (err) {
      toast(err?.message || "esportazione non riuscita", "err");
    }
  }
};

/** Ferma l'audio SENZA smontare il player: serve prima di rigenerarlo con un'altra voce. */
function ttsFerma0(ui) {
  const a = ttsAudio();
  try {
    a.pause();
    a.removeAttribute("src");
    a.load();
  } catch {}
  ui.play.textContent = "▶";
  ui.fermo = false;
  ui.paragrafi = [];
  ui.indice = -1;
  $("tText").innerHTML = "";
}

function ttsCambiaVelocita(step) {
  const ui = ttsAttivo;
  const idx = VELOCITA.findIndex((v) => Math.abs(v - ttsPrefs.velocita) < 0.01);
  const base = idx < 0 ? 1 : idx;
  const passo = Math.round(step / 0.25); // +1 o −1: un gradino della scala VELOCITA
  const nuovo = VELOCITA[Math.max(0, Math.min(VELOCITA.length - 1, base + passo))];
  ttsPrefs.velocita = nuovo;
  ttsAudio().playbackRate = nuovo;
  $("tRate").textContent = nuovo + "×";
  if (ui?.vel) ui.vel.value = String(nuovo);
  ttsSalvaPrefs();
}

// ---- scorciatoie da tastiera del lettore ----
document.addEventListener("keydown", (e) => {
  if ($("ttsViewer").hidden) return;
  const dentro = e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName);
  if (e.key === "Escape") return ttsChiudiLettore();
  if (dentro) return;
  if (e.key === " ") {
    e.preventDefault();
    return ttsAlterna(ttsAttivo);
  }
  if (e.key === "ArrowLeft") return ttsSalta(-1);
  if (e.key === "ArrowRight") return ttsSalta(1);
  if (e.key === "+" || e.key === "=") return ttsCambiaVelocita(0.25);
  if (e.key === "-" || e.key === "_") return ttsCambiaVelocita(-0.25);
});

/* ====================== COMPATTAZIONE DEL CONTESTO ====================== */
/* Equivalente di /compact della TUI di pi, ma dalla dashboard. E' lossy per il
   contesto (i messaggi vecchi diventano un riassunto); la cronologia completa
   resta nel JSONL della sessione. */
function renderCompactBtn() {
  const b = $("compactBtn");
  if (!b) return;
  b.classList.toggle("on", compacting);
  b.disabled = compacting || $("dot").classList.contains("on");
  b.innerHTML = '<span class="led"></span>' + (compacting ? "compattazione…" : "compatta");
}

async function doCompact() {
  if (compacting) return;
  const pct = lastContext && lastContext.percent != null ? Math.round(lastContext.percent) + "%" : "non noto";
  if (!confirm("Compattare il contesto (adesso al " + pct + ")?\n\nI messaggi vecchi vengono sostituiti da un riassunto, i più recenti restano.\nLa cronologia completa rimane nel file della chat.")) return;
  compacting = true;
  renderCompactBtn();
  try {
    const r = await fetch("/api/compact", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || ("HTTP " + r.status));
    $("err").textContent = "";
    $("streamTxt").textContent = "compattato " + fmt(j.tokensBefore) + " → ~" + fmt(j.tokensAfter);
    $("streamTxt").title = "stima: il conteggio reale arriva con la prossima risposta";
  } catch (e) {
    alert("Compattazione non riuscita: " + e.message);
  } finally {
    compacting = false;
    renderCompactBtn();
  }
}

$("compactBtn").onclick = doCompact;
renderCompactBtn();

/* ===================== LIVE VIEW DEL BROWSER =====================
 * I frame arrivano dalla SSE della dashboard, che fa da ponte verso lo stream di
 * agent-browser: nessuna porta nuova, autenticazione gi\u00e0 presente. */
let liveWatching = false;
let liveControl = "agent";
let liveLastFrame = 0;
let liveLastSeq = 0;
let liveFps = 3;
/** Ultimo stato del ponte (serve a chi deve sapere il viewport corrente o se è connesso). */
let liveStatoLive = {};
/* Stato dell'adattamento del viewport remoto all'area del riquadro (vedi liveAllineaViewport). */
let liveViewportPrima = null;   // viewport che il browser aveva prima di adattarlo
let liveViewportTimer = null;
let liveUltimoViewport = { w: 0, h: 0 };
/** Stato del log prima di entrare in schermo intero (per rimetterlo com'era uscendo). */
let liveLogPrimaFull = null;

/** Il pallino accanto al badge dice in un colpo d'occhio se il canale è vivo: verde = frame in
 *  arrivo, giallo = collegato ma fermo, rosso = errore, grigio = flusso spento. */
function liveAggiornaPallino(live) {
  const d = $("liveDot");
  if (!d) return;
  const stato = !liveWatching ? "off" : live && live.error ? "ko" : live && live.connected ? "on" : "attesa";
  d.className = "livedot " + stato;
  d.title =
    stato === "on" ? `collegato${live && live.fps ? " · " + live.fps : ""}` :
    stato === "attesa" ? "collegamento in corso…" :
    stato === "ko" ? "errore: " + (live && live.error) : "flusso fermo (premi «guarda»)";
}

function applyLive(live, control) {
  if (live) {
    liveStatoLive = live;
    liveWatching = !!live.watching;
    // la barra indirizzi mostra l'URL corrente, senza disturbare chi sta digitando
    const bar = $("liveUrlBar");
    if (bar && live.url && document.activeElement !== bar) bar.value = live.url;
    if (bar) {
      const attiva = (live.tabs || []).find((t) => t.active) || (live.tabs || [])[0];
      bar.title = attiva && attiva.title ? attiva.title + (live.url ? "\n" + live.url : "") : live.url || "";
    }
    const stats = $("liveStats");
    if (live.error) {
      stats.textContent = "\u26a0 " + live.error;
      stats.classList.add("ko");
    } else {
      stats.classList.remove("ko");
    }
    if (live.maxFps) liveFps = live.maxFps;
  }
  liveAggiornaPallino(live || liveStatoLive);
  if (control) liveControl = control;
  // icone ed etichette separate: su telefono resta l'icona, su desktop anche la parola
  $("liveWatchIco").textContent = liveWatching ? "\u23f8" : "\u25b6";
  $("liveWatchLbl").textContent = liveWatching ? " ferma" : " guarda";
  $("liveWatch").title = liveWatching ? "Ferma il flusso dei frame (la pagina resta visibile, si aggiorna solo quando cambia)" : "Avvia il flusso dei frame";
  $("liveControlIco").textContent = liveControl === "human" ? "\u21a9" : "\ud83d\udd90";
  $("liveControlLbl").textContent = liveControl === "human" ? " restituisci" : " prendi il controllo";
  $("liveControl").title = liveControl === "human" ? "Restituisci il controllo all'agente" : "Passa il controllo del browser a te";
  const m = $("liveMode");
  if (m) {
    m.textContent = liveControl === "human" ? "controllo tuo" : "agente";
    m.classList.toggle("human", liveControl === "human");
  }
  // suggerimento contestuale: dove vanno i tasti e a chi sono rivolti i comandi scritti qui
  const hint = $("liveHint");
  if (hint) {
    hint.textContent =
      liveControl === "human"
        ? "controllo tuo: i tasti vanno al browser, i comandi scritti qui all'agente"
        : "i comandi scritti qui riguardano il browser mostrato";
  }
  $("liveStage").classList.toggle("control", liveControl === "human");
  // la riga «scrivi qui / incolla» si vede solo quando guidi tu: nel caso normale non
  // toglie altezza al riquadro del browser
  const tb = $("liveTypeBar");
  if (tb) {
    tb.hidden = liveControl !== "human";
    if (tb.hidden && document.activeElement === $("liveTypeBox")) $("liveTypeBox").blur();
  }
  $("liveEmpty").style.display = liveLastFrame ? "none" : "flex";
}

async function openLive() {
  try {
    const r = await (await fetch("/api/browser/live")).json();
    applyLive(r.live, r.control);
    await loadLastFrame();
  } catch {
    /* niente */
  }
  // Aprire la vista avvia il flusso: si vede subito, senza dover premere «guarda».
  // Il flusso si ferma da solo quando si lascia la vista (vedi showTab).
  if (!liveWatching) {
    try {
      await startWatch();
    } catch {
      /* niente */
    }
  }
  liveAllineaViewport();
}

/** Disegna l'ultimo frame disponibile, così la vista non è vuota su una pagina ferma. */
async function loadLastFrame() {
  try {
    const r = await fetch("/api/browser/live/frame");
    if (r.status !== 200) return;
    const f = (await r.json()).frame;
    if (!f || !f.data) return;
    if (liveLastFrame && f.seq && liveLastSeq >= (f.seq || 0)) return; // c'è già uno più recente
    liveRenderFrame(f);
  } catch {
    /* niente */
  }
}

/** Unico punto in cui il frame viene disegnato (usato dai frame SSE e dall'ultimo frame). */
function liveRenderFrame(f) {
  $("liveImg").src = "data:image/jpeg;base64," + f.data;
  liveLastFrame = Date.now();
  liveLastSeq = f.seq || liveLastSeq;
  const kb = Math.round((f.data.length * 0.75) / 1024);
  const age = f.ageNowMs != null ? f.ageNowMs : f.ageMs;
  // l'età si mostra solo quando è un'informazione: su una pagina ferma un frame di due minuti
  // è normale, e scriverlo sempre farebbe sembrare rotto quello che è solo fermo.
  $("liveStats").textContent =
    `${f.width}×${f.height} · ${kb} KB` +
    (age != null && age > 1500 ? ` · ${Math.round(age / 1000)}s fa` : "") +
    (liveFps ? ` · ${liveFps} fps` : "");
  $("liveStats").classList.remove("ko");
  $("liveEmpty").style.display = "none";
  liveAggiornaPallino(liveStatoLive);
}

async function startWatch() {
  try {
    const r = await fetch("/api/browser/watch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ on: true }),
    });
    const j = await r.json();
    applyLive(j.live, j.control);
    // se non arriva nessun frame entro pochi secondi, il browser non ha una pagina attiva
    const t0 = liveLastFrame;
    setTimeout(() => {
      if (!$("liveEmpty") || liveLastFrame !== t0) return;
      $("liveEmpty").innerHTML =
        "Nessun frame ricevuto: apri una pagina con il tool <code>browser</code> (action=open) e riprova.<br>I frame arrivano quando la pagina cambia.";
    }, 4000);
  } catch (e) {
    $("liveStats").textContent = "errore: " + e.message;
  }
}

async function stopWatch() {
  liveWatching = false;
  try {
    const r = await fetch("/api/browser/watch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ on: false }),
    });
    const j = await r.json();
    applyLive(j.live, j.control);
  } catch {
    /* niente */
  }
}

async function setControl(mode) {
  try {
    const r = await fetch("/api/browser/control", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode }),
    });
    const j = await r.json();
    applyLive(j.live, j.control);
    liveAllineaViewport();
  } catch {
    /* niente */
  }
}

/** Invia uno scorrimento al browser (la rotellina è supportata dallo stream). */
function liveScroll(dx, dy) {
  if (liveControl !== "human") {
    liveChatPush("tool", "per scorrere prendi prima il controllo");
    return;
  }
  liveInvia([
    {
      type: "input_mouse",
      eventType: "mouseWheel",
      x: liveUltimoPunto.x,
      y: liveUltimoPunto.y,
      deltaX: Math.round(dx),
      deltaY: Math.round(dy),
    },
  ]);
}

/** Naviga a un URL o cerca: quello che si scrive nella barra indirizzi. */
async function liveNavigate(input) {
  const v = String(input || "").trim();
  if (!v) return;
  let url;
  if (/^https?:\/\//i.test(v)) url = v;
  else if (/^[\w-]+(\.[\w-]+)+([\/?#].*)?$/.test(v)) url = "https://" + v;
  else url = "https://www.google.com/search?q=" + encodeURIComponent(v);
  try {
    const r = await fetch("/api/browser/open", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url }),
    });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      liveChatPush("err", j.error || "navigazione non riuscita");
    } else {
      liveChatPush("tool", "vai a " + url);
    }
  } catch (e) {
    liveChatPush("err", e.message);
  }
}

/* ---- input verso il browser: una CODA, perché l'ordine conta ----------------------------
 * Un click non è un evento: è muovi → premi → rilascia. Un trascinamento è una raffica di
 * movimenti. Mandarli come richieste HTTP separate sembra innocuo e non lo è: partono in
 * parallelo e arrivano in ordine qualsiasi (misurato: il rilascio prima della pressione, e
 * la pagina non riceve NESSUN click perché Chrome sintetizza il click al rilascio). Qui gli
 * eventi di un gesto viaggiano in un solo POST, e i gesti si accodano l'uno all'altro: quello
 * che si è toccato arriva al browser nell'ordine in cui lo si è toccato. */
let liveCodaInvio = Promise.resolve();
let liveInviiInVolo = 0;

/** Manda una sequenza di eventi (o un evento solo). Ritorna true se è arrivata al server. */
function liveInvia(eventi) {
  if (liveControl !== "human") return Promise.resolve(false);
  const lista = Array.isArray(eventi) ? eventi : [eventi];
  if (!lista.length) return Promise.resolve(false);
  const giro = async () => {
    liveInviiInVolo++;
    try {
      const r = await fetch("/api/browser/input", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ events: lista }),
      });
      if (!r.ok) {
        // Un input che non arriva è un guasto SILENZIOSO: chi clicca crede di aver cliccato.
        // Si dice, ma una volta sola: un canale giù riempirebbe il log di righe identiche.
        avvisaInputKo((await r.json().catch(() => ({}))).error || `errore ${r.status}`);
        return false;
      }
      liveInputKoAvvisato = false;
      return true;
    } catch (e) {
      avvisaInputKo(e.message);
      return false;
    } finally {
      liveInviiInVolo--;
    }
  };
  liveCodaInvio = liveCodaInvio.then(giro, giro);
  return liveCodaInvio;
}

/** Un evento solo, con lo stesso ordine garantito (per compatibilità con i chiamanti). */
function sendInput(payload) {
  return liveInvia([payload]);
}

let liveInputKoAvvisato = false;
function avvisaInputKo(motivo) {
  if (liveInputKoAvvisato) return;
  liveInputKoAvvisato = true;
  liveChatPush("err", `i tasti non sono arrivati al browser (${motivo}). Riprova: il ponte si riattacca da sé.`);
}

/* ---- coordinate ----------------------------------------------------------------
 * Il frame è la pagina alla sua misura CSS: il punto dove si clicca nel riquadro va riportato
 * a quella misura. Si calcola SEMPRE dalla immagine (che è ciò che si vede), quindi funziona
 * uguale adattata, a 1:1 e a 2×, e con il riquadro scorso. */
function livePuntoIn(e) {
  const img = $("liveImg");
  if (!img || !img.naturalWidth) return null;
  const r = img.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  const x = (e.clientX - r.left) * (img.naturalWidth / r.width);
  const y = (e.clientY - r.top) * (img.naturalHeight / r.height);
  if (x < 0 || y < 0 || x > img.naturalWidth || y > img.naturalHeight) return null; // fuori dalla pagina
  return { x: Math.round(x), y: Math.round(y) };
}

/** Ultima posizione nota del puntatore sulla pagina (la rotella ha bisogno di un punto). */
let liveUltimoPunto = { x: 400, y: 300 };

/** Ultimo click, per contare i click ravvicinati: è così che nasce un doppio click. */
let liveUltimoClick = { t: 0, x: 0, y: 0, count: 0 };
function liveClickCount(x, y) {
  const ora = performance.now();
  const vicino = Math.abs(x - liveUltimoClick.x) < 12 && Math.abs(y - liveUltimoClick.y) < 12;
  const count = ora - liveUltimoClick.t < 500 && vicino ? Math.min(3, liveUltimoClick.count + 1) : 1;
  liveUltimoClick = { t: ora, x, y, count };
  return count;
}

/** Un click completo (o doppio, se ravvicinato) in un solo giro: il browser sintetizza il
 *  `click`/`dblclick` solo se vede pressione e rilascio NELL'ORDINE giusto. */
function liveClickIn(x, y, button = "left") {
  const count = liveClickCount(x, y);
  liveUltimoPunto = { x, y };
  return liveInvia([
    { type: "input_mouse", eventType: "mouseMoved", x, y },
    { type: "input_mouse", eventType: "mousePressed", x, y, button, clickCount: count },
    { type: "input_mouse", eventType: "mouseReleased", x, y, button, clickCount: count },
  ]);
}

/* ---- passaggio del mouse (hover) -------------------------------------------------------
 * Senza `mouseMoved` i menu a comparsa non si aprono e `:hover` non esiste: la pagina sembra
 * viva a metà. Il movimento però è una raffica, quindi si COALESCE: se ce n'è già uno in volo
 * si tiene solo l'ultimo, e durante un gesto (dito o tasto premuto) non si manda niente, per
 * non spostare il puntatore in mezzo a un click. */
let liveHoverPendente = null;
let liveHoverInCorso = false;
function liveHover(x, y) {
  if (liveControl !== "human") return;
  liveUltimoPunto = { x, y };
  if (liveInviiInVolo > 0) { liveHoverPendente = { x, y }; return; }
  if (liveHoverInCorso) { liveHoverPendente = { x, y }; return; }
  liveHoverInCorso = true;
  liveInvia([{ type: "input_mouse", eventType: "mouseMoved", x, y }]).finally(() => {
    liveHoverInCorso = false;
    const p = liveHoverPendente;
    liveHoverPendente = null;
    if (p) liveHover(p.x, p.y);
  });
}

/* ---- chat dentro la vista live: comandi all'agente senza cambiare vista ---- */
let liveChatMsgs = [];
let liveAgentMsg = null;

function liveChatRender() {
  const el = $("liveChatLog");
  if (!el) return;
  el.innerHTML = liveChatMsgs
    .map((m) => `<div class="lm ${m.role}">${m.role === "tool" ? "🔧 " : ""}${escHtml(m.text)}</div>`)
    .join("");
  el.scrollTop = el.scrollHeight;
}

function liveChatPush(role, text) {
  liveChatMsgs.push({ role, text });
  if (liveChatMsgs.length > 60) liveChatMsgs = liveChatMsgs.slice(-60);
  liveChatRender();
  liveLogNuovo();
  return liveChatMsgs[liveChatMsgs.length - 1];
}

/** Segnala sul pulsante «log» che sono arrivati messaggi mentre il log era chiuso: senza
 *  questo, su telefono (dove il log parte nascosto per lasciare spazio al browser) una
 *  risposta dell'agente poteva passare inosservata. */
function liveLogNuovo() {
  const log = $("liveChatLog");
  const btn = $("liveLogToggle");
  if (!log || !btn) return;
  if (log.classList.contains("hidden")) btn.classList.add("nuovo");
}

function liveSetStreaming(on) {
  const b = $("liveStopBtn");
  if (!b) return;
  b.hidden = !on;
  if (!on) liveAgentMsg = null;
  liveChatRender();
}

/** Contesto che accompagna i comandi scritti nella live view: l'agente sa già che
 *  si sta operando sul browser mostrato, e su quale pagina. */
function liveContextNow() {
  const bar = $("liveUrlBar");
  const url = (bar && bar.value) || "";
  const pagina = url && url !== "—" ? ` (pagina: ${url})` : "";
  return (
    "l'utente sta scrivendo dalla LIVE VIEW del browser" + pagina + ". " +
    "Le sue richieste riguardano l'operatività su quella pagina: usa il tool browser per agire su di essa " +
    "(snapshot prima di interagire, snapshot dopo ogni navigazione). Se il tool non è disponibile, segnalalo."
  );
}

async function liveChatSend() {
  const inp = $("liveInput");
  const text = (inp.value || "").trim();
  if (!text) return;
  inp.value = "";
  liveAgentMsg = null;
  liveChatPush("you", text);
  liveSetStreaming(true);
  // se il flusso non è attivo, chi scrive qui vuole operare sul browser: accendilo
  if (!liveWatching) {
    try {
      await startWatch();
    } catch {
      /* niente */
    }
  }
  try {
    const r = await fetch("/api/prompt", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, clientContext: liveContextNow() }),
    });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      liveChatPush("err", j.error || `errore HTTP ${r.status}`);
      liveSetStreaming(false);
    }
  } catch (e) {
    liveChatPush("err", e.message);
    liveSetStreaming(false);
  }
  // togliere il focus: così, in modalità controllo, i tasti successivi vanno al browser
  inp.blur();
}

async function liveStop() {
  try {
    await fetch("/api/abort", { method: "POST" });
  } catch {
    /* niente */
  }
}

/* ===================== VISTA PROGETTO =====================
 * Due cose in una schermata:
 *  1) le CARTELLE DEL PROGETTO che l'utente ha segnato (stella ☆ nella vista File): si vedono
 *     qui con i loro file, una è attiva, e l'agente le riceve nel contesto (vedi
 *     `progettoPromptNote` in dashboard.mjs), così «lavora sul progetto» ha un significato;
 *  2) gli ARTEFATTI in media/, l'elenco che c'era prima (i file prodotti dal lavoro).
 * I percorsi sono relativi alla root, come nel file manager. */
let progettoLoaded = false;
/** Ultimo payload di /api/progetto: lo usano anche le stelle nel file manager. */
let progettoCache = null;
let progettoDati = { cartelle: [], attiva: "", rel: "media", entries: [] };

/** Tempo trascorso in forma compatta (per gli artefatti, che stanno nel passato).
 *  fmtRel è pensato per le date future delle pianificazioni, qui non andrebbe bene. */
function fmtAgo(ts) {
  if (!ts) return "–";
  const d = Math.max(0, Date.now() - ts);
  if (d < 60e3) return Math.max(1, Math.round(d / 1000)) + "s fa";
  if (d < 3600e3) return Math.round(d / 60e3) + " min fa";
  if (d < 86400e3) return Math.round(d / 3600e3) + "h fa";
  return Math.round(d / 86400e3) + "g fa";
}

async function loadProgetto() {
  const list = $("progettoList");
  if (!list) return;
  try {
    const pRes = await fetch("/api/progetto");
    const p = pRes.ok ? await pRes.json() : { cartelle: [], attiva: "" };
    progettoCache = p;
    const st = await (await fetch("/api/state")).json();
    const rel = st.mediaRel || "media";
    const data = await (await fetch(`/api/files?path=${encodeURIComponent(rel)}`)).json();
    progettoDati = { cartelle: p.cartelle || [], attiva: p.attiva || "", rel, entries: data.entries || [] };
    renderProgetto();
  } catch (e) {
    list.innerHTML = `<div class="empty">errore: ${escHtml(String(e && e.message ? e.message : e))}</div>`;
  }
}

/** Disegna la vista dai dati in memoria (usata anche dall'evento SSE `progetto`). */
function renderProgetto() {
  const list = $("progettoList");
  if (!list) return;
  const { cartelle, rel, entries } = progettoDati;
  const visibili = entries.filter((e) => !e.hidden);
  const files = visibili.filter((e) => e.type === "file").sort((a, b) => b.mtime - a.mtime);
  const dirs = visibili.filter((e) => e.type === "dir").sort((a, b) => a.name.localeCompare(b.name));
  const totaleFile = cartelle.reduce((n, c) => n + (c.esiste ? c.file || 0 : 0), 0);
  $("progettoCount").textContent =
    `${cartelle.length} ${cartelle.length === 1 ? "cartella" : "cartelle"} del progetto` +
    (cartelle.length ? ` · ${totaleFile} file` : "") +
    ` · ${files.length} artefatti`;

  const righe = [];
  righe.push('<div class="feat-h" style="padding:2px 0 6px">📌 cartelle del progetto</div>');
  if (!cartelle.length) {
    righe.push(`<div class="goal-card" style="margin-bottom:10px">
      <div class="feat-h" style="padding:0 0 6px">nessuna cartella scelta</div>
      <div style="font-size:var(--fs-md);opacity:.9">Il progetto sono le cartelle su cui stai lavorando: segnale dalla vista
      <b>File</b> con la stella ☆, e l'agente le conoscerà nel suo contesto (potrà vederne i file senza che glieli elenchi).</div>
      <div style="display:flex;gap:8px;margin-top:10px"><button class="ghost" data-vai-file="1">vai a File e scegli una cartella</button></div>
    </div>`);
  }
  for (const c of cartelle) {
    const nome = c.label || c.path.split("/").pop() || c.path;
    const attiva = c.path === progettoDati.attiva;
    const fileRighe = [];
    if (!c.esiste) {
      fileRighe.push(`<div style="font-size:var(--fs-md);color:var(--red)">cartella non trovata o fuori dalla root${c.motivo ? ": " + escHtml(c.motivo) : ""}</div>`);
    } else if (!c.elenco || !c.elenco.length) {
      fileRighe.push('<div style="font-size:var(--fs-md);opacity:.7">nessun file nella cartella</div>');
    } else {
      for (const f of c.elenco) {
        const p = jr(c.path, f.name);
        fileRighe.push(`<div class="projfile"><button class="projopen" data-open="${escAttr(p)}" title="Apri ${escAttr(f.name)}">${escHtml(f.name)}</button><span class="gcount">${fmtSize(f.size)} · ${fmtAgo(f.mtime)}</span><button class="ghost" data-dl="${escAttr(p)}" title="Scarica">⬇</button></div>`);
      }
      if (c.troncato) fileRighe.push(`<div style="font-size:var(--fs-sm);opacity:.7">…e altri ${c.troncato} file (apri la cartella per vederli)</div>`);
    }
    righe.push(`<div class="goal-card" style="margin-bottom:10px">
      <div class="goal-head">
        <span class="goal-title">📁 ${escHtml(nome)}</span>
        ${attiva ? '<span class="goal-badge done">attiva</span>' : '<span class="goal-badge">progetto</span>'}
      </div>
      <div style="font-size:var(--fs-sm);opacity:.75;margin-top:2px">${escHtml(c.path)}${c.esiste ? ` · ${c.file || 0} file${c.cartelle ? ` + ${c.cartelle} cartelle` : ""} · ${fmtSize(c.dimensione || 0)} · ${fmtAgo(c.ultimaModifica)}` : ""}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">
        ${attiva ? "" : `<button class="ghost" data-attiva="${escAttr(c.path)}">rendi attiva</button>`}
        <button class="ghost" data-apri="${escAttr(c.path)}">apri in File</button>
        <button class="ghost" data-zip="${escAttr(c.path)}">⬇ zip</button>
        <button class="ghost" data-togli="${escAttr(c.path)}">togli</button>
      </div>
      <div class="projfiles">${fileRighe.join("")}</div>
    </div>`);
  }

  righe.push('<div class="feat-h" style="padding:12px 0 6px">📦 artefatti recenti in ' + escHtml(rel) + "</div>");
  if (!visibili.length) {
    righe.push(`<div class="empty">Nessun artefatto in <b>${escHtml(rel)}</b>.</div>`);
  } else {
    for (const d of dirs) {
      const p = `${rel}/${d.name}`;
      righe.push(`<div class="goal-card" style="margin-bottom:8px">
        <div class="goal-head"><span class="goal-title">📁 ${escHtml(d.name)}</span><span class="gcount">${fmtAgo(d.mtime)}</span></div>
        <div style="display:flex;gap:8px;margin-top:6px">
          <button class="ghost" data-dir="${escAttr(p)}">apri cartella</button>
          <button class="ghost" data-dl="${escAttr(p)}" title="Scarica la cartella come ${escAttr(d.name)}.zip">⬇ zip</button>
        </div>
      </div>`);
    }
    for (const f of files) {
      const p = `${rel}/${f.name}`;
      righe.push(`<div class="goal-card" style="margin-bottom:8px">
        <div class="goal-head"><span class="goal-title">${escHtml(f.name)}</span><span class="gcount">${fmtSize(f.size)} · ${fmtAgo(f.mtime)}</span></div>
        <div style="display:flex;gap:8px;margin-top:6px">
          <button class="ghost" data-open="${escAttr(p)}">apri</button>
          <button class="ghost" data-dl="${escAttr(p)}">⬇ scarica</button>
        </div>
      </div>`);
    }
  }
  list.innerHTML = righe.join("");

  for (const b of list.querySelectorAll("[data-open]")) b.onclick = () => openInEditor(b.dataset.open);
  for (const b of list.querySelectorAll("[data-dl]"))
    b.onclick = () => { window.location = "/api/download?path=" + encodeURIComponent(b.dataset.dl); };
  for (const b of list.querySelectorAll("[data-dir]"))
    b.onclick = () => { showTab("files"); loadDir(b.dataset.dir); };
  for (const b of list.querySelectorAll("[data-apri]"))
    b.onclick = () => { showTab("files"); loadDir(b.dataset.apri); };
  for (const b of list.querySelectorAll("[data-zip]"))
    b.onclick = () => { window.location = "/api/download?path=" + encodeURIComponent(b.dataset.zip); };
  for (const b of list.querySelectorAll("[data-attiva]"))
    b.onclick = async () => { const j = await progettoAzione("attiva", b.dataset.attiva); if (j) { progettoDati = { ...progettoDati, cartelle: j.cartelle || [], attiva: j.attiva || "" }; renderProgetto(); } };
  for (const b of list.querySelectorAll("[data-togli]"))
    b.onclick = async () => { const j = await progettoAzione("rimuovi", b.dataset.togli); await loadProgetto(); };
  for (const b of list.querySelectorAll("[data-vai-file]"))
    b.onclick = () => { showTab("files"); toast("Scegli la cartella e premi ☆: diventa una cartella del progetto"); };
}

/* ============================ VISTA AGENDA ============================
 * Timeline unica: cosa sta facendo l'harness (cron) e cosa aspetta da te (goal
 * attivi e loro avanzamento). Riusa gli endpoint esistenti, nessuno nuovo. */
let agendaLoaded = false;

async function loadAgenda() {
  const list = $("agendaList");
  if (!list) return;
  try {
    const [gRes, sRes] = await Promise.all([fetch("/api/goals"), fetch("/api/schedules")]);
    const goals = ((await gRes.json()).goals || []);
    const sched = await sRes.json();
    const jobs = (sched.schedules || []).slice();
    const active = goals.filter((g) => g.status === "active");
    const out = [];
    if (sched.running) {
      out.push('<div class="goal-card" style="margin-bottom:10px"><div class="goal-head"><span class="goal-title">▶ in esecuzione ora</span></div></div>');
    }
    out.push('<div class="feat-h" style="padding:2px 0 6px">⏰ pianificazioni</div>');
    if (!jobs.length) out.push('<div class="empty">Nessuna pianificazione.</div>');
    for (const j of jobs) {
      const next = j.enabled && j.nextRun ? fmtWhenIT(j.nextRun) : "—";
      const last = j.lastRun
        ? `${fmtRel(j.lastRun)}${j.lastStatus ? " · " + escHtml(String(j.lastStatus)) : ""}`
        : "mai eseguita";
      out.push(`<div class="goal-card" style="margin-bottom:8px">
        <div class="goal-head"><span class="goal-title">${j.enabled ? "⏰" : "⏸"} ${escHtml(j.name)}</span><span class="gcount">${j.enabled ? "prossima " + next : "disattivata"}</span></div>
        <div style="font-size: var(--fs-md);opacity:.85;margin-top:4px">ultima: ${last}${j.runCount ? ` · ${j.runCount} esecuzioni` : ""}</div>
      </div>`);
    }
    out.push('<div class="feat-h" style="padding:10px 0 6px">🎯 goal attivi</div>');
    if (!active.length) out.push('<div class="empty">Nessun goal attivo.</div>');
    for (const g of active) {
      const steps = (g.steps || []).length, sd = (g.steps || []).filter((s) => s.done).length;
      const chk = (g.checklist || []).length, cd = (g.checklist || []).filter((c) => c.done).length;
      out.push(`<div class="goal-card" style="margin-bottom:8px">
        <div class="goal-head"><span class="goal-title">${escHtml(g.title)}</span><span class="gcount">${sd}/${steps} passi · ${cd}/${chk} controlli</span></div>
        <div style="display:flex;gap:8px;margin-top:6px"><button class="ghost" data-goal="1">apri i goal</button></div>
      </div>`);
    }
    $("agendaCount").textContent =
      `${active.length} ${active.length === 1 ? "goal attivo" : "goal attivi"} · ` +
      `${jobs.length} ${jobs.length === 1 ? "pianificazione" : "pianificazioni"}`;
    list.innerHTML = out.join("");
    for (const b of list.querySelectorAll("[data-goal]")) b.onclick = () => showTab("goals");
  } catch (e) {
    list.innerHTML = `<div class="empty">errore: ${escHtml(String(e && e.message ? e.message : e))}</div>`;
  }
}

/* ========================= MENU "FEATURES" ========================= */
function renderFeatCount() {
  const el = $("featCount");
  if (!el) return;
  const on = (subagentsEnabled ? 1 : 0) + (compacting ? 1 : 0) + (decisionMReady ? 1 : 0);
  el.textContent = on ? " " + on : "";
  el.title = on ? on + " funzioni attive" : "";
}

/** Azzera gli stili inline del pannello (si torna al posizionamento CSS). */
function resetFeatPanelStyle(panel) {
  const s = panel.style;
  s.position = "";
  s.left = "";
  s.right = "";
  s.top = "";
  s.bottom = "";
  s.maxHeight = "";
  s.overflowY = "";
}

/** Apre/chiude un pannello della barra; aprirne uno chiude l'ALTRO (un tasto, un pannello). */
function setPannello(nome, open) {
  const servizi = nome === "servizi";
  const id = servizi ? "servPanel" : "featPanel";
  const bid = servizi ? "servBtn" : "featBtn";
  const altroId = servizi ? "featPanel" : "servPanel";
  const altroBtn = servizi ? "featBtn" : "servBtn";
  if (open) applicaPannello($(altroId), $(altroBtn), false);
  applicaPannello($(id), $(bid), open);
}

function applicaPannello(pannello, bottone, open) {
  const panel = pannello;
  const btn = bottone;
  if (!panel) return;
  if (open && window.matchMedia("(max-width: 760px)").matches && btn && btn.getBoundingClientRect) {
    // su mobile lo apriamo subito SOTTO il tasto, con altezza limitata:
    // cosi' non copre il tasto e non esce dallo schermo
    const r = btn.getBoundingClientRect();
    const bottom = Number.isFinite(r.bottom) ? r.bottom : (Number(r.top) || 0) + (Number(r.height) || 0);
    panel.style.position = "fixed";
    panel.style.left = "8px";
    panel.style.right = "8px";
    panel.style.top = Math.round(bottom + 8) + "px";
    panel.style.bottom = "auto";
    panel.style.maxHeight = Math.max(200, (window.innerHeight || 0) - bottom - 24) + "px";
    panel.style.overflowY = "auto";
  } else {
    resetFeatPanelStyle(panel);
  }
  panel.hidden = !open;
  if (open && panel.id === "servPanel") ttsPopolaMenuFeatures();
  if (btn) {
    btn.setAttribute("aria-expanded", open ? "true" : "false");
    btn.classList.toggle("on", open);
  }
}

function setFeatPanel(open) {
  applicaPannello($("featPanel"), $("featBtn"), open);
  if (open) applicaPannello($("servPanel"), $("servBtn"), false); // mai due pannelli insieme
}

$("featBtn").onclick = (e) => { e.stopPropagation(); setPannello("risorse", $("featPanel").hidden); };
$("servBtn").onclick = (e) => { e.stopPropagation(); setPannello("servizi", $("servPanel").hidden); };
$("featGoals").onclick = (e) => { e.stopPropagation(); setFeatPanel(false); showTab("goals"); };
$("featCron").onclick = (e) => { e.stopPropagation(); setFeatPanel(false); showTab("cron"); };
$("featSkills").onclick = (e) => { e.stopPropagation(); setFeatPanel(false); showTab("skills"); };
$("featProgetto").onclick = (e) => { e.stopPropagation(); setFeatPanel(false); showTab("progetto"); };
$("featAgenda").onclick = (e) => { e.stopPropagation(); setFeatPanel(false); showTab("agenda"); };
$("featLive").onclick = (e) => { e.stopPropagation(); setFeatPanel(false); showTab("live"); };
$("featPrevisioni").onclick = (e) => { e.stopPropagation(); setFeatPanel(false); applicaPannello($("servPanel"), $("servBtn"), false); showTab("previsioni"); };
$("featImmagini").onclick = (e) => { e.stopPropagation(); setFeatPanel(false); showTab("immagini"); };
$("featChiavi").onclick = (e) => { e.stopPropagation(); setFeatPanel(false); showTab("chiavi"); };
$("googleDecisioneToggle")?.addEventListener("click", () => toggleGoogleDecisione());
$("immaginiToggle")?.addEventListener("click", () => toggleImmagini());
$("chiaviBtn")?.addEventListener("click", (e) => { e.stopPropagation(); setFeatPanel(false); showTab("chiavi"); });
/* ==================== vista «immagini» (Google Nano Banana) ====================
   La regola che tiene insieme questa vista: il DEFAULT è il modello economico. Il prezzo è
   scritto accanto a ogni voce dell'elenco, così la scelta «più qualità» è una scelta
   consapevole e non una sorpresa in fattura. */
let imgStato = null;
let imgGalleria = [];
let imgInCorso = false;

const imgUrl = (rel) => `/api/image?path=${encodeURIComponent(rel)}`;
const imgPeso = (n) => (n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);

function imgCosto(m) {
  return m && m.costo_usd != null ? `~$${m.costo_usd.toFixed(4).replace("0.0", "0.0")}/immagine` : "prezzo n.d.";
}

function popolaModelliImg(st) {
  const sel = $("imgModello");
  const cat = Array.isArray(st.catalogo) ? st.catalogo : [];
  const firma = cat.map((m) => `${m.id}|${m.costo_usd}`).join(",");
  if (sel && sel.dataset.firma !== firma) {
    sel.dataset.firma = firma;
    sel.replaceChildren(
      ...cat.map((m) => {
        const o = document.createElement("option");
        o.value = m.id;
        o.textContent = `${m.nome}${m.costo_usd != null ? ` · ~$${m.costo_usd.toFixed(3)}` : ""}`;
        o.title = `${m.id} — ${m.nota}`;
        return o;
      }),
    );
  }
  if (sel && st.modello) sel.value = st.modello;
  const f = $("imgFormato");
  if (f && f.options.length === 0) {
    for (const x of st.formati || []) {
      const o = document.createElement("option");
      o.value = x;
      o.textContent = x;
      f.appendChild(o);
    }
  }
  if (f && st.formato) f.value = st.formato;
  aggiornaDimensioniImg(st);
  aggiornaNotaImg(st);
}

/** Le dimensioni dipendono dal modello: il Lite fa solo 1K, e proporre 4K sarebbe una bugia. */
function aggiornaDimensioniImg(st = imgStato) {
  const d = $("imgDimensione");
  if (!d || !st) return;
  const modello = ($("imgModello") && $("imgModello").value) || st.modello;
  const meta = (st.catalogo || []).find((m) => m.id === modello);
  const dims = (meta && meta.dimensioni) || ["1K"];
  const firma = dims.join(",");
  if (d.dataset.firma !== firma) {
    d.dataset.firma = firma;
    d.replaceChildren(
      ...dims.map((x) => {
        const o = document.createElement("option");
        o.value = x;
        o.textContent = x;
        return o;
      }),
    );
  }
  if (st.dimensione && dims.includes(st.dimensione)) d.value = st.dimensione;
}

function aggiornaNotaImg(st = imgStato) {
  const n = $("imgNota");
  if (!n || !st) return;
  const modello = ($("imgModello") && $("imgModello").value) || st.modello;
  const meta = (st.catalogo || []).find((m) => m.id === modello);
  if (!st.chiave) {
    n.innerHTML =
      "Manca la chiave Google: senza, il modello non è raggiungibile. " +
      '<button class="ghost mini" type="button" onclick="showTab(\'chiavi\')">inseriscila qui</button>';
    return;
  }
  n.innerHTML = `${meta ? `<b>${escHtml(meta.nome)}</b> — ${escHtml(meta.nota)}. ` : ""}Prezzo indicativo: <b>${meta ? imgCosto(meta) : "n.d."}</b> (listino Google, stima a 1K). Le immagini contengono il watermark SynthID.`;
}

function renderGalleriaImg(lista) {
  const g = $("imgGalleria");
  if (!g) return;
  imgGalleria = Array.isArray(lista) ? lista : imgGalleria;
  if (!imgGalleria.length) {
    g.innerHTML = '<div class="img-vuoto">Ancora nessuna immagine. Le immagini generate finiscono in <code>media/immagini/</code> e compaiono qui.</div>';
    return;
  }
  g.replaceChildren(
    ...imgGalleria.map((f) => {
      const card = document.createElement("div");
      card.className = "img-card";
      const a = document.createElement("a");
      a.href = imgUrl(f.file);
      a.target = "_blank";
      a.rel = "noopener";
      a.title = `${f.file} — ${imgPeso(f.byte)}`;
      const img = document.createElement("img");
      img.loading = "lazy";
      img.src = imgUrl(f.file);
      img.alt = f.file;
      a.appendChild(img);
      const piede = document.createElement("div");
      piede.className = "piede";
      const nome = String(f.file || "").split("/").pop();
      piede.innerHTML = `<b>${escHtml(nome)}</b><span>${imgPeso(f.byte || 0)}</span>`;
      card.append(a, piede);
      return card;
    }),
  );
}

function renderImmagini(st) {
  imgStato = st;
  popolaModelliImg(st);
  const stato = $("immaginiStato");
  if (stato) {
    const n = (st.galleria || []).length;
    stato.textContent = !st.chiave
      ? "chiave Google mancante"
      : `${n} immagin${n === 1 ? "e" : "i"} in galleria`;
  }
  renderGalleriaImg(st.galleria || []);
  const b = $("imgGenera");
  if (b) b.disabled = !st.chiave || !st.attivo || imgInCorso;
}

async function caricaImmagini() {
  try {
    const r = await fetch("/api/immagini");
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    renderImmagini(j);
  } catch (e) {
    const g = $("imgGalleria");
    if (g) g.innerHTML = `<div class="img-vuoto">Non riesco a leggere lo stato delle immagini: ${escHtml(String(e.message || e))}</div>`;
  }
}

async function generaImmagineUI() {
  if (imgInCorso) return;
  const prompt = $("imgPrompt").value.trim();
  const esito = $("imgEsito");
  if (!prompt) {
    $("imgPrompt").focus();
    return;
  }
  imgInCorso = true;
  const b = $("imgGenera");
  if (b) {
    b.disabled = true;
    b.textContent = "genero…";
  }
  if (esito) esito.innerHTML = '<div class="img-vuoto">Sto generando… (di solito 2–20 s; a 4K può volerci più tempo)</div>';
  const t0 = Date.now();
  try {
    const r = await fetch("/api/immagini/genera", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt,
        modello: $("imgModello").value,
        formato: $("imgFormato").value,
        dimensione: $("imgDimensione").value,
        riferimento: $("imgRiferimento").value.trim() ? [$("imgRiferimento").value.trim()] : [],
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    if (esito) {
      esito.innerHTML =
        `<a href="${imgUrl(j.file)}" target="_blank" rel="noopener"><img src="${imgUrl(j.file)}" alt="${escAttr(prompt.slice(0, 120))}" /></a>` +
        `<div class="riga"><span><b>${escHtml(j.file)}</b></span>` +
        `<span>${imgPeso(j.byte)}</span><span>${j.formato} · ${j.dimensione}</span>` +
        `<span>${(j.ms / 1000).toFixed(1)} s</span>` +
        `<span>${j.costo_usd != null ? `~$${j.costo_usd.toFixed(4)}` : "costo n.d."}</span></div>` +
        (j.testo ? `<div class="img-nota">Nota del modello: ${escHtml(j.testo.slice(0, 400))}</div>` : "");
    }
    if (Array.isArray(j.galleria)) renderGalleriaImg(j.galleria);
    if (imgStato) renderImmagini(imgStato);
  } catch (e) {
    if (esito) esito.innerHTML = `<div class="img-errore">${escHtml(String(e.message || e))}</div>`;
  } finally {
    imgInCorso = false;
    if (b) {
      b.disabled = false;
      b.textContent = "genera";
    }
  }
}

/* ==================== vista «chiavi» ====================
   Le chiavi non si mostrano MAI: si mostra se ci sono, da dove arrivano (ambiente o file) e
   le ultime 4 cifre, quanto basta a riconoscere quale chiave è in uso. */
async function caricaChiavi() {
  const lista = $("chiaviLista");
  const stato = $("chiaviStato");
  try {
    const r = await fetch("/api/providers");
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    const ps = j.providers || [];
    if (stato) {
      const conf = ps.filter((p) => p.configured).length;
      stato.textContent = `${conf}/${ps.length} provider configurati`;
    }
    if (lista) {
      lista.replaceChildren(
        ...ps.map((p) => {
          const card = document.createElement("div");
          card.className = "chiave-card";
          card.innerHTML =
            `<h3>${escHtml(p.label)}</h3>` +
            `<div class="stato">${p.configured ? `<span class="si">chiave presente</span>${p.fonte ? ` · da ${escHtml(p.fonte)}` : ""}${p.impronta ? ` · <code>${escHtml(p.impronta)}</code>` : ""} · ${p.modelli} modell${p.modelli === 1 ? "o" : "i"} nel selettore` : '<span class="no">chiave assente</span> — i suoi modelli non compaiono nel selettore'}</div>` +
            `<div class="riga">` +
            `<input id="chiave-${escAttr(p.id)}" type="password" autocomplete="off" spellcheck="false" placeholder="${escAttr(p.envVar)} (incolla qui la chiave)" />` +
            `<button class="ghost forte" type="button" data-salva="${escAttr(p.id)}">verifica e salva</button>` +
            (p.configured ? `<button class="ghost" type="button" data-rimuovi="${escAttr(p.id)}">rimuovi dal file</button>` : "") +
            `</div>` +
            `<div class="aiuto">Variabile accettata: <code>${escHtml(p.envVar)}</code> · chiave da: <a href="${escAttr(p.dove)}" target="_blank" rel="noopener">${escHtml(p.dove)}</a>. ` +
            `La chiave viene verificata con una chiamata di sola lettura e salvata in <code>~/.pi/agent/auth.json</code> (0600), fuori dal repository.</div>` +
            `<div class="chiave-esito" id="esito-${escAttr(p.id)}"></div>`;
          return card;
        }),
      );
      for (const b of lista.querySelectorAll("[data-salva]")) {
        b.onclick = () => salvaChiaveUI(b.dataset.salva, b);
      }
      for (const b of lista.querySelectorAll("[data-rimuovi]")) {
        b.onclick = () => rimuoviChiaveUI(b.dataset.rimuovi, b);
      }
    }
  } catch (e) {
    if (lista) lista.innerHTML = `<div class="chiave-card"><div class="stato">Non riesco a leggere lo stato dei provider: ${escHtml(String(e.message || e))}</div></div>`;
  }
}

async function salvaChiaveUI(id, btn) {
  const input = document.getElementById(`chiave-${id}`);
  const esito = document.getElementById(`esito-${id}`);
  const key = input ? input.value.trim() : "";
  if (!key) {
    if (esito) {
      esito.className = "chiave-esito ko";
      esito.textContent = "Incolla prima la chiave.";
    }
    return;
  }
  const testoPrima = btn ? btn.textContent : "";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "verifico…";
  }
  try {
    const r = await fetch("/api/providers/key", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: id, key }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    if (input) input.value = "";
    if (esito) {
      esito.className = j.avviso ? "chiave-esito ko" : "chiave-esito ok";
      esito.textContent =
        `Chiave verificata e salvata. Ora il provider offre ${j.modelli ?? "?"} modell${j.modelli === 1 ? "o" : "i"} nel selettore.` +
        (j.avviso ? ` Attenzione: ${j.avviso}.` : "");
    }
    await caricaChiavi();
  } catch (e) {
    if (esito) {
      esito.className = "chiave-esito ko";
      esito.textContent = String(e.message || e);
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = testoPrima || "verifica e salva";
    }
  }
}

async function rimuoviChiaveUI(id, btn) {
  if (!confirm("Rimuovere la chiave salvata in auth.json?\n\nSe la chiave arriva dall'ambiente (.env), quella resta: l'ambiente non è della dashboard.")) return;
  const esito = document.getElementById(`esito-${id}`);
  try {
    const r = await fetch("/api/providers/key", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: id, rimuovi: true }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    await caricaChiavi();
  } catch (e) {
    if (esito) {
      esito.className = "chiave-esito ko";
      esito.textContent = String(e.message || e);
    }
  }
}

$("prevBack").onclick = () => showTab("chat");
$("immaginiBack").onclick = () => showTab("chat");
$("chiaviBack").onclick = () => showTab("chat");
$("immaginiChiavi").onclick = () => showTab("chiavi");
$("immaginiAggiorna").onclick = () => void caricaImmagini();
$("chiaviAggiorna").onclick = () => void caricaChiavi();
$("imgGenera").onclick = () => void generaImmagineUI();
$("imgModello").onchange = () => {
  aggiornaDimensioniImg();
  aggiornaNotaImg();
  // la scelta del modello è una preferenza dell'istanza: si salva, così la prossima volta
  // parte da quella (e la vista non torna al default a ogni ricarica)
  void postJSON("/api/immagini", { modello: $("imgModello").value });
};
$("imgFormato").onchange = () => void postJSON("/api/immagini", { formato: $("imgFormato").value });
$("imgDimensione").onchange = () => void postJSON("/api/immagini", { dimensione: $("imgDimensione").value });
$("imgPrompt").addEventListener("keydown", (e) => {
  // Invio con Ctrl/Cmd genera: è il gesto che si aspetta chi scrive un prompt
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    void generaImmagineUI();
  }
});
$("prevPrevedi").onclick = () => prevEsegui();
$("prevBacktest").onclick = () => prevVerifica();
// il verdetto rimanda all'affidabilità: il rimando deve essere cliccabile, non solo scritto
$("prevVerdetto")?.addEventListener("click", (e) => { if (e.target.closest("[data-affidabilita]")) prevVerifica(); });
$("prevCsv").onclick = () => prevScaricaCsv();
$("prevSvg").onclick = () => prevScaricaSvg();
$("prevPdf").onclick = () => prevEsportaPdf();
$("prevPng").onclick = () => prevScaricaPng();
$("prevJson").onclick = () => prevScaricaJson();
$("prevCarica").onclick = () => $("prevFile").click();
$("prevFile").onchange = (e) => { const f = e.target.files && e.target.files[0]; prevCaricaFile(f); e.target.value = ""; };
$("prevSerie").onchange = () => {
  PREV_CTRL.offset = 0; // serie nuova, finestra in fondo: nessuno spostamento ereditato
  // una granularità scelta per la serie di prima potrebbe non esistere per questa (o essere più
  // fine dei suoi dati): si riparte da «come i dati» e si ripropongono le scelte possibili
  PREV_CTRL.granularita = "";
  prevPopolaGranularita();
  prevOrizzonteAdatto();
  prevAggiornaControlli();
  prevSalvaScelta();
  if ($("prevSerie").value) prevEsegui();
};
$("prevOrizzonte").onchange = () => { prevAggiornaControlli(); prevSalvaScelta(); };
/* Granularità e aggregazione stanno PRIMA del calcolo: cambiano su cosa si fa la previsione, quindi
   non si applicano a sorpresa al grafico già disegnato — si dice che serve ricalcolare. */
$("prevGran")?.addEventListener("change", (e) => {
  PREV_CTRL.granularita = e.target.value || "";
  prevPopolaGranularita();
  prevOrizzonteAdatto();
  prevAggiornaControlli();
  prevSalvaScelta();
  prevAvvisaDaRicalcolare(`granularità: ${e.target.value ? (prevGranScelta()?.etichetta || e.target.value) : "come i dati"}`);
});
$("prevAgg")?.addEventListener("change", (e) => {
  PREV_CTRL.agg = e.target.value || "media";
  prevSalvaScelta();
  prevAvvisaDaRicalcolare(`aggregazione: ${e.target.selectedOptions?.[0]?.textContent || e.target.value}`);
});
$("prevFinestra")?.addEventListener("change", (e) => {
  PREV_CTRL.finestra = Number(e.target.value) || 0;
  PREV_CTRL.offset = 0;
  prevApplicaFinestra();
});
$("prevLog")?.addEventListener("change", (e) => {
  const box = prevRisultato;
  if (e.target.checked && box) {
    const tutti = [...(box.storico || []), ...box.series[0].median, ...box.series[0].q05];
    if (Math.min(...tutti) <= 0) {
      // una scala logaritmica con valori ≤ 0 non esiste: lo dico invece di disegnare male
      e.target.checked = false;
      alert("Scala logaritmica non disponibile: questa serie contiene valori uguali o inferiori a zero.");
      return;
    }
  }
  PREV_CTRL.log = e.target.checked;
  prevRidisegna();
});
$("prevBande")?.addEventListener("change", (e) => { PREV_CTRL.bande = e.target.checked; prevRidisegna(); });
$("prevMedia")?.addEventListener("change", (e) => { PREV_CTRL.media = e.target.checked; prevRidisegna(); });
$("prevMediaFin")?.addEventListener("change", (e) => {
  PREV_CTRL.mediaFin = Number(e.target.value) || 0;
  if (!PREV_CTRL.media && Number(e.target.value) > 0) { PREV_CTRL.media = true; $("prevMedia").checked = true; }
  prevRidisegna();
});
$("prevConfronto")?.addEventListener("change", (e) => { PREV_CTRL.confronto = e.target.checked; prevRidisegna(); });
$("prevIndietro")?.addEventListener("click", (e) => {
  const passo = e.shiftKey ? prevFinestraPunti() * 10 : prevFinestraPunti();
  PREV_CTRL.offset = Math.min(prevOffsetMax(), (PREV_CTRL.offset || 0) + passo);
  prevApplicaFinestra();
});
$("prevAvanti")?.addEventListener("click", () => {
  PREV_CTRL.offset = Math.max(0, (PREV_CTRL.offset || 0) - prevFinestraPunti());
  prevApplicaFinestra();
});
/**
 * Elimina la serie scelta. Solo i CSV (importati o caricati a mano): le quattro serie incluse
 * sono di esempio e si tolgono dal file, non dalla vista. La conferma dice cosa sparisce,
 * compresa la fonte, perché dopo non c'è un annulla.
 */
async function prevEliminaSerie() {
  const sel = $("prevSerie");
  const val = sel && sel.value;
  if (!val || !val.startsWith("csv:")) {
    alert("Puoi eliminare solo le serie che hai importato o caricato (quelle con «· importata» o «· tuo file»). Le serie di esempio restano.");
    return;
  }
  const nome = val.slice(4);
  const voce = ((prevStato && prevStato.csv) || []).find((c) => c.nome === nome);
  const fonte = voce && voce.meta && voce.meta.fonte ? `\n\nFonte: ${voce.meta.fonte}` : "";
  if (!confirm(`Eliminare «${nome}»?${fonte}\n\nIl file e i suoi metadati vengono cancellati: non si può annullare.`)) return;
  try {
    const r = await fetch("/api/timestral/dati/elimina", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nome }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    const eraQuella = prevRisultato && ((prevMetaNome() || "") === nome);
    await caricaPrevisioni();
    if (eraQuella || !sel.value) {
      // niente grafico di una serie che non c'è più
      prevRisultato = null;
      prevAnalisi = null;
      prevErroriOrizzonte = null;
      $("prevCorpo").hidden = true;
      $("prevBacktestCard").hidden = true;
      $("prevStato").innerHTML = `<b>Serie eliminata</b>: ${escHtml(nome)}. Scegli un'altra serie dall'elenco, oppure chiedine una nuova a parole.`;
    } else {
      $("prevStato").innerHTML = `<b>Serie eliminata</b>: ${escHtml(nome)}.`;
      await prevEsegui();
    }
  } catch (e) {
    alert(`Non eliminata: ${String(e.message || e)}`);
  }
}
function prevMetaNome() {
  return (prevRisultato && prevRisultato.meta && prevRisultato.meta[0] && prevRisultato.meta[0].nome) || null;
}

$("prevChiediBtn")?.addEventListener("click", () => {
  const campo = $("prevChiedi");
  const t = (campo.value || "").trim();
  if (!t) { campo.focus(); return; }
  // Il testo diventa un incarico per l'agente: cerca i dati, li importa con la fonte, prevede.
  // MA la vista NON cambia: si resta qui e quando la serie arriva si disegna da sola. Chi chiede
  // una previsione vuole vedere il grafico, non il testo del lavoro che serve a produrlo.
  // Impronta COMPLETA delle serie già presenti: nome + dimensione + data di importazione.
  // Prima si confrontavano solo i nomi, e questo rompeva il caso più comune: chiedere una
  // previsione su una serie che è già stata importata (es. il Nasdaq). Non compariva nessun
  // «nuovo» CSV, il sorvegliante si arrendeva e mandava l'utente in chat.
  const prima = Object.fromEntries(
    ((prevStato && prevStato.csv) || []).map((c) => [c.nome, `${c.kb}|${(c.meta && c.meta.importata_il) || ""}`]),
  );
  campo.value = "";
  $("prevStato").innerHTML =
    `<b>Sto cercando i dati…</b> l'agente cerca la serie sul web, la importa con la fonte e poi la disegno qui. ` +
    `<span class="prev-tecnico">Puoi seguire il lavoro nella chat; questa schermata si aggiorna da sola appena la serie esiste.</span>`;
  input.value =
    `Voglio una previsione: ${t}. ` +
    "Cerca i dati reali sul web (fonte autorevole, con URL e data di estrazione), importali con timestral_importa dichiarando unità e frequenza, " +
    "poi calcola la previsione e spiegami in parole semplici cosa significa: stima centrale, fascia probabile, quanto fidarsi. Dimmi anche il nome della serie, così la ritrovo nella vista Previsioni.";
  autosize();
  void send();
  prevAttendiSerie(prima, t);
});

/**
 * Aspetta che l'agente abbia importato una serie nuova e la disegna, restando nella vista.
 * Controlla l'elenco ogni 2 secondi; si ferma appena compare un CSV che prima non c'era
 * (allora lo seleziona e calcola) o quando il turno è finito senza importazioni.
 */
/** Parole che nei dati veri indicano una serie precisa: più affidabile di un match generico
 *  (che portava «cambio dollaro euro» su «inflazione-area-euro», perché conteneva «euro»). */
const PREV_SINONIMI = [
  { serie: "cambio-usd-eur", parole: ["cambio", "dollaro", "dollari", "usd", "eur", "valuta", "forex"] },
  { serie: "btc-usd", parole: ["bitcoin", "btc", "cripto", "criptovaluta", "criptovalute"] },
  { serie: "cassa-giornaliera", parole: ["cassa", "incassi", "incasso", "vendite", "fatturato", "flussi"] },
  { serie: "carico-energia", parole: ["carico", "carichi", "energia", "elettrico", "consumi"] },
];

/** Trova la serie che corrisponde alla richiesta: sinonimi prima, poi il nome.
 *  Cerca sia fra le serie incluse sia fra i CSV (prima guardava solo i CSV). */
function prevTrovaSerie(richiesta, elencoCsv) {
  const t = String(richiesta || "").toLowerCase();
  const chiavi = t.split(/[^a-z0-9àèéìòù]+/).filter((w) => w.length >= 4 && !["della", "delle", "degli", "prossimi", "prossime", "settimana", "previsione", "previsioni", "calcola", "spiega", "voglio", "vorrei", "prezzo", "prezzi"].includes(w));
  // 1) sinonimi: la prima serie il cui gruppo contiene una parola della richiesta
  const demo = ((prevStato && prevStato.demo) || []);
  const paroleRicerca = new Set(t.split(/[^a-z0-9àèéìòù]+/).filter(Boolean));
  for (const regola of PREV_SINONIMI) {
    // confronto per parola intera: «euro» non è «eur», e non deve far scattare il cambio
    if (!regola.parole.some((p) => paroleRicerca.has(p))) continue;
    if (demo.some((d) => d.id === regola.serie)) return { tipo: "demo", id: regola.serie, nome: regola.serie };
    const csv = (elencoCsv || []).find((c) => c.nome.toLowerCase().startsWith(regola.serie.split("-")[0]));
    if (csv) return { tipo: "csv", nome: csv.nome };
  }
  // 2) per nome, con punteggio: vince chi ha più parole in comune; a pari merito, niente
  const candidati = [
    ...demo.map((d) => ({ chiave: `demo:${d.id}`, testo: `${d.id} ${d.nome || ""}`.toLowerCase() })),
    ...(elencoCsv || []).map((c) => ({ chiave: `csv:${c.nome}`, testo: `${c.nome} ${(c.meta && (c.meta.nome || "")) || ""} ${(c.meta && (c.meta.titolo || "")) || ""}`.toLowerCase() })),
  ];
  // Punteggio = somma della lunghezza delle parole trovate: una parola specifica («italiana»)
  // deve pesare più di una generica («prezzo»), e due serie con la stessa parola comune
  // («inflazione») non devono finire in parità se una ha anche la parola specifica.
  let migliore = null, puntiMax = 0, pari = false;
  for (const c of candidati) {
    const punti = chiavi
      .filter((k) => c.testo.includes(k) || (k.length > 6 && c.testo.includes(k.slice(0, 6))))
      .reduce((somma, k) => somma + k.length, 0);
    if (punti === 0) continue;
    if (punti > puntiMax) { migliore = c; puntiMax = punti; pari = false; }
    else if (punti === puntiMax) pari = true;
  }
  if (!migliore || pari) return null;   // ambiguità: meglio chiedere che sbagliare serie
  return migliore.chiave.startsWith("demo:") ? { tipo: "demo", id: migliore.chiave.slice(5), nome: migliore.chiave.slice(5) } : { tipo: "csv", nome: migliore.chiave.slice(4) };
}

function prevAttendiSerie(prima, richiesta) {
  let giri = 0;
  // parole della richiesta utili a riconoscere una serie già presente (nasdaq, inflazione…)
  const inutili = new Set(["della", "delle", "degli", "prossimi", "prossime", "settimana", "mese", "mesi", "prezzo", "prezzi", "previsione", "previsioni", "dati", "reali", "fonte", "autorevole", "calcola", "spiega", "voglio", "vorrei", "nasdaq?"]);
  const chiavi = String(richiesta || "")
    .toLowerCase()
    .split(/[^a-z0-9àèéìòù]+/)
    .filter((w) => w.length >= 4 && !inutili.has(w));
  const etichetta = (c) => `csv:${c.nome}`;

  const scegli = async (c) => {
    const sel = $("prevSerie");
    const valore = c.tipo === "demo" ? `demo:${c.id}` : etichetta(c);
    if (![...sel.options].some((o) => o.value === valore)) await caricaPrevisioni();
    sel.value = valore;
    PREV_CTRL.finestra = -1;   // spazio alla previsione, non tutto lo storico
    PREV_CTRL.offset = 0;
    prevOrizzonteAdatto();
    prevAggiornaControlli();
    await prevEsegui();
  };

  const t = setInterval(async () => {
    giri += 1;
    await caricaPrevisioni();
    const elenco = (prevStato && prevStato.csv) || [];
    const firma = (c) => `${c.kb}|${(c.meta && c.meta.importata_il) || ""}`;
    // nuova (non c'era) oppure modificata (c'è ma è cambiata: l'agente può averla riscritta)
    const cambiate = elenco.filter((c) => prima[c.nome] === undefined || prima[c.nome] !== firma(c));
    if (cambiate.length) {
      clearInterval(t);
      const c = cambiate[cambiate.length - 1];
      await scegli(c);
      const fonte = c.meta && c.meta.fonte ? ` · fonte: ${escHtml(String(c.meta.fonte).slice(0, 90))}` : "";
      $("prevStato").insertAdjacentHTML("beforeend", `<span class="prev-tecnico">serie usata: ${escHtml(c.nome)}${fonte}</span>`);
      return;
    }
    const finito = !(lastState && lastState.streaming);
    if (finito && giri >= 2) {
      // Niente di nuovo: forse la serie esisteva già e l'agente ha solo confermato. La cerco
      // per sinonimi e per nome, fra serie incluse e CSV, invece di rimandare l'utente in chat.
      const trovata = prevTrovaSerie(richiesta, elenco);
      if (trovata) {
        clearInterval(t);
        await scegli(trovata);
        const nomeT = trovata.tipo === "demo" ? trovata.id : trovata.nome;
        $("prevStato").insertAdjacentHTML("beforeend", `<span class="prev-tecnico">serie già presente, usata questa: ${escHtml(nomeT)}</span>`);
        return;
      }
      clearInterval(t);
      $("prevStato").innerHTML =
        `L'agente ha finito senza importare una serie utilizzabile. Nessuna serie esistente corrisponde a «${escHtml(String(richiesta || "").slice(0, 60))}». ` +
        `<button class="ghost mini" type="button" onclick="showTab('chat')">guarda cosa ha risposto</button>`;
    }
    if (giri > 90) clearInterval(t); // 3 minuti: oltre, si smette di aspettare
  }, 2000);
}
$("prevElimina")?.addEventListener("click", () => prevEliminaSerie());
$("prevChiedi")?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("prevChiediBtn").click(); } });
/* Zoom del primo grafico: − + reset tutto. Il «centro» è il centro della finestra visibile. */
const prevCentroVisibile = (ch) => { const { a, b } = navSpan(ch); return (a + b) / 2; };
$("prevZoomIn")?.addEventListener("click", () => { prevNavAttivo = "modello"; navZoomPasso("modello", true); });
$("prevZoomOut")?.addEventListener("click", () => { prevNavAttivo = "modello"; navZoomPasso("modello", false); });
$("prevResetZoom")?.addEventListener("click", () => { prevNavAttivo = "modello"; navReset("modello"); });
$("prevTuttoZoom")?.addEventListener("click", () => { prevNavAttivo = "modello"; navTutto("modello"); });
/* Zoom del secondo grafico (lo scenario): stessa coppia di gesti, dominio suo. */
$("prevScZoomIn")?.addEventListener("click", () => { prevNavAttivo = "scenario"; navZoomPasso("scenario", true); });
$("prevScZoomOut")?.addEventListener("click", () => { prevNavAttivo = "scenario"; navZoomPasso("scenario", false); });
$("prevScReset")?.addEventListener("click", () => { prevNavAttivo = "scenario"; navReset("scenario"); });
document.addEventListener("keydown", (e) => {
  // scorciatoie solo quando la vista è aperta e non si sta scrivendo in un campo
  if (document.body.dataset.tab !== "previsioni" || /input|textarea|select/i.test(e.target?.tagName || "")) return;
  const ch = prevNavAttivo;
  // 0 = reset (vista di partenza), 9 = tutto: due cose diverse, quindi due tasti diversi
  if (e.key === "0") { e.preventDefault(); navReset(ch); }
  if (e.key === "9") { e.preventDefault(); navTutto(ch); }
  if (e.key === "+" || e.key === "=") { e.preventDefault(); navZoomPasso(ch, true); }
  if (e.key === "-") { e.preventDefault(); navZoomPasso(ch, false); }
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    const { a, b } = navSpan(ch);
    const passo = Math.max(1, (b - a) * (e.shiftKey ? 0.5 : 0.12));
    e.preventDefault();
    navPan(ch, e.key === "ArrowLeft" ? -passo : passo);
  }
});
// i gestori di puntatore, zoom e trascinamento si installano UNA volta, sui contenitori stabili
prevInstallaNavigazione();
$("prevFull")?.addEventListener("click", () => {
  const card = document.querySelector(".prev-grafico");
  if (!card) return;
  if (document.fullscreenElement) document.exitFullscreen?.();
  else card.requestFullscreen?.();
});
$("prevPreset")?.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-h]");
  if (!b) return;
  $("prevOrizzonte").value = b.dataset.h;
  prevAggiornaControlli();
  if (!$("prevCorpo").hidden || ($("prevSerie") && $("prevSerie").value)) prevEsegui();
});
// Trascinare un CSV sulla vista fa la stessa cosa di «carica csv»: chi ha il file in mano lo
// trascina, e non deve cercare un pulsante.
(() => {
  const vista = $("previsioniView");
  if (!vista) return;
  const dentro = (e) => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; vista.classList.add("trasporto"); };
  vista.addEventListener("dragover", dentro);
  vista.addEventListener("dragleave", () => vista.classList.remove("trasporto"));
  vista.addEventListener("drop", (e) => {
    e.preventDefault();
    vista.classList.remove("trasporto");
    const f = e.dataTransfer?.files?.[0];
    if (f) prevCaricaFile(f);
  });
})();
$("liveBack").onclick = () => showTab("chat");
$("liveWatch").onclick = () => (liveWatching ? stopWatch() : startWatch());
$("liveControl").onclick = async () => {
  await setControl(liveControl === "human" ? "agent" : "human");
  if (liveControl === "human") {
    $("liveInput").blur();
    liveChatPush("tool", "controllo tuo: clicca nel riquadro per cliccare; per scrivere usa il riquadro «scrivi qui» o «⇩ incolla» (tasti fisici: «⌨ → browser»)");
  }
};
$("liveSend").onclick = () => liveChatSend();
$("liveStopBtn").onclick = () => liveStop();
// tre stati: compatto → espanso → nascosto (per dare tutto lo spazio al browser)
$("liveReload").onclick = async () => {
  try {
    const r = await fetch("/api/browser/reload", { method: "POST" });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      liveChatPush("err", j.error || "ricarica non riuscita");
    } else {
      liveChatPush("tool", "pagina ricaricata");
    }
  } catch (e) {
    liveChatPush("err", e.message);
  }
};

/* La rotellina: se il riquadro è INGRANDITO (1:1 o 2×) deve muovere il riquadro — è il modo per
 * guardarsi intorno su una pagina più grande della finestra — e NON la pagina remota, che
 * scorrerebbe sotto un'immagine immobile (difetto misurato: con 1:1 la rotella faceva scorrere
 * il sito e il riquadro restava fermo). Adattata, invece, la rotella va alla pagina. */
$("liveStage").addEventListener(
  "wheel",
  (e) => {
    const stage = $("liveStage");
    if (stage.classList.contains("zoom-1x") || stage.classList.contains("zoom-2x")) return; // pan locale
    if (liveControl !== "human") return;
    e.preventDefault();
    // con Shift la rotellina scorre di lato, come in un browser
    const orizzontale = e.shiftKey && !e.deltaX;
    const dx = orizzontale ? e.deltaY : e.deltaX;
    const dy = orizzontale ? 0 : e.deltaY;
    liveInvia([
      {
        type: "input_mouse",
        eventType: "mouseWheel",
        x: liveUltimoPunto.x,
        y: liveUltimoPunto.y,
        deltaX: Math.round(dx),
        deltaY: Math.round(dy),
      },
    ]);
  },
  { passive: false },
);

/* ---- gesti sul riquadro: click, doppio click, trascinamento, hover, swipe ---------------
 * Un browser si usa così, e prima mancavano tre cose su quattro: si cliccava (con l'ordine dei
 * tre eventi lasciato al caso), ma il passaggio del mouse non arrivava (niente hover né menu),
 * il doppio click restava due click, il trascinamento non trascinava e col dito non si
 * scorreva. Qui i gesti si riconoscono UNA volta e si mandano in sequenza. */
let liveGesto = null; // gesto in corso: { id, touch, x0, y0, x, y, sy, mosso, scrollato, t0, count, bottone }

/** Muove il puntatore durante un gesto: accodato (l'ordine conta), coalescendo le ripetizioni. */
let liveMovePendente = null;
let liveMoveInCorso = false;
function liveMoveGesto(x, y) {
  liveUltimoPunto = { x, y };
  if (liveInviiInVolo > 0 || liveMoveInCorso) { liveMovePendente = { x, y }; return; }
  liveMoveInCorso = true;
  liveInvia([{ type: "input_mouse", eventType: "mouseMoved", x, y }]).finally(() => {
    liveMoveInCorso = false;
    const p = liveMovePendente;
    liveMovePendente = null;
    if (p) liveMoveGesto(p.x, p.y);
  });
}

const liveStageEl = $("liveStage");
// il riquadro prende il focus quando lo si tocca: da lì in poi i tasti fisici vanno alla pagina
liveStageEl.addEventListener("pointerdown", () => {
  try { liveStageEl.focus({ preventScroll: true }); } catch { /* niente */ }
});

/** Avviso una volta sola: chi clicca nel riquadro senza avere il controllo deve sapere perché
 *  non succede niente (il browser è dell'agente: è il lock anti-conflitto, non un guasto). */
let liveAvvisoControllo = false;
liveStageEl.addEventListener("pointerdown", (e) => {
  if (liveControl !== "human") {
    if (!liveAvvisoControllo) {
      liveAvvisoControllo = true;
      liveChatPush("tool", "per cliccare nella pagina premi «prendi il controllo»: adesso il browser è nelle mani dell'agente");
    }
    return;
  }
  if (e.pointerType === "mouse" && e.button !== 0) return; // il destro si gestisce al rilascio
  const p = livePuntoIn(e);
  if (!p) return; // fuori dalla pagina (banda nera)
  e.preventDefault(); // niente selezione dell'immagine né trascinamento del file
  liveStageEl.classList.add("dragging");
  const touch = e.pointerType !== "mouse";
  const count = touch ? 1 : liveClickCount(p.x, p.y);
  liveGesto = {
    id: e.pointerId,
    touch,
    x0: p.x, y0: p.y, x: p.x, y: p.y,
    sy: e.clientY, // per riconoscere lo swipe sul touch (pixel dello schermo)
    mosso: false,
    scrollato: false,
    t0: performance.now(),
    count,
    bottone: e.button === 2 ? "right" : e.button === 1 ? "middle" : "left",
  };
  try { liveStageEl.setPointerCapture(e.pointerId); } catch { /* non tutti la concedono */ }
  if (!touch) {
    // il mouse preme SUBITO (un trascinamento deve cominciare quando si preme, non al rilascio)
    liveInvia([
      { type: "input_mouse", eventType: "mouseMoved", x: p.x, y: p.y },
      { type: "input_mouse", eventType: "mousePressed", x: p.x, y: p.y, button: liveGesto.bottone, clickCount: count },
    ]);
  }
});

liveStageEl.addEventListener("pointermove", (e) => {
  if (liveControl !== "human") return;
  const p = livePuntoIn(e);
  if (!p) return; // il puntatore è uscito dalla pagina: si ignora
  if (!liveGesto || liveGesto.id !== e.pointerId) {
    // nessun gesto: è un passaggio del mouse (hover)
    if (e.pointerType === "mouse") liveHover(p.x, p.y);
    return;
  }
  liveGesto.x = p.x;
  liveGesto.y = p.y;
  if (liveGesto.touch) {
    // SWIPE = scorrimento della pagina remota. Si misura in pixel dello schermo, perché lo
    // scorrimento è una sensazione: 1px di dito deve corrispondere a ~1px di pagina.
    const dy = e.clientY - liveGesto.sy;
    if (Math.abs(dy) >= 6) {
      liveGesto.scrollato = true;
      liveGesto.sy = e.clientY;
      liveInvia([
        {
          type: "input_mouse",
          eventType: "mouseWheel",
          x: liveGesto.x,
          y: liveGesto.y,
          deltaX: 0,
          deltaY: Math.round(-dy * 1.4),
        },
      ]);
    }
    return;
  }
  if (Math.abs(p.x - liveGesto.x0) > 2 || Math.abs(p.y - liveGesto.y0) > 2) liveGesto.mosso = true;
  liveMoveGesto(p.x, p.y);
});

function liveChiudiGesto(e, annulla) {
  const g = liveGesto;
  if (!g || (e && g.id !== e.pointerId)) return;
  liveGesto = null;
  liveStageEl.classList.remove("dragging");
  const durata = performance.now() - g.t0;
  if (g.touch) {
    // dito: un tocco breve e fermo è un click; uno swipe è già stato mandato come scorrimento
    if (!g.scrollato && !annulla && durata < 700) liveClickIn(g.x, g.y);
    return;
  }
  if (annulla) return; // gesto annullato: si lascia com'è (niente rilascio inventato)
  liveInvia([
    { type: "input_mouse", eventType: "mouseMoved", x: g.x, y: g.y },
    { type: "input_mouse", eventType: "mouseReleased", x: g.x, y: g.y, button: g.bottone, clickCount: g.count || 1 },
  ]);
}
liveStageEl.addEventListener("pointerup", (e) => liveChiudiGesto(e, false));
liveStageEl.addEventListener("pointercancel", (e) => liveChiudiGesto(e, true));
// il tasto destro: si manda alla pagina (in un browser vero il menu contestuale è della pagina)
liveStageEl.addEventListener("contextmenu", (e) => {
  if (liveControl !== "human") return;
  e.preventDefault();
  const p = livePuntoIn(e);
  if (!p) return;
  liveClickIn(p.x, p.y, "right");
});
/* Doppio click sul riquadro SENZA controllo in mano: apre lo schermo intero. È il gesto che si
 * aspetta da un riquadro che si vuole usare come browser; con il controllo in mano il doppio
 * click è della pagina (link, selezione di parola) e non va rubato. */
$("liveStage").addEventListener("dblclick", (e) => {
  if (liveControl === "human") return;
  if (e.target !== $("liveImg")) return;
  setSchermoIntero(!document.querySelector(".livewrap").classList.contains("full"));
});

// barra di navigazione della vista live: indietro e avanti, come in un browser
async function liveHistory(dir) {
  try {
    const r = await fetch("/api/browser/history", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dir }),
    });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      liveChatPush("err", j.error || `navigazione non riuscita (${r.status})`);
    }
  } catch (e) {
    liveChatPush("err", e.message);
  }
}
$("liveHistoryBack").onclick = () => liveHistory("back");
$("liveHistoryFwd").onclick = () => liveHistory("forward");

// barra indirizzi: Invio naviga (o cerca, se non sembra un dominio)
$("liveUrlBar").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  e.stopPropagation(); // non deve arrivare al listener globale della tastiera
  liveNavigate(e.target.value);
  e.target.blur();
});
/** Tre stati del log, in un posto solo: compatto, espanso, nascosto. */
function liveLogStato(modo) {
  const el = $("liveChatLog");
  const btn = $("liveLogToggle");
  if (!el || !btn) return;
  el.classList.toggle("hidden", modo === "nascosto");
  el.classList.toggle("expanded", modo === "espanso");
  btn.classList.remove("nuovo");
  btn.textContent = modo === "espanso" ? "▾ log" : modo === "nascosto" ? "▸ log" : "▴ log";
  btn.title = modo === "espanso" ? "Comprimi il log" : modo === "nascosto" ? "Mostra il log" : "Espandi il log";
}
function liveLogModo() {
  const el = $("liveChatLog");
  if (!el) return "compatto";
  return el.classList.contains("hidden") ? "nascosto" : el.classList.contains("expanded") ? "espanso" : "compatto";
}
$("liveLogToggle").onclick = () => {
  const modo = liveLogModo();
  liveLogStato(modo === "nascosto" ? "compatto" : modo === "espanso" ? "nascosto" : "espanso");
};

/* --- ingrandimento del riquadro: adatta → 1:1 → 2× -------------------------
 * Senza questo, su un telefono il frame 1280×720 ridotto a ~374px non si legge: si vede che
 * «c'è una pagina», non cosa dice. Le tre modalità sono classi sul riquadro, quindi il pan
 * è lo scorrimento nativo del contenitore (funziona col dito, senza JS). */
const LIVE_ZOOM = [
  { cls: "", testo: "adatta", titolo: "Riquadro adattato alla finestra (clicca per ingrandire a 1:1)" },
  { cls: "zoom-1x", testo: "1:1", titolo: "Pagina alla sua dimensione reale: scorri per muoverti (clicca per 2×)" },
  { cls: "zoom-2x", testo: "2×", titolo: "Pagina al doppio: scorri per muoverti (clicca per tornare ad adattata)" },
];
let liveZoom = 0;
function applicaZoom() {
  const stage = $("liveStage");
  const btn = $("liveZoom");
  if (!stage || !btn) return;
  stage.classList.remove("zoom-1x", "zoom-2x");
  if (LIVE_ZOOM[liveZoom].cls) stage.classList.add(LIVE_ZOOM[liveZoom].cls);
  $("liveZoomIco").textContent = "\u2922";
  $("liveZoomLbl").textContent = " " + LIVE_ZOOM[liveZoom].testo;
  btn.title = LIVE_ZOOM[liveZoom].titolo;
}
$("liveZoom").onclick = () => {
  liveZoom = (liveZoom + 1) % LIVE_ZOOM.length;
  applicaZoom();
};
$("liveFull").onclick = () => setSchermoIntero(!document.querySelector(".livewrap").classList.contains("full"));

/**
 * Schermo intero, su due strade.
 *
 * 1. `requestFullscreen` sull'elemento della vista: è lo schermo intero VERO — niente header
 *    della dashboard, niente cornice del browser, e `Esc` funziona senza che lo dobbiamo
 *    simulare. Se il browser non la concede (iPhone su elementi che non sono video) si resta
 *    sull'overlay, che ha la stessa geometria.
 * 2. In entrambi i casi il riquadro prende l'area, e il VIEWPORT del browser remoto viene
 *    portato a quella misura: senza, un frame 1280×720 dentro un'area 1600×900 lascia due
 *    bande nere e la pagina resta impaginata per uno schermo più piccolo. Il viewport si
 *    riporta a com'era quando si esce, perché il browser è anche quello dell'agente.
 */
async function liveSetViewport(width, height) {
  try {
    const r = await fetch("/api/browser/viewport", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ width, height }),
    });
    if (!r.ok) return null;
    return (await r.json()).viewport || null;
  } catch {
    return null;
  }
}

/**
 * Fa coincidere il browser remoto con l'area che si vede.
 *
 * Perché serve: un frame 1280×720 dentro un riquadro 1600×700 lascia due bande nere, e su un
 * telefono la stessa pagina ridotta a 374px è un francobollo. Con il viewport uguale all'area
 * la pagina è impaginata per lo spazio che ha davvero — che è quello che fa un browser.
 * Si fa solo quando il browser è NELLE MANI DELL'UTENTE (o a schermo intero): se sta lavorando
 * l'agente, il viewport resta quello suo, e quello che si vede è il suo schermo.
 * Il viewport iniziale si ricorda e si rimette quando si esce, perché il browser è condiviso.
 */
function liveAllineaViewport() {
  clearTimeout(liveViewportTimer);
  // con la vista aperta il browser remoto prende la misura dell'area: niente bande nere, e su
  // telefono la pagina è impaginata per il telefono invece di essere un francobollo
  const deveAdattare = document.body.dataset.tab === "live" || document.body.classList.contains("live-full");
  if (!deveAdattare) {
    if (liveViewportPrima) {
      liveSetViewport(liveViewportPrima.width, liveViewportPrima.height);
      liveViewportPrima = null;
      liveUltimoViewport = { w: 0, h: 0 };
    }
    return;
  }
  // ritardo: il layout deve finire di assestarsi (e non si cambia viewport a ogni pixel)
  liveViewportTimer = setTimeout(async () => {
    const st = $("liveStage").getBoundingClientRect();
    if (st.width < 300 || st.height < 240) return;
    const w = Math.min(1920, Math.max(320, Math.round(st.width / 2) * 2));
    const h = Math.min(1200, Math.max(300, Math.round(st.height / 2) * 2));
    if (Math.abs(w - liveUltimoViewport.w) < 30 && Math.abs(h - liveUltimoViewport.h) < 30) return;
    if (!liveViewportPrima) {
      const v = (liveStatoLive && liveStatoLive.viewport) || {};
      liveViewportPrima = { width: v.width || 1280, height: v.height || 720 };
    }
    liveUltimoViewport = { w, h };
    await liveSetViewport(w, h);
  }, 500);
}

function setSchermoIntero(on) {
  const wrap = document.querySelector(".livewrap");
  const btn = $("liveFull");
  if (!wrap) return;
  wrap.classList.toggle("full", on);
  document.body.classList.toggle("live-full", on);
  // a schermo intero il browser deve avere tutto lo spazio: il log si chiude da sé (torna
  // com'era uscendo), altrimenti resterebbe un pannello che copre la pagina
  if (on) {
    if (!liveLogPrimaFull) liveLogPrimaFull = liveLogModo();
    if (liveLogModo() !== "espanso") liveLogStato("nascosto");
  } else if (liveLogPrimaFull) {
    liveLogStato(liveLogPrimaFull);
    liveLogPrimaFull = null;
  }
  if (btn) {
    btn.textContent = on ? "⤡" : "⛶";
    btn.title = on ? "Torna alla vista normale (Esc)" : "Schermo intero: il riquadro prende tutta la finestra e il browser remoto si adatta all'area";
  }
  const vista = $("liveView");
  if (on) {
    // lo schermo intero nativo è la strada preferita; se il browser lo nega resta l'overlay
    if (vista && vista.requestFullscreen && !document.fullscreenElement) {
      vista.requestFullscreen({ navigationUI: "hide" }).catch(() => { /* overlay: va bene lo stesso */ });
    }
    liveAllineaViewport();
  } else {
    clearTimeout(liveViewportTimer);
    if (document.fullscreenElement && (document.fullscreenElement === vista || document.fullscreenElement.contains(vista))) {
      document.exitFullscreen?.().catch(() => { /* niente */ });
    }
    // fuori dallo schermo intero: se il browser è ancora nelle mani dell'utente si riadatta
    // all'area normale; altrimenti torna com'era (liveAllineaViewport decide)
    liveAllineaViewport();
  }
}

/** Riporta il browser remoto al viewport che aveva prima che lo adattassimo. Si chiama quando
 *  si lascia la vista live: il browser è condiviso con l'agente, non deve restare "a misura
 *  del riquadro" di una vista che non è più aperta. */
function liveRipristinaViewport() {
  clearTimeout(liveViewportTimer);
  if (!liveViewportPrima) return;
  liveSetViewport(liveViewportPrima.width, liveViewportPrima.height);
  liveViewportPrima = null;
  liveUltimoViewport = { w: 0, h: 0 };
}
// Se si esce dallo schermo intero da fuori (Esc del browser, gesto di sistema), la classe di
// overlay va allineata: altrimenti resterebbe "full" senza essere a schermo intero.
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement && document.querySelector(".livewrap.full")) {
    const wrap = document.querySelector(".livewrap");
    wrap.classList.remove("full");
    document.body.classList.remove("live-full");
    const btn = $("liveFull");
    if (btn) { btn.textContent = "⛶"; btn.title = "Schermo intero: il riquadro prende tutta la finestra e il browser remoto si adatta all'area"; }
    liveAllineaViewport();
  }
});
addEventListener("resize", () => { if (document.body.dataset.tab === "live") liveAllineaViewport(); });
/* L'area del riquadro cambia anche senza un resize della finestra: aprire il log, mostrare la
 * riga «scrivi qui», entrare in schermo intero. Il viewport remoto segue l'area vera, quindi si
 * osserva l'elemento e non la finestra. */
if (window.ResizeObserver) {
  try {
    new ResizeObserver(() => { if (document.body.dataset.tab === "live") liveAllineaViewport(); }).observe($("liveStage"));
  } catch { /* niente: resta il resize della finestra */ }
}
addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (document.querySelector(".livewrap.full")) setSchermoIntero(false);
});

/** Su telefono il log parte chiuso (lascia ~130px al riquadro del browser) ma solo se non ci
 *  sono messaggi da leggere: chi torna sulla vista non perde quello che era arrivato. */
function liveLogSuMisura() {
  if (!window.matchMedia("(max-width: 760px)").matches) return;
  if (liveChatMsgs.length) return;
  liveLogStato("nascosto");
}
$("liveFocusBtn").onclick = () => {
  // toglie il focus dalla chat: da qui in poi i tasti vanno al browser (modalità controllo)
  $("liveInput").blur();
  if (liveControl !== "human") {
    liveChatPush("tool", "prima premi «prendi il controllo», poi i tasti andranno al browser");
    return;
  }
  liveChatPush("tool", "tastiera fisica verso il browser: clicca nel riquadro e scrivi (da telefono usa il riquadro «scrivi qui»)");
};
$("liveInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    liveChatSend();
  }
});
/* Il click non si ascolta qui: lo producono i gesti (pointerdown/move/up), che distinguono
 * click, doppio click, trascinamento e swipe e mandano gli eventi NELL'ORDINE giusto. */

// tastiera: solo nella vista live e solo in modalità controllo, per non rubare i tasti alla chat
addEventListener("keydown", (e) => {
  if (document.body.dataset.tab !== "live") return;
  // Alt+← / Alt+→ = indietro/avanti: valgono sempre, è navigazione (come i pulsanti della barra)
  if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
    e.preventDefault();
    liveHistory(e.key === "ArrowLeft" ? "back" : "forward");
    return;
  }
  if (liveControl !== "human") return;
  // i tasti scritti in un campo dell'interfaccia (chat, indirizzo, «scrivi qui») sono di quel campo
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return;
  // Modificatori attivi => è una scorciatoia, non un carattere da inserire
  const conModificatore = e.ctrlKey || e.altKey || e.metaKey;
  const stampabile = e.key.length === 1 && !conModificatore;
  const SPECIALI = new Set([
    "Enter", "Tab", "Backspace", "Delete", "Escape", " ",
    "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
    "Home", "End", "PageUp", "PageDown", "Insert",
  ]);
  const speciale = SPECIALI.has(e.key) || /^F\d{1,2}$/.test(e.key);
  if (!stampabile && !speciale && !conModificatore) return;
  e.preventDefault();
  if (stampabile) {
    // carattere singolo: dallo stream (immediato, nessun giro sulla CLI), in un solo invio
    liveInvia([
      { type: "input_keyboard", eventType: "keyDown", key: e.key, text: e.key },
      { type: "input_keyboard", eventType: "keyUp", key: e.key },
    ]);
    return;
  }
  // Ctrl/Cmd+V: gli appunti sono quelli del TUO dispositivo, il browser remoto non li ha.
  // Invece di mandare una scorciatoia che non incollerebbe niente, si legge il testo qui e
  // lo si inserisce nel campo attivo della pagina.
  if ((e.ctrlKey || e.metaKey) && !e.altKey && String(e.key).toLowerCase() === "v") {
    liveIncollaDaAppunti();
    return;
  }
  // tasto speciale o scorciatoia: lo stream non li supporta (manda solo key+text),
  // quindi si usa la CLI che li invia al browser correttamente
  let combo = "";
  if (e.ctrlKey) combo += "Control+";
  if (e.altKey) combo += "Alt+";
  if (e.metaKey) combo += "Meta+";
  if (e.shiftKey && e.key.length > 1) combo += "Shift+";
  combo += e.key === " " ? "Space" : e.key;
  pressKeys(combo);
});

/** Invia un tasto o una scorciatoia (Backspace, frecce, Control+a…) tramite il server. */
async function pressKeys(combo) {
  try {
    const r = await fetch("/api/browser/press", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ keys: combo }),
    });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      liveChatPush("err", j.error || `tasto non inviato (${r.status})`);
    }
  } catch (e) {
    liveChatPush("err", e.message);
  }
}

/* ---- riga «scrivi qui / incolla»: scrivere nel sito anche da telefono ----
 * Il problema che risolve: i tasti sono un canale per così dire fisico, quindi senza tastiera
 * fisica (telefono) non si scriveva nulla, e un testo lungo andava digitato per intero.
 * Qui la sorgente è un CAMPO: tocchi, si apre la tastiera di sistema, e quello che scrivi va al
 * campo attivo del sito. Il campo non trattiene il testo (si svuota a ogni inoltro), così non
 * sembra che il testo sia in due posti: è una tastiera, non un secondo campo. */

/** Oltre questa lunghezza conviene un inserimento solo (`inserttext`) invece di un evento di
 *  tasto per carattere: meno giri e nessun rischio di caratteri persi su testi lunghi. */
const LIVE_TEXT_CARATTERI = 12;

/** Manda del testo al campo attivo del browser. Corto: carattere per carattere dallo stream
 *  (canale WebSocket: l'ordine è garantito). Lungo: `/api/browser/inserttext`, un solo giro. */
async function liveSendText(text, { avvisa = true } = {}) {
  if (liveControl !== "human") {
    liveChatPush("err", "prima premi «prendi il controllo»");
    return false;
  }
  const t = String(text || "");
  if (!t) return false;
  if (t.length > LIVE_TEXT_CARATTERI) {
    try {
      const r = await fetch("/api/browser/inserttext", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: t }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        liveChatPush("err", j.error || `inserimento non riuscito (${r.status})`);
        return false;
      }
      if (avvisa) liveChatPush("tool", `inseriti ${j.chars} caratteri nel campo attivo`);
      return true;
    } catch (e) {
      liveChatPush("err", e.message);
      return false;
    }
  }
  // testo corto: i tasti veri, in UN SOLO invio (l'ordine è quello del testo, senza un giro
  // HTTP per carattere: prima erano due richieste a carattere, quindi 24 per un codice di 12)
  const eventi = [];
  for (const ch of t) {
    eventi.push({ type: "input_keyboard", eventType: "keyDown", key: ch, text: ch });
    eventi.push({ type: "input_keyboard", eventType: "keyUp", key: ch });
  }
  return liveInvia(eventi); // canale giù: l'avviso è già uscito, si evita di insistere
}

/** Il campo è una tastiera: quello che ci finisce dentro (digitato, dettato o incollato) parte
 *  subito verso il browser e il campo torna vuoto. */
function liveTypeFlush(text) {
  $("liveTypeBox").value = "";
  liveSendText(text);
}

$("liveTypeBox").addEventListener("input", (e) => {
  const v = e.target.value;
  if (!v) return;
  liveTypeFlush(v);
});
$("liveTypeBox").addEventListener("paste", (e) => {
  // l'incolla nel campo NON deve restare nel campo: va al sito. È anche la via di ripiego
  // quando il browser non concede al pulsante «incolla» la lettura degli appunti.
  const t = e.clipboardData ? e.clipboardData.getData("text") : "";
  e.preventDefault();
  if (t) liveTypeFlush(t);
});
$("liveTypeBox").addEventListener("keydown", (e) => {
  // i tasti che non producono testo passano dalla CLI (lo stream non li copre)
  const COMBO = {
    Backspace: "Backspace", Delete: "Delete", Enter: "Enter", Tab: "Tab", Escape: "Escape",
    ArrowUp: "ArrowUp", ArrowDown: "ArrowDown", ArrowLeft: "ArrowLeft", ArrowRight: "ArrowRight",
    Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown",
  };
  if (COMBO[e.key]) {
    e.preventDefault();
    pressKeys(COMBO[e.key]);
  }
});

/** Legge il testo dagli appunti. Può fallire per permesso negato, contesto non sicuro o
 *  browser che non lo permette: in quel caso si dice cosa fare invece di non fare nulla. */
async function liveReadClipboard() {
  try {
    if (!navigator.clipboard || !navigator.clipboard.readText) return "";
    return await navigator.clipboard.readText();
  } catch {
    return "";
  }
}

/** Incolla nel campo attivo della pagina il testo degli appunti del TUO dispositivo. Usato dal
 *  pulsante «⇩ incolla» e da Ctrl+V: gli appunti del desktop non esistono nel browser remoto,
 *  quindi la scorciatoia da sola non incollerebbe niente. */
async function liveIncollaDaAppunti() {
  if (liveControl !== "human") {
    liveChatPush("err", "prima premi «prendi il controllo», poi incolla");
    return;
  }
  const t = await liveReadClipboard();
  if (!t) {
    // niente appunti leggibili: il campo è la via sicura (tocco lungo o Ctrl+V)
    $("liveTypeBox").focus();
    liveChatPush("tool", "non riesco a leggere gli appunti: incolla il testo nel riquadro «scrivi qui» — va diretto al sito");
    return;
  }
  const inviato = await liveSendText(t, { avvisa: false });
  if (inviato) liveChatPush("tool", `incollati ${t.length} caratteri nel campo attivo`);
}
$("livePasteBtn").onclick = () => liveIncollaDaAppunti();
$("liveBackspaceBtn").onclick = () => pressKeys("Backspace");
$("liveEnterBtn").onclick = () => pressKeys("Enter");
$("progettoBack").onclick = () => showTab("chat");
$("filesBack").onclick = () => showTab("chat");
$("agendaBack").onclick = () => showTab("chat");
$("progettoRefresh").onclick = () => loadProgetto();
$("progettoAdd").onclick = () => {
  showTab("files");
  toast("Scegli una cartella nella vista File e premi ☆: diventa una cartella del progetto (la vede anche l'agente)");
};
$("agendaRefresh").onclick = () => loadAgenda();
addEventListener("click", (e) => {
  const w = $("featWrap"), p = $("featPanel"), ps = $("servPanel");
  if (w && ((p && !p.hidden) || (ps && !ps.hidden)) && !w.contains(e.target)) {
    applicaPannello(p, $("featBtn"), false);
    applicaPannello(ps, $("servBtn"), false);
  }
});
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && (!$("featPanel").hidden || !$("servPanel").hidden)) {
    applicaPannello($("featPanel"), $("featBtn"), false);
    applicaPannello($("servPanel"), $("servBtn"), false);
  }
});
$("fNewFile").onclick = async () => {
  const name = prompt("Nome nuovo file:"); if (!name) return;
  const p = jr(currentDir, name);
  const r = await fetch("/api/file", { method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({ path: p, content: "" }) });
  const j = await r.json();
  if (!r.ok) return alert(j.error || "errore");
  loadDir(currentDir); openFile(j.path);
};
$("fNewDir").onclick = async () => {
  const name = prompt("Nome nuova cartella:"); if (!name) return;
  const r = await fetch("/api/file/mkdir", { method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({ path: jr(currentDir, name) }) });
  const j = await r.json();
  if (!r.ok) return alert(j.error || "errore");
  loadDir(currentDir);
};
$("fRefresh").onclick = refreshDir;
$("fMedia").onclick = () => { showTab("files"); loadDir(mediaRel ?? ""); };
$("fUpload").onclick = () => $("fUploadInput").click();
$("fUploadInput").onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  const r = await fetch("/api/upload?dir=" + encodeURIComponent(currentDir) + "&name=" + encodeURIComponent(f.name), { method: "POST", body: f });
  const j = await r.json();
  e.target.value = "";
  if (!r.ok) return alert(j.error || "errore");
  loadDir(currentDir);
};

setInterval(() => { if (startedAt) $("s-time").textContent = fmtDur(Date.now() - startedAt); }, 1000);

/* ================= STOP, MODIFICA/RIGENERA, EXPORT ================= */
let partialAfterAbort = null;
let editingLast = false;

/** ⏹ interrompe la generazione e conserva il testo già arrivato. */
async function stopStream() {
  partialAfterAbort = {
    text: currentAssistantText(),
    thinking: currentThinkingText(),
  };
  $("stop").disabled = true;
  try {
    const r = await fetch("/api/abort", { method: "POST" });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      $("err").textContent = j.error || "stop non riuscito";
    }
  } catch {
    $("err").textContent = "connessione persa";
  }
  $("stop").disabled = false;
  $("err").textContent = $("err").textContent || "⏹ generazione interrotta";
}

/** ✎ mette l'ultimo messaggio utente nell'input per riscriverlo. */
function startEditMessage(text) {
  editingLast = true;
  input.value = text || "";
  $("editBar").hidden = false;
  autosize();
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}
function cancelEdit(keepText) {
  editingLast = false;
  $("editBar").hidden = true;
  if (!keepText) { input.value = ""; autosize(); }
}
$("editCancel").onclick = () => cancelEdit(false);

/** ↻ rigenera l'ultima risposta senza riscrivere il prompt. */
async function regenerateLast() {
  if ($("dot").classList.contains("on")) return;
  if (!confirm("Rigenerare l'ultima risposta?\n\nIl ramo precedente resta nel file di sessione, ma la conversazione continua da qui.")) return;
  partialAfterAbort = null;
  cancelEdit(false);
  $("err").textContent = "";
  newAssistantBubble();
  setStatus(true);
  try {
    const r = await fetch("/api/messages/regenerate", { method: "POST" });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      $("err").textContent = j.error || "errore";
      setStatus(false);
    }
  } catch { $("err").textContent = "connessione persa"; setStatus(false); }
}

/* ================= PWA + NOTIFICHE ================= */
function notifyPref() { return localStorage.getItem("pi.notify") !== "off"; }
function renderNotifyToggle() {
  const b = $("notifyToggle");
  const supported = "Notification" in window;
  const on = notifyPref() && supported;
  b.classList.toggle("on", on);
  b.innerHTML = `<span class="led"></span>${on ? "notifiche ON" : "notifiche"}`;
  b.disabled = !supported;
  $("notifyHint").textContent = supported
    ? (Notification.permission === "denied" ? "bloccate dal browser" : on ? "avviso a risposta pronta" : "spente")
    : "non supportate";
}
async function ensureNotifyPermission() {
  if (!("Notification" in window)) return false;
  if (Notification.permission === "granted") return true;
  if (Notification.permission === "denied") return false;
  try { return (await Notification.requestPermission()) === "granted"; } catch { return false; }
}
async function notifyDone(text) {
  if (!notifyPref() || !("Notification" in window) || !document.hidden) return;
  if (Notification.permission !== "granted") return;
  const body = (text || "").replace(/\s+/g, " ").trim().slice(0, 140) || "Risposta completata";
  try {
    const reg = navigator.serviceWorker ? await navigator.serviceWorker.getRegistration() : null;
    if (reg && reg.showNotification) {
      await reg.showNotification("Universalis Harness · risposta pronta", {
        body, icon: "/icon-192.png", badge: "/icon-192.png", tag: "pi-done", silent: false,
      });
    } else {
      new Notification("Universalis Harness · risposta pronta", { body, icon: "/icon-192.png", tag: "uh-done" });
    }
  } catch { /* niente notifica: non è un errore fatale */ }
}
$("notifyToggle").onclick = async () => {
  const next = !notifyPref();
  localStorage.setItem("pi.notify", next ? "on" : "off");
  if (next) {
    const ok = await ensureNotifyPermission();
    if (!ok) $("err").textContent = "⚠️ notifiche bloccate dal browser";
  }
  renderNotifyToggle();
};
renderNotifyToggle();
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
// primo invio = primo gesto utente: chiedi il permesso senza essere invadente
let askedNotify = false;
function maybeAskNotify() {
  if (askedNotify || !notifyPref() || !("Notification" in window)) return;
  askedNotify = true;
  if (Notification.permission === "default") ensureNotifyPermission().then(renderNotifyToggle);
}

/* ================= RICERCA NELLE CHAT ================= */
let chatSearchTimer = null;
$("chatSearch").addEventListener("input", (e) => {
  const q = e.target.value.trim();
  clearTimeout(chatSearchTimer);
  if (q.length < 2) { renderSessions(); return; }
  chatSearchTimer = setTimeout(async () => {
    try {
      const r = await fetch("/api/sessions/search?q=" + encodeURIComponent(q));
      const j = await r.json();
      renderChatSearch(j.results || [], q);
    } catch { /* ignore */ }
  }, 220);
});
function renderChatSearch(results, q) {
  const el = $("sessionList");
  el.innerHTML = "";
  if (!results.length) { el.innerHTML = '<div class="empty">Nessun risultato per “' + escHtml(q) + '”</div>'; return; }
  for (const r of results) {
    const card = document.createElement("div");
    card.className = "sres";
    const h = document.createElement("div");
    h.className = "sres-h";
    const nm = document.createElement("div");
    nm.className = "nm";
    nm.textContent = r.name || `Chat ${String(r.id).slice(0, 8)}`;
    const meta = document.createElement("div");
    meta.className = "meta";
    meta.textContent = `${r.hits} riscontri · ${fmtWhen(r.modified)}`;
    const dl = document.createElement("button");
    dl.type = "button"; dl.className = "sres-act"; dl.textContent = "⬇ md";
    dl.onclick = (ev) => { ev.stopPropagation(); window.location = "/api/sessions/export?id=" + encodeURIComponent(r.id); };
    h.appendChild(nm); h.appendChild(meta); h.appendChild(dl);
    card.appendChild(h);
    const open = () => openSessionById(r.id);
    card.style.cursor = "pointer";
    card.onclick = open;
    for (const s of r.snippets || []) {
      const d = document.createElement("div");
      d.className = "sres-hit";
      d.innerHTML = escHtml(s.before) + (s.match ? "<smark>" + escHtml(s.match) + "</smark>" : "") + escHtml(s.after);
      card.appendChild(d);
    }
    el.appendChild(card);
  }
}
function escHtml(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
$("exportChat").onclick = () => {
  window.location = "/api/sessions/export?id=" + encodeURIComponent(currentSessionId || "");
};

/* ================= RICERCA NEI FILE ================= */
let fileSearchTimer = null;
let fileSearchCtl = null;
// percorso della cartella dell'istanza (data.istanza): serve al tasto «istanza» nel breadcrumb
let istanzaDir = "";
$("fSearch").onclick = () => {
  const p = $("fSearchPanel");
  p.hidden = !p.hidden;
  if (!p.hidden) $("fSearchInput").focus();
  else { $("fResults").hidden = true; $("fResults").innerHTML = ""; $("fileList").hidden = false; }
};
$("fSearchClose").onclick = () => { $("fSearchPanel").hidden = true; $("fResults").hidden = true; $("fileList").hidden = false; };
$("fSearchInput").addEventListener("input", cercaNeiFile);
// il flag cambia l'oggetto della ricerca: si riesegue subito, senza aspettare che si riscriva
$("fSearchCosa")?.addEventListener("change", () => {
  const cosa = $("fSearchCosa").value;
  $("fSearchInput").placeholder = cosa === "contenuto"
    ? "🔍 cerca nel contenuto dei file sotto la root…"
    : cosa === "file"
      ? "🔍 cerca per nome di file sotto la root…"
      : "🔍 cerca per nome di cartelle sotto la root…";
  cercaNeiFile();
});
$("fSearchAmbito")?.addEventListener("change", () => {
  $("fSearchInput").placeholder = $("fSearchAmbito").value === "tutto"
    ? "🔍 cerca in tutto il server…"
    : $("fSearchInput").placeholder.replace("in tutto il server", "in questa cartella");
  cercaNeiFile();
});
function cercaNeiFile() {
  const q = $("fSearchInput").value.trim();
  const cosa = $("fSearchCosa")?.value || "contenuto";
  const ambito = $("fSearchAmbito")?.value || "tutto";
  clearTimeout(fileSearchTimer);
  if (q.length < 2) { $("fResults").hidden = true; $("fileList").hidden = false; return; }
  fileSearchTimer = setTimeout(async () => {
    // una digitazione nuova annulla la ricerca precedente: senza questo, digitando in fretta
    // partivano più scansioni del disco in parallelo e vinceva l'ultima arrivata
    fileSearchCtl?.abort();
    fileSearchCtl = new AbortController();
    const mio = fileSearchCtl;
    try {
      const r = await fetch(
        "/api/search/files?q=" + encodeURIComponent(q) +
        "&cosa=" + encodeURIComponent(cosa) +
        "&ambito=" + encodeURIComponent(ambito) +
        "&path=" + encodeURIComponent(currentDir || ""),
        { signal: mio.signal },
      );
      const j = await r.json();
      if (mio.signal.aborted) return;
      if (j.cosa === "file" || j.cosa === "cartelle") renderNomeSearch(j, q);
      else renderFileSearch(j, q);
    } catch (e) { /* annullata o rete: non è un errore da mostrare */ }
  }, 400);
}
/** Risultati della ricerca PER NOME (flag «file» / «cartelle»): si clicca e si apre. */
function renderNomeSearch(j, q) {
  const el = $("fResults");
  el.innerHTML = "";
  el.hidden = false;
  $("fileList").hidden = true;
  const results = j.results || [];
  const cartelle = j.cosa === "cartelle";
  const info = document.createElement("div");
  info.className = "lbl";
  info.style.color = "var(--faint)";
  info.style.fontSize = "12px";
  info.textContent = results.length
    ? `${results.length} ${cartelle ? "cartelle trovate" : "file trovati"}${j.truncated ? " (troncato: alza il tempo o restringi l'ambito)" : ""} · ${j.scanned} elementi controllati · in ${escHtml(j.da || "?")}`
    : `Nessun${cartelle ? "a cartella" : " file"} con “${q}” nel nome`;
  el.appendChild(info);
  for (const r of results) {
    const card = document.createElement("div");
    card.className = "sres";
    card.style.cursor = "pointer";
    card.title = r.path;
    const h = document.createElement("div");
    h.className = "sres-h";
    const nm = document.createElement("div");
    nm.className = "nm";
    nm.textContent = (r.type === "dir" ? "📁 " : "📄 ") + r.name;
    h.appendChild(nm);
    card.appendChild(h);
    card.onclick = () => {
      $("fResults").hidden = true;
      $("fileList").hidden = false;
      if (r.type === "dir") loadDir(r.path);
      else openFile(r.path);
    };
    el.appendChild(card);
  }
}
function renderFileSearch(j, q) {
  const el = $("fResults");
  el.innerHTML = "";
  el.hidden = false;
  $("fileList").hidden = true;
  const results = j.results || [];
  const info = document.createElement("div");
  info.className = "lbl";
  info.style.color = "var(--faint)";
  info.style.fontSize = "12px";
  info.textContent = results.length
    ? `${results.length} riscontri in ${new Set(results.map(r => r.path)).size} file${j.truncated ? " (troncato: restringi l'ambito)" : ""} · ${j.scanned} file scansionati · in ${escHtml(j.da || "?")}`
    : `Nessun risultato per “${q}”`;
  el.appendChild(info);
  for (const r of results) {
    const card = document.createElement("div");
    card.className = "sres";
    card.style.cursor = "pointer";
    const h = document.createElement("div");
    h.className = "sres-h";
    const nm = document.createElement("div"); nm.className = "nm"; nm.textContent = r.path;
    const meta = document.createElement("div"); meta.className = "meta"; meta.textContent = "riga " + r.line;
    h.appendChild(nm); h.appendChild(meta);
    const d = document.createElement("div");
    d.className = "sres-hit";
    const t = r.text || "";
    const i = t.toLowerCase().indexOf(q.toLowerCase());
    d.innerHTML = i < 0
      ? escHtml(t)
      : escHtml(t.slice(0, i)) + "<smark>" + escHtml(t.slice(i, i + q.length)) + "</smark>" + escHtml(t.slice(i + q.length));
    card.appendChild(h); card.appendChild(d);
    card.onclick = () => { openFile(r.path, r.line); };
    el.appendChild(card);
  }
}

/* ================= GOAL / PIANIFICAZIONE / CHECKLIST ================= */
let goals = [];
let goalsLoaded = false;
let goalEditing = null;

/**
 * Righe di un campo del form dei goal: una voce per riga, senza la numerazione o il trattino
 * che l'utente può aver scritto di suo (i passi sono già numerati dalla scheda: senza questo si
 * leggeva «1 | 1. primo passo»). Le righe vuote si scartano.
 */
function goalLines(value) {
  return String(value || "")
    .split("\n")
    .map((s) => s.replace(/^\s*(?:\d+[.)]|[-*•])\s+/, "").trim())
    .filter(Boolean);
}

function escAttr(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function loadGoals() {
  try {
    const r = await fetch("/api/goals");
    const j = await r.json();
    goals = Array.isArray(j.goals) ? j.goals : [];
  } catch { goals = []; }
  renderGoals();
}

function scrollGoalsTop() { const v = $("goalsView"); if (v) v.scrollTop = 0; }

function goalProgress(g) {
  const total = (g.steps?.length || 0) + (g.checklist?.length || 0);
  if (!total) return { done: 0, total: 0, pct: 0 };
  const done = (g.steps || []).filter((s) => s.done).length + (g.checklist || []).filter((c) => c.done).length;
  return { done, total, pct: Math.round((done / total) * 100) };
}

function renderGoals() {
  const el = $("goalsList");
  el.innerHTML = "";
  const n = goals.length;
  $("goalCount").textContent = n ? n + " goal" : "nessun goal";
  const fgc = $("featGoalCount");
  if (fgc) fgc.textContent = n ? " " + n : "";
  if (goalEditing) el.appendChild(goalForm(goalEditing));
  if (!n && !goalEditing) {
    const d = document.createElement("div");
    d.className = "empty";
    d.innerHTML = '<div class="empty-ico" aria-hidden="true"></div>Nessun goal salvato.<br>Crea il primo per pianificare un obiettivo: una <b>catena di passaggi</b> da eseguire e una <b>checklist</b> da spuntare.';
    el.appendChild(d);
    return;
  }
  for (const g of goals) el.appendChild(goalCard(g));
}

function goalForm(g) {
  const isNew = !g || !g.id;
  const wrap = document.createElement("div");
  wrap.className = "goal-form";
  wrap.innerHTML = `
    <div class="goal-form-h">${isNew ? "🎯 Nuovo goal" : "✎ Modifica goal"}</div>
    <input type="hidden" id="gFormId" value="${escAttr(g?.id || "")}" />
    <div class="gfield"><label>Obiettivo</label><input id="gTitle" maxlength="200" placeholder="es. Migrare il blog su un nuovo dominio" value="${escAttr(g?.title || "")}" /></div>
    <div class="gfield"><label>Descrizione (opzionale)</label><textarea id="gDesc" placeholder="Contesto, criterio di successo…">${escHtml(g?.description || "")}</textarea></div>
    <div class="gfield"><label>⛓ Catena di passaggi — uno per riga, in ordine</label><textarea id="gSteps" placeholder="fare il backup&#10;spostare i file&#10;aggiornare il DNS">${escHtml((g?.steps || []).map((s) => s.title).join("\n"))}</textarea></div>
    <div class="gfield"><label>☑ Checklist — un'attività per riga</label><textarea id="gChecklist" placeholder="controllare i permessi&#10;verificare i certificati">${escHtml((g?.checklist || []).map((c) => c.text).join("\n"))}</textarea></div>
    <div class="gfield"><label>Stato</label><select id="gStatus" class="select">
      <option value="active">attivo</option>
      <option value="done">completato</option>
      <option value="archived">archiviato</option>
    </select></div>
    <div class="gform-actions">
      <button class="ghost" id="gCancel" type="button">annulla</button>
      <button class="send" id="gSave" type="button" style="min-height:36px;padding:0 16px;font-size: var(--fs-lg)">salva</button>
    </div>`;
  wrap.querySelector("#gStatus").value = g?.status || "active";
  wrap.querySelector("#gCancel").onclick = () => { goalEditing = null; renderGoals(); };
  wrap.querySelector("#gSave").onclick = saveGoalFromForm;
  wrap.querySelector("#gTitle").focus();
  return wrap;
}

async function saveGoalFromForm() {
  const id = $("gFormId").value;
  const title = $("gTitle").value.trim();
  if (!title) { alert("Serve almeno un titolo (obiettivo)."); return; }
  const existing = goals.find((g) => g.id === id) || null;
  const stepTitles = goalLines($("gSteps").value);
  const chkTexts = goalLines($("gChecklist").value);
  const payload = {
    id: id || undefined,
    title,
    description: $("gDesc").value.trim(),
    status: $("gStatus").value,
    steps: stepTitles.map((t, i) => ({ id: existing?.steps?.[i]?.id, title: t, done: !!(existing?.steps?.[i]?.done) })),
    checklist: chkTexts.map((t, i) => ({ id: existing?.checklist?.[i]?.id, text: t, done: !!(existing?.checklist?.[i]?.done) })),
  };
  const r = await fetch("/api/goals", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { alert(j.error || "errore nel salvataggio"); return; }
  goalEditing = null;
  await loadGoals();
  scrollGoalsTop();
}

function goalCard(g) {
  const card = document.createElement("div");
  card.className = "goal-card" + (g.status === "done" ? " done" : "");
  const prog = goalProgress(g);
  const statusLabel = g.status === "done" ? "completato" : g.status === "archived" ? "archiviato" : "attivo";

  const head = document.createElement("div");
  head.className = "goal-head";
  const title = document.createElement("div");
  title.className = "goal-title";
  title.textContent = g.title;
  const badge = document.createElement("span");
  badge.className = "goal-badge " + g.status;
  badge.textContent = statusLabel;
  head.appendChild(title);
  head.appendChild(badge);
  card.appendChild(head);

  if (g.description) {
    const d = document.createElement("div");
    d.className = "goal-desc";
    d.textContent = g.description;
    card.appendChild(d);
  }

  const pwrap = document.createElement("div");
  pwrap.className = "goal-progress";
  const ph = document.createElement("div");
  ph.className = "goal-progress-h";
  ph.innerHTML = `<span>${prog.done}/${prog.total} completati</span><span>${prog.pct}%</span>`;
  const bar = document.createElement("div");
  bar.className = "bar";
  bar.innerHTML = `<div class="fill" style="width:${prog.pct}%"></div>`;
  pwrap.appendChild(ph);
  pwrap.appendChild(bar);
  card.appendChild(pwrap);

  if ((g.steps || []).length) {
    const sect = document.createElement("div");
    sect.className = "goal-sect";
    const h = document.createElement("div");
    h.className = "goal-sect-h";
    h.textContent = "⛓ catena di passaggi";
    sect.appendChild(h);
    (g.steps || []).forEach((s, i) => {
      const row = document.createElement("div");
      row.className = "step" + (s.done ? " done" : "");
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "chkbox";
      cb.checked = !!s.done;
      cb.title = "Segna il passaggio come completato";
      cb.onchange = () => toggleGoalItem(g.id, "step", s.id);
      const num = document.createElement("span");
      num.className = "num";
      num.textContent = String(i + 1);
      const txt = document.createElement("span");
      txt.className = "txt";
      txt.textContent = s.title;
      row.appendChild(cb);
      row.appendChild(num);
      row.appendChild(txt);
      sect.appendChild(row);
    });
    card.appendChild(sect);
  }

  if ((g.checklist || []).length) {
    const sect = document.createElement("div");
    sect.className = "goal-sect";
    const h = document.createElement("div");
    h.className = "goal-sect-h";
    h.textContent = "☑ checklist";
    sect.appendChild(h);
    for (const c of g.checklist || []) {
      const row = document.createElement("div");
      row.className = "chk" + (c.done ? " done" : "");
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "chkbox";
      cb.checked = !!c.done;
      cb.title = "Spunta l'attività";
      cb.onchange = () => toggleGoalItem(g.id, "check", c.id);
      const txt = document.createElement("span");
      txt.className = "txt";
      txt.textContent = c.text;
      row.appendChild(cb);
      row.appendChild(txt);
      sect.appendChild(row);
    }
    card.appendChild(sect);
  }

  const acts = document.createElement("div");
  acts.className = "goal-actions";
  const exe = document.createElement("button");
  exe.type = "button";
  exe.className = "pill";
  exe.innerHTML = '<span class="led"></span>▶ esegui catena';
  exe.title = "Invia all'agente i passaggi rimanenti da eseguire, in ordine";
  exe.onclick = () => executeGoal(g.id, "all");
  const edt = document.createElement("button");
  edt.type = "button";
  edt.className = "ghost";
  edt.textContent = "✎ modifica";
  edt.onclick = () => { goalEditing = g; renderGoals(); scrollGoalsTop(); };
  const del = document.createElement("button");
  del.type = "button";
  del.className = "ghost";
  del.textContent = "🗑 elimina";
  del.onclick = () => deleteGoal(g.id, g.title);
  const meta = document.createElement("span");
  meta.className = "goal-meta";
  meta.textContent = "aggiornato " + fmtWhen(g.updatedAt);
  acts.appendChild(exe);
  acts.appendChild(edt);
  acts.appendChild(del);
  acts.appendChild(meta);
  card.appendChild(acts);
  return card;
}

async function toggleGoalItem(goalId, kind, itemId) {
  const g = goals.find((x) => x.id === goalId);
  if (!g) return;
  const list = kind === "step" ? g.steps : g.checklist;
  const item = (list || []).find((i) => i.id === itemId);
  if (!item) return;
  item.done = !item.done;
  renderGoals();
  const r = await fetch("/api/goals", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(g) });
  if (!r.ok) { const j = await r.json().catch(() => ({})); alert(j.error || "errore"); await loadGoals(); }
}

async function executeGoal(id, mode) {
  if ($("dot").classList.contains("on")) { alert("C'è già una risposta in corso: attendi o premi ⏹ stop."); return; }
  const r = await fetch("/api/goals/execute", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, mode }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { alert(j.error || "errore"); return; }
  showTab("chat");
}

async function deleteGoal(id, title) {
  if (!confirm("Eliminare il goal “" + title + "”?\n\nLa catena di passaggi e la checklist andranno perse.")) return;
  const r = await fetch("/api/goals/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { alert(j.error || "errore"); return; }
  await loadGoals();
}

$("gNewGoal").onclick = () => { goalEditing = {}; renderGoals(); scrollGoalsTop(); };

/* ================= SKILL (AGENT SKILLS) ================= */
let skills = [];
let skillsLoaded = false;
let skillEditing = null;
let skillDiagnostics = [];
let skillGroupsInfo = [];   // gruppi di visualizzazione (es. le skill di HyperFrames)
// I gruppi si mostrano CHIUSI: "accorpate in una cartella" vuol dire che non occupano la
// schermata; chi cerca una skill di quel pacchetto la apre. Lo stato vive in memoria: al reload
// si riparte chiusi, che è la vista utile.
const skillGruppiAperti = new Set();

/**
 * Aggiorna l'elenco delle skill dal payload del server. Erano cinque punti con le stesse due
 * righe copiate: aggiungere un campo nuovo (i gruppi) significava ricordarsene in tutti e cinque.
 */
function setSkillsDaPayload(j) {
  skills = Array.isArray(j.skills) ? j.skills : [];
  skillGroupsInfo = Array.isArray(j.gruppi) ? j.gruppi : [];
  skillDiagnostics = Array.isArray(j.diagnostics) ? j.diagnostics : [];
}

async function loadSkills() {
  try {
    const r = await fetch("/api/skills");
    const j = await r.json();
    setSkillsDaPayload(j);
  } catch { skills = []; skillGroupsInfo = []; skillDiagnostics = []; }
  renderSkills();
}

function renderSkills() {
  const el = $("skillsList");
  el.innerHTML = "";
  const n = skills.length;
  $("skillCount").textContent = n ? `${n} skill` : "nessuna skill";
  const fsc = $("featSkillCount");
  if (fsc) fsc.textContent = n ? " " + n : "";
  if (skillEditing) el.appendChild(skillForm(skillEditing));
  if (!n && !skillEditing) {
    const d = document.createElement("div");
    d.className = "empty";
    d.innerHTML = '<div class="empty-ico" aria-hidden="true"></div>Nessuna skill.<br>Creane una con <b>＋ nuova skill</b> oppure carica un <b>SKILL.md</b> in formato Claude Code / OpenAI Codex (stesso standard <i>Agent Skills</i>).';
    el.appendChild(d);
    return;
  }
  // Le skill di uno stesso pacchetto si mostrano accorpate: elenco singolo per le skill
  // dell'harness, una «cartella» richiudibile per ogni gruppo (oggi le 13 di HyperFrames, che
  // altrimenti occupavano da sole tutte le schermate e nascondevano le altre).
  const perGruppo = new Map();
  const singole = [];
  for (const s of skills) {
    if (!s.gruppo) { singole.push(s); continue; }
    if (!perGruppo.has(s.gruppo)) perGruppo.set(s.gruppo, []);
    perGruppo.get(s.gruppo).push(s);
  }
  for (const s of singole) el.appendChild(skillCard(s));
  for (const g of skillGroupsInfo) {
    const dentro = perGruppo.get(g.id);
    if (dentro && dentro.length) el.appendChild(skillGroup(g, dentro));
  }
  // un gruppo dichiarato ma non più noto (config cambiata): le sue skill restano visibili,
  // perché una skill non deve mai sparire dalla scheda per un raggruppamento
  for (const [id, dentro] of perGruppo) {
    if (!skillGroupsInfo.some((g) => g.id === id)) for (const s of dentro) el.appendChild(skillCard(s));
  }
  if (skillDiagnostics.length) {
    const box = document.createElement("div");
    box.className = "goal-card";
    const h = document.createElement("div");
    h.className = "goal-sect-h";
    h.textContent = "avvisi";
    box.appendChild(h);
    for (const d of skillDiagnostics) {
      const msg = (d.type ? d.type + ": " : "") + (d.message || "");
      const row = document.createElement("div");
      row.className = "goal-desc";
      // il percorso aiuta a capire QUALE skill è rotta (la diagnostica arriva dal loader)
      const dove = d.path ? String(d.path).replace(/^.*\/media\/skills\//, "") : "";
      row.textContent = dove ? msg + " — " + dove : msg;
      box.appendChild(row);
      // caso tipico: un archivio (.zip/.skill) caricato come SKILL.md, quindi senza frontmatter
      if (/description is required/i.test(d.message || "")) {
        const hint = document.createElement("div");
        hint.className = "goal-desc";
        hint.style.opacity = "0.75";
        hint.textContent =
          "il SKILL.md non ha un frontmatter valido (name + description): se è una skill esportata, " +
          "caricala come archivio .zip / .skill con “carica .md / .zip / .skill”, poi elimina la voce rotta.";
        box.appendChild(hint);
      }
    }
    el.appendChild(box);
  }
}

function skillForm(s) {
  const isNew = !s || !s.name;
  const wrap = document.createElement("div");
  wrap.className = "goal-form";
  wrap.innerHTML = `
    <div class="goal-form-h">${isNew ? "🧩 Nuova skill" : "✎ Modifica skill"}</div>
    <div class="gfield"><label>Nome (minuscole, numeri e trattini)</label><input id="skName" maxlength="64" placeholder="es. rassegna-stampa" value="${escAttr(s?.name || "")}" /></div>
    <div class="gfield"><label>Descrizione (quando usarla — entra nel system prompt)</label><textarea id="skDesc" maxlength="1024" placeholder="es. Questa skill va usata quando l'utente chiede di riassumere le notizie del giorno">${escHtml(s?.description || "")}</textarea></div>
    <div class="gfield"><label>Istruzioni (corpo della skill, Markdown)</label><textarea id="skBody" style="min-height:180px" placeholder="1. cerca le notizie con web_search&#10;2. scrivi un riassunto in italiano…">${escHtml(s?._body || "")}</textarea></div>
    <div class="gform-actions">
      <button class="ghost" id="skCancel" type="button">annulla</button>
      <button class="send" id="skSave" type="button" style="min-height:36px;padding:0 16px;font-size: var(--fs-lg)">salva</button>
    </div>`;
  wrap.querySelector("#skCancel").onclick = () => { skillEditing = null; renderSkills(); };
  wrap.querySelector("#skSave").onclick = saveSkillFromForm;
  wrap.querySelector("#skName").focus();
  return wrap;
}

async function saveSkillFromForm() {
  const name = $("skName").value.trim().toLowerCase();
  const description = $("skDesc").value.trim();
  const content = $("skBody").value;
  if (!name) { alert("Serve il nome della skill."); return; }
  if (!/^[a-z0-9-]+$/.test(name) || name.startsWith("-") || name.endsWith("-") || name.includes("--")) {
    alert("Nome non valido: solo minuscole, numeri e trattini (senza trattini all'inizio/fine o doppi).");
    return;
  }
  if (!description) { alert("Serve la descrizione: spiega cosa fa la skill e quando usarla."); return; }
  const r = await fetch("/api/skills", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, description, content }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { alert(j.error || "errore nel salvataggio"); return; }
  skillEditing = null;
  setSkillsDaPayload(j);
  renderSkills();
}

/**
 * Un gruppo di skill come «cartella»: intestazione con titolo, conteggio e nota, e sotto le sue
 * skill — solo se aperta. Il raggruppamento è SOLO di visualizzazione: il modello continua a
 * vedere ogni skill col suo nome e la sua descrizione, e `/skill:nome` funziona come prima.
 */
function skillGroup(g, lista) {
  const card = document.createElement("div");
  card.className = "goal-card skillgroup";
  const aperto = skillGruppiAperti.has(g.id);
  const head = document.createElement("button");
  head.type = "button";
  head.className = "skillgroup-head";
  head.setAttribute("aria-expanded", aperto ? "true" : "false");
  const freccia = document.createElement("span");
  freccia.className = "skillgroup-freccia";
  freccia.textContent = aperto ? "▾" : "▸";
  const titolo = document.createElement("span");
  titolo.className = "skillgroup-titolo";
  titolo.textContent = g.titolo;
  const conta = document.createElement("span");
  conta.className = "goal-badge";
  conta.textContent = `${lista.length} skill`;
  head.append(freccia, titolo, conta);
  head.onclick = () => {
    if (aperto) skillGruppiAperti.delete(g.id);
    else skillGruppiAperti.add(g.id);
    renderSkills();
  };
  card.appendChild(head);
  if (g.nota) {
    const nota = document.createElement("div");
    nota.className = "skillgroup-nota";
    nota.textContent = g.nota;
    card.appendChild(nota);
  }
  if (aperto) {
    const dentro = document.createElement("div");
    dentro.className = "skillgroup-dentro";
    for (const s of lista) dentro.appendChild(skillCard(s));
    card.appendChild(dentro);
  }
  return card;
}

function skillCard(s) {
  const card = document.createElement("div");
  card.className = "goal-card";
  const head = document.createElement("div");
  head.className = "goal-head";
  const title = document.createElement("div");
  title.className = "goal-title";
  title.textContent = "/" + s.name;
  const badge = document.createElement("span");
  badge.className = "goal-badge";
  // «dashboard» vuol dire «scrivibile dalla dashboard», non «fatta qui»: per una skill di un
  // pacchetto di terzi (HyperFrames) quel badge è falso — si aggiorna da fuori e da sola — e
  // faceva credere che fosse nostra.
  badge.textContent = s.gruppo ? "pacchetto" : s.writable ? "dashboard" : "esterna";
  if (s.gruppo) badge.title = "skill di un pacchetto di terzi: si aggiorna con lo strumento del pacchetto, non da qui";
  head.appendChild(title);
  head.appendChild(badge);
  card.appendChild(head);
  if (s.description) {
    const d = document.createElement("div");
    d.className = "goal-desc";
    d.textContent = s.description;
    card.appendChild(d);
  }
  const meta = document.createElement("div");
  meta.className = "goal-sect-h";
  // "apri" mostra solo SKILL.md: qui si vede subito che la skill è fatta di più file
  meta.textContent = s.fileCount
    ? `${s.filePath || ""} · ${s.fileCount} file · ${fmtSize(s.sizeBytes)}`
    : s.filePath || "";
  card.appendChild(meta);
  // Costo e struttura in una riga: il modello vede SEMPRE nome + descrizione (tutte le skill),
  // mentre il corpo viene letto solo quando la skill serve. Sapere quanto pesa ciascuno dei due
  // è il modo per accorgersi di una descrizione gonfiata o di un corpo diventato un librone.
  const costo = document.createElement("div");
  costo.className = "skillcost";
  costo.textContent =
    (s.righeCorpo ? `corpo ${s.righeCorpo} righe · ` : "") +
    `descrizione ${s.descrizioneCaratteri ?? (s.description || "").length} caratteri sempre nel contesto`;
  card.appendChild(costo);
  // Avvisi sulle regole delle Agent Skills (spec + guide Claude/Codex): non bloccano nulla,
  // dicono dove la skill rischia di non attivarsi o di costare troppo.
  for (const a of s.avvisi || []) {
    const w = document.createElement("div");
    w.className = "skillwarn";
    w.textContent = "⚠ " + a;
    card.appendChild(w);
  }
  const acts = document.createElement("div");
  acts.className = "goal-actions";
  const hint = document.createElement("span");
  hint.className = "goal-meta";
  hint.textContent = "in chat: /" + s.name + " oppure /skill:" + s.name;
  acts.appendChild(hint);
  // cartella della skill nel file manager: references/, scripts/, esempi, docs…
  if (s.dirRootRel) {
    const folder = document.createElement("button");
    folder.type = "button";
    folder.className = "ghost";
    folder.textContent = "📁 cartella";
    folder.title = "Apri nel file manager la cartella della skill (SKILL.md + references + scripts…)";
    folder.onclick = () => { showTab("files"); loadDir(s.dirRootRel); };
    acts.appendChild(folder);
  }
  if (s.writable && s.rootRel) {
    const open = document.createElement("button");
    open.type = "button";
    open.className = "ghost";
    open.textContent = "✎ apri SKILL.md";
    open.onclick = () => openInEditor(s.rootRel);
    acts.appendChild(open);
  }
  if (s.writable) {
    const del = document.createElement("button");
    del.type = "button";
    del.className = "ghost";
    del.textContent = "🗑 elimina";
    del.onclick = () => deleteSkill(s.name);
    acts.appendChild(del);
  }
  card.appendChild(acts);
  return card;
}

async function deleteSkill(name) {
  if (!confirm("Eliminare la skill “/" + name + "”?\n\nIl relativo SKILL.md verrà rimosso dalla cartella skills/ dell'istanza.")) return;
  const r = await fetch("/api/skills/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { alert(j.error || "errore"); return; }
  setSkillsDaPayload(j);
  renderSkills();
}

$("skillNew").onclick = () => { skillEditing = {}; renderSkills(); };
$("skillUploadBtn").onclick = () => $("skillUploadInput").click();
$("skillUploadInput").onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  // Un archivio (.zip, oppure .skill che è lo stesso formato) importa la skill COMPLETA
  // (SKILL.md + references/, scripts/, esempi); un singolo .md crea o aggiorna solo SKILL.md.
  // Il server riconosce comunque l'archivio dal contenuto, anche se l'estensione è diversa.
  const isZip =
    /\.(zip|skill)$/i.test(f.name) ||
    f.type === "application/zip" ||
    f.type === "application/x-zip-compressed" ||
    f.type === "application/octet-stream";
  const limite = isZip ? 8 * 1024 * 1024 : 1024 * 1024;
  if (f.size > limite) {
    alert(`File troppo grande (max ${isZip ? "8" : "1"} MB).`);
    return;
  }
  const url = isZip
    ? "/api/skills/upload-zip?name=" + encodeURIComponent(f.name.replace(/\.(zip|skill)$/i, ""))
    : "/api/skills/upload?name=" + encodeURIComponent(f.name);
  const r = await fetch(url, { method: "POST", body: f });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { alert(j.error || "upload fallito"); return; }
  setSkillsDaPayload(j);
  renderSkills();
};

/* ================= OPERAZIONI PIANIFICATE (CRON) ================= */
let crons = [];
let cronsLoaded = false;
let cronEditing = null;
let cronRunning = null;

const CRON_HELP =
  "esempi: <code>0 8 * * *</code> ogni giorno alle 08:00 · <code>0 9 * * 1</code> lunedì alle 09:00 · " +
  "<code>*/15 * * * *</code> ogni 15 min · <code>0 0 1 * *</code> il primo del mese · <code>@every 2h</code> ogni 2 ore · <code>@daily</code> ogni giorno";
const CRON_QUICK = [
  ["ogni 15 min", "*/15 * * * *"],
  ["ogni ora", "0 * * * *"],
  ["ogni giorno 08:00", "0 8 * * *"],
  ["lunedì 09:00", "0 9 * * 1"],
  ["ogni 30 min", "@every 30m"],
  ["ogni 2 ore", "@every 2h"],
];

/** Tutti gli orari delle pianificazioni sono in ORA ITALIANA. */
const IT_TZ = "Europe/Rome";
// il server dichiara il proprio fuso in /api/schedules: lo usiamo per etichette e formattazione
let cronTz = IT_TZ;
const tzLabel = () => (cronTz === "Europe/Rome" || cronTz === "Europe/Berlin" ? "ora italiana" : `fuso ${cronTz}`);
const CRON_DAYS = [
  ["*", "tutti i giorni"],
  ["1-5", "lun–ven"],
  ["0,6", "sabato e domenica"],
  ["1", "lunedì"],
  ["2", "martedì"],
  ["3", "mercoledì"],
  ["4", "giovedì"],
  ["5", "venerdì"],
  ["6", "sabato"],
  ["0", "domenica"],
];

/** Data/ora in ora italiana, formato compatto (es. "lun 21/09 08:00"). */
function fmtWhenIT(ts) {
  if (!ts) return "–";
  try {
    return new Date(ts).toLocaleString("it-IT", {
      timeZone: cronTz, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
    });
  } catch {
    return new Date(ts).toLocaleString("it-IT");
  }
}

/** "08:30" + giorni -> "30 8 * * <giorni>" (null se l'orario non e' valido). */
function cronFromTime(timeValue, days) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(timeValue || ""));
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (!Number.isInteger(h) || !Number.isInteger(mi) || h > 23 || mi > 59) return null;
  return `${mi} ${h} * * ${days || "*"}`;
}

/** Legge "30 8 * * 1-5" -> { time: "08:30", days: "1-5" } (null se non e' un orario semplice). */
function timeFromCron(schedule) {
  const m = /^(\d{1,2})\s+(\d{1,2})\s+\*\s+\*\s+(\S+)$/.exec(String(schedule || "").trim());
  if (!m) return null;
  const mi = Number(m[1]);
  const h = Number(m[2]);
  if (!Number.isInteger(h) || !Number.isInteger(mi) || h > 23 || mi > 59) return null;
  return {
    time: `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}`,
    days: CRON_DAYS.some(([v]) => v === m[3]) ? m[3] : "*",
  };
}

function fmtRel(ts) {
  if (!ts) return "–";
  const d = ts - Date.now();
  const a = Math.abs(d);
  const txt =
    a < 60000 ? Math.round(a / 1000) + "s"
      : a < 3600000 ? Math.round(a / 60000) + " min"
        : a < 86400000 ? Math.round(a / 3600000) + " h"
          : Math.round(a / 86400000) + " g";
  return (d < 0 ? "in ritardo di " : "tra ") + txt;
}

function toast(msg, kind) {
  const box = $("toasts");
  if (!box) return;
  const el = document.createElement("div");
  el.className = "toast " + (kind || "");
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => { try { el.remove(); } catch { /* ignore */ } }, 6000);
}

/** Avviso (in pagina + notifica di sistema) a fine operazione pianificata. */
async function notifySchedule(ev) {
  const bad = ev.status === "error";
  toast(bad ? `⏰ ${ev.name}: errore — ${ev.error || ""}` : `⏰ ${ev.name}: completata`, bad ? "err" : "ok");
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const opts = {
      body: ((bad ? ev.error : ev.text) || "operazione pianificata eseguita").replace(/\s+/g, " ").slice(0, 140),
      icon: "/icon-192.png", badge: "/icon-192.png", tag: "pi-cron-" + ev.id,
    };
    const reg = navigator.serviceWorker ? await navigator.serviceWorker.getRegistration() : null;
    if (reg && reg.showNotification) await reg.showNotification("⏰ " + ev.name, opts);
    else new Notification("⏰ " + ev.name, opts);
  } catch { /* ignore */ }
}

async function loadCrons() {
  try {
    const r = await fetch("/api/schedules");
    const j = await r.json();
    crons = Array.isArray(j.schedules) ? j.schedules : [];
    cronRunning = j.running || null;
    if (j.tz) cronTz = j.tz;
  } catch { crons = []; }
  renderCrons();
}

function renderCrons() {
  const el = $("cronList");
  el.innerHTML = "";
  const n = crons.length;
  $("cronCount").textContent = n ? n + (n === 1 ? " pianificazione" : " pianificazioni") : "nessuna pianificazione";
  const fc = $("featCronCount");
  if (fc) fc.textContent = n ? " " + n : "";
  const rs = $("cronRunning");
  if (rs) {
    rs.textContent = cronRunning ? "⏳ in esecuzione…" : "";
    rs.classList.toggle("running", !!cronRunning);
  }
  if (cronEditing) el.appendChild(cronForm(cronEditing));
  if (!n && !cronEditing) {
    const d = document.createElement("div");
    d.className = "empty";
    d.innerHTML =
      '<div class="empty-ico" aria-hidden="true"></div>Nessuna operazione pianificata.<br>' +
      "Crea un job con una <b>espressione cron</b> (es. <b>0 8 * * 1</b> = ogni lunedì alle 08:00) oppure, più semplicemente, " +
      "scegli <b>orario e giorni</b> nel form: l'harness lo eseguirà <b>da solo</b>, in una chat dedicata. " +
      "Tutti gli orari sono in <b>ora italiana</b>.";
    el.appendChild(d);
    return;
  }
  for (const j of crons) el.appendChild(cronCard(j));
}

function cronCard(j) {
  const card = document.createElement("div");
  card.className = "goal-card" + (j.enabled ? "" : " cron-off");

  const head = document.createElement("div");
  head.className = "goal-head";
  const title = document.createElement("div");
  title.className = "goal-title";
  title.textContent = "⏰ " + j.name;
  const ls = document.createElement("span");
  ls.className = "goal-badge " + (j.lastStatus === "ok" ? "done" : j.lastStatus === "error" ? "err" : "archived");
  ls.textContent = j.lastStatus === "ok" ? "ultima: ok" : j.lastStatus === "error" ? "ultima: errore" : "mai eseguita";
  const en = document.createElement("span");
  en.className = "goal-badge " + (j.enabled ? "" : "archived");
  en.textContent = j.enabled ? "attiva" : "in pausa";
  head.appendChild(title);
  head.appendChild(ls);
  head.appendChild(en);
  card.appendChild(head);

  const when = document.createElement("div");
  when.className = "cron-when";
  const bits = [`<span><b>${escHtml(j.schedule)}</b></span>`];
  if (j.scheduleError) bits.push(`<span style="color:var(--red)">⚠ ${escHtml(j.scheduleError)}</span>`);
  else if (j.enabled && j.nextRun) bits.push(`<span>prossima <b>${escHtml(fmtRel(j.nextRun))}</b> · ${escHtml(fmtWhenIT(j.nextRun))}</span>`);
  bits.push(j.lastRun ? `<span>ultima esecuzione ${escHtml(fmtWhenIT(j.lastRun))}</span>` : "<span>mai eseguita</span>");
  if (j.durationMs != null) bits.push(`<span>${Math.round(j.durationMs / 1000)}s</span>`);
  if (j.runCount) bits.push(`<span>${j.runCount} esecuzion${j.runCount === 1 ? "e" : "i"}</span>`);
  when.innerHTML = bits.join('<span class="csep">·</span>');
  card.appendChild(when);

  const p = document.createElement("div");
  p.className = "cron-prompt";
  if (j.action === "goal") {
    const g = goals.find((x) => x.id === j.goalId);
    p.textContent = "🎯 esegue il goal: " + (g ? g.title : "(goal eliminato)");
  } else {
    p.textContent = "💬 " + (j.prompt || "");
  }
  card.appendChild(p);

  if (j.lastError) {
    const e = document.createElement("div");
    e.className = "tool err";
    e.textContent = "⚠️ " + j.lastError;
    card.appendChild(e);
  }

  const acts = document.createElement("div");
  acts.className = "goal-actions";
  const run = document.createElement("button");
  run.type = "button";
  run.className = "pill";
  run.innerHTML = '<span class="led"></span>▶ esegui ora';
  run.title = "Esegue subito, senza cambiare la pianificazione";
  run.disabled = !!cronRunning;
  run.onclick = () => runCronNow(j);
  const tg = document.createElement("button");
  tg.type = "button";
  tg.className = "ghost";
  tg.textContent = j.enabled ? "⏸ metti in pausa" : "▶ riattiva";
  tg.onclick = () => toggleCron(j);
  const lg = document.createElement("button");
  lg.type = "button";
  lg.className = "ghost";
  lg.textContent = "📜 log";
  lg.onclick = () => showCronLog(j, card);
  const ed = document.createElement("button");
  ed.type = "button";
  ed.className = "ghost";
  ed.textContent = "✎ modifica";
  ed.onclick = () => { cronEditing = j; renderCrons(); scrollCronsTop(); };
  const de = document.createElement("button");
  de.type = "button";
  de.className = "ghost";
  de.textContent = "🗑 elimina";
  de.onclick = () => deleteCron(j);
  const meta = document.createElement("span");
  meta.className = "goal-meta";
  meta.textContent = "azione: " + (j.action === "goal" ? "goal" : "prompt");
  acts.appendChild(run);
  acts.appendChild(tg);
  acts.appendChild(lg);
  acts.appendChild(ed);
  acts.appendChild(de);
  acts.appendChild(meta);
  card.appendChild(acts);
  return card;
}

function scrollCronsTop() { const v = $("cronView"); if (v) v.scrollTop = 0; }

async function showCronLog(j, card) {
  const box = card.querySelector ? card.querySelector(".cron-log") : null;
  if (box) { box.remove(); return; }
  const wrap = document.createElement("div");
  wrap.className = "cron-log";
  const pre = document.createElement("pre");
  pre.textContent = "carico…";
  wrap.appendChild(pre);
  card.appendChild(wrap);
  try {
    const r = await fetch("/api/schedules/log?id=" + encodeURIComponent(j.id));
    const d = await r.json();
    pre.textContent = d.log || "(nessuna esecuzione registrata)";
  } catch { pre.textContent = "errore nel caricamento del log"; }
}

function cronForm(j) {
  const isNew = !j || !j.id;
  const wrap = document.createElement("div");
  wrap.className = "goal-form";
  wrap.innerHTML = `
    <div class="goal-form-h">${isNew ? "⏰ Nuova pianificazione" : "✎ Modifica pianificazione"}</div>
    <div class="gfield"><label>Nome</label><input id="cName" maxlength="120" placeholder="es. Check settimanale del sito" value="${escAttr(j?.name || "")}" /></div>
    <div class="gfield"><label>Orario (ora italiana)</label>
      <div class="cron-time">
        <input id="cTime" type="time" step="60" />
        <select id="cDays" class="select">${CRON_DAYS.map(([v, l]) => `<option value="${escAttr(v)}">${escHtml(l)}</option>`).join("")}</select>
      </div>
      <div class="cron-next" id="cTimeHint">scegli orario e giorni: il campo cron qui sotto si aggiorna da solo. Tutti gli orari sono in <b>${escHtml(tzLabel())}</b> (${escHtml(cronTz)}).</div>
    </div>
    <div class="gfield"><label>Pianificazione (cron) — avanzato</label>
      <input id="cSchedule" spellcheck="false" placeholder="0 8 * * 1   oppure   @every 30m" value="${escAttr(j?.schedule || "")}" />
      <div class="cron-next" id="cNext">${CRON_HELP}</div>
      <div class="cron-quick" id="cQuick"></div>
    </div>
    <div class="gfield"><label>Cosa deve fare</label>
      <select id="cAction" class="select">
        <option value="prompt">esegui un prompt</option>
        <option value="goal">esegui un goal salvato</option>
      </select>
    </div>
    <div class="gfield" id="cPromptWrap"><label>Prompt</label><textarea id="cPrompt" placeholder="es. Controlla lo spazio su disco e la salute del servizio, poi riporta eventuali problemi.">${escHtml(j?.prompt || "")}</textarea></div>
    <div class="gfield" id="cGoalWrap" hidden><label>Goal</label><select id="cGoal" class="select"></select></div>
    <div class="gfield"><label>Timeout (secondi)</label><input id="cTimeout" type="number" min="30" max="3600" step="30" value="${j?.timeoutSec ?? 600}" /></div>
    <div class="gfield"><label><input type="checkbox" id="cEnabled"${j?.enabled === false ? "" : " checked"} /> attiva subito</label></div>
    <div class="gform-actions">
      <button class="ghost" id="cCancel" type="button">annulla</button>
      <button class="send" id="cSave" type="button" style="min-height:36px;padding:0 16px;font-size: var(--fs-lg)">salva</button>
    </div>`;
  const q = (sel) => (wrap.querySelector ? wrap.querySelector(sel) : null);

  const action = q("#cAction");
  const promptWrap = q("#cPromptWrap");
  const goalWrap = q("#cGoalWrap");
  const goalSel = q("#cGoal");
  if (goalSel) {
    goalSel.innerHTML = goals.length
      ? goals.map((g) => `<option value="${escAttr(g.id)}">${escHtml(g.title)}</option>`).join("")
      : '<option value="">(nessun goal salvato)</option>';
    goalSel.value = j?.goalId || goals[0]?.id || "";
  }
  const syncAction = () => {
    const isGoal = !!action && action.value === "goal";
    if (promptWrap) promptWrap.hidden = isGoal;
    if (goalWrap) goalWrap.hidden = !isGoal;
  };
  if (action) {
    action.value = j?.action || "prompt";
    action.onchange = syncAction;
  }
  syncAction();

  const sched = q("#cSchedule");
  const nextEl = q("#cNext");
  const quick = q("#cQuick");
  const timeIn = q("#cTime");
  const daysSel = q("#cDays");
  const timeHint = q("#cTimeHint");

  // se il cron e' un orario semplice, precompila orario + giorni
  const pre = timeFromCron(j?.schedule);
  if (pre) {
    if (timeIn) timeIn.value = pre.time;
    if (daysSel) daysSel.value = pre.days;
  }

  /** Scrive nel cron l'orario scelto con i due selettori comodi. */
  const applyTime = () => {
    const cron = cronFromTime(timeIn ? timeIn.value : "", daysSel ? daysSel.value : "*");
    if (!cron) {
      if (timeHint) timeHint.innerHTML = "imposta un orario e i giorni: il campo cron qui sotto si aggiorna da solo.";
      return;
    }
    if (sched) sched.value = cron;
    if (timeHint) timeHint.innerHTML = `cron impostato: <b>${escHtml(cron)}</b>`;
    validateCronPreview(sched, nextEl);
  };
  if (timeIn) timeIn.addEventListener("change", applyTime);
  if (daysSel) daysSel.addEventListener("change", applyTime);

  /** Tiene allineati i due selettori quando il cron viene scritto a mano. */
  const syncTimeRow = () => {
    const p = timeFromCron(sched ? sched.value : "");
    if (!p) return;
    if (timeIn) timeIn.value = p.time;
    if (daysSel) daysSel.value = p.days;
  };

  if (quick) {
    for (const [label, expr] of CRON_QUICK) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.onclick = () => {
        if (sched) sched.value = expr;
        syncTimeRow();
        validateCronPreview(sched, nextEl);
      };
      quick.appendChild(b);
    }
  }
  if (sched) {
    let t = null;
    sched.addEventListener("input", () => {
      clearTimeout(t);
      t = setTimeout(() => {
        syncTimeRow();
        validateCronPreview(sched, nextEl);
      }, 350);
    });
    if (sched.value) {
      syncTimeRow();
      validateCronPreview(sched, nextEl);
    }
  }

  const cancel = q("#cCancel");
  if (cancel) cancel.onclick = () => { cronEditing = null; renderCrons(); };
  const save = q("#cSave");
  if (save) save.onclick = saveCronFromForm;
  return wrap;
}

async function validateCronPreview(input, nextEl) {
  if (!nextEl) return;
  const expr = (input?.value || "").trim();
  if (!expr) { nextEl.innerHTML = CRON_HELP; return; }
  try {
    const r = await fetch("/api/schedules/validate", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ schedule: expr }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) {
      nextEl.innerHTML = `<span style="color:var(--red)">✗ ${escHtml(d.error || "pianificazione non valida")}</span>`;
      return;
    }
    nextEl.innerHTML = `✓ valida · prossima: <b>${escHtml(fmtWhenIT(d.next))}</b> (${escHtml(fmtRel(d.next))}) · ${escHtml(tzLabel())}`;
  } catch { nextEl.innerHTML = "impossibile verificare la pianificazione"; }
}

async function saveCronFromForm() {
  const val = (id) => { const e = $(id); return e ? e.value : ""; };
  const checked = (id) => { const e = $(id); return e ? !!e.checked : true; };
  const payload = {
    id: cronEditing?.id || undefined,
    name: String(val("cName")).trim(),
    schedule: String(val("cSchedule")).trim(),
    action: val("cAction") || "prompt",
    prompt: val("cPrompt"),
    goalId: val("cGoal"),
    timeoutSec: Number(val("cTimeout")) || 600,
    enabled: checked("cEnabled"),
  };
  if (!payload.name) { alert("Serve un nome per la pianificazione."); return; }
  const r = await fetch("/api/schedules", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { alert(d.error || "errore nel salvataggio"); return; }
  cronEditing = null;
  await loadCrons();
  scrollCronsTop();
}

async function toggleCron(j) {
  const r = await fetch("/api/schedules/toggle", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: j.id, enabled: !j.enabled }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { alert(d.error || "errore"); return; }
  await loadCrons();
}

async function runCronNow(j) {
  if (cronRunning) { alert("Un'altra pianificazione è già in esecuzione."); return; }
  if ($("dot").classList.contains("on")) { alert("C'è una risposta in corso nella chat: riprova tra poco."); return; }
  const r = await fetch("/api/schedules/run", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: j.id }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { alert(d.error || "errore"); return; }
  toast("⏰ avviata: " + j.name, "ok");
  loadCrons();
}

async function deleteCron(j) {
  if (!confirm("Eliminare la pianificazione “" + j.name + "”?\n\nIl job e il suo log verranno rimossi.")) return;
  const r = await fetch("/api/schedules/delete", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: j.id }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { alert(d.error || "errore"); return; }
  await loadCrons();
}

$("cronNew").onclick = () => { cronEditing = {}; renderCrons(); scrollCronsTop(); };

// aggiorna i tempi relativi mentre si guarda la scheda Cron
setInterval(() => {
  if (document.body.dataset.tab !== "cron") return;
  if (cronEditing) return;
  const list = $("cronList");
  if (!list || (list.querySelector && list.querySelector(".cron-log"))) return;
  renderCrons();
}, 30000);

/* ================= STORICO PROMPT + SNIPPET ================= */
const HKEY = "pi.promptHistory";
const SKEY = "pi.promptSnippets";
let hist = loadJSON(HKEY, []);
let snips = loadJSON(SKEY, []);
let histPos = hist.length;
function loadJSON(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key) || "null"); return v ?? fallback; } catch { return fallback; }
}
function pushHist(text) {
  if (!text) return;
  if (hist[hist.length - 1] !== text) hist.push(text);
  hist = hist.slice(-50);
  histPos = hist.length;
  try { localStorage.setItem(HKEY, JSON.stringify(hist)); } catch { /* quota */ }
  if (!$("histPanel").hidden) renderHist();
}
/** frecce ↑/↓: scorrono lo storico quando l'input è su una riga sola. */
function histArrows(e) {
  if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return false;
  if (input.value.includes("\n")) return false;
  if (e.key === "ArrowUp") {
    if (histPos === 0) return false;
    histPos -= 1;
  } else {
    if (histPos >= hist.length) return false;
    histPos += 1;
  }
  input.value = histPos >= hist.length ? "" : hist[histPos];
  autosize();
  input.setSelectionRange(input.value.length, input.value.length);
  return true;
}
function renderHist() {
  const el = $("histList");
  el.innerHTML = "";
  const items = hist.slice(-30).reverse();
  if (!items.length) el.innerHTML = '<div class="lbl" style="color:var(--faint);font-size: var(--fs-sm)">Nessun prompt recente</div>';
  for (const t of items) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "hitem";
    b.textContent = t.replace(/\s+/g, " ").slice(0, 300);
    b.title = t.slice(0, 1200);
    b.onclick = () => { input.value = t; autosize(); input.focus(); $("histPanel").hidden = true; };
    el.appendChild(b);
  }
  renderSnips();
}
function renderSnips() {
  const el = $("snipRow");
  el.innerHTML = "";
  for (let i = 0; i < snips.length; i++) {
    const s = snips[i];
    const chip = document.createElement("span");
    chip.className = "snip";
    const label = document.createElement("span");
    label.textContent = "⭐ " + (s.label || "snippet");
    label.onclick = () => { input.value = s.text; autosize(); input.focus(); };
    label.title = s.text.slice(0, 300);
    const x = document.createElement("button");
    x.type = "button"; x.textContent = "✕";
    x.onclick = () => { snips.splice(i, 1); try { localStorage.setItem(SKEY, JSON.stringify(snips)); } catch {} renderSnips(); };
    chip.appendChild(label); chip.appendChild(x);
    el.appendChild(chip);
  }
}
$("histBtn").onclick = () => {
  const p = $("histPanel");
  p.hidden = !p.hidden;
  if (!p.hidden) renderHist();
};
$("histClose").onclick = () => { $("histPanel").hidden = true; };
$("snipSave").onclick = () => {
  const t = input.value.trim();
  if (!t) { $("err").textContent = "scrivi prima il testo da salvare come snippet"; return; }
  const label = prompt("Etichetta dello snippet:", t.split("\n")[0].slice(0, 30));
  if (label === null) return;
  snips.push({ label: label.trim() || t.slice(0, 20), text: t });
  snips = snips.slice(-20);
  try { localStorage.setItem(SKEY, JSON.stringify(snips)); } catch { /* quota */ }
  renderSnips();
};
renderSnips();
initSvgZoom();
window.addEventListener("resize", autosize);
autosize();
