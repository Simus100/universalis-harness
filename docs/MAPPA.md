<!-- GENERATO da scripts/mappa-dashboard.mjs — non si modifica a mano: si rigenera con
     `node scripts/mappa-dashboard.mjs`. Le righe valgono al momento della generazione;
     nomi, sezioni, rotte e conteggi sono controllati dal gate (media/test-mappa.mjs), che
     fallisce se questa mappa cita qualcosa che nel sorgente non c'è più. -->

# Mappa della dashboard

Generata il 2026-12-25 da `scripts/mappa-dashboard.mjs`.

- `dashboard.mjs` — **7719 righe**, 33 sezioni, 176 funzioni di primo livello, 117 costanti, 50 globali mutabili, 102 rotte API
- `dashboard.html` — **12252 righe**: 11554 di `script`, 698 di markup; 440 funzioni nello script
- `media/*.mjs` — **52 moduli** di codice fuori dal monolite (58 file di test a parte)
- `dashboard.css` — **2258 righe** (161 KB) di foglio di stile: il blocco CSS che prima stava dentro `dashboard.html`, servito da `/dashboard.css`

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
| 5202 | 2518 | HTTP server |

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
| 5130 | 2590 | `buildPromptPayload` | prompt con allegati |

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

## dashboard.mjs — rotte API (102)

Per prefisso:

- `/api/browser` — 12
- `/api/memoria` — 11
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
| 5236 | `/api/state` |
| 5244 | `/api/contesto` |
| 5268 | `/api/commands` |
| 5276 | `/api/command` |
| 5290 | `/api/skills` |
| 5295 | `/api/skills` |
| 5313 | `/api/skills/upload` |
| 5367 | `/api/skills/upload-zip` |
| 5386 | `/api/skills/delete` |
| 5409 | `/api/health` |
| 5567 | `/api/memoria` |
| 5579 | `/api/memoria/proiezione` |
| 5585 | `/api/memoria/proiezione/calcola` |
| 5593 | `/api/memoria/frammento` |
| 5616 | `/api/memoria/genera` |
| 5645 | `/api/memoria/parole` |
| 5656 | `/api/memoria/simili` |
| 5665 | `/api/memoria/cerca` |
| 5673 | `/api/memoria/grafo` |
| 5682 | `/api/memoria/nodo` |
| 5692 | `/api/memoria/ricostruisci` |
| 5775 | `/api/decision_m` |
| 5779 | `/api/decision_m` |
| 5825 | `/api/decision_m/decide` |
| 5848 | `/api/timestral` |
| 5874 | `/api/timestral` |
| 5903 | `/api/timestral/insight` |
| 5927 | `/api/timestral/backtest` |
| 5960 | `/api/timestral/dati/elimina` |
| 5974 | `/api/timestral/dati` |
| 5996 | `/api/timestral/forecast` |
| 6039 | `/api/providers` |
| 6086 | `/api/providers` |
| 6097 | `/api/providers/key` |
| 6127 | `/api/immagini` |
| 6144 | `/api/immagini` |
| 6164 | `/api/immagini/genera` |
| 6224 | `/api/ask` |
| 6229 | `/api/ask` |
| 6244 | `/api/ask/respond` |
| 6261 | `/api/prompt` |
| 6316 | `/api/abort` |
| 6337 | `/api/messages/edit` |
| 6337 | `/api/messages/regenerate` |
| 6338 | `/api/messages/edit` |
| 6368 | `/api/chat/upload` |
| 6397 | `/api/sessions` |
| 6402 | `/api/sessions/search` |
| 6408 | `/api/search/files` |
| 6429 | `/api/sessions/export` |
| 6467 | `/api/sessions/new` |
| 6475 | `/api/sessions/open` |
| 6487 | `/api/sessions/rename` |
| 6510 | `/api/sessions/delete` |
| 6529 | `/api/goals` |
| 6534 | `/api/goals` |
| 6551 | `/api/goals/delete` |
| 6563 | `/api/goals/execute` |
| 6586 | `/api/progetto` |
| 6590 | `/api/progetto` |
| 6645 | `/api/schedules` |
| 6650 | `/api/schedules/validate` |
| 6662 | `/api/schedules` |
| 6679 | `/api/schedules/toggle` |
| 6698 | `/api/schedules/delete` |
| 6711 | `/api/schedules/run` |
| 6724 | `/api/schedules/log` |
| 6734 | `/api/thinking` |
| 6748 | `/api/subagents` |
| 6770 | `/api/browser` |
| 6795 | `/api/browser/live` |
| 6801 | `/api/browser/live/frame` |
| 6808 | `/api/browser/open` |
| 6820 | `/api/browser/press` |
| 6837 | `/api/browser/inserttext` |
| 6852 | `/api/browser/reload` |
| 6863 | `/api/browser/history` |
| 6875 | `/api/browser/viewport` |
| 6886 | `/api/browser/watch` |
| 6901 | `/api/browser/input` |
| 6919 | `/api/browser/control` |
| 6937 | `/api/compact` |
| 6972 | `/api/model` |
| 6995 | `/api/files` |
| 6999 | `/api/file` |
| 7003 | `/api/file` |
| 7021 | `/api/file/mkdir` |
| 7030 | `/api/file/rename` |
| 7061 | `/api/file/delete` |
| 7075 | `/api/resolve-files` |
| 7091 | `/api/download` |
| 7122 | `/api/image` |
| 7203 | `/api/video` |
| 7328 | `/api/pdf` |
| 7503 | `/api/tts` |
| 7514 | `/api/tts/job` |
| 7531 | `/api/tts` |
| 7559 | `/api/tts/prefs` |
| 7566 | `/api/tts/export` |
| 7576 | `/api/tts/poda` |
| 7579 | `/api/tts/audio` |
| 7620 | `/api/upload` |

