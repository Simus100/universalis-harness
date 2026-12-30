<!-- GENERATO da scripts/mappa-dashboard.mjs — non si modifica a mano: si rigenera con
     `node scripts/mappa-dashboard.mjs`. Le righe valgono al momento della generazione;
     nomi, sezioni, rotte e conteggi sono controllati dal gate (media/test-mappa.mjs), che
     fallisce se questa mappa cita qualcosa che nel sorgente non c'è più. -->

# Mappa della dashboard

Generata il 2026-12-30 da `scripts/mappa-dashboard.mjs`.

- `dashboard.mjs` — **7778 righe**, 33 sezioni, 176 funzioni di primo livello, 117 costanti, 50 globali mutabili, 103 rotte API
- `dashboard.html` — **703 righe**: 1 di `script`, 702 di markup; 442 funzioni nello script
- `media/*.mjs` — **53 moduli** di codice fuori dal monolite (60 file di test a parte)
- `dashboard.css` — **2258 righe** (161 KB) di foglio di stile: il blocco CSS che prima stava dentro `dashboard.html`, servito da `/dashboard.css`
- `dashboard.js` — **11619 righe** (519 KB) di JavaScript del frontend: il blocco che prima stava dentro `dashboard.html`, servito da `/dashboard.js`

## Come si legge

- **sezione** = i blocchi `// ---- nome ----` di `dashboard.mjs`: sono i confini naturali del file, non un'invenzione di questo documento
- **righe** di una funzione o di una sezione = dalla sua prima riga fino all'inizio del blocco successivo
- **chi la tocca** (per le globali) = le funzioni il cui corpo nomina quella variabile: una globale usata da dieci funzioni
  è il motivo per cui quelle funzioni non si possono spostare in un modulo senza passarle lo stato

## dashboard.mjs — sezioni (33)

| riga | righe | sezione |
|---:|---:|---|
| 97 | 18 | fuso orario |
| 115 | 151 | autenticazione |
| 266 | 170 | anti brute-force (progressivo) |
| 436 | 231 | pagina di accesso |
| 667 | 396 | file manager: root e sicurezza |
| 1063 | 162 | runtime & sessione |
| 1225 | 20 | domande interattive all'utente (`ask_user`) |
| 1245 | 42 | Decision_M: decisore tipizzato locale, acceso a richiesta |
| 1287 | 24 | Timestral: previsioni su serie temporali |
| 1311 | 167 | Google AI Studio: classificatore e immagini |
| 1478 | 31 | interruttore delle domande (come subagent/browser) |
| 1509 | 90 | lettura ad alta voce: preferenze e lavori |
| 1599 | 280 | progetto: cartelle scelte dall'utente |
| 1879 | 3 | tool MCP: nessun mcp.json = nessun server = nessun tool (costo zero) |
| 1882 | 11 | il metro del contesto (punto 5): lo stato leggibile + il tool che il modello puo' chiamare |
| 1893 | 82 | context editing (potatura selettiva dei tool result) + compattazione automatica |
| 1975 | 137 | gestione sessioni chat (persistenti) |
| 2112 | 319 | accensione intelligente del tool browser |
| 2431 | 103 | SSE clients |
| 2534 | 103 | goal / pianificazione / checklist |
| 2637 | 356 | operazioni pianificate (cron) |
| 2993 | 166 | stats |
| 3159 | 298 | bilancio del contesto, spreco di cache, telemetria del turno |
| 3457 | 127 | eventi sessione -> browser |
| 3584 | 403 | comandi slash |
| 3987 | 360 | skill (Agent Skills: Claude Code e OpenAI/Codex) |
| 4347 | 150 | skill modificate da fuori |
| 4497 | 62 | ricerca, export, file statici |
| 4559 | 24 | video |
| 4583 | 431 | documenti PDF |
| 5014 | 110 | HTTP helpers |
| 5124 | 78 | prompt con allegati |
| 5202 | 2577 | HTTP server |

## dashboard.mjs — funzioni di primo livello (176)

