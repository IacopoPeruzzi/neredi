// useSessionWorkflow (T8.2): selezione del paziente e ripristino della sessione, uscita alla home, nuovo paziente, export/import ZIP,
// salvataggio (autosave, logout, chiusura pagina). Estratto da App.tsx SENZA cambiare comportamento: il codice è lo stesso, spostato;
// stato e riferimenti condivisi arrivano da `Workspace` tramite `ctx`. L'hook va chiamato nel punto in cui stava `startChat`.
import { useCallback, useEffect } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { exportSessionZip, importSessionZip, ImportError } from "@/lib/chat/sessionZip";
import { mergeAnalyses, appendUniqueMessages, eligibleDocuments } from "@/lib/utils/analyses";
import { formatSessionStamp } from "@/lib/utils/format";
import { hasWorkInFlight } from "@/lib/utils/leaveGuard";
import type { DocumentAnalysis, Message } from "@/types";
import type { Phase } from "@/config/constants";
import type { CitationPreview } from "@/components/citations/CitationPreview";
import type { createSessionSync } from "@/lib/utils/sessionSync";
import type { createWriteQueue } from "@/lib/utils/writeQueue";
import type { useAuth } from "@/hooks/useAuth";
import type { useDocuments } from "@/hooks/useDocuments";
import type { usePatientsAndSessions, Patient, Session } from "@/hooks/usePatientsAndSessions";
import type { useChat } from "@/hooks/useChat";
import type { useUI } from "@/hooks/useUI";

type PS = ReturnType<typeof usePatientsAndSessions>;

export interface SessionWorkflowCtx {
  auth: ReturnType<typeof useAuth>;
  documents: ReturnType<typeof useDocuments>;
  patientsAndSessions: PS;
  chat: ReturnType<typeof useChat>;
  ui: ReturnType<typeof useUI>;
  setPhase: Dispatch<SetStateAction<Phase>>;
  setReopening: Dispatch<SetStateAction<boolean>>;
  setInfoPatient: Dispatch<SetStateAction<Patient | null>>;
  setCitationPreview: Dispatch<SetStateAction<CitationPreview | null>>;
  setShowNewPatientForm: Dispatch<SetStateAction<boolean>>;
  citationClickRef: MutableRefObject<number>;
  sessionRef: MutableRefObject<string | null>;
  restoringSidRef: MutableRefObject<string | null>;
  selectTokenRef: MutableRefObject<number>;
  importingRef: MutableRefObject<boolean>;
  selectPatientRef: MutableRefObject<((patient: Patient, opts?: { skipFlush?: boolean; sessionId?: string }) => Promise<void>) | null>;
  lateResultsRef: MutableRefObject<Map<string, DocumentAnalysis[]>>;
  lateRepliesRef: MutableRefObject<Map<string, Message[]>>;
  sensingRef: MutableRefObject<Map<string, { count: number; progress: string }>>;
  reprocessingRef: MutableRefObject<Set<string>>;
  lateDeliveredRef: MutableRefObject<Set<string>>;
  writeQueue: ReturnType<typeof createWriteQueue>;
  sessionSync: ReturnType<typeof createSessionSync>;
  saveQueued: (sid: string, updates: Parameters<PS["saveSession"]>[1]) => Promise<boolean>;
  flushCurrent: (sid: string) => Promise<unknown>;
  createSiblingSession: (failureMessage: string, sessionName?: string) => Promise<string | null>;
}

