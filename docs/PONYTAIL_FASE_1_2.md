# Ponytail — audit e debito a fine Fase 1–2 (14/10/2026)

Perimetro: codice di sessioni, salvataggio e coda (Fasi 1–2) + candidati noti di cancellazione. Non applicato nulla: sono proposte.

## `/ponytail-audit` (dal taglio più grande)

- `delete:` file PDF non usati dal flusso attivo (`largePdfAnalysis` 738 righe, `pdfExtraction` 404, `pdfExtract` 106, `pdfChunk` 134) e la Edge Function `process-pdf-chunk` (292): oggi solo ri-esportati dal barrel `src/lib/pdf/index.ts`, nessun chiamante. Sostituto: niente (è T8.x del piano; la function si rimuove solo con autorizzazione, backend condiviso con DiDi 2). [src/lib/pdf/, supabase/functions/process-pdf-chunk]
- `delete:` `gemini-bridge.mjs` (302 righe), obsoleto per decisione della responsabile (T8.5). Sostituto: nessuno. [gemini-bridge.mjs]
- `delete:` `isSaving` di `usePatientsAndSessions`: nessun consumatore, era la causa di F09 (ricreava l'oggetto a ogni salvataggio). Sostituto: nulla; evita anche due render per salvataggio. [src/hooks/usePatientsAndSessions.ts:51]
- `delete:` `renameSession` (non usata dall'App, solo dai test) con la logica di versione aggiunta in T2.7. Sostituto: nulla finché non c'è una UI di rinomina (se arriva, farla passare da `saveQueued`). [src/hooks/usePatientsAndSessions.ts:385]
- `shrink:` blocco «conflitto fra schede» di `App.tsx` (~110 righe: stati, tre azioni, effetti) → estrarlo in un hook `useSessionConflict`; `App.tsx` è a 1623 righe. Stesso comportamento, test invariati. [src/App.tsx]
- `yagni:` `getSessionMeta` + ramo «paziente non in lista» di «Salva come copia»: serve solo se il paziente è archiviato altrove mentre la sessione è aperta. Sostituto: usare solo i dati già in memoria e fermarsi con avviso (2 funzioni e ~12 righe in meno). Da decidere: è sicurezza dei dati (nessuna perdita), quindi conservare finché non c'è un'alternativa equivalente. [src/hooks/usePatientsAndSessions.ts, src/App.tsx]
- `shrink:` `lateDeliveredRef`, `lateResultsRef`, `lateRepliesRef` + `sensingRef`: quattro registri per sessione con regole simili. Candidati a un unico oggetto `pendingBySession` quando la Fase 5/6 toccherà di nuovo `startSensing`. [src/App.tsx]
- `native:` `clearMessages` + `seedSeenDocs` + `replaceMessages` in `useChat` hanno tre modi di azzerare i «documenti visti»; con una sola API `replaceConversation(messages, docIds)` i chiamanti (4) non dimenticherebbero il seed. [src/hooks/useChat.ts]

net: -~1.940 righe (di cui ~1.670 PDF/function non usate e 302 bridge), -0 dipendenze.

## `/ponytail-debt` — scorciatoie intenzionali con limite noto

| Dove | Limite | Via d'uscita |
|---|---|---|
| `src/lib/utils/writeQueue.ts` | una richiesta bloccata per sempre ferma le scritture successive della sessione; un abort non garantisce l'ordine sul server | colonna di revisione lato DB (PROMEMORIA nel piano, da riprendere a fine lavoro) |
| `src/App.tsx` (ripiego) | analisi/risposte di riserva solo in memoria: si perdono se si chiude forzatamente l'app (confermato all'uscita normale) | recupero esplicito, mai dati clinici in `localStorage` |
| `src/App.tsx` (`beforeunload`) | `fetch` in chiusura pagina può essere interrotta; perdita non misurata | misura (T2.10), poi colonne sporche con `keepalive` o conferma d'uscita |
| `src/hooks/usePatientsAndSessions.ts` (lista) | tetto 100 sessioni: conteggi e «ultima consultazione» della home parziali oltre | riepilogo per paziente lato DB (fase egress) |
| `src/lib/utils/sessionSync.ts` | confronto per riferimento: presuppone array di stato immutabili | già vero oggi; test sulle mutazioni in-place se si cambiano gli hook |
