/**
 * Lo strumento `contesto`: quanto ho occupato, quanto è costato l'ultimo turno, e — se serve
 * — potare il contesto (`compact`).
 *
 * È la parte «metterci le mani» del metro: l'idea del 2026 (Freehand: il modello vede i suoi
 * numeri e decide; Letta: l'agente amministra il proprio contesto) applicata qui, dove il
 * ledger esiste già ed è esatto. Il modello non deve più indovinare: legge, e se il contesto
 * è al 70% con ancora molto lavoro davanti può compattare.
 *
 * Il costo fisso di questo tool è la sua descrizione nel system prompt; per questo è uno solo.
 */
import { STRICT_SAMPLING } from "./tool-strict.mjs";

const DESCRIPTION = [
  "Legge lo stato del CONTESTO di questa sessione (token occupati, quota della finestra, ultimo turno) e, con azione=\"compatta\", riassume il contesto vecchio per liberare spazio.",
  "Usalo quando il turno è lungo, quando il contesto è oltre il 60% o quando l'utente chiede di cambiare argomento. La compattazione è lossy: i dettagli restano nel file di sessione, non nel contesto.",
  "Non serve prima di ogni risposta: costa un passaggio. azione=\"stato\" è gratis, \"compatta\" fa una chiamata al modello (a spese dell'utente).",
].join("\n");

const PARAMETERS = {
  type: "object",
  properties: {
    azione: { type: "string", enum: ["stato", "compatta"], description: "stato = solo numeri; compatta = riassume il contesto vecchio." },
    istruzioni: { type: "string", description: "Per azione=compatta: cosa NON perdere (opzionale)." },
  },
  required: ["azione"],
  additionalProperties: false,
};

export function createContestoToolExtension({ stato = () => null, log = () => {} } = {}) {
  const TOOL = {
    name: "contesto",
    label: "Contesto e budget",
    description: DESCRIPTION,
    promptSnippet: "contesto: quanti token occupa la sessione e quanto è costato l'ultimo turno; azione \"compatta\" libera spazio.",
    promptGuidelines: ["Se il contesto è oltre il 60% e il lavoro è lungo, considera contesto(azione=\"compatta\")."],
    parameters: PARAMETERS,
    constrainedSampling: STRICT_SAMPLING,
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const azione = String(params?.azione || "stato");
      const s = (() => {
        try {
          return stato();
        } catch {
          return null;
        }
      })();
      if (azione === "compatta") {
        try {
          const istruzioni = String(params?.istruzioni || "").trim();
          ctx?.compact?.({ ...(istruzioni ? { customInstructions: istruzioni } : {}) });
          return {
            content: [{ type: "text", text: "COMPATTAZIONE AVVIATA: il contesto vecchio viene riassunto appena il turno si ferma. La storia completa resta nel file di sessione." }],
            details: { azione, avviata: true },
          };
        } catch (e) {
          log(`[contesto] compattazione non avviata: ${e?.message || e}`);
          return { content: [{ type: "text", text: `COMPATTAZIONE NON AVVIATA — ${e?.message || e}` }], details: { errore: true } };
        }
      }
      if (!s) {
        return { content: [{ type: "text", text: "CONTESTO NON DISPONIBILE (nessuna sessione attiva o ledger assente)." }], details: { errore: true } };
      }
      const fin = s.finestra || 0;
      const righe = [
        `contesto occupato: ${s.totale} token${fin ? ` — ${s.percento}% di ${fin}` : ""}`,
        s.sezioni?.length ? `sezioni: ${s.sezioni.map((x) => `${x.nome.split(",")[0]} ${x.token}`).join(" · ")}` : null,
        s.ultimoTurno ? `ultimo turno: ${s.ultimoTurno.ms != null ? Math.round(s.ultimoTurno.ms / 1000) + " s" : "?"}, ${s.ultimoTurno.cost != null ? s.ultimoTurno.cost.toFixed(4) + " $" : "costo n.d."}` : null,
      ].filter(Boolean);
      return { content: [{ type: "text", text: righe.join("\n") }], details: { azione, token: s.totale, percento: s.percento } };
    },
  };
  return { name: "contesto-tool", toolNames: [TOOL.name], factory: (pi) => pi.registerTool(TOOL) };
}