export function useSessionWorkflow(ctx: SessionWorkflowCtx) {
  const {
    auth, documents, patientsAndSessions, chat, ui, setPhase, setReopening, setInfoPatient, setCitationPreview, setShowNewPatientForm,
    citationClickRef, sessionRef, restoringSidRef, selectTokenRef, importingRef, selectPatientRef, lateResultsRef, lateRepliesRef, sensingRef, reprocessingRef,
    lateDeliveredRef, writeQueue, sessionSync, saveQueued, flushCurrent, createSiblingSession,
  } = ctx;
  const startChat = useCallback(() => {
    // Primo messaggio SEMPRE di NeReDi quando si entra in chat senza cronologia (Fase 0 del prompt).
    if (chat.messages.length === 0) {
      const hasDocs = eligibleDocuments(documents.documentsData).length > 0;
      const welcome =
        "Salve. Sono NeReDi, un partner dialogico critico: ti aiuto ad affinare la diagnosi differenziale muscoloscheletrica e a intercettare i bias cognitivi. Il focus è l'inquadramento diagnostico e il ragionamento clinico, non la prescrizione di test o trattamenti. " +
        (hasDocs
          ? "Ho a disposizione i documenti validati del paziente: presentami il caso, con anamnesi, meccanismo lesivo e presentazione clinica."
          : "Presentami il caso, con anamnesi, meccanismo lesivo e presentazione clinica; potrai aggiungere referti e imaging in qualsiasi momento.");
      chat.setMessages([{ role: "model", text: welcome }]);
      chat.seedSeenDocs(eligibleDocuments(documents.documentsData).map((d) => d.fileId));
    }
    setPhase("reasoning");
  }, [chat, documents.documentsData]);

  const selectPatient = useCallback(
    async (patient: Patient, opts: { skipFlush?: boolean; sessionId?: string } = {}): Promise<void> => {
      setShowNewPatientForm(false);
      // Ultimo clic vince: ogni chiamata ha un numero d'ordine; dopo ogni attesa, se ne è partita un'altra, questa si ritira.
      const token = ++selectTokenRef.current;
      const superseded = () => token !== selectTokenRef.current;
      setReopening(false);
      // Flush della sessione USCENTE prima di caricarne un'altra: se si cambia paziente
      // dalla sidebar mentre si è in validazione, le correzioni non ancora persistite dal
      // debounce a 2s verrebbero perse. Salva col valore corrente (sessione precedente).
      const prevSid = patientsAndSessions.currentSessionId;
      const prevPatientId = patientsAndSessions.currentPatientDbId;
      const prevPatientName = patientsAndSessions.patientName;
      if (prevSid && !opts.skipFlush) {
        setReopening(true); // inerte durante il salvataggio di uscita: niente modifiche che sfuggano al flush
        const flushed = await flushCurrent(prevSid);
        if (superseded()) return;
        setReopening(false);
        if (!flushed) {
          // Il salvataggio della sessione che si lascia è fallito: si esce solo se la responsabile conferma.
          ui.showConfirm(
            "Modifiche non salvate",
            "Non è stato possibile salvare le ultime modifiche di questa sessione. Se apri un altro paziente ora andranno perse.",
            () => void selectPatientRef.current?.(patient, { ...opts, skipFlush: true }),
          );
          return;
        }
      }

      patientsAndSessions.setCurrentPatientDbId(patient.id);
      patientsAndSessions.setPatientName(patient.patient_name || "");

      // Sessione più recente del paziente: query mirata (1 riga), non la lista in memoria (che può essere vecchia, F10).
      // Errore di lettura ≠ nessuna sessione: nel dubbio non si crea una sessione nuova.
      setReopening(true); // inerte durante la ricerca: la selezione non può essere interrotta a metà
      // Con `opts.sessionId` (scheda paziente → «Apri» su una sessione precedente) si apre QUELLA; altrimenti la più recente.
      const latestId = opts.sessionId ?? (await patientsAndSessions.latestSessionIdForPatient(patient.id));
      if (superseded()) return;
      if (latestId === undefined) {
        setReopening(false);
        patientsAndSessions.setCurrentPatientDbId(prevPatientId);
        patientsAndSessions.setPatientName(prevPatientName);
        ui.addToast("Impossibile aprire la sessione del paziente. Riprova.", "error");
        return;
      }
      if (latestId === null) setReopening(false); // nessuna sessione: si crea quella nuova
      if (latestId !== null) {
        const latest = { id: latestId };
        let late: DocumentAnalysis[] = [];
        let restored: Message[] = [];
        // Riapertura: si aspettano le scritture in coda per questa sessione (salvataggio all'uscita, risultati tardivi) e
        // poi si legge; se durante la lettura ne è stata accodata un'altra, lo snapshot letto è vecchio → si rilegge.
        restoringSidRef.current = latest.id;
        setReopening(true);
        let full: Session | null = null;
        try {
          // Si rilegge finché nessuna scrittura arriva durante la lettura (ognuna corrisponde a un'analisi/risposta in volo,
          // quindi i giri sono pochi). Se una scrittura è ancora in corso dopo il timeout, lo snapshot letto potrebbe essere
          // superato: la riapertura si interrompe (si torna alla home) invece di ripristinarlo e poi risalvarlo.
          for (;;) {
            if ((await writeQueue.pending(latest.id)) === false) {
              if (superseded()) return;
              // La sessione di destinazione non è mai stata pubblicata (lettura senza `apply`): sessione e contenuti
              // restano coerenti fra loro; si torna soltanto al paziente di prima.
              patientsAndSessions.setCurrentPatientDbId(prevPatientId);
              patientsAndSessions.setPatientName(prevPatientName);
              ui.addToast("Salvataggio della sessione ancora in corso: riprova ad aprire il paziente tra qualche istante.", "error");
              return;
            }
            const seq = writeQueue.seq(latest.id);
            full = await patientsAndSessions.loadSessionFull(latest.id, { apply: false });
            if (writeQueue.seq(latest.id) === seq) break;
          }
          if (superseded()) return; // nel frattempo è stato scelto un altro paziente: il risultato di questa lettura si scarta
          if (full && opts.sessionId && full.patient_id !== patient.id) {
            // Una sessione che non appartiene a questo paziente non si apre mai (id errato o scheda vecchia): come una lettura fallita.
            full = null;
          }
          if (!full) {
            // Lettura fallita: non si tocca nulla (sessione e contenuti restano coerenti con la sessione precedente) e
            // si torna al paziente di prima, così il prossimo salvataggio non viene saltato né svuota la sessione.
            patientsAndSessions.setCurrentPatientDbId(prevPatientId);
            patientsAndSessions.setPatientName(prevPatientName);
            ui.addToast("Impossibile aprire la sessione del paziente. Riprova.", "error");
            return;
          }
          // Evita un auto-save spurio scatenato dai setState di restore qui sotto.
          // Consegne di ripiego (scritture nella sessione di origine fallite): solo se la sessione è stata letta davvero;
          // con un errore di lettura (`full` nullo) non si sovrascrive nulla e il ripiego resta per il prossimo tentativo.
          const lateDocs = lateResultsRef.current.get(latest.id) ?? [];
          const lateReplies = lateRepliesRef.current.get(latest.id) ?? [];
          lateResultsRef.current.delete(latest.id);
          lateRepliesRef.current.delete(latest.id);
          const dbMessages = full.messages ?? [];
          const dbDocs = full.documents_data ?? [];
          const dbFiles = full.files ?? [];
          // Il contenuto letto dal database è la base del salvataggio a revisione: ciò che non cambia non si riscrive.
          sessionSync.seed(full.id, { messages: dbMessages, documents_data: dbDocs, files: dbFiles });
          const restoredMessages = lateReplies.length > 0 ? appendUniqueMessages(dbMessages, lateReplies) : dbMessages;
          const restoredDocs = lateDocs.length > 0 ? mergeAnalyses(dbDocs, lateDocs, true) : dbDocs;
          // Sessione, paziente e contenuti si pubblicano insieme: nessun autosave/flush vede id nuovo con contenuti vecchi.
          patientsAndSessions.setCurrentSessionId(full.id);
          if (patientsAndSessions.conflictSid === full.id) patientsAndSessions.markConflict(null); // ora si ha la versione aggiornata
          patientsAndSessions.setCurrentPatientDbId(full.patient_id);
          patientsAndSessions.setPatientName(full.patient_name || "");
          chat.setMessages(restoredMessages);
          chat.seedSeenDocs(eligibleDocuments(restoredDocs).map((d) => d.fileId));
          documents.setDocumentsData(restoredDocs);
          documents.setFiles(dbFiles);
          // Se questo salvataggio fallisce lo stato resta in memoria e le colonne restano «sporche» (differiscono dalla base
          // letta con `seed`): il prossimo autosave/flush le riscrive.
          if (lateDocs.length > 0 || lateReplies.length > 0) {
            void saveQueued(latest.id, {
              ...(lateDocs.length > 0 ? { documents_data: restoredDocs } : {}),
              ...(lateReplies.length > 0 ? { messages: restoredMessages } : {}),
            });
          }
          late = lateDocs;
          restored = restoredMessages;
        } finally {
          if (!superseded()) {
            restoringSidRef.current = null;
            setReopening(false);
          }
        }
        // Se la sessione ha già una conversazione, riprendi direttamente la chat; con analisi appena
        // consegnate da validare si va in validazione; altrimenti riparti dall'upload documenti.
        const deliveredWhileAway = lateDeliveredRef.current.delete(latest.id);
        setPhase(late.length > 0 || deliveredWhileAway ? "validation" : restored.length > 0 ? "reasoning" : "upload");
      } else {
        const newSid = await patientsAndSessions.createSession(
          patient.id,
          patient.patient_name || "Nuova Sessione",
          patient.anonymizer_patient_id,
          patient.first_name,
          patient.last_name,
          { apply: false },
        );
        if (superseded()) return;
        if (!newSid) {
          patientsAndSessions.setCurrentPatientDbId(prevPatientId);
          patientsAndSessions.setPatientName(prevPatientName);
          ui.addToast("Impossibile creare la sessione del paziente. Riprova.", "error");
          return;
        }
        sessionSync.seedEmpty(newSid); // nel database le colonne sono già vuote: il flush senza modifiche non scrive nulla
        // Sessione, paziente e contenuti vuoti si pubblicano insieme.
        patientsAndSessions.setCurrentSessionId(newSid);
        patientsAndSessions.setCurrentPatientDbId(patient.id);
        patientsAndSessions.setPatientName(patient.patient_name || "Nuova Sessione");
        documents.clearFiles();
        chat.clearMessages();
        setPhase("upload");
      }
    },
    [patientsAndSessions, chat, documents, flushCurrent, sessionSync, writeQueue, ui],
  );

  selectPatientRef.current = selectPatient;


  const leaveToHome = useCallback((openNewPatientForm: boolean) => {
    // Flush esplicito prima di lasciare la sessione: eventuali correzioni fatte in
    // validazione (o messaggi) non ancora persistite dal debounce a 2s vengono salvate.
    const sid = patientsAndSessions.currentSessionId;
    const leave = () => {
      selectTokenRef.current++; // una selezione paziente ancora in corso non deve riaprire una sessione dopo l'uscita
      setShowNewPatientForm(openNewPatientForm);
      patientsAndSessions.setCurrentPatientDbId(null);
      // Pulisci lo stato della sessione: in dashboard non deve restare il nome del
      // paziente (breadcrumb), né messaggi/documenti della sessione precedente.
      patientsAndSessions.setPatientName("");
      patientsAndSessions.setCurrentSessionId(null);
      // Chiudi anche il pannello documento aperto sulla destra: deve sparire
      // insieme alla chat, non restare appeso.
      citationClickRef.current++;
      setCitationPreview(null);
      // Resetta la fase: senza questo, se si torna alla dashboard da una sessione
      // in chat, `phase` resta "reasoning" e il wrapper del contenuto principale
      // (che usa `phase === "reasoning"` per passare al layout senza padding della
      // chat) applica per errore quel layout anche alla dashboard, disallineandola.
      setPhase("upload");
    };
    if (!sid) {
      leave();
      return;
    }
    setReopening(true); // inerte durante il salvataggio di uscita
    void flushCurrent(sid).then((ok) => {
      setReopening(false);
      if (ok) leave();
      else
        ui.showConfirm(
          "Modifiche non salvate",
          "Non è stato possibile salvare le ultime modifiche di questa sessione. Se torni all'elenco ora andranno perse.",
          leave,
        );
    });
  }, [patientsAndSessions, flushCurrent, ui]);
  const backToPatientsHome = useCallback(() => leaveToHome(false), [leaveToHome]);

  // Il form si apre quando l'uscita dalla sessione è andata a buon fine (o confermata), non prima.
  const goToNewPatient = useCallback(() => leaveToHome(true), [leaveToHome]);

  const createPatientAndStart = useCallback(
    async (name: string, code: string, anagrafica: Record<string, string> = {}) => {
      const id = await patientsAndSessions.createPatient(name, code || undefined, undefined, undefined, anagrafica);
      if (!id) {
        ui.addToast("Errore nella creazione del paziente", "error");
        return false;
      }
      ui.addToast("Paziente creato", "success");
      const sessionId = await patientsAndSessions.createSession(id, name, code || undefined);
      // Il paziente esiste comunque a questo punto: chiudiamo lo step in entrambi i
      // casi, perché riproporre il form permetterebbe di ri-sottometterlo e creare
      // un paziente duplicato con lo stesso nome.
      setShowNewPatientForm(false);
      if (!sessionId) {
        ui.addToast("Paziente creato ma avvio sessione fallito. Riprova dalla lista pazienti.", "error");
        return true;
      }
      documents.clearFiles();
      chat.clearMessages();
      setPhase("upload");
      return true;
    },
    [patientsAndSessions, documents, chat, ui],
  );

  // Aggiungi documenti a un paziente esistente: apri la sessione (mantenendo i documenti
  // già validati) e portati alla fase upload per caricare nuovi file. I nuovi documenti
  // passeranno comunque da analisi → validazione prima di essere usabili in chat.
  const addDocumentsToPatient = useCallback(
    async (patient: Patient) => {
      setInfoPatient(null);
      await selectPatient(patient);
      setPhase("upload");
    },
    [selectPatient],
  );

  // ── Export / import sessione come ZIP (messaggi + documenti + file originali) ──
  const handleExportSession = useCallback(async () => {
    try {
      // Lazy-load: il base64 non è più in sessione. Reidrata i byte da Drive per impacchettare
      // gli original_documents nello ZIP (i file senza driveFileId conservano già il loro base64).
      const hydratedFiles = await Promise.all(
        documents.files.map(async (f) => {
          if (f.data || !f.driveFileId) return f;
          const b64 = await documents.fetchDriveFileBase64(f.driveFileId);
          return b64 ? { ...f, data: b64 } : f;
        }),
      );
      const { omitted } = await exportSessionZip({
        messages: chat.messages,
        documentsData: documents.documentsData,
        files: hydratedFiles,
        feedback: { rating: null, comment: "" },
      });
      if (omitted.length > 0) {
        ui.addToast(`Sessione esportata, ma ${omitted.length} file non sono nello ZIP (contenuto non disponibile): ${omitted.slice(0, 3).join(", ")}${omitted.length > 3 ? "…" : ""}.`, "error");
      } else {
        ui.addToast("Sessione esportata.", "success");
      }
    } catch (e) {
      console.warn("Export sessione fallito:", e);
      ui.addToast("Errore durante l'esportazione.", "error");
    }
  }, [chat.messages, documents.documentsData, documents.files, documents.fetchDriveFileBase64, ui]);

  // Import di uno ZIP (T4.6): crea una NUOVA sessione per lo stesso paziente con il contenuto importato. La sessione aperta non
  // si tocca mai (prima di cambiare si salva), quindi un import sbagliato non può far perdere nulla.
  const handleImportSession = useCallback(
    async (file: File) => {
      const sid = sessionRef.current;
      if (!sid || importingRef.current) return; // un solo import alla volta
      importingRef.current = true;
      setReopening(true); // inerte da subito (anche durante la lettura dello ZIP): la sessione aperta non può cambiare
      let result: Awaited<ReturnType<typeof importSessionZip>> | null = null;
      let published = false;
      try {
        try {
          result = await importSessionZip(file);
        } catch (e) {
          console.warn("Import sessione fallito:", e);
          ui.addToast(e instanceof ImportError ? e.message : "ZIP non valido o danneggiato.", "error");
          return;
        }
        if (sessionRef.current !== sid) return;
        if (!(await flushCurrent(sid))) {
          ui.addToast("Impossibile salvare la sessione attuale: import annullato, riprova.", "error");
          return;
        }
        const newSid = await createSiblingSession("Impossibile creare la sessione per l'import", `Importata il ${formatSessionStamp(new Date())}`);
        if (!newSid || sessionRef.current !== sid) return;
        sessionSync.seedEmpty(newSid);
        published = true;
        // Sessione, conversazione, documenti e file si pubblicano insieme: l'autosave salva il contenuto importato.
        patientsAndSessions.setCurrentSessionId(newSid);
        chat.setMessages(result.messages);
        chat.seedSeenDocs(eligibleDocuments(result.documentsData).map((d) => d.fileId));
        documents.setDocumentsData(result.documentsData);
        documents.setFiles(result.files);
        setPhase(result.messages.length > 0 ? "reasoning" : result.documentsData.length > 0 ? "validation" : "upload");
        ui.addToast("ZIP importato in una nuova sessione.", "success");
      } finally {
        // Import non pubblicato (annullato o fallito): i blob delle anteprime già creati non servono più.
        if (!published && result) for (const f of result.files) if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
        importingRef.current = false;
        setReopening(false);
      }
    },
    [chat, documents, patientsAndSessions, flushCurrent, createSiblingSession, sessionSync, ui],
  );

  const currentSid = patientsAndSessions.currentSessionId;
  const saveCurrentSession = useCallback(async () => {
    if (!currentSid) return;
    await saveQueued(currentSid, {
      messages: chat.messages,
      documents_data: documents.documentsData,
      files: documents.files,
    });
  }, [currentSid, saveQueued, chat.messages, documents.documentsData, documents.files]);

  // Auto-save debounced (~2s) su variazione di messaggi/documenti — allineato a
  // didi_allcloud_cloudflare. Risolve il bug per cui i messaggi chat non venivano
  // salvati (prima si salvava solo se isDirty, settato solo all'upload documenti).
  // Un ripristino non produce scritture spurie: il salvataggio a revisione non trova colonne cambiate (vedi `sessionSync`).
  useEffect(() => {
    if (!patientsAndSessions.currentSessionId) return;
    if (chat.messages.length === 0 && documents.documentsData.length === 0) return;
    const t = setTimeout(() => {
      void saveCurrentSession();
    }, 2000);
    return () => clearTimeout(t);
  }, [
    patientsAndSessions.currentSessionId,
    chat.messages,
    documents.documentsData,
    documents.files,
    saveCurrentSession,
  ]);

  // Logout: prima si salva lo snapshot corrente. Il workspace viene smontato all'uscita, quindi le modifiche
  // fatte negli ultimi 2 s (debounce dell'autosave) andrebbero perse. Se il salvataggio fallisce si chiede conferma.
  // Il salvataggio a revisione non scrive nulla se non è cambiato niente rispetto all'ultimo contenuto noto del database.
  const handleLogout = useCallback(async () => {
    const sid = patientsAndSessions.currentSessionId;
    if (sid && (chat.messages.length > 0 || documents.documentsData.length > 0)) {
      const saved = await saveQueued(sid, {
        messages: chat.messages,
        documents_data: documents.documentsData,
        files: documents.files,
      });
      if (!saved) {
        ui.showConfirm(
          "Modifiche non salvate",
          "Non è stato possibile salvare le ultime modifiche di questa sessione. Se esci ora andranno perse.",
          () => void auth.logout(),
        );
        return;
      }
    }
    if (lateResultsRef.current.size > 0 || lateRepliesRef.current.size > 0) {
      ui.showConfirm(
        "Risultati non salvati",
        "Alcuni risultati dell'AI (analisi o risposte) non sono ancora stati salvati nella loro sessione. Se esci ora andranno persi.",
        () => void auth.logout(),
      );
      return;
    }
    await auth.logout();
  }, [patientsAndSessions, chat.messages, documents.documentsData, documents.files, ui, auth]);

  // Chiudere la scheda con risultati AI non ancora scritti (ripiego in memoria) o con un'analisi/ri-analisi in corso chiede conferma (#12).
  // Non garantisce che un risultato in arrivo venga salvato: avvisa soltanto.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (hasWorkInFlight({ lateResults: lateResultsRef.current, lateReplies: lateRepliesRef.current, sensing: sensingRef.current, reprocessing: reprocessingRef.current })) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  // Save alla chiusura della pagina (best-effort). ponytail: una `fetch` avviata in `beforeunload` può essere interrotta dal browser;
  // `keepalive` non è usato perché il payload (snapshot JSON) supera di norma i 64 KB consentiti e la perdita reale non è misurata (T2.10).
  // Se la misura la mostra: scrivere solo le colonne sporche con `keepalive`, oppure confermare l'uscita come per i risultati non salvati.
  useEffect(() => {
    if (!patientsAndSessions.currentSessionId) return;
    const handleBeforeUnload = () => {
      void saveCurrentSession();
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [patientsAndSessions.currentSessionId, saveCurrentSession]);

  return { startChat, selectPatient, backToPatientsHome, goToNewPatient, createPatientAndStart, addDocumentsToPatient, handleExportSession, handleImportSession, saveCurrentSession, handleLogout };
}