| riga | righe | nome | sezione |
|---:|---:|---|---|
| 105 | 30 | `arg` | fuso orario |
| 135 | 18 | `loadSessionSecret` | autenticazione |
| 153 | 6 | `safeEq` | autenticazione |
| 159 | 3 | `signSession` | autenticazione |
| 162 | 7 | `issueSession` | autenticazione |
| 169 | 35 | `readSession` | autenticazione |
| 204 | 21 | `checkAuth` | autenticazione |
| 225 | 3 | `isAuthorized` | autenticazione |
| 228 | 3 | `isApiPath` | autenticazione |
| 231 | 18 | `wantsHtml` | autenticazione |
| 249 | 29 | `unauthorized` | autenticazione |
| 278 | 15 | `parseBackoff` | anti brute-force (progressivo) |
| 293 | 3 | `backoffFor` | anti brute-force (progressivo) |
| 296 | 14 | `normalizeIp` | anti brute-force (progressivo) |
| 310 | 13 | `peerIp` | anti brute-force (progressivo) |
| 323 | 13 | `clientIp` | anti brute-force (progressivo) |
| 336 | 14 | `authBlockMsLeft` | anti brute-force (progressivo) |
| 350 | 28 | `noteAuthFail` | anti brute-force (progressivo) |
| 378 | 6 | `clearAuthFails` | anti brute-force (progressivo) |
| 384 | 7 | `blockMsForIp` | anti brute-force (progressivo) |
| 391 | 12 | `nextBackoffSecForIp` | anti brute-force (progressivo) |
| 403 | 34 | `tooManyRequests` | anti brute-force (progressivo) |
| 437 | 4 | `escapeHtml` | pagina di accesso |
| 441 | 5 | `safeNext` | pagina di accesso |
| 446 | 68 | `loginPageHtml` | pagina di accesso |
| 514 | 30 | `readForm` | pagina di accesso |
| 544 | 14 | `sessionCookieHeader` | pagina di accesso |
| 558 | 52 | `handleLogin` | pagina di accesso |
| 610 | 7 | `handleLogout` | pagina di accesso |
| 617 | 37 | `sameOrigin` | pagina di accesso |
| 654 | 32 | `CODE_FINGERPRINT` | pagina di accesso |
| 686 | 34 | `FS_ROOT` | file manager: root e sicurezza |
| 720 | 15 | `isUnder` | file manager: root e sicurezza |
| 735 | 5 | `isInstancePath` | file manager: root e sicurezza |
| 740 | 60 | `redirectBashPaths` | file manager: root e sicurezza |
| 800 | 1 | `mimeOf` | file manager: root e sicurezza |
| 801 | 19 | `isImageMime` | file manager: root e sicurezza |
| 820 | 10 | `spazioLiberoMB` | file manager: root e sicurezza |
| 830 | 7 | `assicuraSpazio` | file manager: root e sicurezza |
| 837 | 5 | `withinRoot` | file manager: root e sicurezza |
| 842 | 8 | `prefisso` | file manager: root e sicurezza |
| 850 | 13 | `fsBloccato` | file manager: root e sicurezza |
| 863 | 13 | `fsPesante` | file manager: root e sicurezza |
| 876 | 9 | `withinFs` | file manager: root e sicurezza |
| 885 | 13 | `pathForUi` | file manager: root e sicurezza |
| 898 | 43 | `safeResolve` | file manager: root e sicurezza |
| 941 | 40 | `resolveCitedPath` | file manager: root e sicurezza |
| 981 | 45 | `listDir` | file manager: root e sicurezza |
| 1026 | 30 | `readFileSafe` | file manager: root e sicurezza |
| 1056 | 24 | `writeFileSafe` | file manager: root e sicurezza |
| 1080 | 188 | `primaEsistente` | runtime & sessione |
| 1268 | 9 | `decisionMToolEnabled` | Decision_M: decisore tipizzato locale, acceso a richiesta |
| 1277 | 30 | `decisionMChanged` | Decision_M: decisore tipizzato locale, acceso a richiesta |
| 1307 | 15 | `timestralToolEnabled` | Timestral: previsioni su serie temporali |
| 1322 | 16 | `googlePronta` | Google AI Studio: classificatore e immagini |
| 1338 | 19 | `googleImpronta` | Google AI Studio: classificatore e immagini |
| 1357 | 3 | `googleToolEnabled` | Google AI Studio: classificatore e immagini |
| 1360 | 9 | `immaginiToolEnabled` | Google AI Studio: classificatore e immagini |
| 1369 | 33 | `verificaProviderKey` | Google AI Studio: classificatore e immagini |
| 1402 | 41 | `salvaChiaveProvider` | Google AI Studio: classificatore e immagini |
| 1443 | 27 | `refreshDecisionMStatus` | Google AI Studio: classificatore e immagini |
| 1470 | 20 | `decisionMApiState` | Google AI Studio: classificatore e immagini |
| 1490 | 11 | `saveAskPrefs` | interruttore delle domande (come subagent/browser) |
| 1501 | 23 | `askToolEnabled` | interruttore delle domande (come subagent/browser) |
| 1524 | 21 | `saveTtsPrefs` | lettura ad alta voce: preferenze e lavori |
| 1545 | 74 | `avviaTtsJob` | lettura ad alta voce: preferenze e lavori |
| 1619 | 16 | `loadProgetto` | progetto: cartelle scelte dall'utente |
| 1635 | 9 | `saveProgetto` | progetto: cartelle scelte dall'utente |
| 1644 | 41 | `schedaCartella` | progetto: cartelle scelte dall'utente |
| 1685 | 13 | `progettoPayload` | progetto: cartelle scelte dall'utente |
| 1698 | 44 | `progettoPromptNote` | progetto: cartelle scelte dall'utente |
| 1742 | 14 | `conNotaProgetto` | progetto: cartelle scelte dall'utente |
| 1756 | 8 | `providerInAbbonamento` | progetto: cartelle scelte dall'utente |
| 1764 | 34 | `rigaBudget` | progetto: cartelle scelte dall'utente |
| 1798 | 114 | `ricaricaContestoProgetto` | progetto: cartelle scelte dall'utente |
| 1912 | 7 | `sogliaCompattazione` | context editing (potatura selettiva dei tool result) + compattazione automatica |
| 1919 | 116 | `forseCompattaAutomatico` | context editing (potatura selettiva dei tool result) + compattazione automatica |
| 2035 | 16 | `lunghezzaTesto` | gestione sessioni chat (persistenti) |
| 2051 | 35 | `subagentAutoDecisione` | gestione sessioni chat (persistenti) |
| 2086 | 40 | `annunciaSubagentAuto` | gestione sessioni chat (persistenti) |
| 2126 | 18 | `saveBrowserPrefs` | accensione intelligente del tool browser |
| 2144 | 16 | `browserShouldBeEnabled` | accensione intelligente del tool browser |
| 2160 | 9 | `applySubagentLimit` | accensione intelligente del tool browser |
| 2169 | 9 | `allToolsOf` | accensione intelligente del tool browser |
| 2178 | 65 | `applyToolGate` | accensione intelligente del tool browser |
| 2243 | 3 | `newSessionManager` | accensione intelligente del tool browser |
| 2246 | 35 | `attachSession` | accensione intelligente del tool browser |
| 2281 | 29 | `refreshExtensionRuntime` | accensione intelligente del tool browser |
| 2310 | 42 | `archiviaSessione` | accensione intelligente del tool browser |
| 2352 | 12 | `atlanteFresco` | accensione intelligente del tool browser |
| 2364 | 9 | `proiezioneFresco` | accensione intelligente del tool browser |
| 2373 | 29 | `switchSession` | accensione intelligente del tool browser |
| 2402 | 22 | `getSessionsPayload` | accensione intelligente del tool browser |
| 2424 | 32 | `existing` | accensione intelligente del tool browser |
| 2456 | 38 | `broadcast` | SSE clients |
| 2494 | 3 | `snapshotText` | SSE clients |
| 2497 | 5 | `snapshotThinking` | SSE clients |
| 2502 | 7 | `pushSegment` | SSE clients |
| 2509 | 30 | `toolSummary` | SSE clients |
| 2539 | 11 | `loadGoals` | goal / pianificazione / checklist |
| 2550 | 10 | `saveGoals` | goal / pianificazione / checklist |
| 2560 | 48 | `normalizeGoal` | goal / pianificazione / checklist |
| 2608 | 38 | `goalExecutionPrompt` | goal / pianificazione / checklist |
| 2646 | 9 | `loadSchedules` | operazioni pianificate (cron) |
| 2655 | 12 | `saveSchedules` | operazioni pianificate (cron) |
| 2667 | 34 | `parseCronField` | operazioni pianificate (cron) |
| 2701 | 32 | `parseCron` | operazioni pianificate (cron) |
| 2733 | 29 | `nextCronTime` | operazioni pianificate (cron) |
| 2762 | 2 | `computeNextRun` | operazioni pianificate (cron) |
| 2764 | 35 | `normalizeSchedule` | operazioni pianificate (cron) |
| 2799 | 19 | `lastAssistantText` | operazioni pianificate (cron) |
| 2818 | 16 | `appendScheduleLog` | operazioni pianificate (cron) |
| 2834 | 123 | `runSchedule` | operazioni pianificate (cron) |
| 2957 | 39 | `schedulerTick` | operazioni pianificate (cron) |
| 2996 | 4 | `supportedLevels` | stats |
| 3000 | 17 | `getGitBranch` | stats |
| 3017 | 27 | `askSpecFromArgs` | stats |
| 3044 | 6 | `toolPathFromArgs` | stats |
| 3050 | 87 | `toUiMessage` | stats |
| 3137 | 36 | `sessionStatsSafe` | stats |
| 3173 | 10 | `turnoInizio` | bilancio del contesto, spreco di cache, telemetria del turno |
| 3183 | 39 | `turnoFine` | bilancio del contesto, spreco di cache, telemetria del turno |
| 3222 | 32 | `cacheStats` | bilancio del contesto, spreco di cache, telemetria del turno |
| 3254 | 46 | `contestoLedger` | bilancio del contesto, spreco di cache, telemetria del turno |
| 3300 | 158 | `getState` | bilancio del contesto, spreco di cache, telemetria del turno |
| 3458 | 134 | `handleSessionEvent` | eventi sessione -> browser |
| 3592 | 23 | `availableModels` | comandi slash |
| 3615 | 23 | `buildCommandCatalog` | comandi slash |
| 3638 | 13 | `statusNotice` | comandi slash |
| 3651 | 11 | `goalLine` | comandi slash |
| 3662 | 9 | `scheduleLine` | comandi slash |
| 3671 | 294 | `resolveShortId` | comandi slash |
| 3965 | 9 | `canonicalCommand` | comandi slash |
| 3974 | 26 | `executeCommand` | comandi slash |
| 4000 | 11 | `slugifySkillName` | skill (Agent Skills: Claude Code e OpenAI/Codex) |
| 4011 | 11 | `skillNameErrors` | skill (Agent Skills: Claude Code e OpenAI/Codex) |
| 4022 | 42 | `extractSkillMeta` | skill (Agent Skills: Claude Code e OpenAI/Codex) |
| 4064 | 19 | `sanitizeSkillFrontmatter` | skill (Agent Skills: Claude Code e OpenAI/Codex) |
| 4083 | 22 | `buildSkillFile` | skill (Agent Skills: Claude Code e OpenAI/Codex) |
| 4105 | 7 | `isProbablyText` | skill (Agent Skills: Claude Code e OpenAI/Codex) |
| 4112 | 10 | `isZipBuffer` | skill (Agent Skills: Claude Code e OpenAI/Codex) |
| 4122 | 56 | `importSkillZip` | skill (Agent Skills: Claude Code e OpenAI/Codex) |
| 4178 | 55 | `dirStats` | skill (Agent Skills: Claude Code e OpenAI/Codex) |
| 4233 | 41 | `consigliSkill` | skill (Agent Skills: Claude Code e OpenAI/Codex) |
| 4274 | 7 | `gruppoDiSkill` | skill (Agent Skills: Claude Code e OpenAI/Codex) |
| 4281 | 49 | `skillsPayload` | skill (Agent Skills: Claude Code e OpenAI/Codex) |
| 4330 | 37 | `reloadSkills` | skill (Agent Skills: Claude Code e OpenAI/Codex) |
| 4367 | 30 | `skillsSignature` | skill modificate da fuori |
| 4397 | 28 | `reloadSkillsFromDisk` | skill modificate da fuori |
| 4425 | 10 | `scheduleSkillsReload` | skill modificate da fuori |
| 4435 | 45 | `startSkillsWatcher` | skill modificate da fuori |
| 4480 | 32 | `startSkillsPoll` | skill modificate da fuori |
| 4512 | 26 | `sendFile` | ricerca, export, file statici |
| 4538 | 16 | `sniffImageMime` | ricerca, export, file statici |
| 4554 | 14 | `looksLikeSvg` | ricerca, export, file statici |
| 4568 | 21 | `sniffVideoMime` | video |
| 4589 | 21 | `sniffPdf` | documenti PDF |
| 4610 | 13 | `PDF_IMAGE_PAGES` | documenti PDF |
| 4623 | 23 | `pdfTools` | documenti PDF |
| 4646 | 16 | `runTool` | documenti PDF |
| 4662 | 31 | `pdfPagePng` | documenti PDF |
| 4693 | 19 | `parsePdfInfo` | documenti PDF |
| 4712 | 13 | `pdfText` | documenti PDF |
| 4725 | 27 | `parsePdfRange` | documenti PDF |
| 4752 | 25 | `readSessionBranch` | documenti PDF |
| 4777 | 6 | `findSessionById` | documenti PDF |
| 4783 | 34 | `messagesToMarkdown` | documenti PDF |
| 4817 | 66 | `searchSessions` | documenti PDF |
| 4883 | 58 | `searchByName` | documenti PDF |
| 4941 | 74 | `searchFiles` | documenti PDF |
| 5015 | 25 | `readBody` | HTTP helpers |
| 5040 | 22 | `readTextBody` | HTTP helpers |
| 5062 | 36 | `json` | HTTP helpers |
| 5098 | 20 | `errorResponse` | HTTP helpers |
| 5118 | 12 | `contentDisposition` | HTTP helpers |
| 5130 | 2649 | `buildPromptPayload` | prompt con allegati |

