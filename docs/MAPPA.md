<!-- GENERATO da scripts/mappa-dashboard.mjs — non si modifica a mano: si rigenera con
     `node scripts/mappa-dashboard.mjs`. Le righe valgono al momento della generazione;
     nomi, sezioni, rotte e conteggi sono controllati dal gate (media/test-mappa.mjs), che
     fallisce se questa mappa cita qualcosa che nel sorgente non c'è più. -->

# Mappa della dashboard

Generata il 2026-12-25 da `scripts/mappa-dashboard.mjs`.

- `dashboard.mjs` — **7706 righe**, 33 sezioni, 176 funzioni di primo livello, 117 costanti, 50 globali mutabili, 102 rotte API
- `dashboard.html` — **14508 righe**: 2259 di `style`, 11554 di `script`, 695 di markup; 440 funzioni nello script
- `media/*.mjs` — **52 moduli** di codice fuori dal monolite (57 file di test a parte)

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
| 5202 | 2505 | HTTP server |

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
| 5130 | 2577 | `buildPromptPayload` | prompt con allegati |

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
| 5554 | `/api/memoria` |
| 5566 | `/api/memoria/proiezione` |
| 5572 | `/api/memoria/proiezione/calcola` |
| 5580 | `/api/memoria/frammento` |
| 5603 | `/api/memoria/genera` |
| 5632 | `/api/memoria/parole` |
| 5643 | `/api/memoria/simili` |
| 5652 | `/api/memoria/cerca` |
| 5660 | `/api/memoria/grafo` |
| 5669 | `/api/memoria/nodo` |
| 5679 | `/api/memoria/ricostruisci` |
| 5762 | `/api/decision_m` |
| 5766 | `/api/decision_m` |
| 5812 | `/api/decision_m/decide` |
| 5835 | `/api/timestral` |
| 5861 | `/api/timestral` |
| 5890 | `/api/timestral/insight` |
| 5914 | `/api/timestral/backtest` |
| 5947 | `/api/timestral/dati/elimina` |
| 5961 | `/api/timestral/dati` |
| 5983 | `/api/timestral/forecast` |
| 6026 | `/api/providers` |
| 6073 | `/api/providers` |
| 6084 | `/api/providers/key` |
| 6114 | `/api/immagini` |
| 6131 | `/api/immagini` |
| 6151 | `/api/immagini/genera` |
| 6211 | `/api/ask` |
| 6216 | `/api/ask` |
| 6231 | `/api/ask/respond` |
| 6248 | `/api/prompt` |
| 6303 | `/api/abort` |
| 6324 | `/api/messages/edit` |
| 6324 | `/api/messages/regenerate` |
| 6325 | `/api/messages/edit` |
| 6355 | `/api/chat/upload` |
| 6384 | `/api/sessions` |
| 6389 | `/api/sessions/search` |
| 6395 | `/api/search/files` |
| 6416 | `/api/sessions/export` |
| 6454 | `/api/sessions/new` |
| 6462 | `/api/sessions/open` |
| 6474 | `/api/sessions/rename` |
| 6497 | `/api/sessions/delete` |
| 6516 | `/api/goals` |
| 6521 | `/api/goals` |
| 6538 | `/api/goals/delete` |
| 6550 | `/api/goals/execute` |
| 6573 | `/api/progetto` |
| 6577 | `/api/progetto` |
| 6632 | `/api/schedules` |
| 6637 | `/api/schedules/validate` |
| 6649 | `/api/schedules` |
| 6666 | `/api/schedules/toggle` |
| 6685 | `/api/schedules/delete` |
| 6698 | `/api/schedules/run` |
| 6711 | `/api/schedules/log` |
| 6721 | `/api/thinking` |
| 6735 | `/api/subagents` |
| 6757 | `/api/browser` |
| 6782 | `/api/browser/live` |
| 6788 | `/api/browser/live/frame` |
| 6795 | `/api/browser/open` |
| 6807 | `/api/browser/press` |
| 6824 | `/api/browser/inserttext` |
| 6839 | `/api/browser/reload` |
| 6850 | `/api/browser/history` |
| 6862 | `/api/browser/viewport` |
| 6873 | `/api/browser/watch` |
| 6888 | `/api/browser/input` |
| 6906 | `/api/browser/control` |
| 6924 | `/api/compact` |
| 6959 | `/api/model` |
| 6982 | `/api/files` |
| 6986 | `/api/file` |
| 6990 | `/api/file` |
| 7008 | `/api/file/mkdir` |
| 7017 | `/api/file/rename` |
| 7048 | `/api/file/delete` |
| 7062 | `/api/resolve-files` |
| 7078 | `/api/download` |
| 7109 | `/api/image` |
| 7190 | `/api/video` |
| 7315 | `/api/pdf` |
| 7490 | `/api/tts` |
| 7501 | `/api/tts/job` |
| 7518 | `/api/tts` |
| 7546 | `/api/tts/prefs` |
| 7553 | `/api/tts/export` |
| 7563 | `/api/tts/poda` |
| 7566 | `/api/tts/audio` |
| 7607 | `/api/upload` |