## dashboard.html — i blocchi

| blocco | da riga | a riga | righe |
|---|---:|---:|---:|
| `script` | 696 | 12249 | 11554 |
| `style` (in `dashboard.css`) | 1 | 2258 | 2258 |
| markup | — | — | 698 |

### dashboard.html — funzioni del blocco `<script>` (440)

| riga | nome |
|---:|---|
| 697 | `$` |
| 759 | `resetCur` |
| 777 | `fmt` |
| 790 | `fmtPath` |
| 796 | `fmtCost` |
| 801 | `fmtDur` |
| 802 | `nearBottom` |
| 803 | `autoscroll` |
| 814 | `scheduleAutoscroll` |
| 822 | `renderStats` |
| 910 | `setPill` |
| 916 | `renderSubagent` |
| 933 | `renderAskToggle` |
| 954 | `renderDecisionM` |
| 996 | `renderTimestral` |
| 1040 | `toggleTimestral` |
| 1051 | `cambiaTagliaTimestral` |
| 1066 | `renderGoogle` |
| 1103 | `toggleGoogleDecisione` |
| 1107 | `toggleImmagini` |
| 1112 | `toggleAsk` |
| 1124 | `toggleDecisionM` |
| 1144 | `postJSON` |
| 1151 | `toggleSubagents` |
| 1157 | `setSubagentMax` |
| 1204 | `tipoBlocco` |
| 1213 | `makeBlockCard` |
| 1228 | `bubbleText` |
| 1236 | `newTextSpan` |
| 1244 | `makeTextTail` |
| 1255 | `findOpenFence` |
| 1271 | `findCloseFence` |
| 1291 | `svgScanFloor` |
| 1302 | `flushSvgBlocks` |
| 1365 | `appendBubbleText` |
| 1386 | `mdEsc` |
| 1389 | `sembraMarkdown` |
| 1403 | `mdInline` |
| 1415 | `mdCelle` |
| 1430 | `mdAllinea` |
| 1445 | `mdRender` |
| 1544 | `mdApplica` |
| 1552 | `renderRichText` |
| 1570 | `finalizeSvgStreaming` |
| 1591 | `registerBlobUrl` |
| 1595 | `revokeBlobUrl` |
| 1604 | `revokeDetachedBlobs` |
| 1608 | `revokeBlobsIn` |
| 1612 | `revokeAllBlobs` |
| 1624 | `loadSvgSanitizer` |
| 1641 | `domCheckSvg` |
| 1673 | `makeImgCard` |
| 1810 | `makeVideoCard` |
| 1962 | `makePdfCard` |
| 2080 | `slugFromTitle` |
| 2095 | `makeSvgCard` |
| 2164 | `hydrateSvgCard` |
| 2240 | `setSvgButtons` |
| 2249 | `showSvgCardError` |
| 2275 | `copyText` |
| 2297 | `downloadSvg` |
| 2322 | `openSvgZoom` |
| 2333 | `closeSvgZoom` |
| 2343 | `initSvgZoom` |
| 2361 | `renderMessages` |
| 2469 | `msgActions` |
| 2511 | `appendAbortedPartial` |
| 2543 | `basenameOf` |
| 2544 | `downloadUrl` |
| 2558 | `extractPaths` |
| 2584 | `resolvePaths` |
| 2628 | `fillFileCards` |
| 2636 | `fileCard` |
| 2700 | `fileCardsBox` |
| 2708 | `appendUserMessage` |
| 2733 | `lastBlockKind` |
| 2748 | `newAssistantBubble` |
| 2761 | `ensureTextBlock` |
| 2775 | `thinkingBlock` |
| 2805 | `ensureThinkingBlock` |
| 2820 | `notaBlock` |
| 2845 | `toolCard` |
| 2867 | `appendToolCard` |
| 2879 | `endToolCard` |
| 2899 | `attachStreamFile` |
| 2928 | `cssEsc` |
| 2929 | `askCardById` |
| 2930 | `askCardsById` |
| 2940 | `askDedupe` |
| 2946 | `applyAskState` |
| 2959 | `updateWaitingText` |
| 2966 | `askResolution` |
| 2974 | `makeAskCard` |
| 3087 | `askSummaryRow` |
| 3107 | `askSetResolved` |
| 3129 | `askSetUnknown` |
| 3145 | `startAskTimer` |
| 3162 | `appendAskCard` |
| 3178 | `askCardResolve` |
| 3194 | `askQuestionsFromCard` |
| 3208 | `collectAskAnswers` |
| 3217 | `askSend` |
| 3250 | `appendText` |
| 3255 | `appendThinking` |
| 3267 | `currentAssistantText` |
| 3270 | `currentThinkingText` |
| 3280 | `renderStreamSegments` |
| 3326 | `setStatus` |
| 3343 | `setConnState` |
| 3377 | `esOn` |
| 3384 | `connectEvents` |
| 3400 | `applyServerTruth` |
| 3426 | `resyncFromServer` |
| 3462 | `showChatLoading` |
| 3475 | `refreshTailActions` |
| 3503 | `reloadMessages` |
| 3786 | `autosize` |
| 3789 | `renderChips` |
| 3818 | `estensioneDaMime` |
| 3829 | `nomeDaClipboard` |
| 3836 | `allegaFiles` |
| 3898 | `trascinaFile` |
| 3899 | `spegniVelo` |
| 3928 | `send` |
| 4025 | `loadCommandCatalog` |
| 4044 | `cmdScore` |
| 4057 | `isSubsequenceOf` |
| 4064 | `cmdSplitTokens` |
| 4076 | `cmdQuoteValue` |
| 4079 | `cmdBuildLine` |
| 4086 | `cmdAnalyze` |
| 4127 | `cmdClose` |
| 4129 | `cmdRender` |
| 4197 | `cmdAccept` |
| 4239 | `cmdRefresh` |
| 4244 | `cmdSetSelected` |
| 4251 | `cmdKeydown` |
| 4261 | `cmdNotice` |
| 4267 | `cmdNoticeEl` |
| 4282 | `cmdOnInput` |
| 4294 | `cmdExecute` |
| 4329 | `refreshStateSoon` |
| 4348 | `runClientCommand` |
| 4412 | `openDrawer` |
| 4413 | `closeDrawer` |
| 4419 | `loadSessions` |
| 4422 | `fmtWhen` |
| 4428 | `renderSessions` |
| 4460 | `openSessionById` |
| 4479 | `newChat` |
| 4494 | `renameSession` |
| 4500 | `deleteSession` |
| 4516 | `applyStatsHidden` |
| 4564 | `prevPalette` |
| 4572 | `prevNum` |
| 4583 | `prevPct` |
| 4590 | `prevQuando` |
| 4603 | `prevIntraday` |
| 4612 | `prevUnitaSerie` |
| 4628 | `prevFrequenzaSerie` |
| 4648 | `prevGranList` |
| 4653 | `prevGranScelta` |
| 4662 | `prevPopolaGranularita` |
| 4691 | `prevPuntiSerie` |
| 4701 | `prevPassoNativoMs` |
| 4718 | `prevAggiornaControlli` |
| 4741 | `prevOrizzonteAdatto` |
| 4761 | `prevSalvaScelta` |
| 4771 | `prevLeggiScelta` |
| 4781 | `prevAvvisaDaRicalcolare` |
| 4791 | `caricaPrevisioni` |
| 4863 | `prevFinestraPunti` |
| 4874 | `prevOffsetMax` |
| 4879 | `prevOpzioniFinestra` |
| 4895 | `prevCtrlScelta` |
| 4903 | `prevRidisegna` |
| 4913 | `prevApplicaFinestra` |
| 4919 | `prevRidisegnaScenario` |
| 4930 | `prevAggiornaScenario` |
| 4986 | `prevNTotale` |
| 4990 | `prevNTotaleSc` |
| 4995 | `prevDominioDefault` |
| 5008 | `prevImpostaDominio` |
| 5043 | `navSpan` |
| 5055 | `navApplica` |
| 5067 | `navDisegna` |
| 5076 | `navZoomAt` |
| 5086 | `navPan` |
| 5093 | `navCentra` |
| 5100 | `navReset` |
| 5101 | `navTutto` |
| 5102 | `navZoomPasso` |
| 5108 | `navInfo` |
| 5126 | `prevMiniSvg` |
| 5155 | `prevAggiornaStriscia` |
| 5166 | `prevCursoreMarkup` |
| 5178 | `prevGrafico` |
| 5374 | `prevPrng` |
| 5385 | `prevScenario` |
| 5443 | `prevScenarioSvg` |
| 5570 | `prevScenarioNota` |
| 5588 | `prevTrendHtml` |
| 5608 | `prevAggiornaZoomInfo` |
| 5614 | `prevGestiNota` |
| 5633 | `prevInstallaNavigazione` |
| 5835 | `prevDecompSvg` |
| 5869 | `prevInsightHtml` |
| 5922 | `prevCaricaInsight` |
| 5939 | `prevStatsLocali` |
| 5970 | `prevOrizzonti` |
| 5983 | `prevOrizzontiHtml` |
| 6029 | `prevVerdettoHtml` |
| 6090 | `prevNumeri` |
| 6110 | `prevTabella` |
| 6125 | `prevBloccata` |
| 6139 | `prevEsegui` |
| 6230 | `prevVerifica` |
| 6321 | `prevScaricaCsv` |
| 6344 | `prevScaricaPng` |
| 6354 | `imagenPng` |
| 6376 | `prevScaricaJson` |
| 6416 | `prevSvgPerReport` |
| 6427 | `prevReportHtml` |
| 6531 | `prevEsportaPdf` |
| 6570 | `prevScaricaSvg` |
| 6583 | `prevCaricaFile` |
| 6608 | `showTab` |
| 6706 | `memQuando` |
| 6712 | `caricaMemoria` |
| 6725 | `renderMemoriaStato` |
| 6752 | `disegnaAtlante` |
| 6793 | `aggiornaControlliMemoria` |
| 6814 | `riagganciaNodoMemoria` |
| 6835 | `disegnaGraficiMemoria` |
| 6877 | `renderMemoriaBuchi` |
| 6954 | `costruisciFiltriMemoria` |
| 7008 | `apriNodoMemoria` |
| 7134 | `bottoneVistaPro` |
| 7143 | `impostaVistaMemoria` |
| 7162 | `avviaProiezione` |
| 7201 | `costruisciAmbitiPro` |
| 7221 | `aggiornaControlliPro` |
| 7237 | `memorizzaNellaStoria` |
| 7246 | `aggiornaStoriaPro` |
| 7252 | `vaiNellaStoria` |
| 7264 | `disegnaVettorePro` |
| 7309 | `selezionaFrammentoPro` |
| 7386 | `leggiParametriDec` |
| 7395 | `mostraValoriDec` |
| 7407 | `programmaGenerazioneDec` |
| 7414 | `generaDallaMemoria` |
| 7487 | `deselezionaFrammentoPro` |
| 7543 | `openInEditor` |
| 7554 | `fmtSize` |
| 7563 | `jr` |
| 7565 | `renderCrumbs` |
| 7596 | `frow` |
| 7610 | `stellaProgetto` |
| 7633 | `progettoAzione` |
| 7652 | `loadDir` |
| 7675 | `refreshDir` |
| 7677 | `openFile` |
| 7706 | `jumpToLine` |
| 7719 | `closeEditor` |
| 7769 | `imgMime` |
| 7770 | `isImage` |
| 7772 | `isPdf` |
| 7774 | `isTestoLeggibile` |
| 7785 | `openPdfViewer` |
| 7816 | `pMostra` |
| 7844 | `pVai` |
| 7852 | `pZoom` |
| 7859 | `pAdatta` |
| 7864 | `closePdfViewer` |
| 7922 | `vStageBox` |
| 7928 | `vFitScale` |
| 7936 | `vApplica` |
| 7959 | `vClampPan` |
| 7975 | `vZoomA` |
| 7989 | `vAdatta` |
| 7994 | `vRuota` |
| 8001 | `vCicloZoom` |
| 8008 | `vSetInfo` |
| 8023 | `vCaricaGalleria` |
| 8037 | `openViewer` |
| 8047 | `vMostra` |
| 8091 | `vVai` |
| 8097 | `closeViewer` |
| 8116 | `setVFull` |
| 8127 | `vDistanza` |
| 8131 | `vCentro` |
| 8165 | `vRilascia` |
| 8262 | `ttsAudio` |
| 8264 | `ttsTempo` |
| 8272 | `ttsNomeDownload` |
| 8284 | `ttsCarica` |
| 8299 | `ttsPulsantino` |
| 8314 | `ttsPopolaMenuFeatures` |
| 8342 | `ttsOpzioniVoci` |
| 8349 | `ttsMenuVelocita` |
| 8357 | `ttsGenera` |
| 8398 | `ttsFerma` |
| 8414 | `ttsPlayerInline` |
| 8471 | `ttsRicarica` |
| 8499 | `ttsMontalo` |
| 8522 | `ttsDisegnaParagrafi` |
| 8550 | `ttsAlterna` |
| 8570 | `ttsEvidenzia` |
| 8611 | `ttsSalvaPrefs` |
| 8624 | `ttsApriLettore` |
| 8674 | `ttsChiudiLettore` |
| 8711 | `ttsSalta` |
| 8760 | `ttsFerma0` |
| 8774 | `ttsCambiaVelocita` |
| 8807 | `renderCompactBtn` |
| 8815 | `doCompact` |
| 8858 | `liveAggiornaPallino` |
| 8869 | `applyLive` |
| 8922 | `openLive` |
| 8943 | `loadLastFrame` |
| 8957 | `liveRenderFrame` |
| 8974 | `startWatch` |
| 8995 | `stopWatch` |
| 9010 | `setControl` |
| 9026 | `liveScroll` |
| 9044 | `liveNavigate` |
| 9079 | `liveInvia` |
| 9111 | `sendInput` |
| 9116 | `avvisaInputKo` |
| 9126 | `livePuntoIn` |
| 9142 | `liveClickCount` |
| 9152 | `liveClickIn` |
| 9169 | `liveHover` |
| 9187 | `liveChatRender` |
| 9196 | `liveChatPush` |
| 9207 | `liveLogNuovo` |
| 9214 | `liveSetStreaming` |
| 9224 | `liveContextNow` |
| 9235 | `liveChatSend` |
| 9270 | `liveStop` |
| 9292 | `fmtAgo` |
| 9301 | `loadProgetto` |
| 9319 | `renderProgetto` |
| 9422 | `loadAgenda` |
| 9468 | `renderFeatCount` |
| 9477 | `resetFeatPanelStyle` |
| 9489 | `setPannello` |
| 9499 | `applicaPannello` |
| 9526 | `setFeatPanel` |
| 9553 | `imgUrl` |
| 9554 | `imgPeso` |
| 9556 | `imgCosto` |
| 9560 | `popolaModelliImg` |
| 9592 | `aggiornaDimensioniImg` |
| 9613 | `aggiornaNotaImg` |
| 9627 | `renderGalleriaImg` |
| 9659 | `renderImmagini` |
| 9674 | `caricaImmagini` |
| 9686 | `generaImmagineUI` |
| 9741 | `caricaChiavi` |
| 9784 | `salvaChiaveUI` |
| 9829 | `rimuoviChiaveUI` |
| 9951 | `prevEliminaSerie` |
| 9988 | `prevMetaNome` |
| 10035 | `prevTrovaSerie` |
| 10069 | `prevAttendiSerie` |
| 10129 | `prevCentroVisibile` |
| 10249 | `liveMoveGesto` |
| 10341 | `liveChiudiGesto` |
| 10378 | `liveHistory` |
| 10405 | `liveLogStato` |
| 10415 | `liveLogModo` |
| 10435 | `applicaZoom` |
| 10463 | `liveSetViewport` |
| 10487 | `liveAllineaViewport` |
| 10516 | `setSchermoIntero` |
| 10556 | `liveRipristinaViewport` |
| 10591 | `liveLogSuMisura` |
| 10664 | `pressKeys` |
| 10693 | `liveSendText` |
| 10731 | `liveTypeFlush` |
| 10763 | `liveReadClipboard` |
| 10775 | `liveIncollaDaAppunti` |
| 10849 | `stopStream` |
| 10869 | `startEditMessage` |
| 10877 | `cancelEdit` |
| 10885 | `regenerateLast` |
| 10904 | `notifyPref` |
| 10905 | `renderNotifyToggle` |
| 10916 | `ensureNotifyPermission` |
| 10922 | `notifyDone` |
| 10952 | `maybeAskNotify` |
| 10972 | `renderChatSearch` |
| 11004 | `escHtml` |
| 11040 | `cercaNeiFile` |
| 11068 | `renderNomeSearch` |
| 11104 | `renderFileSearch` |
| 11150 | `goalLines` |
| 11157 | `escAttr` |
| 11161 | `loadGoals` |
| 11170 | `scrollGoalsTop` |
| 11172 | `goalProgress` |
| 11179 | `renderGoals` |
| 11197 | `goalForm` |
| 11224 | `saveGoalFromForm` |
| 11247 | `goalCard` |
| 11369 | `toggleGoalItem` |
| 11381 | `executeGoal` |
| 11389 | `deleteGoal` |
| 11414 | `setSkillsDaPayload` |
| 11420 | `loadSkills` |
| 11429 | `renderSkills` |
| 11494 | `skillForm` |
| 11513 | `saveSkillFromForm` |
| 11536 | `skillGroup` |
| 11575 | `skillCard` |
| 11659 | `deleteSkill` |
| 11719 | `tzLabel` |
| 11734 | `fmtWhenIT` |
| 11746 | `cronFromTime` |
| 11756 | `timeFromCron` |
| 11768 | `fmtRel` |
| 11780 | `toast` |
| 11791 | `notifySchedule` |
| 11806 | `loadCrons` |
| 11817 | `renderCrons` |
| 11844 | `cronCard` |
| 11934 | `scrollCronsTop` |
| 11936 | `showCronLog` |
| 11952 | `cronForm` |
| 12079 | `validateCronPreview` |
| 12096 | `saveCronFromForm` |
| 12120 | `toggleCron` |
| 12129 | `runCronNow` |
| 12141 | `deleteCron` |
| 12168 | `loadJSON` |
| 12171 | `pushHist` |
| 12180 | `histArrows` |
| 12195 | `renderHist` |
| 12211 | `renderSnips` |