## dashboard.mjs — globali mutabili (50)

Le variabili di stato condiviso. Quante citazioni e quante funzioni le toccano: più sono, più
quel pezzo di file è un blocco unico.

| riga | nome | citazioni | funzioni che la toccano |
|---:|---|---:|---|
| 1981 | `session` | 123 | `applyToolGate`, `arg`, `attachSession`, `buildPromptPayload`, `cacheStats`, `contestoLedger`, `decisionMApiState`, `decisionMChanged` +18 |
| 1617 | `progetto` | 63 | `CODE_FINGERPRINT`, `FS_ROOT`, `archiviaSessione`, `avviaTtsJob`, `buildPromptPayload`, `conNotaProgetto`, `getState`, `loadProgetto` +7 |
| 1066 | `model` | 55 | `arg`, `attachSession`, `availableModels`, `buildCommandCatalog`, `buildPromptPayload`, `cacheStats`, `contestoLedger`, `forseCompattaAutomatico` +12 |
| 2536 | `goals` | 49 | `buildCommandCatalog`, `buildPromptPayload`, `loadGoals`, `normalizeGoal`, `primaEsistente`, `resolveShortId`, `runSchedule`, `saveGoals` +2 |
| 2643 | `schedules` | 48 | `buildCommandCatalog`, `buildPromptPayload`, `goalExecutionPrompt`, `loadSchedules`, `resolveShortId`, `runSchedule`, `saveSchedules`, `schedulerTick` |
| 668 | `ROOT` | 39 | `CODE_FINGERPRINT`, `FS_ROOT`, `buildPromptPayload`, `decisionMChanged`, `getState`, `googleImpronta`, `listDir`, `pathForUi` +8 |
| 2002 | `turnActive` | 17 | `applyToolGate`, `buildPromptPayload`, `forseCompattaAutomatico`, `getState`, `handleSessionEvent`, `reloadSkillsFromDisk`, `toolSummary` |
| 2491 | `streamSnapshot` | 16 | `broadcast`, `buildPromptPayload`, `handleSessionEvent`, `pushSegment`, `snapshotText`, `snapshotThinking` |
| 2644 | `schedulerRunning` | 15 | `buildPromptPayload`, `goalExecutionPrompt`, `resolveShortId`, `runSchedule`, `schedulerTick` |
| 3170 | `turnoCtx` | 14 | `handleSessionEvent`, `ricaricaContestoProgetto`, `sessionStatsSafe`, `turnoFine`, `turnoInizio` |
| 2116 | `browserMode` | 13 | `annunciaSubagentAuto`, `applyToolGate`, `browserShouldBeEnabled`, `buildPromptPayload`, `getState`, `resolveShortId`, `saveBrowserPrefs` |
| 1223 | `browserControlMode` | 11 | `avviaTtsJob`, `browserShouldBeEnabled`, `buildPromptPayload`, `getState`, `primaEsistente` |
| 1991 | `compactEstimate` | 10 | `buildPromptPayload`, `forseCompattaAutomatico`, `getState`, `resolveShortId` |
| 1994 | `ALL_TOOLS` | 10 | `attachSession`, `buildPromptPayload`, `forseCompattaAutomatico`, `getState`, `reloadSkills`, `reloadSkillsFromDisk`, `resolveShortId` |
| 2006 | `hasSubagentExt` | 10 | `attachSession`, `buildPromptPayload`, `forseCompattaAutomatico`, `getState`, `reloadSkills`, `reloadSkillsFromDisk`, `resolveShortId` |
| 2028 | `subagentsEnabled` | 9 | `applyToolGate`, `buildPromptPayload`, `forseCompattaAutomatico`, `getState`, `resolveShortId` |
| 2107 | `browserEnabled` | 9 | `annunciaSubagentAuto`, `applyToolGate`, `getState`, `resolveShortId` |
| 1483 | `askToolOn` | 8 | `askToolEnabled`, `buildPromptPayload`, `decisionMApiState`, `resolveShortId`, `saveAskPrefs` |
| 1996 | `gateDifferito` | 8 | `applyToolGate`, `buildPromptPayload`, `forseCompattaAutomatico`, `getState`, `handleSessionEvent`, `toolSummary` |
| 2024 | `subagentsMode` | 8 | `buildPromptPayload`, `forseCompattaAutomatico`, `getState`, `resolveShortId`, `subagentAutoDecisione` |
| 2159 | `maxSubagentSpawns` | 8 | `applySubagentLimit`, `browserShouldBeEnabled`, `buildPromptPayload`, `getState`, `resolveShortId` |
| 1513 | `ttsVoce` | 7 | `askToolEnabled`, `buildPromptPayload`, `saveTtsPrefs` |
| 1791 | `prefissoStato` | 7 | `avviaTtsJob`, `buildPromptPayload`, `contestoLedger`, `forseCompattaAutomatico`, `rigaBudget` |
| 1883 | `ultimoTurno` | 7 | `ricaricaContestoProgetto`, `rigaBudget`, `turnoFine` |
| 2117 | `browserIdleMinutes` | 7 | `annunciaSubagentAuto`, `browserShouldBeEnabled`, `buildPromptPayload`, `getState`, `resolveShortId`, `saveBrowserPrefs` |
| 2118 | `browserLastActivity` | 7 | `annunciaSubagentAuto`, `avviaTtsJob`, `browserShouldBeEnabled`, `getState`, `resolveShortId` |
| 819 | `spazioCache` | 6 | `isImageMime`, `spazioLiberoMB` |
| 1321 | `cacheChiaveGoogle` | 6 | `googleImpronta`, `googlePronta`, `salvaChiaveProvider`, `timestralToolEnabled` |
| 1514 | `ttsVelocita` | 6 | `askToolEnabled`, `buildPromptPayload`, `saveTtsPrefs` |
| 1515 | `ttsUltimoFile` | 6 | `askToolEnabled`, `buildPromptPayload`, `saveTtsPrefs` |
| 1984 | `skillsWatchTimer` | 6 | `forseCompattaAutomatico`, `scheduleSkillsReload` |
| 2308 | `codaArchivio` | 6 | `archiviaSessione`, `buildPromptPayload`, `refreshExtensionRuntime` |
| 1437 | `decisionMSignature` | 5 | `buildPromptPayload`, `refreshDecisionMStatus`, `salvaChiaveProvider` |
| 1992 | `unsubscribeSession` | 5 | `attachSession`, `forseCompattaAutomatico`, `switchSession` |
| 1993 | `sessionStartedAt` | 5 | `attachSession`, `buildPromptPayload`, `forseCompattaAutomatico`, `getState` |
| 2032 | `ultimaAuto` | 5 | `annunciaSubagentAuto`, `buildPromptPayload`, `forseCompattaAutomatico`, `getState`, `resolveShortId` |
| 2453 | `sseReplayBytes` | 5 | `broadcast`, `existing`, `handleSessionEvent` |
| 3220 | `cacheMemo` | 5 | `cacheStats`, `turnoFine` |
| 4617 | `pdfToolState` | 5 | `PDF_IMAGE_PAGES`, `pdfTools` |
| 1807 | `progettoReloadPending` | 4 | `handleSessionEvent`, `ricaricaContestoProgetto` |
| 1909 | `compattazioneAutoInCorso` | 4 | `forseCompattaAutomatico`, `ricaricaContestoProgetto` |
| 1985 | `skillsReloadPending` | 4 | `forseCompattaAutomatico`, `handleSessionEvent`, `reloadSkillsFromDisk` |
| 1986 | `skillsReloading` | 4 | `forseCompattaAutomatico`, `reloadSkillsFromDisk` |
| 1987 | `skillsSignatureNota` | 4 | `forseCompattaAutomatico`, `reloadSkillsFromDisk`, `startSkillsPoll` |
| 2351 | `codaAtlante` | 4 | `archiviaSessione`, `atlanteFresco` |
| 2363 | `codaProiezione` | 4 | `atlanteFresco`, `proiezioneFresco` |
| 290 | `authBlockedTotal` | 3 | `getState`, `noteAuthFail`, `parseBackoff` |
| 2005 | `DEFAULT_TOOL_NAMES` | 3 | `applyToolGate`, `attachSession`, `forseCompattaAutomatico` |
| 2030 | `ultimoTurnoStat` | 3 | `forseCompattaAutomatico`, `subagentAutoDecisione`, `turnoFine` |
| 2452 | `sseSeq` | 2 | `broadcast`, `existing` |