## dashboard.html — i blocchi

| blocco | da riga | a riga | righe |
|---|---:|---:|---:|
| `style` | 18 | 2276 | 2259 |
| `script` | 2952 | 14505 | 11554 |
| markup | — | — | 695 |

### dashboard.html — funzioni del blocco `<script>` (440)

| riga | nome |
|---:|---|
| 2953 | `$` |
| 3015 | `resetCur` |
| 3033 | `fmt` |
| 3046 | `fmtPath` |
| 3052 | `fmtCost` |
| 3057 | `fmtDur` |
| 3058 | `nearBottom` |
| 3059 | `autoscroll` |
| 3070 | `scheduleAutoscroll` |
| 3078 | `renderStats` |
| 3166 | `setPill` |
| 3172 | `renderSubagent` |
| 3189 | `renderAskToggle` |
| 3210 | `renderDecisionM` |
| 3252 | `renderTimestral` |
| 3296 | `toggleTimestral` |
| 3307 | `cambiaTagliaTimestral` |
| 3322 | `renderGoogle` |
| 3359 | `toggleGoogleDecisione` |
| 3363 | `toggleImmagini` |
| 3368 | `toggleAsk` |
| 3380 | `toggleDecisionM` |
| 3400 | `postJSON` |
| 3407 | `toggleSubagents` |
| 3413 | `setSubagentMax` |
| 3460 | `tipoBlocco` |
| 3469 | `makeBlockCard` |
| 3484 | `bubbleText` |
| 3492 | `newTextSpan` |
| 3500 | `makeTextTail` |
| 3511 | `findOpenFence` |
| 3527 | `findCloseFence` |
| 3547 | `svgScanFloor` |
| 3558 | `flushSvgBlocks` |
| 3621 | `appendBubbleText` |
| 3642 | `mdEsc` |
| 3645 | `sembraMarkdown` |
| 3659 | `mdInline` |
| 3671 | `mdCelle` |
| 3686 | `mdAllinea` |
| 3701 | `mdRender` |
| 3800 | `mdApplica` |
| 3808 | `renderRichText` |
| 3826 | `finalizeSvgStreaming` |
| 3847 | `registerBlobUrl` |
| 3851 | `revokeBlobUrl` |
| 3860 | `revokeDetachedBlobs` |
| 3864 | `revokeBlobsIn` |
| 3868 | `revokeAllBlobs` |
| 3880 | `loadSvgSanitizer` |
| 3897 | `domCheckSvg` |
| 3929 | `makeImgCard` |
| 4066 | `makeVideoCard` |
| 4218 | `makePdfCard` |
| 4336 | `slugFromTitle` |
| 4351 | `makeSvgCard` |
| 4420 | `hydrateSvgCard` |
| 4496 | `setSvgButtons` |
| 4505 | `showSvgCardError` |
| 4531 | `copyText` |
| 4553 | `downloadSvg` |
| 4578 | `openSvgZoom` |
| 4589 | `closeSvgZoom` |
| 4599 | `initSvgZoom` |
| 4617 | `renderMessages` |
| 4725 | `msgActions` |
| 4767 | `appendAbortedPartial` |
| 4799 | `basenameOf` |
| 4800 | `downloadUrl` |
| 4814 | `extractPaths` |
| 4840 | `resolvePaths` |
| 4884 | `fillFileCards` |
| 4892 | `fileCard` |
| 4956 | `fileCardsBox` |
| 4964 | `appendUserMessage` |
| 4989 | `lastBlockKind` |
| 5004 | `newAssistantBubble` |
| 5017 | `ensureTextBlock` |
| 5031 | `thinkingBlock` |
| 5061 | `ensureThinkingBlock` |
| 5076 | `notaBlock` |
| 5101 | `toolCard` |
| 5123 | `appendToolCard` |
| 5135 | `endToolCard` |
| 5155 | `attachStreamFile` |
| 5184 | `cssEsc` |
| 5185 | `askCardById` |
| 5186 | `askCardsById` |
| 5196 | `askDedupe` |
| 5202 | `applyAskState` |
| 5215 | `updateWaitingText` |
| 5222 | `askResolution` |
| 5230 | `makeAskCard` |
| 5343 | `askSummaryRow` |
| 5363 | `askSetResolved` |
| 5385 | `askSetUnknown` |
| 5401 | `startAskTimer` |
| 5418 | `appendAskCard` |
| 5434 | `askCardResolve` |
| 5450 | `askQuestionsFromCard` |
| 5464 | `collectAskAnswers` |
| 5473 | `askSend` |
| 5506 | `appendText` |
| 5511 | `appendThinking` |
| 5523 | `currentAssistantText` |
| 5526 | `currentThinkingText` |
| 5536 | `renderStreamSegments` |
| 5582 | `setStatus` |
| 5599 | `setConnState` |
| 5633 | `esOn` |
| 5640 | `connectEvents` |
| 5656 | `applyServerTruth` |
| 5682 | `resyncFromServer` |
| 5718 | `showChatLoading` |
| 5731 | `refreshTailActions` |
| 5759 | `reloadMessages` |
| 6042 | `autosize` |
| 6045 | `renderChips` |
| 6074 | `estensioneDaMime` |
| 6085 | `nomeDaClipboard` |
| 6092 | `allegaFiles` |
| 6154 | `trascinaFile` |
| 6155 | `spegniVelo` |
| 6184 | `send` |
| 6281 | `loadCommandCatalog` |
| 6300 | `cmdScore` |
| 6313 | `isSubsequenceOf` |
| 6320 | `cmdSplitTokens` |
| 6332 | `cmdQuoteValue` |
| 6335 | `cmdBuildLine` |
| 6342 | `cmdAnalyze` |
| 6383 | `cmdClose` |
| 6385 | `cmdRender` |
| 6453 | `cmdAccept` |
| 6495 | `cmdRefresh` |
| 6500 | `cmdSetSelected` |
| 6507 | `cmdKeydown` |
| 6517 | `cmdNotice` |
| 6523 | `cmdNoticeEl` |
| 6538 | `cmdOnInput` |
| 6550 | `cmdExecute` |
| 6585 | `refreshStateSoon` |
| 6604 | `runClientCommand` |
| 6668 | `openDrawer` |
| 6669 | `closeDrawer` |
| 6675 | `loadSessions` |
| 6678 | `fmtWhen` |
| 6684 | `renderSessions` |
| 6716 | `openSessionById` |
| 6735 | `newChat` |
| 6750 | `renameSession` |
| 6756 | `deleteSession` |
| 6772 | `applyStatsHidden` |
| 6820 | `prevPalette` |
| 6828 | `prevNum` |
| 6839 | `prevPct` |
| 6846 | `prevQuando` |
| 6859 | `prevIntraday` |
| 6868 | `prevUnitaSerie` |
| 6884 | `prevFrequenzaSerie` |
| 6904 | `prevGranList` |
| 6909 | `prevGranScelta` |
| 6918 | `prevPopolaGranularita` |
| 6947 | `prevPuntiSerie` |
| 6957 | `prevPassoNativoMs` |
| 6974 | `prevAggiornaControlli` |
| 6997 | `prevOrizzonteAdatto` |
| 7017 | `prevSalvaScelta` |
| 7027 | `prevLeggiScelta` |
| 7037 | `prevAvvisaDaRicalcolare` |
| 7047 | `caricaPrevisioni` |
| 7119 | `prevFinestraPunti` |
| 7130 | `prevOffsetMax` |
| 7135 | `prevOpzioniFinestra` |
| 7151 | `prevCtrlScelta` |
| 7159 | `prevRidisegna` |
| 7169 | `prevApplicaFinestra` |
| 7175 | `prevRidisegnaScenario` |
| 7186 | `prevAggiornaScenario` |
| 7242 | `prevNTotale` |
| 7246 | `prevNTotaleSc` |
| 7251 | `prevDominioDefault` |
| 7264 | `prevImpostaDominio` |
| 7299 | `navSpan` |
| 7311 | `navApplica` |
| 7323 | `navDisegna` |
| 7332 | `navZoomAt` |
| 7342 | `navPan` |
| 7349 | `navCentra` |
| 7356 | `navReset` |
| 7357 | `navTutto` |
| 7358 | `navZoomPasso` |
| 7364 | `navInfo` |
| 7382 | `prevMiniSvg` |
| 7411 | `prevAggiornaStriscia` |
| 7422 | `prevCursoreMarkup` |
| 7434 | `prevGrafico` |
| 7630 | `prevPrng` |
| 7641 | `prevScenario` |
| 7699 | `prevScenarioSvg` |
| 7826 | `prevScenarioNota` |
| 7844 | `prevTrendHtml` |
| 7864 | `prevAggiornaZoomInfo` |
| 7870 | `prevGestiNota` |
| 7889 | `prevInstallaNavigazione` |
| 8091 | `prevDecompSvg` |
| 8125 | `prevInsightHtml` |
| 8178 | `prevCaricaInsight` |
| 8195 | `prevStatsLocali` |
| 8226 | `prevOrizzonti` |
| 8239 | `prevOrizzontiHtml` |
| 8285 | `prevVerdettoHtml` |
| 8346 | `prevNumeri` |
| 8366 | `prevTabella` |
| 8381 | `prevBloccata` |
| 8395 | `prevEsegui` |
| 8486 | `prevVerifica` |
| 8577 | `prevScaricaCsv` |
| 8600 | `prevScaricaPng` |
| 8610 | `imagenPng` |
| 8632 | `prevScaricaJson` |
| 8672 | `prevSvgPerReport` |
| 8683 | `prevReportHtml` |
| 8787 | `prevEsportaPdf` |
| 8826 | `prevScaricaSvg` |
| 8839 | `prevCaricaFile` |
| 8864 | `showTab` |
| 8962 | `memQuando` |
| 8968 | `caricaMemoria` |
| 8981 | `renderMemoriaStato` |
| 9008 | `disegnaAtlante` |
| 9049 | `aggiornaControlliMemoria` |
| 9070 | `riagganciaNodoMemoria` |
| 9091 | `disegnaGraficiMemoria` |
| 9133 | `renderMemoriaBuchi` |
| 9210 | `costruisciFiltriMemoria` |
| 9264 | `apriNodoMemoria` |
| 9390 | `bottoneVistaPro` |
| 9399 | `impostaVistaMemoria` |
| 9418 | `avviaProiezione` |
| 9457 | `costruisciAmbitiPro` |
| 9477 | `aggiornaControlliPro` |
| 9493 | `memorizzaNellaStoria` |
| 9502 | `aggiornaStoriaPro` |
| 9508 | `vaiNellaStoria` |
| 9520 | `disegnaVettorePro` |
| 9565 | `selezionaFrammentoPro` |
| 9642 | `leggiParametriDec` |
| 9651 | `mostraValoriDec` |
| 9663 | `programmaGenerazioneDec` |
| 9670 | `generaDallaMemoria` |
| 9743 | `deselezionaFrammentoPro` |
| 9799 | `openInEditor` |
| 9810 | `fmtSize` |
| 9819 | `jr` |
| 9821 | `renderCrumbs` |
| 9852 | `frow` |
| 9866 | `stellaProgetto` |
| 9889 | `progettoAzione` |
| 9908 | `loadDir` |
| 9931 | `refreshDir` |
| 9933 | `openFile` |
| 9962 | `jumpToLine` |
| 9975 | `closeEditor` |
| 10025 | `imgMime` |
| 10026 | `isImage` |
| 10028 | `isPdf` |
| 10030 | `isTestoLeggibile` |
| 10041 | `openPdfViewer` |
| 10072 | `pMostra` |
| 10100 | `pVai` |
| 10108 | `pZoom` |
| 10115 | `pAdatta` |
| 10120 | `closePdfViewer` |
| 10178 | `vStageBox` |
| 10184 | `vFitScale` |
| 10192 | `vApplica` |
| 10215 | `vClampPan` |
| 10231 | `vZoomA` |
| 10245 | `vAdatta` |
| 10250 | `vRuota` |
| 10257 | `vCicloZoom` |
| 10264 | `vSetInfo` |
| 10279 | `vCaricaGalleria` |
| 10293 | `openViewer` |
| 10303 | `vMostra` |
| 10347 | `vVai` |
| 10353 | `closeViewer` |
| 10372 | `setVFull` |
| 10383 | `vDistanza` |
| 10387 | `vCentro` |
| 10421 | `vRilascia` |
| 10518 | `ttsAudio` |
| 10520 | `ttsTempo` |
| 10528 | `ttsNomeDownload` |
| 10540 | `ttsCarica` |
| 10555 | `ttsPulsantino` |
| 10570 | `ttsPopolaMenuFeatures` |
| 10598 | `ttsOpzioniVoci` |
| 10605 | `ttsMenuVelocita` |
| 10613 | `ttsGenera` |
| 10654 | `ttsFerma` |
| 10670 | `ttsPlayerInline` |
| 10727 | `ttsRicarica` |
| 10755 | `ttsMontalo` |
| 10778 | `ttsDisegnaParagrafi` |
| 10806 | `ttsAlterna` |
| 10826 | `ttsEvidenzia` |
| 10867 | `ttsSalvaPrefs` |
| 10880 | `ttsApriLettore` |
| 10930 | `ttsChiudiLettore` |
| 10967 | `ttsSalta` |
| 11016 | `ttsFerma0` |
| 11030 | `ttsCambiaVelocita` |
| 11063 | `renderCompactBtn` |
| 11071 | `doCompact` |
| 11114 | `liveAggiornaPallino` |
| 11125 | `applyLive` |
| 11178 | `openLive` |
| 11199 | `loadLastFrame` |
| 11213 | `liveRenderFrame` |
| 11230 | `startWatch` |
| 11251 | `stopWatch` |
| 11266 | `setControl` |
| 11282 | `liveScroll` |
| 11300 | `liveNavigate` |
| 11335 | `liveInvia` |
| 11367 | `sendInput` |
| 11372 | `avvisaInputKo` |
| 11382 | `livePuntoIn` |
| 11398 | `liveClickCount` |
| 11408 | `liveClickIn` |
| 11425 | `liveHover` |
| 11443 | `liveChatRender` |
| 11452 | `liveChatPush` |
| 11463 | `liveLogNuovo` |
| 11470 | `liveSetStreaming` |
| 11480 | `liveContextNow` |
| 11491 | `liveChatSend` |
| 11526 | `liveStop` |
| 11548 | `fmtAgo` |
| 11557 | `loadProgetto` |
| 11575 | `renderProgetto` |
| 11678 | `loadAgenda` |
| 11724 | `renderFeatCount` |
| 11733 | `resetFeatPanelStyle` |
| 11745 | `setPannello` |
| 11755 | `applicaPannello` |
| 11782 | `setFeatPanel` |
| 11809 | `imgUrl` |
| 11810 | `imgPeso` |
| 11812 | `imgCosto` |
| 11816 | `popolaModelliImg` |
| 11848 | `aggiornaDimensioniImg` |
| 11869 | `aggiornaNotaImg` |
| 11883 | `renderGalleriaImg` |
| 11915 | `renderImmagini` |
| 11930 | `caricaImmagini` |
| 11942 | `generaImmagineUI` |
| 11997 | `caricaChiavi` |
| 12040 | `salvaChiaveUI` |
| 12085 | `rimuoviChiaveUI` |
| 12207 | `prevEliminaSerie` |
| 12244 | `prevMetaNome` |
| 12291 | `prevTrovaSerie` |
| 12325 | `prevAttendiSerie` |
| 12385 | `prevCentroVisibile` |
| 12505 | `liveMoveGesto` |
| 12597 | `liveChiudiGesto` |
| 12634 | `liveHistory` |
| 12661 | `liveLogStato` |
| 12671 | `liveLogModo` |
| 12691 | `applicaZoom` |
| 12719 | `liveSetViewport` |
| 12743 | `liveAllineaViewport` |
| 12772 | `setSchermoIntero` |
| 12812 | `liveRipristinaViewport` |
| 12847 | `liveLogSuMisura` |
| 12920 | `pressKeys` |
| 12949 | `liveSendText` |
| 12987 | `liveTypeFlush` |
| 13019 | `liveReadClipboard` |
| 13031 | `liveIncollaDaAppunti` |
| 13105 | `stopStream` |
| 13125 | `startEditMessage` |
| 13133 | `cancelEdit` |
| 13141 | `regenerateLast` |
| 13160 | `notifyPref` |
| 13161 | `renderNotifyToggle` |
| 13172 | `ensureNotifyPermission` |
| 13178 | `notifyDone` |
| 13208 | `maybeAskNotify` |
| 13228 | `renderChatSearch` |
| 13260 | `escHtml` |
| 13296 | `cercaNeiFile` |
| 13324 | `renderNomeSearch` |
| 13360 | `renderFileSearch` |
| 13406 | `goalLines` |
| 13413 | `escAttr` |
| 13417 | `loadGoals` |
| 13426 | `scrollGoalsTop` |
| 13428 | `goalProgress` |
| 13435 | `renderGoals` |
| 13453 | `goalForm` |
| 13480 | `saveGoalFromForm` |
| 13503 | `goalCard` |
| 13625 | `toggleGoalItem` |
| 13637 | `executeGoal` |
| 13645 | `deleteGoal` |
| 13670 | `setSkillsDaPayload` |
| 13676 | `loadSkills` |
| 13685 | `renderSkills` |
| 13750 | `skillForm` |
| 13769 | `saveSkillFromForm` |
| 13792 | `skillGroup` |
| 13831 | `skillCard` |
| 13915 | `deleteSkill` |
| 13975 | `tzLabel` |
| 13990 | `fmtWhenIT` |
| 14002 | `cronFromTime` |
| 14012 | `timeFromCron` |
| 14024 | `fmtRel` |
| 14036 | `toast` |
| 14047 | `notifySchedule` |
| 14062 | `loadCrons` |
| 14073 | `renderCrons` |
| 14100 | `cronCard` |
| 14190 | `scrollCronsTop` |
| 14192 | `showCronLog` |
| 14208 | `cronForm` |
| 14335 | `validateCronPreview` |
| 14352 | `saveCronFromForm` |
| 14376 | `toggleCron` |
| 14385 | `runCronNow` |
| 14397 | `deleteCron` |
| 14424 | `loadJSON` |
| 14427 | `pushHist` |
| 14436 | `histArrows` |
| 14451 | `renderHist` |
| 14467 | `renderSnips` |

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

### Test (57 file)

`ask-browser` · `ask-cli` · `ask-live` · `ask-toggle` · `ask` · `browser-tool-output` · `chat-resync-browser` · `chat-switch-race` · `chat-switch-timing` · `chat-switch` · `contesto` · `context-editing` · `controllo-turno` · `decision-m-ui` · `decision-m` · `functions` · `funzionalita-browser` · `hardening` · `image-api` · `image-ui` · `image-util` · `live-input` · `locali` · `mcp-client` · `md-render` · `memoria-audit` · `memoria-decoder` · `memoria-proiezione` · `memoria` · `palette` · `pdf-ui` · `pdf` · `progetto` · `provider-google` · `skill-collisioni` · `skill-groups-ui` · `skill-routing` · `social-publish` · `static` · `stream-reconnect-live` · `stream-replay` · `stream-resilience` · `stream-tools-browser` · `svg-preview` · `svg-sanitize` · `svg-sanitizer-retry` · `svg-stream` · `timestral` · `tool-result-limite` · `tool-strict` · `tts-download` · `turno-guardia` · `ui` · `video-ui` · `video` · `views` · `websearch-bug`
