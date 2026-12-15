#!/usr/bin/env node
/**
 * Login OAuth al provider «openai-codex» (abbonamento ChatGPT, piano Go incluso — Codex è
 * disponibile su tutti i piani ChatGPT, con un tetto di utilizzo che varia col piano).
 *
 * Va usato SOLO su questa istanza: scrive in `~/.pi/agent/auth.json` (l'agente dir di root).
 * I tester hanno il proprio PI_CODING_AGENT_DIR / HOME, quindi non lo vedono.
 *
 * Flusso: device code. Lo script stampa un codice e l'indirizzo dove inserirlo
 * (https://auth.openai.com/codex/device); poi resta in attesa che l'utente confermi.
 *
 *   node media/oauth-login-codex.mjs            # login (stampa codice, poi attende)
 *   node media/oauth-login-codex.mjs --stato    # chi è collegato adesso, senza login
 */
import { ModelRuntime } from "../node_modules/@earendil-works/pi-coding-agent/dist/core/model-runtime.js";

const stato = process.argv.includes("--stato");
const rt = await ModelRuntime.create({ allowModelNetwork: true });

if (stato) {
  const p = rt.getProvider("openai-codex");
  console.log("provider:", p ? "presente" : "assente", "| modello:", p?.models?.length || 0, "voci nel catalogo");
  const cred = rt.getCredential?.("openai-codex") ?? null;
  console.log("credenziale:", cred ? `tipo ${cred.type}${cred.expires ? `, scade ${new Date(cred.expires).toISOString()}` : ""}` : "nessuna");
  process.exit(0);
}

const ctl = new AbortController();
const interaction = {
  signal: ctl.signal,
  async prompt(p) {
    if (p?.type === "select") {
      const scelta = (p.options || []).find((o) => /device|headless/i.test(o.label || o.id)) || p.options?.[0];
      console.log(`[scelta] ${p.message} → ${scelta?.label || scelta?.id}`);
      return scelta?.id;
    }
    throw new Error(`prompt non gestito: ${p?.type} — ${p?.message || ""}`);
  },
  notify(e) {
    if (e?.type === "device_code") {
      console.log(`\nCODICE: ${e.userCode}\nINDIRIZZO: ${e.verificationUri}\n(finestra: ${e.expiresInSeconds || 300}s)\n`);
    } else if (e?.type === "auth_url") {
      console.log(`\nINDIRIZZO: ${e.url}\n${e.instructions || ""}\n`);
    } else {
      console.log(`[info] ${e?.message || JSON.stringify(e)}`);
    }
  },
};

try {
  const cred = await rt.login("openai-codex", "oauth", interaction);
  console.log(`LOGIN RIUSCITO: credenziale ${cred?.type}, scade ${cred?.expires ? new Date(cred.expires).toISOString() : "n.d."}`);
  process.exit(0);
} catch (e) {
  console.error(`LOGIN FALLITO: ${e?.message || e}`);
  process.exit(1);
}