## dashboard.mjs — costanti di primo livello (117)

| riga | nome | sezione |
|---:|---|---|
| 102 | `TZ_NAME` | fuso orario |
| 112 | `PORT` | fuso orario |
| 113 | `HOST` | fuso orario |
| 125 | `AUTH_USER` | autenticazione |
| 126 | `AUTH_PASS` | autenticazione |
| 129 | `SESSION_COOKIE` | autenticazione |
| 130 | `SESSION_TTL_MS` | autenticazione |
| 131 | `SESSION_SECRET_FILE` | autenticazione |
| 150 | `SESSION_SECRET` | autenticazione |
| 272 | `AUTH_MAX_FAILS` | anti brute-force (progressivo) |
| 273 | `AUTH_WINDOW_MS` | anti brute-force (progressivo) |
| 274 | `AUTH_BLOCK_MS` | anti brute-force (progressivo) |
| 275 | `AUTH_FORGET_MS` | anti brute-force (progressivo) |
| 287 | `AUTH_BACKOFF` | anti brute-force (progressivo) |
| 315 | `TRUSTED_PROXIES` | anti brute-force (progressivo) |
| 640 | `ALL_LEVELS` | pagina di accesso |
| 652 | `VERSION` | pagina di accesso |
| 653 | `SELF_PATH` | pagina di accesso |
| 695 | `MAX_READ` | file manager: root e sicurezza |
| 696 | `MAX_UPLOAD` | file manager: root e sicurezza |
| 698 | `MAX_ZIP_FILES` | file manager: root e sicurezza |
| 699 | `MAX_ZIP_BYTES` | file manager: root e sicurezza |
| 700 | `MAX_ATTACH` | file manager: root e sicurezza |
| 706 | `MEDIA_DIR` | file manager: root e sicurezza |
| 713 | `SKILLS_DIR` | file manager: root e sicurezza |
| 717 | `UPLOADS` | file manager: root e sicurezza |
| 727 | `INSTANCE_DIRS` | file manager: root e sicurezza |
| 763 | `MEDIA_GUARD_EXT` | file manager: root e sicurezza |
| 791 | `MIME` | file manager: root e sicurezza |
| 818 | `MIN_FREE_MB` | file manager: root e sicurezza |
| 849 | `FS_BLOCCATI` | file manager: root e sicurezza |
| 857 | `FS_PESANTI` | file manager: root e sicurezza |
| 870 | `FS_INTANGIBILI` | file manager: root e sicurezza |
| 1084 | `SUBAGENT_EXT` | runtime & sessione |
| 1100 | `WEB_ACCESS_LOCALE` | runtime & sessione |
| 1101 | `WEB_ACCESS_GLOBALE` | runtime & sessione |
| 1107 | `GOALS_FILE` | runtime & sessione |
| 1108 | `SYSTEM_MEDIA_NOTE` | runtime & sessione |
| 1232 | `ASK_ENABLED` | domande interattive all'utente (`ask_user`) |
| 1233 | `ASK_LOG_FILE` | domande interattive all'utente (`ask_user`) |
| 1242 | `ASK_EXT` | domande interattive all'utente (`ask_user`) |
| 1258 | `DECISION_M_AVAILABLE` | Decision_M: decisore tipizzato locale, acceso a richiesta |
| 1259 | `DECISION_M_TOOL_NAMES` | Decision_M: decisore tipizzato locale, acceso a richiesta |
| 1262 | `DECISION_M_EXT` | Decision_M: decisore tipizzato locale, acceso a richiesta |
| 1294 | `TIMESTRAL_AVAILABLE` | Timestral: previsioni su serie temporali |
| 1298 | `TIMESTRAL_TOOL_NAMES` | Timestral: previsioni su serie temporali |
| 1301 | `TIMESTRAL_EXT` | Timestral: previsioni su serie temporali |
| 1317 | `GOOGLE_TOOL_NAMES` | Google AI Studio: classificatore e immagini |
| 1318 | `IMMAGINI_TOOL_NAMES` | Google AI Studio: classificatore e immagini |
| 1343 | `GEMINI_DECISION_EXT` | Google AI Studio: classificatore e immagini |
| 1349 | `IMMAGINI_EXT` | Google AI Studio: classificatore e immagini |
| 1482 | `ASK_PREFS_FILE` | interruttore delle domande (come subagent/browser) |
| 1512 | `TTS_PREFS_FILE` | lettura ad alta voce: preferenze e lavori |
| 1579 | `BROWSER_EXT` | lettura ad alta voce: preferenze e lavori |
| 1590 | `MEMORIA_EXT` | lettura ad alta voce: preferenze e lavori |
| 1594 | `BROWSER_FPS_BASE` | lettura ad alta voce: preferenze e lavori |
| 1595 | `BROWSER_FPS_HUMAN` | lettura ad alta voce: preferenze e lavori |
| 1612 | `PROGETTO_FILE` | progetto: cartelle scelte dall'utente |
| 1613 | `PROGETTO_MAX_CARTELLE` | progetto: cartelle scelte dall'utente |
| 1615 | `PROGETTO_FILE_PROMPT` | progetto: cartelle scelte dall'utente |
| 1616 | `PROGETTO_FILE_VISTA` | progetto: cartelle scelte dall'utente |
| 1837 | `CONTROLLO_OFF` | progetto: cartelle scelte dall'utente |
| 1838 | `CONTROLLO_TURNO` | progetto: cartelle scelte dall'utente |
| 1880 | `MCP_EXT` | tool MCP: nessun mcp.json = nessun server = nessun tool (costo zero) |
| 1884 | `CONTESTO_EXT` | il metro del contesto (punto 5): lo stato leggibile + il tool che il modello puo' chiamare |
| 1897 | `EDITING_OFF` | context editing (potatura selettiva dei tool result) + compattazione automatica |
| 1898 | `CONTEXT_EDITING` | context editing (potatura selettiva dei tool result) + compattazione automatica |
| 1906 | `COMPATTA_AUTO` | context editing (potatura selettiva dei tool result) + compattazione automatica |
| 1907 | `COMPATTA_SOGLIA_TOK` | context editing (potatura selettiva dei tool result) + compattazione automatica |
| 1908 | `COMPATTA_PERC` | context editing (potatura selettiva dei tool result) + compattazione automatica |
| 1976 | `SESSION_DIR` | gestione sessioni chat (persistenti) |
| 1979 | `SUBAGENT_TOOL_NAMES` | gestione sessioni chat (persistenti) |
| 2017 | `SUBAGENT_MODE_FILE` | gestione sessioni chat (persistenti) |
| 2019 | `SUBAGENT_AUTO` | gestione sessioni chat (persistenti) |
| 2020 | `TOOL_LETTURA` | gestione sessioni chat (persistenti) |
| 2022 | `VERBI_RICOGNIZIONE` | gestione sessioni chat (persistenti) |
| 2108 | `BROWSER_TOOL_NAMES` | gestione sessioni chat (persistenti) |
| 2110 | `ASK_TOOL_NAMES` | gestione sessioni chat (persistenti) |
| 2114 | `BROWSER_PREFS_FILE` | accensione intelligente del tool browser |
| 2443 | `SSE_REPLAY_MAX` | SSE clients |
| 2444 | `SSE_REPLAY_MAX_BYTES` | SSE clients |
| 2450 | `SSE_HEARTBEAT_MS` | SSE clients |
| 2451 | `SSE_NO_REPLAY` | SSE clients |
| 2556 | `GOAL_STATUSES` | goal / pianificazione / checklist |
| 2639 | `SCHEDULES_FILE` | operazioni pianificate (cron) |
| 2640 | `SCHEDULE_LOG_DIR` | operazioni pianificate (cron) |
| 2641 | `SCHEDULE_MAX_TIMEOUT` | operazioni pianificate (cron) |
| 2642 | `TICK_MS` | operazioni pianificate (cron) |
| 2662 | `CRON_ALIASES` | operazioni pianificate (cron) |
| 3169 | `TURNI_FILE` | bilancio del contesto, spreco di cache, telemetria del turno |
| 3687 | `COMMAND_HANDLERS` | comandi slash |
| 3993 | `SKILL_NAME_RE` | skill (Agent Skills: Claude Code e OpenAI/Codex) |
| 3994 | `SKILL_MAX_NAME` | skill (Agent Skills: Claude Code e OpenAI/Codex) |
| 3995 | `SKILL_MAX_DESC` | skill (Agent Skills: Claude Code e OpenAI/Codex) |
| 3997 | `ZIP_MAX` | skill (Agent Skills: Claude Code e OpenAI/Codex) |
| 4215 | `FRASI_QUANDO` | skill (Agent Skills: Claude Code e OpenAI/Codex) |
| 4223 | `DESCRIZIONE_MARKUP_ATTIVO` | skill (Agent Skills: Claude Code e OpenAI/Codex) |
| 4263 | `SKILL_GRUPPI` | skill (Agent Skills: Claude Code e OpenAI/Codex) |
| 4358 | `SKILLS_WATCH_MS` | skill modificate da fuori |
| 4498 | `SEARCH_LIMIT` | ricerca, export, file statici |
| 4499 | `SEARCH_MAX_FILE` | ricerca, export, file statici |
| 4500 | `SEARCH_MAX_FILES` | ricerca, export, file statici |
| 4503 | `SEARCH_MAX_NODES` | ricerca, export, file statici |
| 4504 | `SEARCH_TIME_NAME_MS` | ricerca, export, file statici |
| 4505 | `SEARCH_TIME_MS` | ricerca, export, file statici |
| 4506 | `SKIP_DIRS` | ricerca, export, file statici |
| 4594 | `PDF_UNTRUSTED_NOTE` | documenti PDF |
| 4598 | `PDF_MAX_BYTES` | documenti PDF |
| 4601 | `PDF_PAGE_MAX` | documenti PDF |
| 4604 | `PDF_SEARCH_PAGES_MAX` | documenti PDF |
| 4607 | `PDF_TEXT_MAX_CHARS` | documenti PDF |
| 4615 | `PDF_TIMEOUT_MS` | documenti PDF |
| 4659 | `PDF_PAGE_CACHE_MAX` | documenti PDF |
| 4738 | `IMAGE_MAX_BYTES` | documenti PDF |
| 4746 | `VIDEO_MAX_BYTES` | documenti PDF |
| 5085 | `ERRNO_HTTP` | HTTP helpers |
| 5088 | `MESSAGGI_ERRNO` | HTTP helpers |

