/**
 * Schema RIGOROSO (strict) per i tool dell'harness.
 *
 * Cosa cambia: con `constrainedSampling` il provider riceve lo schema del tool con
 * `strict: true` e — lato SDK — con ogni proprietà obbligatoria (le facoltative diventano
 * `anyOf: [<tipo>, null]`) e `additionalProperties: false`. In pratica il modello non può più
 * inventare campi né ometterne uno: quello che non serve lo manda `null`.
 *
 * Perché non su TUTTI i tool: la trasformazione dell'SDK è volutamente conservativa e rifiuta
 * gli schemi che usano `anyOf` fra oggetti, `$ref`, `oneOf` ecc. (vedi `makeStrictJsonSchema`).
 * Sui tool che non passano il provino — misurato il 2026-12-15: `decision_m` e `gemini_decision`
 * — il SDK ricade da solo sullo schema normale, quindi non si rompe nulla; qui si dichiara
 * solo per i tool che il provino lo superano (media/test-tool-strict.mjs).
 *
 * I gestori devono tollerare il `null`: `params.x ?? default` (coi `null` di JSON `??` funziona,
 * con `undefined` pure). Vale per i nostri; i tool nativi dell'SDK non si toccano.
 */
export const STRICT_SAMPLING = Object.freeze({ type: "json_schema", strict: "prefer" });

/** Tool a cui è stato applicato lo schema rigoroso (per il test e per /api/health). */
export const STRICT_TOOL_NAMES = [
  "memoria_cerca",
  "memoria_grafo",
  "memoria_wiki",
  "memoria_episodio",
  "ask_user",
  "timestral_forecast",
  "timestral_series",
  "timestral_importa",
  "genera_immagine",
  "decision_m_service",
  "contesto",
];
