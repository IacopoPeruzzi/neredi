# Ponytail — fine Fase 5 (PDF, OCR, indicizzazione): audit e registro del debito

Data: 15/10/2026. `/ponytail-audit` (elenca, non applica) e `/ponytail-debt` (registro dei `// ponytail:`). Nessuna riga di logica è stata cambiata:
sono stati aggiunti solo i commenti `ponytail:` ai compromessi della fase.

## Audit — cosa si può tagliare (dal taglio più grande)

| # | Tag | Cosa | Sostituzione | Dove |
|---|---|---|---|---|
| 1 | `delete:` | Il vecchio flusso «a chunk di pagine» è ancora in `pdfPreprocess.ts`: `chunkPageAssets`, `pageAssetToParts`, `expandPdfPartsInChunks`, i tipi `PageChunk`, `PdfChunkPlan`, `ModelHint`, e i parametri `PDF_DEFAULTS` che servivano solo a loro (`MAX_PAGES_PER_CHUNK`, `TOK_PER_CHAR`, `TOK_PER_IMAGE`, `PER_CHUNK_TOK_BUDGET`). Nessun chiamante nell'app: solo test. ~140 righe + i loro test | Niente (il flusso attivo è `expandPdfPages` + `analyzeDocuments`) | `src/lib/pdf/pdfPreprocess.ts:673-812` |
| 2 | `delete:` | `getPdfPageCountFromB64` (pre-flight di una versione precedente): nessun chiamante, solo test | Niente (il conteggio viene da `expandPdfPages().totalPages`) | `pdfPreprocess.ts` |
| 3 | `delete:` | Opzioni di `PdfProcessOptions` mai lette (`minTextChars`, `maxPagesPerChunk`, `maxTotalPages`, `renderScale`/`jpegQuality` da fuori): `cfg` le mescola con `PDF_DEFAULTS` ma con chiavi diverse (MAYUSCOLE vs camelCase), quindi **non hanno mai avuto effetto** | Tenere solo `onlyPages`, `lazyImages`, `structuredText` | `pdfPreprocess.ts` |
| 4 | `delete:` | Esportazioni mai usate fuori dal loro file né dai test dell'app: `parseCitationLink`, `extractCitationTarget`, `isCitationHref` (`citationParser.ts`); `createEgressMeter`, `requestKey`, `wrapFetchWithMeter` (`egressMeter.ts`); `formatDuration`, `estimateRemaining`, `formatPatientName`, `parseFlexibleDate` (`format.ts`); `persistablePreviewUrl`, `sanitizeFilesList`, `sanitizeDocsList` (`sanitize.ts`); `splitTextIntoChunks` (`text.ts`); `computeSHA256FromString`; `makePersistentDocumentId`, `normalizeKey` (`ids.ts`); `extractTextFromContents`; `GEMINI_BRIDGE_EMAILS`; `PDF_TEXT_CHUNK_CHARS`. **Da verificare una per una** (alcune sono usate dentro il loro stesso file o solo da test che andrebbero tolti con loro) | Niente | vedi lista; da fare in T9.3 |
| 5 | `yagni:` | `callGeminiWithMeta`: wrapper con un solo chiamante reale (`callGeminiOnce`) e test | Fondere in `callGeminiOnce` | `aiCall.ts` |
| 6 | `shrink:` | `PageAsset` ha ora due vie per l'immagine (`inlineData` e `render`): la prima resta solo per `rereadPages` e per i test | Una sola (`render`) quando `rereadPages` passa dal rendering pigro | `pdfPreprocess.ts` |
| 7 | `native:` | `src/integrations/supabase/types.ts` (`Constants`) e `client.ts`: artefatti di Lovable Cloud che l'app non usa (CLAUDE.md §3: non rigenerare) | Cancellarli se non c'è un motivo per tenerli | `src/integrations/supabase/` |

`net: −300 righe circa (la voce 1 da sola ne vale ~140 con i test) , 0 dipendenze possibili.`

**Non applicato**: tutto va in T9.3 («Rimozione codice non usato», appendice A del piano) o in T8.5, con un test che dimostri che nessun percorso lo usa.
La voce 3 è un bug latente più che codice da cancellare: le opzioni sembrano configurabili ma non lo sono.

## Registro del debito (`// ponytail:`)

| Dove | Cosa è stato semplificato | Tetto | Quando rivederlo |
|---|---|---|---|
| `src/hooks/usePatientsAndSessions.ts:97` | Lista sessioni limitata a 100 righe | ~100 sessioni | oltre le 100 sessioni per paziente (già nota, Fase 3) |
| `src/lib/pdf/pdfPreprocess.ts:48` | Soglie della scansione con timbro (60% area, 200 caratteri) | provate su 5 PDF reali | quando arrivano scansioni con timbro in produzione |
| `src/lib/pdf/pdfPreprocess.ts:138` | Soglie del testo per righe/colonne (1,5×, 0,15×, 45 caratteri) | provate su 5 PDF reali; celle a capo non unite | quando un caso confonde il modello (es. la riga della morfina spezzata) |
| `src/lib/pdf/pdfPreprocess.ts:348` | Ogni stadio riapre il PDF (nessun parse condiviso) | PDF fino a 60 MB | lettura di PDF da 50 MB > ~5 s o memoria del browser |
| `src/lib/pdf/imageResize.ts:23` | Ricorda solo l'ultima immagine ridimensionata | analisi di più file in parallelo | se l'analisi parallela diventa comune |
| `src/lib/pdf/index.ts:836` | Recupero di JSON troncato: max 400 tentativi | risposte molto lunghe | risposte troncate oltre 1 MB |
| `supabase/functions/index-document/core.ts:15` | Budget fisso di 90 s per i contesti | non legge il timeout reale | piano con timeout più corto, o documenti oltre 200 chunk |
| `supabase/functions/index-document/core.ts:111` | Due indicizzazioni concorrenti che accorciano il documento possono troncarsi | caso raro | Fase 7 (funzione SQL con advisory lock, richiede una migrazione) |

**8 marcatori, 0 senza traccia** (tutti indicano tetto e condizione per rivederli).

## Limiti noti della fase non coperti da un marcatore (già nel piano)
- Soglie e prompt provati su 5 PDF di un solo centro: la validazione su altri tipi di documento resta da fare in produzione con i medici.
- `index-document`: oltre ~200 chunk (≈ 210.000 caratteri) la ricerca copre solo l'inizio; ora lo dichiara (T6.3).
- Parse unico fra gli stadi (T5.11): non fatto.

**Aggiornamento 16/10/2026 (T9.3, parziale)**: fatte le voci 1, 2 e 3 (bug latente delle opzioni incluso: `cfg` non mescola più le opzioni con le costanti). Anche la voce 4 (parte: `citationParser.ts`, `sanitize.ts`, `formatDuration`, `estimateRemaining`, `formatPatientName`, con i loro test; `egressMeter` resta perché `external.ts` lo usa). Non fatte per scelta: 5 (`callGeminiWithMeta`: pochissime righe sul percorso AI, rischio > beneficio), 6 (le due vie dell'immagine di `PageAsset`: serve toccare `rereadPages`) e 7 (artefatti di Lovable Cloud: non cancellare finché non si è sicuri che Lovable non li rigeneri).
