# Profilo avvocato — rimosso (14/10/2026)

Decisione della responsabile: DiDi è solo per medici. Il profilo avvocato non è più nel codice né nell'interfaccia.

**Dove sta la logica archiviata**: tag Git `archivio/profilo-avvocato` (commit di `dev` subito prima della rimozione). Per recuperarla: `git show archivio/profilo-avvocato:<percorso>`.
Se un domani servisse, la scelta concordata è un'app separata (altro repository, altra app Lovable), non reintrodurre il ruolo qui.

## Cosa conteneva (e dove stava, al tag)
- Prompt di sistema giuridico: `src/lib/ai/prompts.ts` (`buildAvvocatoPrompt`) e le istruzioni `TEMPORAL_REASONING_INSTRUCTION` / `CONSISTENCY_UPDATE_INSTRUCTION` in `src/config/prompts.ts` (usate solo da quel prompt).
- Estrazione documenti legali: ramo «LEGALE» di `buildExtractionPrompt` e classificazione `legale`/`misto` in `src/lib/pdf/index.ts`.
- Scelta del ruolo in registrazione, selezione post-login e tema arancio: `AuthGate.tsx`, `useAuth.ts`, `useUI.ts`, `index.html` (`[data-role="avvocato"]`).
- Terminologia «pratica»: `PatientsHome`, `NewPatientForm`, `PatientInfoModal`, `Sidebar`, `Header`, `UploadPhase`, `ChatPhase`.
- Wiki legale: cartella `wiki_legal/` (11 articoli), `scripts/seed-wiki.ts`, filtro per ruolo in `useWiki.ts`.
- Obsoleto collegato: `gemini-bridge.mjs` (anche per la parte legale).

## Comportamento attuale
- Registrazione: nessuna scelta di ruolo; tutti i nuovi profili sono `medico`.
- Un profilo già esistente con un ruolo diverso da `medico` non entra: l'app esegue il logout e mostra «Questo account non è abilitato all'accesso.» (due account di test, verificati dalla responsabile).
- Backend invariato: la colonna `profiles.role` e gli articoli di `wiki_articles` con ruolo diverso da `medico`/`both` restano nel database, semplicemente non vengono mostrati. Edge Function e DiDi 2 non sono toccati.
