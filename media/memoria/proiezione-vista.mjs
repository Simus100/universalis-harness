/**
 * La vista della PROIEZIONE: la nuvola di punti della memoria, come TensorFlow Projector.
 *
 * COSA SI VEDE. Ogni punto è un frammento della memoria (una frase, un paragrafo, una scheda
 * di codice). La distanza sullo schermo è la somiglianza di significato: due punti vicini
 * parlano della stessa cosa con parole diverse. Il colore è l'AMBITO (episodio, skill, media,
 * codice, harness), non la somiglianza — come in TensorFlow Projector, dove il colore viene
 * da un'etichetta e la posizione dalla proiezione.
 *
 * DUE MODI. «isolotti» (t-SNE 2D, predefinito) mostra i gruppi di contenuto simile; «globale»
 * (PCA 3D) mostra la struttura lineare e si può ruotare. Il primo serve a trovare, il secondo
 * a capire la forma d'insieme.
 *
 * INTERAZIONE. Pan (trascina), zoom (rotella/pizzico), «adatta» per rivedere tutto. Passando
 * sopra un punto compare il suo titolo; cliccandolo si seleziona e si chiedono i suoi VICINI
 * per significato (l'elenco a lato) — è il cuore del «search by similarity» del Projector.
 *
 * QUESTO FILE NON IMPORTA NULLA e non può farlo: gira nel browser. È l'unica fonte del disegno,
 * come atlante.mjs: la dashboard lo serve come modulo e proiezione.html lo incorpora.
 */

/** Colori per ambito: coerenti con la palette del grafo, distinti a colpo d'occhio. */
export const COLORI_AMBITO = {
  episodio: "#5b9dff",
  obiettivo: "#fbbf24",
  media: "#34d399",
  codice: "#8b5cff",
  harness: "#38bdf8",
  skill: "#fb7185",
};
export const COLORE_DEFAULT = "#8b97ac";

/** Etichette leggibili per l'ambito. */
export const ETICHETTE_AMBITO = {
  episodio: "Episodi",
  obiettivo: "Obiettivi",
  media: "Media",
  codice: "Codice",
  harness: "Harness",
  skill: "Skill",
};

export function coloreAmbito(a) {
  return COLORI_AMBITO[a] || COLORE_DEFAULT;
}

/**
 * Crea la vista. `dati` è la struttura di `proiezione()` (server) o il JSON incorporato di
 * proiezione.html. Restituisce un oggetto con i metodi di controllo, come createAtlante.
 */