## dashboard.mjs — rotte API (103)

Per prefisso:

- `/api/memoria` — 12
- `/api/browser` — 12
- `/api/timestral` — 7
- `/api/sessions` — 7
- `/api/schedules` — 7
- `/api/tts` — 7
- `/api/skills` — 5
- `/api/file` — 5
- `/api/goals` — 4
- `/api/decision_m` — 3
- `/api/providers` — 3
- `/api/immagini` — 3
- `/api/ask` — 3
- `/api/messages` — 3
- `/api/progetto` — 2
- `/api/state` — 1
- `/api/contesto` — 1
- `/api/commands` — 1
- `/api/command` — 1
- `/api/health` — 1
- `/api/prompt` — 1
- `/api/abort` — 1
- `/api/chat` — 1
- `/api/search` — 1
- `/api/thinking` — 1
- `/api/subagents` — 1
- `/api/compact` — 1
- `/api/model` — 1
- `/api/files` — 1
- `/api/resolve-files` — 1
- `/api/download` — 1
- `/api/image` — 1
- `/api/video` — 1
- `/api/pdf` — 1
- `/api/upload` — 1

| riga | percorso |
|---:|---|
| 5244 | `/api/state` |
| 5252 | `/api/contesto` |
| 5276 | `/api/commands` |
| 5284 | `/api/command` |
| 5298 | `/api/skills` |
| 5303 | `/api/skills` |
| 5321 | `/api/skills/upload` |
| 5375 | `/api/skills/upload-zip` |
| 5394 | `/api/skills/delete` |
| 5417 | `/api/health` |
| 5588 | `/api/memoria` |
| 5600 | `/api/memoria/proiezione` |
| 5613 | `/api/memoria/proiezione/calcola` |
| 5621 | `/api/memoria/frammento` |
| 5644 | `/api/memoria/genera` |
| 5673 | `/api/memoria/parole` |
| 5684 | `/api/memoria/simili` |
| 5693 | `/api/memoria/cerca` |
| 5701 | `/api/memoria/grafo` |
| 5710 | `/api/memoria/nodo` |
| 5723 | `/api/memoria/embedding/aggiorna` |
| 5738 | `/api/memoria/ricostruisci` |
| 5827 | `/api/decision_m` |
| 5831 | `/api/decision_m` |
| 5877 | `/api/decision_m/decide` |
| 5900 | `/api/timestral` |
| 5926 | `/api/timestral` |
| 5955 | `/api/timestral/insight` |
| 5979 | `/api/timestral/backtest` |
| 6012 | `/api/timestral/dati/elimina` |
| 6026 | `/api/timestral/dati` |
| 6048 | `/api/timestral/forecast` |
| 6091 | `/api/providers` |
| 6138 | `/api/providers` |
| 6149 | `/api/providers/key` |
| 6179 | `/api/immagini` |
| 6196 | `/api/immagini` |
| 6216 | `/api/immagini/genera` |
| 6276 | `/api/ask` |
| 6281 | `/api/ask` |
| 6296 | `/api/ask/respond` |
| 6313 | `/api/prompt` |
| 6368 | `/api/abort` |
| 6396 | `/api/messages/edit` |
| 6396 | `/api/messages/regenerate` |
| 6397 | `/api/messages/edit` |
| 6427 | `/api/chat/upload` |
| 6456 | `/api/sessions` |
| 6461 | `/api/sessions/search` |
| 6467 | `/api/search/files` |
| 6488 | `/api/sessions/export` |
| 6526 | `/api/sessions/new` |
| 6534 | `/api/sessions/open` |
| 6546 | `/api/sessions/rename` |
| 6569 | `/api/sessions/delete` |
| 6588 | `/api/goals` |
| 6593 | `/api/goals` |
| 6610 | `/api/goals/delete` |
| 6622 | `/api/goals/execute` |
| 6645 | `/api/progetto` |
| 6649 | `/api/progetto` |
| 6704 | `/api/schedules` |
| 6709 | `/api/schedules/validate` |
| 6721 | `/api/schedules` |
| 6738 | `/api/schedules/toggle` |
| 6757 | `/api/schedules/delete` |
| 6770 | `/api/schedules/run` |
| 6783 | `/api/schedules/log` |
| 6793 | `/api/thinking` |
| 6807 | `/api/subagents` |
| 6829 | `/api/browser` |
| 6854 | `/api/browser/live` |
| 6860 | `/api/browser/live/frame` |
| 6867 | `/api/browser/open` |
| 6879 | `/api/browser/press` |
| 6896 | `/api/browser/inserttext` |
| 6911 | `/api/browser/reload` |
| 6922 | `/api/browser/history` |
| 6934 | `/api/browser/viewport` |
| 6945 | `/api/browser/watch` |
| 6960 | `/api/browser/input` |
| 6978 | `/api/browser/control` |
| 6996 | `/api/compact` |
| 7031 | `/api/model` |
| 7054 | `/api/files` |
| 7058 | `/api/file` |
| 7062 | `/api/file` |
| 7080 | `/api/file/mkdir` |
| 7089 | `/api/file/rename` |
| 7120 | `/api/file/delete` |
| 7134 | `/api/resolve-files` |
| 7150 | `/api/download` |
| 7181 | `/api/image` |
| 7262 | `/api/video` |
| 7387 | `/api/pdf` |
| 7562 | `/api/tts` |
| 7573 | `/api/tts/job` |
| 7590 | `/api/tts` |
| 7618 | `/api/tts/prefs` |
| 7625 | `/api/tts/export` |
| 7635 | `/api/tts/poda` |
| 7638 | `/api/tts/audio` |
| 7679 | `/api/upload` |

