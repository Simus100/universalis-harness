/**
 * TEST END-TO-END DEL DOWNLOAD AUDIO NEL PLAYER DELLA CHAT (browser reale, Chrome headless).
 *
 * Perché un test con browser e non un controllo statico: il pulsante «⤓» è un <a download>
 * che nasce `hidden` e viene armato solo quando il manifest è pronto. Nessuna verifica statica
 * può dire se il file scaricato è davvero la traccia GIUSTA, col nome GIUSTO — ed è la parte
 * che si rompe in silenzio (un href vuoto scarica la pagina HTML, non un MP3).
 *
 * Copre:
 *  - il player in chat mostra «⤓» solo a sintesi pronta, con href e nome file sensati;
 *  - il download reale produce un MP3 identico byte per byte a quello servito dal server;
 *  - il nome del file è «risposta-<codice>.mp3» (titolo leggibile + traccia + estensione vera);
 *  - ri-cliccare «ascolta» sullo stesso messaggio NON nasconde più la barra (regressione);
 *  - cambiando voce, il link si nasconde finché la traccia nuova non è pronta (niente vecchio
 *    audio spacciato per nuovo).
 *
 * Usa la voce «paola» (medium, ~3× realtime) su un testo di una frase: la sintesi è breve.
 * Avvia da sé un'istanza isolata + un proxy per l'autenticazione e spegne tutto alla fine.
 *
 * Uso: node media/test-tts-download.mjs
 */
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const ROOT = "/root/pi-harness";
const PORT = 8496;
const PROXY = 8497;
const TMP = "/tmp/pi-tts-download";
const DL = path.join(TMP, "dl");
const PBROWSER = "/usr/local/bin/pbrowser";
const SESSION = "ttstest";
const SEL = ".ttsdl";

let pass = 0;
let fail = 0;
const ok = (m) => { console.log("  ✔ " + m); pass++; };
const ko = (m) => { console.log("  ✘ " + m); fail++; };
const check = (d, c, e = "") => (c ? ok(d) : ko(`${d}${e ? " — " + e : ""}`));

const ab = (args, opts = {}) =>
  execFileSync("sudo", ["-n", "-u", "pi-browser", "-H", PBROWSER, "--session", SESSION, ...args], {
    encoding: "utf8",
    timeout: 90_000,
    ...opts,
  });

