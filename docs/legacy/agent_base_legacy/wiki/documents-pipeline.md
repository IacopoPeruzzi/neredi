# Pipeline documenti — upload → analisi → validazione → indicizzazione

## File chiave

- `src/hooks/useDocuments.ts` — stato file/analisi, Drive, record DB, cache testi.
- `src/lib/pdf/` — estrazione (`pdfExtract`, `pdfPreprocess`), OCR vision, chunking
  (`pdfChunk`, `largePdfAnalysis`, `pdfExtraction`), `analyzeDocuments()` in `index.ts`.
- `src/components/documents/DocumentValidation.tsx` — split-view validazione.
- `App.tsx` → `startSensing()` orchestica l'intera pipeline all'upload.
- Edge functions: `drive-upload`, `index-document`, `contextualize`, `embed`,
  `process-pdf-chunk`.

## Flusso all'upload (startSensing)

1. **Dedup per contenuto**: SHA-256 del file (`computeSHA256`) → `findDuplicateByHash`
   cerca lo stesso hash **per lo stesso paziente** (pazienti diversi con file omonimi NON
   sono duplicati). Dialog di conflitto → sovrascrivi (delete record + reuso Drive) o salta.
2. **Upload su Drive** (`uploadToDrive` → edge fn `drive-upload`): struttura cartelle
   `/DiDi_Next/{userId}/{patientId}/`. Restituisce `fileId` + `webViewLink`.
3. **Estrazione testo**: pdf.js; se il PDF è scansionato (poco testo) → **OCR vision**
   (`extractPdfTextWithOcr`/`ocrImagePage`, pagine in parallelo con `OCR_CONCURRENCY`,
   nessun cap pagine). Cache: il testo finisce in `document_texts` (non si ri-OCRizza mai
   due volte, `getCachedDocumentText`).
4. **Analisi AI** (`analyzeDocuments`): classificazione tipo/sottotipo + estrazione
   parametri role-aware + sintesi, in streaming (i risultati appaiono man mano).
   ⚠️ Moduli con checkbox: lettura **multimodale** (vision) con flash + thinking ON —
   l'estrazione testuale sbaglia l'attribuzione delle caselle (LESSONS).
5. **Record DB**: `saveDocumentRecord` → `patient_documents` (metadati + Drive ids +
   `content_hash`). Il base64 NON viene persistito in sessione.
6. **Indicizzazione RAG** (`indexDocument` → edge fn `index-document`): chunking →
   `contextualize` (prefisso di contesto per chunk, batch da 10 — Contextual Retrieval) →
   `embed` (bge-m3 HuggingFace, fallback Gemini) → insert in `document_chunks` con
   `page_start/page_end`. Best-effort: se fallisce, la chat funziona col contesto pieno.
   ⚠️ Si indicizza il testo **INTERO** da `document_texts`, non l'estratto troncato di
   sessione (TODO #8, non regredire).

## Fase validazione

Split-view: documento (PdfPreview) a sinistra, parametri estratti editabili a destra.
- Editing: `updateDocItem`/`addDocItem`/`removeDocItem`/`updateDocSummary`.
- **Salvataggio immediato** delle correzioni (TODO #7b — non tornare al solo debounce).
- "Sigillatura" (`toggleValidation`): `isValidated` + timestamp. Solo documenti validati
  alimentano la chat come "dati clinici estratti validati".
- Re-analisi possibile per singolo documento (`reanalyzeDocument`), riusa la cache testo.

## Aggiunta documenti a paziente esistente

- Dalla dashboard: `addDocumentsToPatient` → fase upload mantenendo i documenti validati.
- **Dalla chat**: graffetta o drag-and-drop sul composer (`addFilesFromChat`) → i nuovi
  file passano comunque da analisi → validazione prima di essere usabili (TODO #1: deve
  partire l'analisi, non solo l'upload).

## Stati documento

Badge tipo/sottotipo + stato di analisi (`analysis_status` su `patient_documents`) mostrati
su DocCard/validazione. Fasi Analisi/Validazione unite nella UI (§43).

## Lazy-load dei byte

I byte del file (base64) NON sono in sessione (§53): chi ne ha bisogno
(preview citazioni, export ZIP, re-analisi) chiama `fetchDriveFileBase64(driveFileId)` e
reidrata lo stato. Vedi [drive-integration.md](drive-integration.md).