export function createProiezione({ canvas, dati, onSelect = () => {}, onHover = () => {} }) {
  const ctx = canvas.getContext("2d");
  const dpr = () => (window.devicePixelRatio || 1);

  let punti = [];
  const ambiti = new Set();

  // ---- stato della vista ----------------------------------------------------
  const vista = {
    modo: "2d", // "2d" (t-SNE) | "3d" (PCA)
    // 2D: pan (schermo) e zoom
    tx: 0,
    ty: 0,
    k: 1,
    // 3D: angoli e distanza
    ang: -0.6,
    tilt: 0.6,
    dist: 1.6,
    selezionato: null,
    hover: null,
    ambitiAttivi: new Set(),
    ricerca: "",
    trovati: new Set(), // indici che corrispondono alla ricerca
    vicini: new Set(), // indici dei vicini per significato del selezionato
    catena: [], // il percorso del decoder: indici in ordine di passo
    adattata: false,
  };

  // bordo del mondo (normalizzato [0,1]): i punti vivono qui
  const MONDO = { x0: 0, y0: 0, x1: 1, y1: 1 };
  let rotante = false;
  // Coordinate di schermo del fotogramma corrente, precalcolate una volta per render (vedi
  // `precalcolaSchermo`): riusate a ogni frame, mai riallocate.
  let SX = new Float32Array(0);
  let SY = new Float32Array(0);
  let SZ = new Float32Array(0);

  // ------------------------------------------------------------------ geometria

  function carica(d) {
    punti = d?.punti || [];
    ambiti.clear();
    for (const p of punti) ambiti.add(p.ambito);
    // ambiti nuovi nascono accesi
    for (const a of ambiti) if (!vista.ambitiAttivi.has(a)) vista.ambitiAttivi.add(a);
    if (!vista.adattata) adatta();
  }

  function coordinate(p) {
    // coordinate normalizzate [0,1] per il modo corrente
    if (vista.modo === "3d") return [p.px, p.py, p.pz];
    return [p.x, p.y];
  }

  function grezzo(p) {
    // rotazione 3D (PCA)
    const [x, y, z] = coordinate(p);
    const ca = Math.cos(vista.ang), sa = Math.sin(vista.ang);
    const ct = Math.cos(vista.tilt), st = Math.sin(vista.tilt);
    const x1 = x * ca - z * sa;
    const z1 = x * sa + z * ca;
    const y1 = y * ct - z1 * st;
    const z2 = y * st + z1 * ct;
    return { x: x1, y: y1, z: z2 };
  }

  /** Coordinate di schermo di un punto (in CSS pixel). */
  function schermo(p) {
    const w = canvas.clientWidth || canvas.width;
    const h = canvas.clientHeight || canvas.height;
    if (vista.modo === "3d") {
      const g = grezzo(p);
      const persp = vista.dist / (vista.dist + 1.2 - g.z);
      const cx = w / 2 + (g.x - 0.5) * w * vista.k * persp + vista.tx;
      const cy = h / 2 + (g.y - 0.5) * h * vista.k * persp + vista.ty;
      return { x: cx, y: cy, z: g.z };
    }
    return {
      x: vista.tx + (p.x - 0.5) * w * vista.k + w / 2,
      y: vista.ty + (p.y - 0.5) * h * vista.k + h / 2,
      z: 0,
    };
  }

  /** Precalcola in `SX`, `SY`, `SZ` le coordinate di schermo di TUTTI i punti per il modo e
   *  l'inquadratura correnti. Stessa matematica di `grezzo()`/`schermo()` (che restano per i
   *  pochi punti che servono fuori dal ciclo di disegno: anelli, catena, selezionato). */
  function precalcolaSchermo(w, h) {
    const n = punti.length;
    if (SX.length < n) {
      SX = new Float32Array(n);
      SY = new Float32Array(n);
      SZ = new Float32Array(n);
    }
    const cx0 = w / 2 + vista.tx;
    const cy0 = h / 2 + vista.ty;
    const k = vista.k;
    if (vista.modo === "3d") {
      const ca = Math.cos(vista.ang);
      const sa = Math.sin(vista.ang);
      const ct = Math.cos(vista.tilt);
      const st = Math.sin(vista.tilt);
      const kx = w * k;
      const ky = h * k;
      const dist = vista.dist;
      for (let i = 0; i < n; i++) {
        const p = punti[i];
        const z = p.pz || 0;
        const x1 = p.px * ca - z * sa;
        const z1 = p.px * sa + z * ca;
        const y1 = p.py * ct - z1 * st;
        const z2 = p.py * st + z1 * ct;
        const persp = dist / (dist + 1.2 - z2);
        SX[i] = cx0 + (x1 - 0.5) * kx * persp;
        SY[i] = cy0 + (y1 - 0.5) * ky * persp;
        SZ[i] = z2;
      }
      return;
    }
    const kx = w * k;
    const ky = h * k;
    for (let i = 0; i < n; i++) {
      const p = punti[i];
      SX[i] = cx0 + (p.x - 0.5) * kx;
      SY[i] = cy0 + (p.y - 0.5) * ky;
      SZ[i] = 0;
    }
  }

  function adatta() {
    // Il mondo è [0,1]×[0,1]; `schermo()` mappa x→w·k e y→h·k, quindi k è la frazione del
    // canvas occupata dalla nuvola. 0.92 lascia un piccolo margine; in 3D la prospettiva
    // comprime i bordi, quindi si tiene un margine un po' più ampio.
    vista.tx = 0;
    vista.ty = 0;
    vista.k = vista.modo === "2d" ? 0.92 : 0.6;
    vista.adattata = true;
  }

  function zoom(f) {
    vista.k = Math.max(0.05, Math.min(30, vista.k * f));
    vista.adattata = false;
    render();
  }

  function toggleModo() {
    vista.modo = vista.modo === "2d" ? "3d" : "2d";
    if (!vista.adattata) adatta();
    render();
  }

  // ------------------------------------------------------------------ hit test

  /** L'indice del punto più vicino a (px, py) entro `raggio` px, o null. */
  function puntoA(px, py, raggio = 8) {
    let migliore = null;
    let minD = raggio * raggio;
    for (let i = 0; i < punti.length; i++) {
      const p = punti[i];
      if (!vista.ambitiAttivi.has(p.ambito)) continue;
      const s = schermo(p);
      const dx = s.x - px, dy = s.y - py;
      const d2 = dx * dx + dy * dy;
      if (d2 < minD) {
        minD = d2;
        migliore = i;
      }
    }
    return migliore;
  }

  function seleziona(i) {
    vista.selezionato = i;
    if (i !== null) {
      const p = punti[i];
      onSelect(p);
    }
    render();
  }

  function selezionaPerId(id) {
    const i = punti.findIndex((p) => p.id === id);
    if (i >= 0) {
      seleziona(i);
      // porta il punto al centro
      const s = schermo(punti[i]);
      const w = canvas.clientWidth || canvas.width;
      const h = canvas.clientHeight || canvas.height;
      vista.tx += w / 2 - s.x;
      vista.ty += h / 2 - s.y;
      render();
      return punti[i];
    }
    return null;
  }

  function evidenziaVicini(indici) {
    vista.vicini = new Set(indici);
    vista.catena = [];
    render();
  }

  /** Il percorso del decoder: i punti in ordine di passo. Si disegna come una linea numerata,
   *  così si legge la catena (1 → 2 → 3…) senza leggere il pannello. */
  function evidenziaCatena(indici) {
    vista.catena = Array.isArray(indici) ? indici.slice(0, 24) : [];
    vista.vicini = new Set(vista.catena);
    render();
  }

  function cerca(testo) {
    vista.ricerca = String(testo || "").trim().toLowerCase();
    vista.trovati.clear();
    if (vista.ricerca.length >= 2) {
      for (let i = 0; i < punti.length; i++) {
        const p = punti[i];
        if ((p.titolo + " " + p.file).toLowerCase().includes(vista.ricerca)) vista.trovati.add(i);
      }
    }
    render();
  }

  // ------------------------------------------------------------------ rendering

  function render() {
    const w = canvas.clientWidth || canvas.width;
    const h = canvas.clientHeight || canvas.height;
    if (w === 0 || h === 0) return;
    canvas.width = Math.round(w * dpr());
    canvas.height = Math.round(h * dpr());
    ctx.setTransform(dpr(), 0, 0, dpr(), 0, 0);
    ctx.clearRect(0, 0, w, h);

    // sfondo
    ctx.fillStyle = "#05070c";
    ctx.fillRect(0, 0, w, h);

    // Le coordinate di schermo si calcolano UNA volta per fotogramma, in tre Float32Array
    // riusati. Prima `schermo(p)` allocava un oggetto {x,y,z} a ogni chiamata e in 3D si
    // chiamava tre volte per punto (raggruppa, ordina per profondità, disegna): con 6.212
    // punti erano ~80.000 oggetti per frame — la rotazione automatica chiedeva ~30 frame al
    // secondo e passava più tempo nel garbage collector che a disegnare. La matematica è la
    // stessa di `schermo()`/`grezzo()`: se cambia una, va cambiata anche l'altra.
    precalcolaSchermo(w, h);

    const R = 2.2; // raggio punto in px
    const attenua = (i) => {
      // un punto si attenua se: ambito spento (già filtrato), o c'è una selezione/ricerca
      // e lui non c'entra. Chi c'entra resta pieno, il resto va in penombra.
      const selezionatoAttivo = vista.selezionato !== null || vista.vicini.size > 0;
      const ricercaAttiva = vista.trovati.size > 0;
      if (!selezionatoAttivo && !ricercaAttiva) return false;
      if (ricercaAttiva && vista.trovati.has(i)) return false;
      if (vista.selezionato === i) return false;
      if (vista.vicini.has(i)) return false;
      return true;    };

    // raggruppa per ambito per ridurre i cambi di fillStyle
    const perAmbito = new Map();
    for (let i = 0; i < punti.length; i++) {
      const p = punti[i];
      if (!vista.ambitiAttivi.has(p.ambito)) continue;
      const att = attenua(i);
      const chiave = p.ambito + "|" + (att ? "off" : "on");
      if (!perAmbito.has(chiave)) perAmbito.set(chiave, []);
      perAmbito.get(chiave).push(i);
    }

    // 3D: ordina per profondità (i lontani prima)
    if (vista.modo === "3d") {
      for (const [, lista] of perAmbito) {
        lista.sort((a, b) => SZ[b] - SZ[a]);
      }
    }

    for (const [chiave, lista] of perAmbito) {
      const [ambito, stato] = chiave.split("|");
      const colore = coloreAmbito(ambito);
      ctx.fillStyle = colore;
      ctx.globalAlpha = stato === "off" ? 0.12 : 0.85;
      ctx.beginPath();
      for (const i of lista) {
        const x = SX[i];
        const y = SY[i];
        ctx.moveTo(x + R, y);
        ctx.arc(x, y, R, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // alone dei vicini (cerchio chiaro) e del selezionato
    const anelli = [];
    for (const i of vista.vicini) {
      if (i === vista.selezionato) continue;
      const s = schermo(punti[i]);
      anelli.push({ s, r: R + 3, colore: "#e2e8f0", larghezza: 1 });
    }
    if (vista.selezionato !== null && punti[vista.selezionato]) {
      const s = schermo(punti[vista.selezionato]);
      anelli.push({ s, r: R + 5, colore: "#ffffff", larghezza: 2 });
    }
    if (vista.hover !== null && punti[vista.hover] && vista.hover !== vista.selezionato) {
      const s = schermo(punti[vista.hover]);
      anelli.push({ s, r: R + 2, colore: coloreAmbito(punti[vista.hover].ambito), larghezza: 1.5 });
    }
    for (const a of anelli) {
      ctx.strokeStyle = a.colore;
      ctx.lineWidth = a.larghezza;
      ctx.beginPath();
      ctx.arc(a.s.x, a.s.y, a.r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // il percorso del decoder: linea fra i passi e il numero accanto al punto
    if (vista.catena.length > 1) {
      ctx.strokeStyle = "rgba(251,191,36,0.6)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      vista.catena.forEach((i, ordine) => {
        const s = schermo(punti[i]);
        if (ordine === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      });
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (vista.catena.length) {
      ctx.font = "600 11px ui-sans-serif, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      vista.catena.forEach((i, ordine) => {
        const s = schermo(punti[i]);
        const testo = String(ordine + 1);
        const w = ctx.measureText(testo).width + 8;
        ctx.fillStyle = ordine === 0 ? "rgba(251,191,36,0.95)" : "rgba(15,19,30,0.9)";
        ctx.strokeStyle = "rgba(251,191,36,0.95)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(s.x - w / 2, s.y - 8, w, 16, 6);
        else ctx.rect(s.x - w / 2, s.y - 8, w, 16);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = ordine === 0 ? "#0b1220" : "#fde68a";
        ctx.fillText(testo, s.x, s.y + 1);
      });
      ctx.textAlign = "left";
    }

    // etichetta del selezionato (titolo) in alto a sinistra
    if (vista.selezionato !== null && punti[vista.selezionato]) {
      const p = punti[vista.selezionato];
      const testo = p.titolo || p.file || String(p.id);
      ctx.font = "13px ui-sans-serif, system-ui, sans-serif";
      const tw = ctx.measureText(testo).width;
      ctx.fillStyle = "rgba(8,13,22,0.85)";
      ctx.fillRect(10, 10, tw + 20, 28);
      ctx.strokeStyle = "rgba(148,163,184,0.3)";
      ctx.lineWidth = 1;
      ctx.strokeRect(10, 10, tw + 20, 28);
      ctx.fillStyle = "#e2e8f0";
      ctx.textBaseline = "middle";
      ctx.fillText(testo, 20, 25);
    }
  }

  // ------------------------------------------------------------------ eventi

  let trascina = null;
  function coordEvento(ev) {
    const r = canvas.getBoundingClientRect();
    const t = ev.touches?.[0] || ev;
    return { x: t.clientX - r.left, y: t.clientY - r.top };
  }

  function onPointerDown(ev) {
    const c = coordEvento(ev);
    trascina = { x: c.x, y: c.y, tx: vista.tx, ty: vista.ty, ang: vista.ang, tilt: vista.tilt, spostato: false };
    canvas.setPointerCapture?.(ev.pointerId);
  }
  function onPointerMove(ev) {
    const c = coordEvento(ev);
    if (trascina) {
      const dx = c.x - trascina.x, dy = c.y - trascina.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) trascina.spostato = true;
      if (vista.modo === "3d" && ev.shiftKey) {
        vista.ang = trascina.ang + dx * 0.008;
        vista.tilt = Math.max(-1.4, Math.min(1.4, trascina.tilt + dy * 0.008));
      } else {
        vista.tx = trascina.tx + dx;
        vista.ty = trascina.ty + dy;
      }
      render();
      return;
    }
    const i = puntoA(c.x, c.y);
    if (i !== vista.hover) {
      vista.hover = i;
      onHover(i !== null ? punti[i] : null);
      render();
    }
  }
  function onPointerUp(ev) {
    if (trascina && !trascina.spostato) {
      const c = coordEvento(ev);
      const i = puntoA(c.x, c.y);
      seleziona(i);
    }
    trascina = null;
  }
  function onWheel(ev) {
    ev.preventDefault();
    const f = ev.deltaY < 0 ? 1.15 : 1 / 1.15;
    zoom(f);
  }

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointerleave", () => {
    if (vista.hover !== null) {
      vista.hover = null;
      onHover(null);
      render();
    }
  });
  canvas.addEventListener("wheel", onWheel, { passive: false });

  let raf = null;
  function gira() {
    if (!rotante) return;
    vista.ang += 0.004;
    render();
    raf = requestAnimationFrame(gira);
  }
  function toggleRotazione() {
    rotante = !rotante;
    if (rotante) gira();
  }

  // ------------------------------------------------------------------ api

  carica(dati);
  // Il primo disegno non può avvenire finché il canvas non ha una misura (al momento della
  // creazione il layout potrebbe non essere ancora calcolato): si disegna al prossimo frame e,
  // da lì in poi, ogni volta che il canvas cambia dimensione (finestra, scheda, telefono).
  // Senza questo, la nuvola restava un rettangolo nero da 300×150.
  requestAnimationFrame(() => render());
  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => render());
    ro.observe(canvas);
  }

  return {
    vista,
    punti,
    render,
    aggiorna(d) {
      carica(d);
      vista.adattata = false;
      adatta();
      render();
    },
    adatta,
    zoom,
    toggleModo,
    seleziona,
    selezionaPerId,
    evidenziaVicini,
    evidenziaCatena,
    cerca,
    toggleRotazione,
    toggleAmbito(id) {
      if (vista.ambitiAttivi.has(id)) vista.ambitiAttivi.delete(id);
      else vista.ambitiAttivi.add(id);
      render();
    },
    contaPunti() {
      return punti.filter((p) => vista.ambitiAttivi.has(p.ambito)).length;
    },
    salvaPNG() {
      const a = document.createElement("a");
      a.download = "proiezione-memoria.png";
      a.href = canvas.toDataURL("image/png");
      a.click();
    },
  };
}