const evalJs = (expr) => {
  const out = ab(["eval", expr]).trim();
  let v;
  try {
    v = JSON.parse(out);
  } catch {
    return { raw: out };
  }
  if (typeof v === "string") {
    const t = v.trim();
    if (t === "true") return true;
    if (t === "false") return false;
    if (/^[[{-]|^\d/.test(t)) {
      try { return JSON.parse(t); } catch { return v; }
    }
    return v;
  }
  return v;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const evalUntil = async (expr, { timeout = 60_000, step = 300 } = {}) => {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    last = evalJs(expr);
    if (last === true || (last && last.ok === true)) return last;
    await wait(step);
  }
  return last;
};
const sha = (f) => createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const isMp3 = (f) => {
  const b = fs.readFileSync(f).subarray(0, 4);
  return b.subarray(0, 3).toString("latin1") === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
};

/* ---------------- testo di prova: una frase, due paragrafi brevi ---------------- */
const TESTO = "Prova di lettura dal server.\n\nIl file scaricato deve essere identico alla traccia servita.";

/* ---------------- setup: istanza isolata, cache TTS nella cartella temporanea ---------------- */
fs.rmSync(TMP, { recursive: true, force: true });
for (const d of ["sessions", "media", "root", "skills", "dl"]) fs.mkdirSync(path.join(TMP, d), { recursive: true });
// la voce del test si sceglie PRIMA di avviare: `tts-prefs.json` è unico per istanza
fs.writeFileSync(
  path.join(TMP, "media", "tts-prefs.json"),
  JSON.stringify({ voce: "paola", velocita: 1, ultimoFile: "" }, null, 2),
);
try { fs.chmodSync(DL, 0o777); } catch {}

const env = {
  ...process.env,
  DASH_SESSION_DIR: path.join(TMP, "sessions"),
  DASH_MEDIA_DIR: path.join(TMP, "media"),
  DASH_SKILLS_DIR: path.join(TMP, "skills"),
  DASH_ROOT: path.join(TMP, "root"),
  DASH_GOALS_FILE: path.join(TMP, "goals.json"),
  DASH_SCHEDULES_FILE: path.join(TMP, "schedules.json"),
  DASH_ASK: "off",
  DASH_BROWSER_PREFS_FILE: path.join(TMP, "prefs.json"),
  DASH_USER: "st",
  DASH_PASSWORD: "st",
  DASH_HOST: "127.0.0.1",
};
const dash = spawn(process.execPath, ["dashboard.mjs", "--port", String(PORT), "--model", "deepseek-flash"], {
  cwd: ROOT, env, stdio: "ignore",
});
const proxy = spawn(process.execPath, ["media/ui-proxy-test.mjs", String(PROXY), String(PORT), "st", "st"], {
  cwd: ROOT, stdio: "ignore",
});
const cleanup = () => {
  try { ab(["close"], { stdio: "ignore" }); } catch {}
  try { dash.kill("SIGKILL"); } catch {}
  try { proxy.kill("SIGKILL"); } catch {}
};
process.on("exit", cleanup);

const AUTH = { Authorization: "Basic " + Buffer.from("st:st").toString("base64") };
let up = false;
for (let i = 0; i < 40; i++) {
  try {
    const r = await fetch(`http://127.0.0.1:${PROXY}/api/state`, { headers: AUTH });
    if (r.status === 200) { up = true; break; }
  } catch {}
  await wait(1000);
}
if (!up) {
  console.log("✘ istanza di prova non partita");
  cleanup();
  process.exit(1);
}

/* profilo browser pulito (come negli altri test E2E del progetto) */
const PROFILE_DIR = `/home/pi-browser/.agent-browser/profile-${SESSION}`;
try { ab(["close"]); } catch {}
try { execFileSync("pkill", ["-9", "-f", `user-data-dir=${PROFILE_DIR}`], { stdio: "ignore" }); } catch {}
await wait(1200);
try { fs.rmSync(PROFILE_DIR, { recursive: true, force: true }); } catch {}

let aperto = false;
for (let i = 0; i < 4 && !aperto; i++) {
  try { ab(["open", `http://127.0.0.1:${PROXY}/`]); aperto = true; } catch { await wait(2500); }
}
if (!aperto) {
  console.log("✘ non riesco ad avviare il browser di test");
  cleanup();
  process.exit(1);
}
await wait(1500);
try { ab(["set", "viewport", "1100", "860"]); } catch {}
try { ab(["open", `http://127.0.0.1:${PROXY}/`]); } catch {}
await wait(1200);

console.log("== 1. il player in chat: il pulsante scarica compare solo a traccia pronta ==");
evalJs(`(() => { renderMessages([{ role: "assistant", ts: Date.now(), text: ${JSON.stringify(TESTO)}, blocks: [{ type: "text", text: ${JSON.stringify(TESTO)} }] }]); return true; })()`);
await wait(400);

check(
  "il messaggio ha il pulsante «ascolta»",
  evalJs(`!![...document.querySelectorAll("button")].find((b) => b.textContent.includes("ascolta"))`) === true,
);

// prima del clic: nessuna barra, nessun link scaricabile
check("nessuna barra prima del clic", evalJs(`document.querySelectorAll(".ttsbar").length`) === 0);

evalJs(`(() => { [...document.querySelectorAll("button")].find((b) => b.textContent.includes("ascolta")).click(); return true; })()`);
await wait(600);

check(
  "la barra nasce con il link «⤓» NASCOSTO (traccia non ancora pronta)",
  evalJs(`(() => { const a = document.querySelector("${SEL}"); return !!a && a.hidden === true && !a.getAttribute("href"); })()`) === true,
);

// attesa della sintesi (breve: due paragrafi con la voce «paola»)
const pronto = await evalUntil(
  `(() => { try { return (ttsAttivo && ttsAttivo.manifest && ttsAttivo.manifest.id) || null; } catch { return null; } })()`,
  { timeout: 90_000 },
);
check("la traccia è pronta (manifest ricevuto dal server)", typeof pronto === "string" && pronto.length > 8, JSON.stringify(pronto));

console.log("== 2. href e nome del file ==");
const info = evalJs(`(() => {
  const a = document.querySelector("${SEL}");
  const u = new URL(a.href, location.href);
  return JSON.stringify({ hidden: a.hidden, href: a.getAttribute("href"), download: a.download, pathname: u.pathname, id: u.searchParams.get("id") });
})()`);
const atteso = JSON.parse(JSON.stringify(info));
check("il link è visibile e punta a /api/tts/audio?id=…", atteso.hidden === false && atteso.pathname === "/api/tts/audio" && !!atteso.id, JSON.stringify(atteso));
check("l'id è quello della traccia pronta", atteso.id === pronto, `${atteso.id} ≠ ${pronto}`);
check(
  "il nome del file è «risposta-<codice>.mp3»",
  /^risposta-[0-9a-f]{6}\.mp3$/.test(String(atteso.download || "")),
  JSON.stringify(atteso.download),
);
check("niente copie in media/audio (il link punta alla cache)", fs.existsSync(path.join(TMP, "media", "audio")) === false);

console.log("== 3. download vero nel browser ==");
const dest = path.join(DL, atteso.download);
try { fs.rmSync(dest, { force: true }); } catch {}
let scaricato = true;
try {
  ab(["download", SEL, dest]);
} catch (e) {
  scaricato = false;
  check("il download dal link riesce", false, String(e?.message || e).slice(0, 160));
}
if (!scaricato) {
  // se il tool non salva, si prova la strada equivalente: il browser segue l'href
  try { ab(["open", `http://127.0.0.1:${PROXY}/api/tts/audio?id=${pronto}`]); } catch {}
}
if (fs.existsSync(dest)) {
  const st = fs.statSync(dest);
  check("il file scaricato esiste ed è un MP3 non vuoto", st.size > 1000 && isMp3(dest), `${st.size} byte`);
  // identità byte per byte con la traccia servita dal server: è la prova che è quella giusta
  const r = await fetch(`http://127.0.0.1:${PROXY}/api/tts/audio?id=${pronto}`, { headers: AUTH });
  const buf = Buffer.from(await r.arrayBuffer());
  const server = path.join(TMP, "dal-server.mp3");
  fs.writeFileSync(server, buf);
  check("il file scaricato è identico a quello servito dal server", sha(dest) === sha(server) && buf.length === st.size,
    `${st.size} vs ${buf.length}`);
} else if (scaricato) {
  check("il file scaricato esiste", false, `atteso in ${dest}`);
}

console.log("== 4. regressione: ri-cliccare «ascolta» non nasconde la barra ==");
evalJs(`(() => { [...document.querySelectorAll("button")].find((b) => b.textContent.includes("ascolta")).click(); return true; })()`);
await wait(800);
check(
  "la barra del player resta VISIBILE dopo il secondo clic",
  evalJs(`(() => { const b = document.querySelector(".ttsbar"); return !!b && b.closest(".msgacts-tts")?.hidden === false && b.getBoundingClientRect().height > 10; })()`) === true,
);

console.log("== 5. cambiando voce il link si nasconde ==");
evalJs(`(() => { const s = document.querySelector(".ttsvoce"); s.value = "paola"; s.dispatchEvent(new Event("change")); return true; })()`);
await wait(400);
check(
  "mentre la traccia nuova si genera il link «⤓» non è cliccabile",
  evalJs(`(() => { const a = document.querySelector("${SEL}"); return !!a && a.hidden === true; })()`) === true,
);

console.log(`\nrisultato: ${pass} ok, ${fail} falliti`);
cleanup();
process.exit(fail ? 1 : 0);
