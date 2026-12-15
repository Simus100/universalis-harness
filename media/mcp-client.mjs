/**
 * CLIENT MCP (Model Context Protocol) — minimo, senza dipendenze.
 *
 * A cosa serve: un server MCP espone tool (file system, database, browser, servizi…) con un
 * protocollo standard; con questo client i suoi tool entrano nel gate come tutti gli altri,
 * senza scrivere un'estensione per ognuno. È lo standard 2026 (MCP è ora sotto la Linux
 * Foundation, e «skills over MCP» estende il modello delle skill).
 *
 * Cosa implementa (il sottoinsieme che serve): JSON-RPC 2.0 su stdio, nuovo delimitatore di
 * riga — `initialize`, `notifications/initialized`, `tools/list`, `tools/call`. Non: resources,
 * prompts, sampling, HTTP/SSE. Se un server non parla questo dialetto, lo si dice e si va avanti.
 *
 * Configurazione: `media/mcp.json`
 *   { "servers": { "filesystem": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "/srv"], "env": {} } } }
 *
 * Nessuna configurazione → nessun server → nessun tool: costa zero.
 */
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";

export const VERSIONE_CLIENT = "1.0";
export const PROTOCOLLO = "2025-06-18";
export const TIMEOUT_MS = 30000;
export const TIMEOUT_AVVIO_MS = 15000;

export class McpClient {
  /**
   * @param {{nome:string, command:string, args?:string[], env?:object, cwd?:string,
   *          timeoutMs?:number, log?:(m:string)=>void}} opts
   */
  constructor(opts) {
    this.nome = opts.nome || "mcp";
    this.command = opts.command;
    this.args = opts.args || [];
    this.env = { ...process.env, ...(opts.env || {}) };
    this.cwd = opts.cwd || undefined;
    this.timeoutMs = Number(opts.timeoutMs) || TIMEOUT_MS;
    this.log = opts.log || (() => {});
    this.proc = null;
    this.seq = 0;
    this.inAttesa = new Map();
    this.chiuso = false;
    this.descrizione = null;
  }

  /** Avvia il processo e fa l'handshake. Ritorna l'elenco dei tool del server. */
  async avvia() {
    if (!this.command) throw new Error(`MCP «${this.nome}»: manca «command» nella configurazione`);
    if (this.proc) return this.listaTool;
    this.proc = spawn(this.command, this.args, { env: this.env, cwd: this.cwd, stdio: ["pipe", "pipe", "pipe"] });
    this.proc.on("error", (e) => this.chiudiCon(e));
    this.proc.on("exit", (code) => this.chiudiCon(new Error(`processo uscito (codice ${code})`)));
    const rl = createInterface({ input: this.proc.stdout });
    rl.on("line", (line) => this.ricevi(line));
    this.proc.stderr?.on("data", (d) => {
      const s = String(d).trim();
      if (s) this.log(`[mcp:${this.nome}] ${s.slice(0, 300)}`);
    });

    const init = await this.richiedi("initialize", {
      protocolVersion: PROTOCOLLO,
      capabilities: {},
      clientInfo: { name: "pi-harness", version: VERSIONE_CLIENT },
    }, TIMEOUT_AVVIO_MS);
    this.descrizione = init?.serverInfo?.name || this.nome;
    this.invia({ jsonrpc: "2.0", method: "notifications/initialized" });
    const lista = await this.richiedi("tools/list", {});
    this.listaTool = Array.isArray(lista?.tools) ? lista.tools : [];
    return this.listaTool;
  }

  invia(msg) {
    try {
      this.proc?.stdin?.write(JSON.stringify(msg) + "\n");
    } catch (e) {
      this.log(`[mcp:${this.nome}] invio fallito: ${e?.message || e}`);
    }
  }

  /** Una richiesta con id: torna la promise del risultato. */
  richiedi(method, params, timeoutMs = this.timeoutMs) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.inAttesa.delete(id);
        reject(new Error(`MCP «${this.nome}»: timeout su ${method}`));
      }, timeoutMs);
      this.inAttesa.set(id, { resolve, reject, timer, method });
      this.invia({ jsonrpc: "2.0", id, method, params: params ?? {} });
    });
  }

  /** Una riga arrivata da stdio: risposta a una richiesta, oppure notifica (ignorata). */
  ricevi(line) {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return; // rumore su stdout (log del server): si ignora
    }
    if (m.id === undefined || m.id === null) return; // notifica del server
    const p = this.inAttesa.get(m.id);
    if (!p) return;
    this.inAttesa.delete(m.id);
    clearTimeout(p.timer);
    if (m.error) p.reject(new Error(`MCP «${this.nome}» ${p.method}: ${m.error.message || JSON.stringify(m.error)}`));
    else p.resolve(m.result);
  }

  chiudiCon(err) {
    if (this.chiuso) return;
    this.chiuso = true;
    for (const [, p] of this.inAttesa) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.inAttesa.clear();
  }

  /** Chiama un tool del server: torna { testuale, isError, grezzo }. */
  async chiama(nomeTool, argomenti = {}) {
    const r = await this.richiedi("tools/call", { name: nomeTool, arguments: argomenti ?? {} });
    const pezzi = Array.isArray(r?.content) ? r.content : [];
    const testo = pezzi
      .map((c) => (c?.type === "text" ? c.text : c?.type === "image" ? `[immagine ${c.mimeType || ""}]` : c?.type || ""))
      .join("\n")
      .trim();
    return { testuale: testo || JSON.stringify(r).slice(0, 4000), isError: r?.isError === true, grezzo: r };
  }

  chiudi() {
    try {
      this.proc?.kill("SIGTERM");
    } catch {
      /* già chiuso */
    }
  }
}

/** Legge `media/mcp.json`. null se il file non c'è o è vuoto: zero server, zero costi. */
export async function leggiConfigMcp(percorso) {
  try {
    if (!existsSync(percorso)) return null;
    const d = JSON.parse(await readFile(percorso, "utf8"));
    const servers = d?.servers;
    if (!servers || typeof servers !== "object") return null;
    const voci = Object.entries(servers).filter(([, v]) => v && v.command);
    return voci.length ? { servers: Object.fromEntries(voci) } : null;
  } catch (e) {
    return null;
  }
}

/** Nome di tool pieno e valido: mcp_<server>_<tool>, solo [A-Za-z0-9_], al massimo 64 caratteri. */
export function nomeToolMcp(server, tool) {
  const pulito = (s) => String(s || "").replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  return `mcp_${pulito(server)}_${pulito(tool)}`.slice(0, 64);
}
