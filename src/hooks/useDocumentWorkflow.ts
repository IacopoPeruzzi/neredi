// useDocumentWorkflow (T8.1): upload/analisi/ri-analisi dei documenti, esclusione e validazione (con indicizzazione RAG).
// Estratto da App.tsx SENZA cambiare comportamento: il codice è lo stesso, spostato; lo stato e i riferimenti di cui ha
// bisogno arrivano da `Workspace` tramite `ctx`. L'hook va chiamato nello STESSO punto in cui stava il blocco (ordine degli hook).
import { useCallback, useEffect, useRef } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { documentRejectionReason } from "@/lib/utils/uploads";
import { indexingStatus } from "@/lib/rag/indexStatus";
import { mergeAnalyses, blocksValidation, carryOverAnalysis, canExclude, validatedItemsText as validatedItemsTextOf } from "@/lib/utils/analyses";
import type { FileData, DocumentAnalysis, ExtractionReport, ReanalyzeRequest } from "@/types";
import type { FileConflictChoice, FileConflictDialogState } from "@/components/shared/FileConflictDialog";
import type { Phase } from "@/config/constants";
import { MODEL_PDF_IMAGE_REANALYZE } from "@/config/constants";
import * as PdfPipeline from "@/lib/pdf";
import { createNameMask } from "@/lib/privacy/patientName";
import type { useDocuments } from "@/hooks/useDocuments";
import type { usePatientsAndSessions } from "@/hooks/usePatientsAndSessions";
import type { useChat } from "@/hooks/useChat";
import type { useSettings } from "@/hooks/useSettings";
import type { useUI } from "@/hooks/useUI";

export interface DocumentWorkflowCtx {
  sessionRef: MutableRefObject<string | null>;
  /** Analisi attive per sessione (stato condiviso con il resto del workspace). */
  sensingRef: MutableRefObject<Map<string, { count: number; progress: string }>>;
  /** Documenti con «Ri-analizza» o rilettura pagine in corso (condiviso con l'avviso di chiusura della scheda). */
  reprocessingRef: MutableRefObject<Set<string>>;
  documents: ReturnType<typeof useDocuments>;
  patientsAndSessions: ReturnType<typeof usePatientsAndSessions>;
  chat: ReturnType<typeof useChat>;
  settings: ReturnType<typeof useSettings>;
  ui: ReturnType<typeof useUI>;
  setFileConflict: Dispatch<SetStateAction<FileConflictDialogState | null>>;
  setPhase: Dispatch<SetStateAction<Phase>>;
  /** Vero se `sid` è la sessione aperta e non in ripristino. */
  isOpen: (sid: string | null) => boolean;
  pendingTextsRef: MutableRefObject<Map<string, string>>;
  pendingHashesRef: MutableRefObject<Map<string, string>>;
  deliverLateAnalyses: (sid: string | null, results: DocumentAnalysis[]) => void;
  saveQueued: (sid: string, updates: Parameters<ReturnType<typeof usePatientsAndSessions>["saveSession"]>[1]) => Promise<boolean>;
}

