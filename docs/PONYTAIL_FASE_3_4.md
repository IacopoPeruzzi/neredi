# Ponytail — audit e debito a fine Fase 3–4 (14/10/2026)

Perimetro: egress (Fase 3) e integrità documentale (Fase 4, fino a T4.9). Nulla applicato: sono proposte.
Le voci già elencate in `PONYTAIL_FASE_1_2.md` e ancora aperte (`isSaving`, `renameSession`, `gemini-bridge.mjs`, registri `late*Ref`, `useSessionConflict`) restano valide e non si ripetono.

## `/ponytail-audit` (dal taglio più grande)

- `shrink:` `App.tsx` è a 1801 righe (+178 dalla Fase 2). Il blocco «conflitto fra schede» e i registri per sessione vanno estratti prima di toccare ancora `startSensing` nella Fase 5. [src/App.tsx]
- `yagni:` `egressMeter.ts` (101 righe + test) è uno strumento di misura usato una volta e tenuto come dev-only. Tenerlo finché la Fase 5 non ha misurato il proprio impatto; poi `delete:` insieme alla guida in `docs/egress-baseline.md`. [src/lib/utils/egressMeter.ts, src/integrations/supabase/external.ts]
- `shrink:` `useDocuments.ts` (635 righe) ha cinque funzioni «idempotenti» con lo stesso schema cerca-per-nome → inserisci/aggiorna → riprova (`saveDocumentRecord`, `saveDocumentText`, `setDocumentHash`, ecc.). Un solo helper `upsertByName` ridurrebbe ~60 righe. Rimandare a dopo la Fase 5, che le tocca. [src/hooks/useDocuments.ts]
- `native:` `byteCache.ts` (43 righe) è una LRU a mano sopra `Map`: `Map` mantiene già l'ordine di inserimento, quindi è già il minimo. Nulla da tagliare. [src/lib/utils/byteCache.ts]
- `delete:` `docs/egress-baseline.md` contiene la guida passo-passo della misura già eseguita; dopo l'archiviazione dei numeri si può ridurre a una pagina. [docs/egress-baseline.md]

net: ~-60/-100 righe di codice a regime, -0 dipendenze. Nessuna cancellazione urgente: il grosso (≈1.670 righe di PDF/function non usati) è stato tolto in Fase 3.

## `/ponytail-debt` — scorciatoie con limite noto (aggiunte in Fase 3–4)

| Dove | Limite | Via d'uscita |
|---|---|---|
| `src/hooks/usePatientsAndSessions.ts` (lista, tetto 100) | oltre 100 sessioni conteggi e «ultima consultazione» della home sono parziali | riepilogo per paziente lato DB |
| `src/lib/utils/egressMeter.ts` | legge una copia di ogni risposta; solo in sviluppo | eliminarlo a fine misure |
| `src/lib/utils/byteCache.ts` / cache Drive | solo in memoria: si perde alla ricarica; un file modificato altrove si vede dopo la generazione | invalidazione per file già presente; cache persistente solo su decisione |
| `src/lib/chat/sessionZip.ts` | la decompressione non si interrompe a metà di una singola voce | tetti per voce già applicati; streaming se serviranno ZIP enormi |
| `src/App.tsx` (`pendingTextsRef`) | il testo integrale in attesa di salvataggio si perde se si ricarica la pagina | salvataggio immediato (T4.x successivo) o riprova all'apertura |
| `supabase/functions/delete-patient-data` | file Drive storici fuori da `DiDi_Next/{utente}/{paziente}` bloccano l'eliminazione; finestra di concorrenza con un upload simultaneo; nessuno stato «in cancellazione» | migrazione con stato nel DB; sanatoria manuale dei file storici |
| `supabase/functions/delete-patient-data/index.ts` | flusso Drive senza test automatici | prova manuale con paziente finto (guida di attivazione) |
| `src/lib/chat/citations.ts` | citazione con omonimi in sessioni diverse non interroga l'archivio | UI di scelta del documento |
| `supabase/functions/drive-delete` (S11) | nessun controllo di appartenenza: **non toccato**, backend condiviso con DiDi 2 | autorizzazione della responsabile |