## dashboard.html — i blocchi

| blocco | da riga | a riga | righe |
|---|---:|---:|---:|
| `script` (in `dashboard.js`) | 1 | 11619 | 11619 |
| `style` (in `dashboard.css`) | 1 | 2258 | 2258 |
| markup | — | — | 702 |

### frontend — funzioni del JavaScript (442)

| riga | nome |
|---:|---|
| 1 | `$` |
| 63 | `resetCur` |
| 81 | `fmt` |
| 94 | `fmtPath` |
| 100 | `fmtCost` |
| 105 | `fmtDur` |
| 106 | `nearBottom` |
| 107 | `autoscroll` |
| 118 | `scheduleAutoscroll` |
| 126 | `renderStats` |
| 214 | `setPill` |
| 220 | `renderSubagent` |
| 237 | `renderAskToggle` |
| 258 | `renderDecisionM` |
| 300 | `renderTimestral` |
| 344 | `toggleTimestral` |
| 355 | `cambiaTagliaTimestral` |
| 370 | `renderGoogle` |
| 407 | `toggleGoogleDecisione` |
| 411 | `toggleImmagini` |
| 416 | `toggleAsk` |
| 428 | `toggleDecisionM` |
| 448 | `postJSON` |
| 455 | `toggleSubagents` |
| 461 | `setSubagentMax` |
| 508 | `tipoBlocco` |
| 517 | `makeBlockCard` |
| 532 | `bubbleText` |
| 540 | `newTextSpan` |
| 548 | `makeTextTail` |
| 559 | `findOpenFence` |
| 575 | `findCloseFence` |
| 595 | `svgScanFloor` |
| 606 | `flushSvgBlocks` |
| 669 | `appendBubbleText` |
| 690 | `mdEsc` |
| 693 | `sembraMarkdown` |
| 707 | `mdInline` |
| 719 | `mdCelle` |
| 734 | `mdAllinea` |
| 749 | `mdRender` |
| 848 | `mdApplica` |
| 856 | `renderRichText` |
| 874 | `finalizeSvgStreaming` |
| 895 | `registerBlobUrl` |
| 899 | `revokeBlobUrl` |
| 908 | `revokeDetachedBlobs` |
| 912 | `revokeBlobsIn` |
| 916 | `revokeAllBlobs` |
| 928 | `loadSvgSanitizer` |
| 945 | `domCheckSvg` |
| 977 | `makeImgCard` |
| 1114 | `makeVideoCard` |
| 1266 | `makePdfCard` |
| 1384 | `slugFromTitle` |
| 1399 | `makeSvgCard` |
| 1468 | `hydrateSvgCard` |
| 1544 | `setSvgButtons` |
| 1553 | `showSvgCardError` |
| 1579 | `copyText` |
| 1601 | `downloadSvg` |
| 1626 | `openSvgZoom` |
| 1637 | `closeSvgZoom` |
| 1647 | `initSvgZoom` |
| 1665 | `renderMessages` |
| 1773 | `msgActions` |
| 1815 | `appendAbortedPartial` |
| 1847 | `basenameOf` |
| 1848 | `downloadUrl` |
| 1862 | `extractPaths` |
| 1888 | `resolvePaths` |
| 1932 | `fillFileCards` |
| 1940 | `fileCard` |
| 2004 | `fileCardsBox` |
| 2012 | `appendUserMessage` |
| 2037 | `lastBlockKind` |
| 2052 | `newAssistantBubble` |
| 2065 | `ensureTextBlock` |
| 2079 | `thinkingBlock` |
| 2109 | `ensureThinkingBlock` |
| 2124 | `notaBlock` |
| 2149 | `toolCard` |
| 2171 | `appendToolCard` |
| 2183 | `endToolCard` |
| 2203 | `attachStreamFile` |
| 2232 | `cssEsc` |
| 2233 | `askCardById` |
| 2234 | `askCardsById` |
| 2244 | `askDedupe` |
| 2250 | `applyAskState` |
| 2263 | `updateWaitingText` |
| 2270 | `askResolution` |
| 2278 | `makeAskCard` |
| 2391 | `askSummaryRow` |
| 2411 | `askSetResolved` |
| 2433 | `askSetUnknown` |
| 2449 | `startAskTimer` |
| 2466 | `appendAskCard` |
| 2482 | `askCardResolve` |
| 2498 | `askQuestionsFromCard` |
| 2512 | `collectAskAnswers` |
| 2521 | `askSend` |
| 2554 | `appendText` |
| 2559 | `appendThinking` |
| 2571 | `currentAssistantText` |
| 2574 | `currentThinkingText` |
| 2584 | `renderStreamSegments` |
| 2630 | `setStatus` |
| 2647 | `setConnState` |
| 2684 | `esOn` |
| 2691 | `connectEvents` |
| 2707 | `applyServerTruth` |
| 2733 | `resyncFromServer` |
| 2769 | `showChatLoading` |
| 2782 | `refreshTailActions` |
| 2810 | `reloadMessages` |
| 3098 | `autosize` |
| 3101 | `renderChips` |
| 3130 | `estensioneDaMime` |
| 3141 | `nomeDaClipboard` |
| 3148 | `allegaFiles` |
| 3210 | `trascinaFile` |
| 3211 | `spegniVelo` |
| 3240 | `send` |
| 3337 | `loadCommandCatalog` |
| 3356 | `cmdScore` |
| 3369 | `isSubsequenceOf` |
| 3376 | `cmdSplitTokens` |
| 3388 | `cmdQuoteValue` |
| 3391 | `cmdBuildLine` |
| 3398 | `cmdAnalyze` |
| 3439 | `cmdClose` |
| 3441 | `cmdRender` |
| 3509 | `cmdAccept` |
| 3551 | `cmdRefresh` |
| 3556 | `cmdSetSelected` |
| 3563 | `cmdKeydown` |
| 3573 | `cmdNotice` |
| 3579 | `cmdNoticeEl` |
| 3594 | `cmdOnInput` |
| 3606 | `cmdExecute` |
| 3641 | `refreshStateSoon` |
| 3660 | `runClientCommand` |
| 3724 | `openDrawer` |
| 3725 | `closeDrawer` |
| 3731 | `loadSessions` |
| 3734 | `fmtWhen` |
| 3740 | `renderSessions` |
| 3772 | `openSessionById` |
| 3791 | `newChat` |
| 3806 | `renameSession` |
| 3812 | `deleteSession` |
| 3828 | `applyStatsHidden` |
| 3876 | `prevPalette` |
| 3884 | `prevNum` |
| 3895 | `prevPct` |
| 3902 | `prevQuando` |
| 3915 | `prevIntraday` |
| 3924 | `prevUnitaSerie` |
| 3940 | `prevFrequenzaSerie` |
| 3960 | `prevGranList` |
| 3965 | `prevGranScelta` |
| 3974 | `prevPopolaGranularita` |
| 4003 | `prevPuntiSerie` |
| 4013 | `prevPassoNativoMs` |
| 4030 | `prevAggiornaControlli` |
| 4053 | `prevOrizzonteAdatto` |
| 4073 | `prevSalvaScelta` |
| 4083 | `prevLeggiScelta` |
| 4093 | `prevAvvisaDaRicalcolare` |
| 4103 | `caricaPrevisioni` |
| 4175 | `prevFinestraPunti` |
| 4186 | `prevOffsetMax` |
| 4191 | `prevOpzioniFinestra` |
| 4207 | `prevCtrlScelta` |
| 4215 | `prevRidisegna` |
| 4225 | `prevApplicaFinestra` |
| 4231 | `prevRidisegnaScenario` |
| 4242 | `prevAggiornaScenario` |
| 4298 | `prevNTotale` |
| 4302 | `prevNTotaleSc` |
| 4307 | `prevDominioDefault` |
| 4320 | `prevImpostaDominio` |
| 4355 | `navSpan` |
| 4367 | `navApplica` |
| 4379 | `navDisegna` |
| 4388 | `navZoomAt` |
| 4398 | `navPan` |
| 4405 | `navCentra` |
| 4412 | `navReset` |
| 4413 | `navTutto` |
| 4414 | `navZoomPasso` |
| 4420 | `navInfo` |
| 4438 | `prevMiniSvg` |
| 4467 | `prevAggiornaStriscia` |
| 4478 | `prevCursoreMarkup` |
| 4490 | `prevGrafico` |
| 4686 | `prevPrng` |
| 4697 | `prevScenario` |
| 4755 | `prevScenarioSvg` |
| 4882 | `prevScenarioNota` |
| 4900 | `prevTrendHtml` |
| 4920 | `prevAggiornaZoomInfo` |
| 4926 | `prevGestiNota` |
| 4945 | `prevInstallaNavigazione` |
| 5147 | `prevDecompSvg` |
| 5181 | `prevInsightHtml` |
| 5234 | `prevCaricaInsight` |
| 5251 | `prevStatsLocali` |
| 5282 | `prevOrizzonti` |
| 5295 | `prevOrizzontiHtml` |
| 5341 | `prevVerdettoHtml` |
| 5402 | `prevNumeri` |
| 5422 | `prevTabella` |
| 5437 | `prevBloccata` |
| 5451 | `prevEsegui` |
| 5542 | `prevVerifica` |
| 5633 | `prevScaricaCsv` |
| 5656 | `prevScaricaPng` |
| 5666 | `imagenPng` |
| 5688 | `prevScaricaJson` |
| 5728 | `prevSvgPerReport` |
| 5739 | `prevReportHtml` |
| 5843 | `prevEsportaPdf` |
| 5882 | `prevScaricaSvg` |
| 5895 | `prevCaricaFile` |
| 5920 | `showTab` |
| 6018 | `memQuando` |
| 6024 | `caricaMemoria` |
| 6038 | `coperturaProHtml` |
| 6049 | `vettoriHtml` |
| 6061 | `renderMemoriaStato` |
| 6092 | `disegnaAtlante` |
| 6133 | `aggiornaControlliMemoria` |
| 6154 | `riagganciaNodoMemoria` |
| 6175 | `disegnaGraficiMemoria` |
| 6217 | `renderMemoriaBuchi` |
| 6294 | `costruisciFiltriMemoria` |
| 6348 | `apriNodoMemoria` |
| 6474 | `bottoneVistaPro` |
| 6483 | `impostaVistaMemoria` |
| 6502 | `avviaProiezione` |
| 6544 | `costruisciAmbitiPro` |
| 6564 | `aggiornaControlliPro` |
| 6580 | `memorizzaNellaStoria` |
| 6589 | `aggiornaStoriaPro` |
| 6595 | `vaiNellaStoria` |
| 6607 | `disegnaVettorePro` |
| 6652 | `selezionaFrammentoPro` |
| 6729 | `leggiParametriDec` |
| 6738 | `mostraValoriDec` |
| 6750 | `programmaGenerazioneDec` |
| 6757 | `generaDallaMemoria` |
| 6830 | `deselezionaFrammentoPro` |
| 6913 | `openInEditor` |
| 6924 | `fmtSize` |
| 6933 | `jr` |
| 6935 | `renderCrumbs` |
| 6966 | `frow` |
| 6980 | `stellaProgetto` |
| 7003 | `progettoAzione` |
| 7022 | `loadDir` |
| 7045 | `refreshDir` |
| 7047 | `openFile` |
| 7076 | `jumpToLine` |
| 7089 | `closeEditor` |
| 7139 | `imgMime` |
| 7140 | `isImage` |
| 7142 | `isPdf` |
| 7144 | `isTestoLeggibile` |
| 7155 | `openPdfViewer` |
| 7186 | `pMostra` |
| 7214 | `pVai` |
| 7222 | `pZoom` |
| 7229 | `pAdatta` |
| 7234 | `closePdfViewer` |
| 7292 | `vStageBox` |
| 7298 | `vFitScale` |
| 7306 | `vApplica` |
| 7329 | `vClampPan` |
| 7345 | `vZoomA` |
| 7359 | `vAdatta` |
| 7364 | `vRuota` |
| 7371 | `vCicloZoom` |
| 7378 | `vSetInfo` |
| 7393 | `vCaricaGalleria` |
| 7407 | `openViewer` |
| 7417 | `vMostra` |
| 7461 | `vVai` |
| 7467 | `closeViewer` |
| 7486 | `setVFull` |
| 7497 | `vDistanza` |
| 7501 | `vCentro` |
| 7535 | `vRilascia` |
| 7632 | `ttsAudio` |
| 7634 | `ttsTempo` |
| 7642 | `ttsNomeDownload` |
| 7654 | `ttsCarica` |
| 7669 | `ttsPulsantino` |
| 7684 | `ttsPopolaMenuFeatures` |
| 7712 | `ttsOpzioniVoci` |
| 7719 | `ttsMenuVelocita` |
| 7727 | `ttsGenera` |
| 7768 | `ttsFerma` |
| 7784 | `ttsPlayerInline` |
| 7841 | `ttsRicarica` |
| 7869 | `ttsMontalo` |
| 7892 | `ttsDisegnaParagrafi` |
| 7920 | `ttsAlterna` |
| 7940 | `ttsEvidenzia` |
| 7981 | `ttsSalvaPrefs` |
| 7994 | `ttsApriLettore` |
| 8044 | `ttsChiudiLettore` |
| 8081 | `ttsSalta` |
| 8130 | `ttsFerma0` |
| 8144 | `ttsCambiaVelocita` |
| 8177 | `renderCompactBtn` |
| 8185 | `doCompact` |
| 8228 | `liveAggiornaPallino` |
| 8239 | `applyLive` |
| 8292 | `openLive` |
| 8313 | `loadLastFrame` |
| 8327 | `liveRenderFrame` |
| 8344 | `startWatch` |
| 8365 | `stopWatch` |
| 8380 | `setControl` |
| 8396 | `liveScroll` |
| 8414 | `liveNavigate` |
| 8449 | `liveInvia` |
| 8481 | `sendInput` |
| 8486 | `avvisaInputKo` |
| 8496 | `livePuntoIn` |
| 8512 | `liveClickCount` |
| 8522 | `liveClickIn` |
| 8539 | `liveHover` |
| 8557 | `liveChatRender` |
| 8566 | `liveChatPush` |
| 8577 | `liveLogNuovo` |
| 8584 | `liveSetStreaming` |
| 8594 | `liveContextNow` |
| 8605 | `liveChatSend` |
| 8640 | `liveStop` |
| 8662 | `fmtAgo` |
| 8671 | `loadProgetto` |
| 8689 | `renderProgetto` |
| 8792 | `loadAgenda` |
| 8838 | `renderFeatCount` |
| 8847 | `resetFeatPanelStyle` |
| 8859 | `setPannello` |
| 8869 | `applicaPannello` |
| 8896 | `setFeatPanel` |
| 8923 | `imgUrl` |
| 8924 | `imgPeso` |
| 8926 | `imgCosto` |
| 8930 | `popolaModelliImg` |
| 8962 | `aggiornaDimensioniImg` |
| 8983 | `aggiornaNotaImg` |
| 8997 | `renderGalleriaImg` |
| 9029 | `renderImmagini` |
| 9044 | `caricaImmagini` |
| 9056 | `generaImmagineUI` |
| 9111 | `caricaChiavi` |
| 9154 | `salvaChiaveUI` |
| 9199 | `rimuoviChiaveUI` |
| 9321 | `prevEliminaSerie` |
| 9358 | `prevMetaNome` |
| 9405 | `prevTrovaSerie` |
| 9439 | `prevAttendiSerie` |
| 9499 | `prevCentroVisibile` |
| 9619 | `liveMoveGesto` |
| 9711 | `liveChiudiGesto` |
| 9748 | `liveHistory` |
| 9775 | `liveLogStato` |
| 9785 | `liveLogModo` |
| 9805 | `applicaZoom` |
| 9833 | `liveSetViewport` |
| 9857 | `liveAllineaViewport` |
| 9886 | `setSchermoIntero` |
| 9926 | `liveRipristinaViewport` |
| 9961 | `liveLogSuMisura` |
| 10034 | `pressKeys` |
| 10063 | `liveSendText` |
| 10101 | `liveTypeFlush` |
| 10133 | `liveReadClipboard` |
| 10145 | `liveIncollaDaAppunti` |
| 10219 | `stopStream` |
| 10239 | `startEditMessage` |
| 10247 | `cancelEdit` |
| 10255 | `regenerateLast` |
| 10274 | `notifyPref` |
| 10275 | `renderNotifyToggle` |
| 10286 | `ensureNotifyPermission` |
| 10292 | `notifyDone` |
| 10322 | `maybeAskNotify` |
| 10342 | `renderChatSearch` |
| 10374 | `escHtml` |
| 10410 | `cercaNeiFile` |
| 10438 | `renderNomeSearch` |
| 10474 | `renderFileSearch` |
| 10520 | `goalLines` |
| 10527 | `escAttr` |
| 10531 | `loadGoals` |
| 10540 | `scrollGoalsTop` |
| 10542 | `goalProgress` |
| 10549 | `renderGoals` |
| 10567 | `goalForm` |
| 10594 | `saveGoalFromForm` |
| 10617 | `goalCard` |
| 10739 | `toggleGoalItem` |
| 10751 | `executeGoal` |
| 10759 | `deleteGoal` |
| 10784 | `setSkillsDaPayload` |
| 10790 | `loadSkills` |
| 10799 | `renderSkills` |
| 10864 | `skillForm` |
| 10883 | `saveSkillFromForm` |
| 10906 | `skillGroup` |
| 10945 | `skillCard` |
| 11029 | `deleteSkill` |
| 11089 | `tzLabel` |
| 11104 | `fmtWhenIT` |
| 11116 | `cronFromTime` |
| 11126 | `timeFromCron` |
| 11138 | `fmtRel` |
| 11150 | `toast` |
| 11161 | `notifySchedule` |
| 11176 | `loadCrons` |
| 11187 | `renderCrons` |
| 11214 | `cronCard` |
| 11304 | `scrollCronsTop` |
| 11306 | `showCronLog` |
| 11322 | `cronForm` |
| 11449 | `validateCronPreview` |
| 11466 | `saveCronFromForm` |
| 11490 | `toggleCron` |
| 11499 | `runCronNow` |
| 11511 | `deleteCron` |
| 11538 | `loadJSON` |
| 11541 | `pushHist` |
| 11550 | `histArrows` |
| 11565 | `renderHist` |
| 11581 | `renderSnips` |