## media/*.mjs — i moduli già fuori dal monolite (52)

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
| `media/verifica-catena-turno.mjs` | 62 |
| `media/oauth-login-codex.mjs` | 58 |
| `media/create-goal-opt.mjs` | 55 |
| `media/update-goal.mjs` | 54 |
| `media/ui-proxy-test.mjs` | 42 |
| `media/check-skills-loader.mjs` | 38 |
| `media/tool-strict.mjs` | 34 |
| `media/check-html-js.mjs` | 28 |
| `media/xff-echo.mjs` | 26 |

### Test (58 file)

`ask-browser` · `ask-cli` · `ask-live` · `ask-toggle` · `ask` · `browser-tool-output` · `chat-resync-browser` · `chat-switch-race` · `chat-switch-timing` · `chat-switch` · `contesto` · `context-editing` · `controllo-turno` · `decision-m-ui` · `decision-m` · `functions` · `funzionalita-browser` · `hardening` · `image-api` · `image-ui` · `image-util` · `live-input` · `locali` · `mappa` · `mcp-client` · `md-render` · `memoria-audit` · `memoria-decoder` · `memoria-proiezione` · `memoria` · `palette` · `pdf-ui` · `pdf` · `progetto` · `provider-google` · `skill-collisioni` · `skill-groups-ui` · `skill-routing` · `social-publish` · `static` · `stream-reconnect-live` · `stream-replay` · `stream-resilience` · `stream-tools-browser` · `svg-preview` · `svg-sanitize` · `svg-sanitizer-retry` · `svg-stream` · `timestral` · `tool-result-limite` · `tool-strict` · `tts-download` · `turno-guardia` · `ui` · `video-ui` · `video` · `views` · `websearch-bug`
