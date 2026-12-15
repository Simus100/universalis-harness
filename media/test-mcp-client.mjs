#!/usr/bin/env node
/**
 * Test: client MCP (stdio, JSON-RPC 2.0) + estensione che registra i tool.
 * Un server MCP finto parla il protocollo: si verifica l'handshake, tools/list, tools/call,
 * e che un server rotto non impedisca agli altri di funzionare.
 */
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMcpExtension } from "./mcp-tool.mjs";
import { nomeToolMcp } from "./mcp-client.mjs";

const esito = { ok: 0, ko: [] };
const t = (cond, msg) => (cond ? esito.ok++ : esito.ko.push(msg));

const dir = mkdtempSync(join(tmpdir(), "mcp-test-"));
const finto = join(dir, "server-finto.mjs");
writeFileSync(
  finto,
  `import { createInterface } from "node:readline";
const rl = createInterface({ input: process.stdin });
rl.on("line", (l) => {
  let m; try { m = JSON.parse(l); } catch { return; }
  if (m.method === "initialize") return console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "finto", version: "1" } } }));
  if (m.method === "tools/list") return console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "echo", description: "ripete il testo", inputSchema: { type: "object", properties: { testo: { type: "string" } }, required: ["testo"] } }] } }));
  if (m.method === "tools/call") {
    const testo = m.params?.arguments?.testo ?? "";
    return console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "ECO: " + testo }], isError: false } }));
  }
  if (m.id !== undefined) console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: {} }));
});
`,
);

const cfgFile = join(dir, "mcp.json");
writeFileSync(
  cfgFile,
  JSON.stringify({
    servers: {
      finto: { command: process.execPath, args: [finto] },
      rotto: { command: join(dir, "non-esiste-affatto") },
    },
  }),
);

const tools = [];
const pi = { registerTool: (x) => tools.push(x), on: () => {} };
const ext = createMcpExtension({ configFile: cfgFile, log: () => {} });
await ext.factory(pi);

t(tools.length === 1, `atteso 1 tool registrato, trovati ${tools.length}`);
const echo = tools.find((x) => x.name === nomeToolMcp("finto", "echo"));
t(Boolean(echo), "il tool mcp_finto_echo non è stato registrato");
t(echo?.parameters?.type === "object", "lo schema del tool MCP deve essere passato così com'è");
if (echo) {
  const r = await echo.execute("id1", { testo: "ciao" });
  t(r?.content?.[0]?.text === "ECO: ciao", `risultato del tool inatteso: ${r?.content?.[0]?.text}`);
  t(r?.details?.mcp === "finto", "details.mcp mancanti");
}
t(ext.clienti().length === 1, "deve restare un solo client vivo (il server rotto non deve essere avviato)");

// nome valido
t(nomeToolMcp("fs.serv", "read file") === "mcp_fs_serv_read_file", "sanificazione del nome tool MCP");
t(nomeToolMcp("x", "y".repeat(100)).length <= 64, "nome tool MCP troppo lungo");

for (const c of ext.clienti()) c.chiudi();
rmSync(dir, { recursive: true, force: true });

console.log(`test-mcp-client: ${esito.ok} ok, ${esito.ko.length} falliti`);
if (esito.ko.length) {
  for (const m of esito.ko) console.error("  ✗", m);
  process.exit(1);
}