## media/*.mjs — i moduli già fuori dal monolite (53)

| file | righe |
|---|---:|
| `media/timestral-client.mjs` | 1010 |
| `media/svg-sanitize.mjs` | 714 |
| `media/decision-m-service.mjs` | 554 |
| `media/ask-broker.mjs` | 542 |
| `media/tts.mjs` | 524 |
| `media/browser-live.mjs` | 478 |
| `media/timestral-tool.mjs` | 450 |
| `media/checkup-live-view.mjs` | 429 |
| `media/browser-tool.mjs` | 418 |
| `media/commands.mjs` | 384 |
| `media/decision-m-tool.mjs` | 336 |
| `media/decision-m-portiere.mjs` | 325 |
| `media/checkup-viste.mjs` | 309 |
| `media/providers.mjs` | 250 |
| `media/svg-demo-produzione.mjs` | 230 |
| `media/gemini-client.mjs` | 223 |
| `media/gemini-decision-tool.mjs` | 222 |
| `media/decision-m-paragone-generativo.mjs` | 220 |
| `media/contesto.mjs` | 213 |
| `media/immagini.mjs` | 207 |
| `media/decision-m-valuta.mjs` | 197 |
| `media/zip-write.mjs` | 194 |
| `media/audit.mjs` | 190 |
| `media/immagini-tool.mjs` | 178 |
| `media/context-editing.mjs` | 166 |
| `media/decision-m-batteria.mjs` | 162 |
| `media/sorveglia-risorse.mjs` | 162 |
| `media/mcp-client.mjs` | 161 |
| `media/svg-demo-eclissi.mjs` | 157 |
| `media/decision-m-caso.mjs` | 141 |
| `media/ask-tool.mjs` | 138 |
| `media/check-skills.mjs` | 137 |
| `media/make-icons.mjs` | 132 |
| `media/probe-stream.mjs` | 119 |
| `media/misura.mjs` | 118 |
| `media/prova-crescita-atlante.mjs` | 107 |
| `media/unzip.mjs` | 102 |
| `media/mcp-tool.mjs` | 86 |
| `media/turno-guardia.mjs` | 79 |
| `media/controllo-turno.mjs` | 78 |
| `media/make-test-pdf.mjs` | 76 |
| `media/contesto-tool.mjs` | 75 |
| `media/tool-result-limite.mjs` | 72 |
| `media/frontend-sorgente.mjs` | 67 |
| `media/verifica-catena-turno.mjs` | 62 |
| `media/oauth-login-codex.mjs` | 58 |
| `media/create-goal-opt.mjs` | 55 |
| `media/update-goal.mjs` | 54 |
| `media/ui-proxy-test.mjs` | 42 |
| `media/check-skills-loader.mjs` | 38 |
| `media/tool-strict.mjs` | 34 |
| `media/check-html-js.mjs` | 33 |
| `media/xff-echo.mjs` | 26 |

### Test (60 file)

`ask-browser` · `ask-cli` · `ask-live` · `ask-toggle` · `ask` · `browser-tool-output` · `chat-resync-browser` · `chat-switch-race` · `chat-switch-timing` · `chat-switch` · `contesto` · `context-editing` · `controllo-turno` · `decision-m-ui` · `decision-m` · `frontend-sorgente` · `functions` · `funzionalita-browser` · `hardening` · `image-api` · `image-ui` · `image-util` · `live-input` · `locali` · `mappa` · `mcp-client` · `md-render` · `memoria-audit` · `memoria-decoder` · `memoria-proiezione` · `memoria-vista` · `memoria` · `palette` · `pdf-ui` · `pdf` · `progetto` · `provider-google` · `skill-collisioni` · `skill-groups-ui` · `skill-routing` · `social-publish` · `static` · `stream-reconnect-live` · `stream-replay` · `stream-resilience` · `stream-tools-browser` · `svg-preview` · `svg-sanitize` · `svg-sanitizer-retry` · `svg-stream` · `timestral` · `tool-result-limite` · `tool-strict` · `tts-download` · `turno-guardia` · `ui` · `video-ui` · `video` · `views` · `websearch-bug`