export function useDocumentWorkflow(ctx: DocumentWorkflowCtx) {
  const { sessionRef, sensingRef, reprocessingRef, documents, patientsAndSessions, chat, settings, ui, setFileConflict, setPhase, isOpen, pendingTextsRef, pendingHashesRef, deliverLateAnalyses, saveQueued } = ctx;
  // Allinea `isUploading`/`uploadProgress` alle analisi attive della sessione che si apre (vedi sensingRef in App.tsx).
  useEffect(() => {
    const active = sessionRef.current ? sensingRef.current.get(sessionRef.current) : undefined;
    documents.setIsUploading(!!active && active.count > 0);
    documents.setUploadProgress(active?.progress ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientsAndSessions.currentSessionId]);

  // Mostra il dialog conflitto e attende la scelta dell'utente (Promise).
  const askFileConflict = useCallback(
    (fileName: string, existingFileName: string, contentHash: string): Promise<FileConflictChoice> =>
      new Promise((resolve) => {
        setFileConflict({
          isOpen: true,
          fileName,
          existingFileName,
          contentHash,
          onResolve: (choice) => {
            setFileConflict(null);
            resolve(choice);
          },
        });
      }),
    [],
  );

  // Avvia analisi documenti dopo upload (Drive + estrazione + RAG) e porta direttamente
  // alla validazione: l'analisi appare in streaming nella schermata Validazione.
  // Testo integrale di un documento → document_texts. Se il salvataggio fallisce (es. record dei metadati mancante, T4.2)
  // resta in memoria e si riprova prima dell'indicizzazione alla validazione. L'estrazione PIÙ RECENTE vince: una voce in
  // attesa viene sostituita dalla successiva (ri-analisi) e si cancella solo se il salvataggio riesce con lo stesso testo.
  const persistFullText = useCallback(
    (fileId: string, text: string) => {
      pendingTextsRef.current.set(fileId, text);
      void documents.saveDocumentText(fileId, text).then((ok) => {
        if (ok !== false && pendingTextsRef.current.get(fileId) === text) pendingTextsRef.current.delete(fileId);
      });
    },
    [documents],
  );

  // Documento lungo (> 20 pagine): UNA sola conferma con i numeri (D4). «Analizza tutto» = analisi completa a gruppi; rinunciare
  // (pulsante, Esc) = solo le prime pagine, il resto resta «non letto» e si può completare con «Rileggi pagine mancanti».
  // Le conferme si accodano (una finestra alla volta: la seconda non sostituisce la prima lasciandola senza risposta) e, se
  // il workspace si chiude con una finestra aperta, le attese vengono annullate (non è una scelta dell'utente).
  const confirmChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const pendingConfirmsRef = useRef(new Set<(e: Error) => void>());
  useEffect(() => {
    const pending = pendingConfirmsRef.current;
    return () => {
      for (const reject of pending) reject(new Error("Conferma annullata: workspace chiuso"));
      pending.clear();
    };
  }, []);
  // Una finestra di scelta alla volta: ogni richiesta attende la precedente (la seconda non sostituisce la prima lasciandola senza
  // risposta). `show` apre la finestra e chiama `answer` con la scelta; se il workspace si chiude l'attesa viene rifiutata.
  const queueDialog = useCallback(<T,>(show: (answer: (v: T) => void) => void): Promise<T> => {
    const ask = () =>
      new Promise<T>((resolve, reject) => {
        pendingConfirmsRef.current.add(reject);
        show((v) => {
          pendingConfirmsRef.current.delete(reject);
          resolve(v);
        });
      });
    const next = confirmChainRef.current.then(ask, ask);
    confirmChainRef.current = next.catch(() => undefined);
    return next;
  }, []);
  const confirmLongDocument = useCallback(
    (info: PdfPipeline.LongDocumentInfo): Promise<boolean> =>
      queueDialog<boolean>((answer) =>
        ui.showConfirm(
          `Documento lungo: ${info.totalPages} pagine`,
          `«${info.fileName}» ha ${info.totalPages} pagine${info.ocrPages > 0 ? `, di cui ${info.ocrPages} da leggere con OCR` : ""}. ` +
            (info.cappedAt ? `Verranno lette al massimo le prime ${info.cappedAt} pagine: le altre non vengono lette in nessun caso. ` : "") +
            `L'analisi completa richiede circa ${info.estimatedCalls} chiamate AI (consumano crediti). ` +
            `Se scegli «Solo le prime ${info.firstPages} pagine», le altre risulteranno non lette e potrai completarle più tardi.`,
          () => answer(true),
          { confirmLabel: "Analizza tutto", cancelLabel: `Solo le prime ${info.firstPages} pagine`, onCancel: () => answer(false), persistent: true, tone: "primary" },
        ),
      ),
    [ui, queueDialog],
  );

  // Maschera del paziente CORRENTE (nome, ID nel segnaposto, nomi dei file da rimettere esatti): si crea all'inizio di ogni operazione, prima di qualunque attesa.
  const maskForPatient = () =>
    createNameMask(patientsAndSessions.patientName, {
      code: patientsAndSessions.patients.find((p) => p.id === patientsAndSessions.currentPatientDbId)?.anonymizer_patient_id,
      knownNames: documents.files.map((f) => f.name),
    });
  const startSensing = useCallback(
    async (explicitFiles?: FileData[]) => {
      const sid = sessionRef.current;
      const nameMask = maskForPatient(); // il paziente di QUESTA analisi
      const isCurrent = () => isOpen(sid);
      const active = sid ? (sensingRef.current.get(sid) ?? { count: 0, progress: "" }) : null;
      if (sid && active) {
        active.count++;
        sensingRef.current.set(sid, active);
      }
      // try/finally: il contatore delle analisi attive torna a zero anche se qualcosa lancia fuori dai blocchi protetti (#12: l'avviso di chiusura della scheda si basa su di esso).
      try {
        const progress = (message: string) => {
          if (active) active.progress = message;
          if (isCurrent()) documents.setUploadProgress(message);
        };
        setPhase("validation");
        documents.setIsUploading(true);
        progress("Caricamento su Drive...");

        // Sorgente dei file da processare: quando l'invocazione arriva dalla chat
        // (addFilesFromChat) i nuovi file NON sono ancora nello stato `documents.files`
        // (setFiles è asincrono, nessun re-render è avvenuto), quindi vengono passati
        // esplicitamente. Dal pulsante della fase Upload non serve: `documents.files` è
        // già aggiornato in un render successivo.
        const sourceFiles =
          explicitFiles && explicitFiles.length > 0 ? explicitFiles : documents.files;

        // Processa SOLO i file nuovi: quelli senza driveFileId e non già analizzati
        // (evita di ri-caricare/ri-analizzare i documenti già validati quando se ne
        // aggiungono di nuovi a una sessione esistente o dalla chat).
        const alreadyAnalyzed = new Set(documents.documentsData.map((d) => d.fileId));
        const newFiles = sourceFiles.filter(
          (f) => !f.driveFileId && !alreadyAnalyzed.has(f.id),
        );

        // File annullati dall'utente perché duplicati reali (verranno rimossi dal set).
        const cancelledIds = new Set<string>();

        for (const file of newFiles) {
          const patientId = patientsAndSessions.currentPatientDbId;
          if (!patientId) continue;
          // Documento esistente che questo file sostituisce (scelta «sostituisci»): finché il nuovo non è salvato resta intatto.
          let replacing = null as { id: string; hash: string | null } | null;
          // Il vecchio si cancella solo a nuovo salvato; altrimenti resta intatto e il nuovo, se verrà registrato più tardi, non
          // deve scontrarsi con l'hash del vecchio.
          const finishReplacing = async (saved: boolean) => {
            if (!replacing) return;
            const old = replacing;
            replacing = null;
            if (saved) {
              await documents.deleteDocumentRecord(old.id); // DB + RAG + cache testo del vecchio
              // Il documento sostituito non deve sopravvivere in locale: annulla una sua eventuale analisi ancora in corso
              // (che altrimenti lo rimetterebbe in validazione accanto alla nuova copia) e togli il file dalla lista.
              documents.cancelAnalysis(old.id);
              documents.setFiles((prev) => prev.filter((f) => f.id !== old.id));
              if (old.hash) {
                // Il nuovo eredita l'hash (dedup). Se non riesce resta in attesa e si riprova alla validazione.
                if (!(await documents.setDocumentHash(file.id, old.hash))) {
                  pendingHashesRef.current.set(file.id, old.hash);
                  ui.addToast(`«${file.name}» sostituito, ma il controllo dei duplicati per questo documento non è ancora attivo: verrà ritentato alla validazione.`, "info");
                }
              }
            } else {
              file.contentHash = undefined;
              ui.addToast("La sostituzione non è riuscita: il documento esistente è stato mantenuto.", "error");
            }
          };
          try {
            // Dedup REALE per-paziente: stesso content_hash su questo paziente.
            // Pazienti diversi con file omonimi NON vengono mai segnalati (la query è
            // filtrata per patient_id e confronta l'hash del contenuto, non il nome).
            if (file.contentHash) {
              const dup = await documents.findDuplicateByHash(patientId, file.contentHash);
              if (dup && dup.id !== file.id) {
                const choice = await askFileConflict(file.name, dup.fileName, file.contentHash);
                if (choice === "cancel") {
                  cancelledIds.add(file.id);
                  // Marcalo anche come analisi annullata: è il segnale che i chiamanti
                  // (es. la nota in chat) usano per sapere che questo file non è entrato.
                  documents.cancelAnalysis(file.id);
                  continue; // non caricare: il documento esistente resta com'è
                }
                if (choice === "overwrite") {
                  // Il vecchio record NON si tocca adesso: il nuovo si salva senza hash (vincolo unique) e solo DOPO, cancellato il
                  // vecchio, gli si assegna l'hash. Se il nuovo non si salva il vecchio resta com'era (T4.3).
                  replacing = { id: dup.id, hash: file.contentHash ?? null };
                } else if (choice === "duplicate") {
                  // Forza un secondo documento: azzera l'hash così NON viola il vincolo
                  // unique (patient_id, content_hash) e non verrà ri-segnalato come duplicato.
                  file.contentHash = undefined;
                }
              }
            }

            progress(`Upload ${file.name} su Drive...`);
            const driveResult = await documents.uploadToDrive(file, patientId, file.id);
            if (driveResult) {
              const record = {
                id: file.id,
                patientId,
                patientName: patientsAndSessions.patientName,
                fileName: file.name,
                contentHash: replacing ? undefined : file.contentHash, // in sostituzione l'hash ce l'ha ancora il vecchio
                driveFileId: driveResult.fileId,
                driveWebViewLink: driveResult.webViewLink,
                driveMimeType: file.mimeType,
                driveSizeBytes: file.data.length,
              };
              // Il file è «su Drive» solo se anche il suo record è stato salvato: un secondo tentativo dopo una breve pausa
              // copre i guasti momentanei. Senza record (RAG e testi non potrebbero agganciarsi) i byte restano in sessione.
              let recorded = await documents.saveDocumentRecord(record);
              if (!recorded) {
                await new Promise((r) => setTimeout(r, 800));
                recorded = await documents.saveDocumentRecord(record);
              }
              // L'esito si pubblica con un NUOVO oggetto in `files` (oltre che sul file in uso dalla pipeline): una mutazione sul
              // posto non cambierebbe il riferimento dell'array e il salvataggio della sessione non lo vedrebbe.
              await finishReplacing(recorded);
              if (recorded) {
                file.driveFileId = driveResult.fileId;
                file.driveWebViewLink = driveResult.webViewLink;
                documents.setFiles((prev) =>
                  prev.map((f) => (f.id === file.id ? { ...f, driveFileId: driveResult.fileId, driveWebViewLink: driveResult.webViewLink } : f)),
                );
              } else {
                file.pendingDrive = { fileId: driveResult.fileId, webViewLink: driveResult.webViewLink };
                documents.setFiles((prev) => prev.map((f) => (f.id === file.id ? { ...f, pendingDrive: file.pendingDrive } : f)));
                ui.addToast(
                  `«${file.name}» è su Drive ma non è stato registrato nell'archivio. Resta in questa sessione e il salvataggio verrà ritentato alla validazione.`,
                  "error",
                );
              }
              file.status = "processing";
            } else {
              await finishReplacing(false); // upload su Drive non riuscito: il vecchio resta
            }
          } catch (e) {
            console.warn("Drive upload failed for", file.name, e);
            await finishReplacing(false);
          }
        }

        // Rimuovi i file annullati dal set locale (non vanno analizzati né mostrati).
        if (cancelledIds.size > 0) {
          documents.setFiles((prev) => prev.filter((f) => !cancelledIds.has(f.id)));
          for (const id of cancelledIds) {
            const i = newFiles.findIndex((f) => f.id === id);
            if (i >= 0) newFiles.splice(i, 1);
          }
        }

        if (newFiles.length > 0) {
          progress("Analisi documenti con AI...");
          // Già in fase validation così i documenti compaiono man mano che sono pronti
          // (il fisioterapista può iniziare a leggerli/validarli mentre gli altri si analizzano).
          if (isCurrent()) setPhase("validation");
          try {
            const patientId = patientsAndSessions.currentPatientDbId;
            // L'indicizzazione RAG (index-document) NON avviene qui: avviene alla
            // VALIDAZIONE del documento (handleToggleValidation), sul testo che include
            // le eventuali correzioni del fisioterapista. Indicizzare qui il testo grezzo
            // pre-validazione significherebbe portare nel RAG (e quindi in chat, come
            // "CONTESTO RILEVANTE PRIORITARIO") una formulazione che il fisioterapista può ancora
            // correggere — la chat comunque non è raggiungibile finché tutti i documenti
            // non sono validati, quindi non serve un indice provvisorio nel frattempo.
            await PdfPipeline.analyzeDocuments(
              newFiles,
              undefined, // parametro inerte di analyzeDocuments (la chiave personale non esiste più)
              {
                nameMask,
                onOcrProgress: (fileName, done, total) =>
                  progress(`OCR ${fileName}: pagina ${done}/${total}...`),
                onAnalysisProgress: (fileName, done, total) => progress(`Analisi ${fileName}: gruppo ${Math.min(done + 1, total)}/${total}...`),
                confirmLongDocument,
                // Cache: riusa il testo già estratto (salta OCR) se disponibile.
                getCachedText: documents.getCachedDocumentText,
                // Feedback documento corrente.
                onFileStart: (fileName, index, total) =>
                  progress(`Analisi ${index}/${total}: ${fileName}...`),
                // STREAMING: appena un documento è analizzato lo mostriamo subito — se la sessione è ancora aperta.
                // Se nel frattempo è stata aperta un'altra sessione il risultato NON entra nel suo stato: resta in
                // attesa e viene riconsegnato quando quella di origine viene riaperta.
                onDocumentAnalyzed: (r) => {
                  if (!isCurrent()) {
                    deliverLateAnalyses(sid, [r]);
                    return;
                  }
                  documents.setDocumentsData((prev) => mergeAnalyses(prev, [r]));
                },
                // FULL TEXT: salvato in document_texts (cache) per riuso futuro (ri-analisi,
                // indicizzazione alla validazione).
                onFullText: (fileId, fullText) => {
                  if (patientId) {
                    persistFullText(fileId, fullText);
                  }
                },
                // Documenti eliminati/sovrascritti mentre l'analisi è in corso: la pipeline
                // li salta e non ne emette il risultato.
                isCancelled: documents.isAnalysisCancelled,
              },
            );
          } catch (e) {
            console.warn("Document analysis failed:", e);
            ui.addToast("Analisi documenti completata con alcuni errori.", "info");
          }
        }

      } finally {
        if (sid && active) {
          active.count--;
          if (active.count <= 0) sensingRef.current.delete(sid);
        }
        if (isCurrent()) {
          const stillActive = !!active && active.count > 0; // un'altra analisi della stessa sessione può essere in corso
          documents.setIsUploading(stillActive);
          if (!stillActive) documents.setUploadProgress("");
        }
      }
    },
    [documents, patientsAndSessions, ui, askFileConflict, deliverLateAnalyses, persistFullText, confirmLongDocument],
  );

  // Aggiungi documenti DALLA CHAT: carica i file, lanciali in sensing (upload Drive +
  // analisi + indicizzazione RAG) e porta alla validazione. La conversazione resta in
  // chat.messages, quindi al termine della validazione "Inizia la chat" riprende da dov'era.
  // Unico punto in cui un file entra nell'app: valida il formato e mostra il motivo del
  // rifiuto. L'attributo `accept` dell'input filtra solo il dialogo di sistema, il drag &
  // drop lo scavalca — senza questa guardia un .docx finiva in analisi e ne usciva una
  // sintesi inventata (la pipeline non ne legge il contenuto).
  const addDocumentFile = useCallback(
    async (file: File): Promise<FileData | null> => {
      const reason = documentRejectionReason(file);
      if (reason) {
        ui.addToast(reason, "error");
        return null;
      }
      return documents.addFile(file);
    },
    [documents, ui],
  );

  const addFilesFromChat = useCallback(
    async (fileList: FileList | File[]) => {
      const arr = Array.from(fileList);
      if (arr.length === 0) return;
      if (!patientsAndSessions.currentPatientDbId) return;
      const sid = sessionRef.current;
      const added: FileData[] = [];
      for (const f of arr) {
        const fd = await addDocumentFile(f);
        if (fd) added.push(fd);
      }
      // Cambio sessione mentre i file venivano letti (hash + base64): `addFile` li ha aggiunti allo stato della sessione
      // ora aperta, che non è la loro. Si tolgono e non si avvia nulla.
      if (!isOpen(sid)) {
        documents.setFiles((prev) => prev.filter((f) => !added.some((a) => a.id === f.id)));
        return;
      }
      if (added.length === 0) return;
      // Passa esplicitamente i file appena aggiunti: nello stesso tick non sono ancora
      // in `documents.files` (setFiles è asincrono). startSensing li unisce ai documenti
      // già validati della sessione e porta alla validazione.
      await startSensing(added);
      // Sessione cambiata durante l'analisi: la nota (e i nomi dei documenti) non devono finire nella chat di un altro paziente.
      if (!isOpen(sid)) return;
      // Nota in chat + memoria del modello. Solo per i documenti sopravvissuti all'analisi:
      // uno eliminato o sovrascritto mentre girava non è mai entrato nella conversazione.
      const survived = added.filter((f) => !documents.isAnalysisCancelled(f.id));
      chat.addDocumentsNote(survived.map((f) => f.name));
    },
    [documents, addDocumentFile, patientsAndSessions.currentPatientDbId, startSensing, chat],
  );

  // Rielabora un singolo documento e sostituisce la sua voce in documentsData (mantenendo l'ordine).
  //  - "full" (Ri-analizza): rifà tutta l'estrazione/OCR; utile se è andata male o si vogliono rigenerare i parametri;
  //  - "missing" (Rileggi pagine mancanti, T5.7): rilegge con OCR SOLO le pagine non lette, le inserisce nel testo in cache al
  //    loro posto e rifà l'analisi sul testo completato (niente altro OCR).
  const indexRunRef = useRef(new Map<string, number>()); // ultima indicizzazione avviata per documento: solo il suo esito conta (T6.3)
  const askingRef = useRef(new Set<string>()); // documenti con una scelta «Ri-analizza» in corso (prima dell'elaborazione)
  const reprocessDocument = useCallback(
    async (fileId: string, mode: "scratch" | "reuse" | "missing", originSid?: string | null, imagePages?: "all" | number[]) => {
      if (reprocessingRef.current.has(fileId)) return; // doppio clic: una sola elaborazione per documento
      // La sessione si cattura PRIMA di qualunque await (download da Drive incluso): il risultato appartiene a lei. Se la scelta
      // è passata da una finestra (reanalyzeDocument) l'origine è quella catturata al clic, non quella di adesso.
      const sid = originSid !== undefined ? originSid : sessionRef.current;
      const nameMask = maskForPatient(); // come la sessione: catturato prima di qualunque attesa
      const isCurrent = () => isOpen(sid);
      const file = documents.files.find((f) => f.id === fileId);
      if (!file) {
        ui.addToast("File originale non disponibile per la ri-analisi.", "error");
        return;
      }
      reprocessingRef.current.add(fileId);
      try {
        // Lazy-load: il base64 non è più persistito in sessione. Se manca ma il file è su Drive,
        // riscaricalo prima di ri-analizzare (la pipeline ha bisogno dei byte).
        let workFile = file;
        if (!file.data && file.driveFileId) {
          ui.addToast("Recupero documento da Drive…", "info");
          const b64 = await documents.fetchDriveFileBase64(file.driveFileId);
          if (!isCurrent()) return; // l'utente ha aperto un'altra sessione durante il download: niente da fare qui
          if (!b64) {
            ui.addToast("Impossibile recuperare il file da Drive per la ri-analisi.", "error");
            return;
          }
          workFile = { ...file, data: b64 };
          documents.setFiles((prev) => prev.map((f) => (f.id === fileId ? workFile : f)));
        }
        const onOcrProgress = (fileName: string, done: number, total: number) => {
          if (isCurrent()) documents.setUploadProgress(`OCR ${fileName}: pagina ${done}/${total}...`);
        };
        let cached: { text: string; extraction?: ExtractionReport } | null = null;
        if (mode === "missing") {
          const doc = documents.documentsData.find((d) => d.fileId === fileId);
          const report = doc?.extraction;
          // Il testo integrale sta in document_texts (o, se non ancora salvato, in attesa in memoria): l'anteprima di 4000
          // caratteri non basta per completarlo.
          let previousText = pendingTextsRef.current.get(fileId) ?? (await documents.getCachedDocumentText(fileId));
          if (!isCurrent()) return;
          // Un'immagine singola con trascrizione fallita non ha testo da completare: si parte da vuoto.
          if (previousText === null && report && (workFile.mimeType || "").startsWith("image/") && report.pagesTotal === 1) previousText = "";
          if (!report || !previousText && previousText !== "") {
            ui.addToast("Testo completo non disponibile: usa «Ri-analizza».", "error");
            return;
          }
          ui.addToast("Rilettura delle pagine mancanti…", "info");
          const re = await PdfPipeline.rereadPages(workFile, { text: previousText, extraction: report }, {
            onProgress: (done, total) => onOcrProgress(workFile.name, done, total),
            shouldAbort: () => documents.isAnalysisCancelled(fileId),
            confirm: confirmLongDocument,
            fileName: workFile.name,
            ocrModel: MODEL_PDF_IMAGE_REANALYZE,
          });
          // Anche se nel frattempo si è aperta un'altra sessione, le pagine già lette (a pagamento) non si buttano: il testo si
          // salva e l'analisi si conclude nella sessione d'origine (consegna tardiva più sotto); la UI corrente non si tocca.
          if (re.extraction.ocrPages + re.extraction.textPages === report.ocrPages + report.textPages) {
            if (isCurrent()) {
              documents.setUploadProgress("");
              ui.addToast(`Nessuna pagina in più è stata letta${re.failure ? ` (${re.failure})` : ""}. Riprova più tardi.`, "error");
            }
            return;
          }
          cached = { text: re.text, extraction: re.extraction };
        } else if (mode === "reuse") {
          // Ri-analisi sul testo GIÀ LETTO (nessun OCR): si rifanno solo classificazione ed estrazione.
          const text = pendingTextsRef.current.get(fileId) ?? (await documents.getCachedDocumentText(fileId));
          if (!isCurrent()) return;
          if (!text) {
            ui.addToast("Testo del documento non disponibile: rileggi il documento da capo.", "error");
            return;
          }
          cached = { text, extraction: documents.documentsData.find((d) => d.fileId === fileId)?.extraction };
          ui.addToast(imagePages ? "Ri-analisi guardando le pagine…" : "Ri-analisi in corso...", "info");
        } else {
          ui.addToast("Rilettura del documento da capo…", "info");
        }
        // «Da capo» NON passa la cache (nuova estrazione/OCR); «riusa» e «mancanti» ripartono dal testo già letto/completato.
        // onFullText aggiorna solo la cache testo: la pipeline resetta isValidated a false (src/lib/pdf/index.ts), quindi il
        // documento tornerà per forza in validazione e l'indicizzazione RAG avverrà lì (handleToggleValidation), sul testo fuso
        // coi parametri che il fisioterapista avrà confermato/corretto — non qui, altrimenti finirebbe nell'indice il testo grezzo
        // appena riestratto, non ancora rivisto da nessuno.
        if (cached && mode === "missing") persistFullText(fileId, cached.text); // il testo completato va salvato; nel riuso non è cambiato
        const [result] = await PdfPipeline.analyzeDocuments(
          [workFile],
          undefined,
          {
            nameMask,
            onOcrProgress,
            onAnalysisProgress: (fileName, done, total) => {
              if (isCurrent()) documents.setUploadProgress(`Analisi ${fileName}: gruppo ${Math.min(done + 1, total)}/${total}...`);
            },
            confirmLongDocument,
            onFullText: (fileId, ft) => persistFullText(fileId, ft),
            isCancelled: documents.isAnalysisCancelled,
            ...(cached ? { getCachedText: async () => cached!.text, getCachedExtraction: () => cached!.extraction } : {}),
            // «Guardando le pagine» (T5.14): l'AI riceve anche l'immagine delle pagine scelte, insieme al testo.
            ...(imagePages ? { getImagePages: () => imagePages } : {}),
            // Riletture chieste dal fisioterapista: l'OCR delle pagine scansionate usa il modello più capace.
            ocrModel: MODEL_PDF_IMAGE_REANALYZE,
          },
        );
        if (result) {
          if (isCurrent()) {
            documents.setDocumentsData((prev) => prev.map((d) => (d.fileId === fileId ? carryOverAnalysis(d, result) : d)));
            documents.setUploadProgress("");
            ui.addToast(mode === "missing" ? "Pagine rilette: documento ri-analizzato." : "Documento ri-analizzato.", "success");
          } else {
            deliverLateAnalyses(sid, [result]); // sessione cambiata: il risultato si scrive nella sua sessione di origine
          }
        }
      } catch (e) {
        console.warn("Reanalyze failed:", e);
        if (isCurrent()) ui.addToast("Ri-analisi non riuscita.", "error");
      } finally {
        reprocessingRef.current.delete(fileId);
      }
    },
    [documents, ui, deliverLateAnalyses, persistFullText, confirmLongDocument],
  );
  // «Ri-analizza»: riusa il testo già letto (niente OCR, nessun costo di lettura). Se il documento è stato letto anche con OCR si
  // chiede come procedere (rileggere da capo costa); se il testo non c'è più, rileggere da capo richiede conferma.
  // Sessione ed elaborazione sono riservate al clic: nessun await (cache, finestra) può spostarle su un'altra sessione.
  const reanalyzeDocument = useCallback(
    async (fileId: string, request: ReanalyzeRequest = { images: "none" }) => {
      if (reprocessingRef.current.has(fileId) || askingRef.current.has(fileId)) return;
      const sid = sessionRef.current;
      const stillHere = () => isOpen(sid);
      askingRef.current.add(fileId);
      try {
        const file = documents.files.find((f) => f.id === fileId);
        const doc = documents.documentsData.find((d) => d.fileId === fileId);
        const hasCache = !!(pendingTextsRef.current.get(fileId) ?? (await documents.getCachedDocumentText(fileId)));
        if (!stillHere()) return;
        const isPlainText = (file?.mimeType || "").startsWith("text/") || /\.(csv|txt|md)$/i.test(file?.name || "");
        // «Guardando le pagine» (T5.14): solo per i PDF. Con il testo in cache si riusa SEMPRE (l'OCR già fatto non si ripete e non serve
        // la scelta «riusa o rileggi»); senza testo si passa dalla conferma «va riletto da capo» e poi si rilegge con le immagini.
        const isPdf = (file?.mimeType || "").includes("pdf") || /\.pdf$/i.test(file?.name || "");
        const imagePages: "all" | number[] | undefined =
          !isPdf || request.images === "none" ? undefined : request.images === "all" ? "all" : request.pages.length > 0 ? request.pages : undefined;
        if (imagePages && hasCache) {
          void reprocessDocument(fileId, "reuse", sid, imagePages);
          return;
        }
        if (hasCache) {
          if ((doc?.extraction?.ocrPages ?? 0) === 0) {
            void reprocessDocument(fileId, "reuse", sid);
            return;
          }
          const choice = await queueDialog<"reuse" | "scratch" | null>((answer) =>
            ui.showConfirm(
              "Ri-analizza documento",
              `Il documento è già stato letto (${doc!.extraction!.ocrPages} pagine con OCR). Consiglio di riusare il testo già letto: rifà solo l'analisi, senza altro OCR. ` +
                "Rileggerlo da capo ripete l'OCR e consuma crediti AI.",
              () => answer("reuse"),
              { confirmLabel: "Riusa il testo", cancelLabel: "Annulla", onCancel: () => answer(null), extra: { label: "Rileggi da capo (OCR)", onClick: () => answer("scratch") }, tone: "primary" },
            ),
          );
          if (choice && stillHere()) void reprocessDocument(fileId, choice, sid);
          return;
        }
        if (isPlainText) {
          void reprocessDocument(fileId, "scratch", sid); // CSV/TXT: rileggerli non costa nulla
          return;
        }
        const ok = await queueDialog<boolean>((answer) =>
          ui.showConfirm(
            "Ri-analizza documento",
            "Il testo già letto di questo documento non è più disponibile: va riletto da capo, e se contiene pagine scansionate usa l'OCR (consuma crediti AI). Procedere?",
            () => answer(true),
            { confirmLabel: "Rileggi da capo", cancelLabel: "Annulla", onCancel: () => answer(false), tone: "primary" },
          ),
        );
        if (ok && stillHere()) void reprocessDocument(fileId, "scratch", sid, imagePages);
      } catch (e) {
        console.warn("Ri-analisi: scelta annullata", e); // workspace chiuso con la finestra aperta
      } finally {
        askingRef.current.delete(fileId);
      }
    },
    [documents, ui, reprocessDocument, queueDialog],
  );
  const rereadMissingPages = useCallback((fileId: string) => reprocessDocument(fileId, "missing"), [reprocessDocument]);

  // Sigilla/riapre un documento in validazione E salva SUBITO la sessione.
  // La validazione è il commit esplicito delle correzioni: non ci affidiamo al solo
  // auto-save debounced a 2s (che verrebbe perso uscendo dalla sessione entro 2s).
  // Ricostruiamo l'array aggiornato dal valore corrente per il payload di save,
  // evitando la stale-closure del setState asincrono di toggleValidation.
  //
  // Cap della porzione di TESTO ORIGINALE inviata a index-document (l'header coi dati
  // validati dal fisioterapista resta sempre integro, non è soggetto a questo cap). La edge
  // function indicizza al massimo INDEX_MAX_CHUNKS chunk da INDEX_CHUNK_CHARS char
  // (supabase/functions/index-document/index.ts: MAX_CHUNKS, CHUNK_CHARS) — oltre quella
  // soglia il testo in più viene comunque scartato lato server. Troncare qui evita di
  // spedire payload inutilmente grandi (tempo, memoria, limite body) per documenti
  // molto lunghi.
  const INDEX_MAX_CHUNKS = 200;
  const INDEX_CHUNK_CHARS = 1200;
  const INDEX_TEXT_CAP = INDEX_MAX_CHUNKS * INDEX_CHUNK_CHARS;
  // «Prosegui senza questo documento» (D2/T6.1): un documento NON letto si esclude dalla conversazione, con una nota facoltativa del
  // fisioterapista. Come la validazione, è una decisione esplicita: si salva SUBITO la sessione. La nota non viene mai indicizzata.
  const handleSetExclusion = useCallback(
    (fileId: string, excluded: boolean, note?: string) => {
      const cur = documents.documentsData.find((d) => d.fileId === fileId);
      if (!cur || (excluded && !canExclude(cur))) return;
      const trimmed = note?.trim();
      const next = documents.documentsData.map((d) =>
        d.fileId === fileId ? { ...d, excluded, professionalNote: excluded ? trimmed || undefined : d.professionalNote } : d,
      );
      documents.setDocumentsData(next);
      const sid = patientsAndSessions.currentSessionId;
      if (sid) void saveQueued(sid, { documents_data: next, messages: chat.messages, files: documents.files });
    },
    [documents, patientsAndSessions.currentSessionId, saveQueued, chat.messages],
  );
  const handleToggleValidation = useCallback(
    (fileId: string) => {
      // Un documento non letto (analisi fallita) non si valida (ma una validazione già presente si può annullare): difesa oltre al pulsante disabilitato.
      if (blocksValidation(documents.documentsData.find((d) => d.fileId === fileId))) {
        ui.addToast("Documento non letto: ri-analizzalo prima di validarlo.", "error");
        return;
      }
      documents.toggleValidation(fileId); // aggiorna lo stato locale (UI)
      const sid = patientsAndSessions.currentSessionId;
      const becomingValidated = !documents.documentsData.find((d) => d.fileId === fileId)?.isValidated;
      const next = documents.documentsData.map((doc) =>
        doc.fileId === fileId
          ? {
              ...doc,
              isValidated: !doc.isValidated,
              lastValidatedAt: !doc.isValidated ? new Date().toISOString() : doc.lastValidatedAt,
            }
          : doc,
      );
      if (sid) {
        void saveQueued(sid, {
          documents_data: next,
          messages: chat.messages,
          files: documents.files,
        });
      }

      // Indicizzazione RAG SOLO alla validazione (non prima, non ad ogni singola
      // modifica di campo): a questo punto i parametri riflettono le correzioni del
      // fisioterapista. Fondiamo il testo grezzo del documento con un blocco dei parametri
      // validati, così i chunk RAG (e quindi ciò che la chat riceve come "CONTESTO
      // RILEVANTE PRIORITARIO") portano la versione corretta, non quella originale
      // dell'estrazione automatica. Se il documento viene DE-validato non tocchiamo
      // l'indice: resta quello dell'ultima validazione.
      const patientId = patientsAndSessions.currentPatientDbId;
      const nameMask = maskForPatient(); // l'indice RAG (e l'embedding) non riceve il nome del paziente
      const validatedDoc = next.find((d) => d.fileId === fileId);
      if (becomingValidated && patientId && validatedDoc) {
        const validatedItemsText = validatedItemsTextOf(validatedDoc.data);
        void (async () => {
          // Record mancante (salvataggio fallito all'upload, T4.2): lo si riprova ORA, senza nuovo upload, perché l'indice RAG
          // e il testo in cache si agganciano a `patient_documents`.
          const pendingFile = documents.files.find((f) => f.id === fileId && f.pendingDrive);
          if (pendingFile?.pendingDrive) {
            const ok = await documents.saveDocumentRecord({
              id: pendingFile.id,
              patientId,
              patientName: patientsAndSessions.patientName,
              fileName: pendingFile.name,
              contentHash: pendingFile.contentHash,
              driveFileId: pendingFile.pendingDrive.fileId,
              driveWebViewLink: pendingFile.pendingDrive.webViewLink,
              driveMimeType: pendingFile.mimeType,
              driveSizeBytes: pendingFile.data.length,
            });
            if (!ok) {
              ui.addToast(`«${pendingFile.name}» non è ancora registrato nell'archivio: ricerca nei documenti non disponibile per questo file. Riprova a validarlo più tardi.`, "error");
              return;
            }
            documents.setFiles((prev) =>
              prev.map((f) =>
                f.id === fileId && f.pendingDrive
                  ? { ...f, driveFileId: f.pendingDrive.fileId, driveWebViewLink: f.pendingDrive.webViewLink, pendingDrive: undefined }
                  : f,
              ),
            );
          }
          const pendingHash = pendingHashesRef.current.get(fileId);
          if (pendingHash !== undefined && (await documents.setDocumentHash(fileId, pendingHash))) pendingHashesRef.current.delete(fileId);
          const pendingText = pendingTextsRef.current.get(fileId);
          if (pendingText !== undefined && (await documents.saveDocumentText(fileId, pendingText))) pendingTextsRef.current.delete(fileId);
          // DocumentAnalysis.extractedText è solo un preview ~4000 char (src/lib/pdf/index.ts),
          // non il testo completo: indicizzarlo perderebbe gran parte del documento.
          // Il testo integrale vive in document_texts, recuperato qui via cache.
          const fullText =
            (await documents.getCachedDocumentText(fileId)) ?? validatedDoc.extractedText ?? "";
          const header =
            `[DATI VALIDATI DAL FISIOTERAPISTA — fanno fede su eventuali formulazioni divergenti nel testo originale sotto]\n${validatedItemsText}\n\n` +
            `[TESTO ORIGINALE DEL DOCUMENTO]\n`;
          // Il taglio si decide sul testo originale; poi si maschera tutto quello che parte (e il confronto di copertura usa lo stesso testo mascherato).
          const forIndex = (t: string) => (nameMask ? nameMask.mask(t, { noAlias: true }) : t); // in archivio il nome non porta alias: dipenderebbero dai file della sessione
          const textToIndex = forIndex(header + fullText.slice(0, Math.max(0, INDEX_TEXT_CAP - header.length)));
          const run = (indexRunRef.current.get(fileId) ?? 0) + 1;
          indexRunRef.current.set(fileId, run);
          const res = await documents.indexDocument({
            documentId: fileId,
            patientId,
            documentName: nameMask ? nameMask.mask(validatedDoc.fileName, { noAlias: true }) : validatedDoc.fileName, // finisce nel prompt di contextualize: in chat torna il nome vero
            text: textToIndex,
            documentType: validatedDoc.docType?.tipo,
          });
          // T6.3: lo stato dell'indicizzazione non resta nel silenzio. Il risultato appartiene alla sessione in cui si è validato:
          // se nel frattempo se n'è aperta un'altra, non si scrive nella sua lista.
          if (!isOpen(sid) || indexRunRef.current.get(fileId) !== run) return; // sessione cambiata, o una validazione più recente dello stesso documento
          const indexing = indexingStatus({ ok: res.ok, original: forIndex(header + fullText), sent: textToIndex, indexedUntil: res.indexedUntil });
          documents.setDocumentsData((prev) => prev.map((d) => (d.fileId === fileId ? { ...d, indexing } : d)));
          if (indexing) ui.addToast(`«${validatedDoc.fileName}»: ${indexing.detail}`, indexing.status === "failed" ? "error" : "info");
        })();
      }
    },
    [documents, patientsAndSessions, chat.messages, ui],
  );

  return { startSensing, addDocumentFile, addFilesFromChat, reanalyzeDocument, rereadMissingPages, handleSetExclusion, handleToggleValidation };
}
