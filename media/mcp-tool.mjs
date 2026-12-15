/**
 * Estensione MCP: legge `media/mcp.json`, avvia ogni server configurato (stdio) e registra i
 * suoi tool con il nome `mcp_<server>_<tool>`.
 *
 * Perché la factory è ASINCRONA: servono `tools/list` prima di registrare; il SDK attende la
 * factory (`await factory(pi)`), e isola gli errori per estensione — un server MCP rotto non
 * impedisce agli altri (né all'harness) di partire.
 *
 * Nessun `mcp.json` → nessun server → nessun tool: costo zero in contesto.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { McpClient, leggiConfigMcp, nomeToolMcp } from "./mcp-client.mjs";

const QUI = dirname(fileURLToPath(import.meta.url));
export const CONFIG_MCP = process.env.DASH_MCP_CONFIG || join(QUI, "mcp.json");

export function createMcpExtension({ configFile = CONFIG_MCP, log = (m) => console.log(m) } = {}) {
  const clienti = [];
  return {
    name: "mcp",
    clienti: () => clienti,
    factory: async (pi) => {
      const cfg = await leggiConfigMcp(configFile);
      if (!cfg) return;
      for (const [nome, s] of Object.entries(cfg.servers)) {
        const c = new McpClient({
          nome,
          command: s.command,
          args: s.args,
          env: s.env,
          cwd: s.cwd,
          timeoutMs: s.timeoutMs,
          log,
        });
        try {
          const tools = await c.avvia();
          clienti.push(c);
          let registrati = 0;
          for (const t of tools) {
            if (!t?.name) continue;
            const nomePieno = nomeToolMcp(nome, t.name);
            const schema =
              t.inputSchema && typeof t.inputSchema === "object" && t.inputSchema.type === "object"
                ? t.inputSchema
                : { type: "object", properties: {} };
            pi.registerTool({
              name: nomePieno,
              label: `${nome}: ${t.name}`,
              description: t.description || `Tool «${t.name}» del server MCP «${nome}».`,
              promptSnippet: `mcp_${nome}: ${String(t.description || t.name).slice(0, 160)}`,
              parameters: schema,
              async execute(_id, params) {
                try {
                  const r = await c.chiama(t.name, params || {});
                  return {
                    content: [{ type: "text", text: r.testuale }],
                    details: { mcp: nome, tool: t.name, isError: r.isError },
                    ...(r.isError ? { isError: true } : {}),
                  };
                } catch (e) {
                  return {
                    content: [{ type: "text", text: `MCP «${nome}» ${t.name}: ${e?.message || e}` }],
                    details: { mcp: nome, tool: t.name, errore: true },
                    isError: true,
                  };
                }
              },
            });
            registrati++;
          }
          log(`[mcp] server «${nome}»: ${registrati} tool registrati`);
        } catch (e) {
          log(`[mcp] server «${nome}» non avviato: ${e?.message || e}`);
          try {
            c.chiudi();
          } catch {
            /* niente da fare */
          }
        }
      }
      if (clienti.length) process.once("exit", () => clienti.forEach((c) => c.chiudi()));
    },
  };
}
