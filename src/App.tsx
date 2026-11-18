import { SUPABASE_URL } from "@/integrations/supabase/external";
// NeReDi — App shell con phase-state router.
// Fasi: "upload" (carica documenti) | "validation" (analisi + validazione parametri) | "reasoning" (chat AI).
// Hook puliti chiamano Supabase direttamente — nessuno shim Firestore.
//
// UI sul nuovo design system DiDi (tokens `.dds` in src/styles.css, promossi su <body>):
// - Patient home grid quando nessun paziente selezionato
// - Chat AI formattato con .markdown-body

import React, { useState, useCallback, useEffect, useMemo, useRef, lazy, Suspense } from "react";
import { AlertCircle, Loader2 } from "lucide-react";

import { cn } from "@/lib/utils/cn";
import { formatSessionStamp } from "@/lib/utils/format";

import { useAuth } from "@/hooks/useAuth";
import { useProfile } from "@/hooks/useProfile";
import { usePatientsAndSessions } from "@/hooks/usePatientsAndSessions";
import { useDocuments } from "@/hooks/useDocuments";
import { useChat } from "@/hooks/useChat";
import { useWiki } from "@/hooks/useWiki";
import { useSettings } from "@/hooks/useSettings";
import { useUI } from "@/hooks/useUI";
import { useDocumentWorkflow } from "@/hooks/useDocumentWorkflow";
import { useSessionWorkflow } from "@/hooks/useSessionWorkflow";

import { ADMIN_EMAIL } from "@/config/constants";
import type { Phase } from "@/config/constants";
import type { Patient, Session, SessionListItem } from "@/hooks/usePatientsAndSessions";
import type { DocumentAnalysis, Message } from "@/types";
import { DocumentValidation } from "@/components/documents/DocumentValidation";
import { ChatPhase } from "@/components/chat/ChatPhase";
import { AuthGate } from "@/components/auth/AuthGate";
import { PendingAccessScreen } from "@/components/auth/PendingAccessScreen";
import { useAccess } from "@/hooks/useAccess";
import { Header } from "@/components/shell/Header";
import { Sidebar } from "@/components/shell/Sidebar";
import { PatientsHome } from "@/components/patients/PatientsHome";
import { NewPatientForm } from "@/components/patients/NewPatientForm";
import { ClinicalRecordPage } from "@/components/patients/ClinicalRecordPage";
import { usePatientRecord } from "@/hooks/usePatientRecord";
import { clinicalRecordForModel } from "@/lib/clinicalRecord/schema";
import { UploadPhase } from "@/components/documents/UploadPhase";
import { SettingsModal } from "@/components/settings/SettingsModal";
import { LibraryModal } from "@/components/library/LibraryModal";
import { KnowledgeMapModal } from "@/components/library/KnowledgeMapModal";
import { PatientInfoModal } from "@/components/patients/PatientInfoModal";
import { CitationPreviewModal, DocumentSidePanel } from "@/components/citations/CitationPreview";
import type { CitationPreview } from "@/components/citations/CitationPreview";
import { ToastContainer } from "@/components/shared/ToastContainer";
import { ConfirmDialogComponent } from "@/components/shared/ConfirmDialog";
import { FileConflictDialog } from "@/components/shared/FileConflictDialog";
import type { FileConflictDialogState } from "@/components/shared/FileConflictDialog";
import { matchCitationInSession } from "@/lib/chat/citations";
import { mergeAnalyses, appendUniqueMessages, eligibleDocuments, pendingDocuments } from "@/lib/utils/analyses";
import { SessionConflictBanner } from "@/components/shell/SessionConflictBanner";
import { PanelDivider, DOC_PANEL_MIN, docPanelMax, clampDocPanel } from "@/components/shell/PanelDivider";
import { createSessionSync } from "@/lib/utils/sessionSync";
import { flushUntilStable } from "@/lib/utils/flushUntilStable";
import { createWriteQueue } from "@/lib/utils/writeQueue";

// Code splitting: AdminPage caricata on-demand (default export)
const AdminPageLazy = lazy(() => import("@/components/admin/AdminPage"));

// ============================================================================
// App principale
// ============================================================================

// Workspace dell'utente autenticato: TUTTO lo stato di un account (paziente, sessione, chat, documenti, UI) vive qui
// sotto, in un componente con `key={user.id}`. Al logout o al cambio di account React lo smonta e ne crea uno nuovo:
// nessuno stato (né callback asincrona in volo, che aggiorna uno stato ormai smontato) passa da un account all'altro.
function Workspace({ auth }: { auth: ReturnType<typeof useAuth> }) {
  const profile = useProfile(auth.user, auth.patchUser);
  const patientsAndSessions = usePatientsAndSessions(auth.user?.id || null);
  const documents = useDocuments(auth.user?.id || null);
  // Cartella clinica del paziente aperto: si legge all'apertura (serve anche alla chat) e si salva da sola.
  const patientRecord = usePatientRecord(auth.user?.id || null, patientsAndSessions.currentPatientDbId);
  const wiki = useWiki(auth.user?.role || null);
  const settings = useSettings();
  // Gestore delle risposte AI "orfane" (la sessione di origine non è più quella aperta): assegnato più sotto.
  const orphanReplyRef = useRef<((origin: { id: string; epoch: number }, reply: Message) => void) | undefined>(undefined);
  // Sessione aperta adesso e "epoca" (cresce a ogni cambio di sessione): sono dichiarati più sotto, qui servono solo come ref.
  const sessionRef = useRef<string | null>(null);
  const sessionEpochRef = useRef(0);
  const chat = useChat(
    settings.selectedModel,
    documents.files,
    documents.documentsData,
    wiki.libraryItems,
    patientsAndSessions.currentPatientDbId,
    {
      getSession: () => ({ id: sessionRef.current, epoch: sessionEpochRef.current }),
      onOrphanReply: (origin, reply) => orphanReplyRef.current?.(origin, reply),
    },
    {
      name: patientsAndSessions.patientName,
      code: patientsAndSessions.patients.find((p) => p.id === patientsAndSessions.currentPatientDbId)?.anonymizer_patient_id,
      clinicalRecord: clinicalRecordForModel(patientRecord.record),
    },
  );
  const ui = useUI();

  const [phase, setPhase] = useState<Phase>("upload");
  const [showAdmin, setShowAdmin] = useState(false);
  // Paziente la cui scheda info è aperta (modale). null = nessuna scheda aperta.
  const [infoPatient, setInfoPatient] = useState<Patient | null>(null);
  // Paziente di cui è aperta la schermata «Cartella clinica» (null = nessuna). Visibile solo finché è anche il paziente corrente.
  const [recordFor, setRecordFor] = useState<string | null>(null);
  const currentPatientIdForRecord = patientsAndSessions.currentPatientDbId;
  useEffect(() => {
    if (!currentPatientIdForRecord) setRecordFor(null);
  }, [currentPatientIdForRecord]);
  const showRecord = recordFor !== null && recordFor === currentPatientIdForRecord;
  // Dialog conflitto file (duplicato reale per-paziente): null = chiuso.
  const [fileConflict, setFileConflict] = useState<FileConflictDialogState | null>(null);
  // Larghezza (px) del pannello documento laterale in chat — trascinabile a mano.
  const [docPanelWidth, setDocPanelWidth] = useState<number>(() => {
    const v = Number(localStorage.getItem("didi_doc_panel_width"));
    return Number.isFinite(v) && v >= 320 ? v : 560;
  });
  // Ridimensionamento da tastiera (T9.2): stessa regola e stessa persistenza del trascinamento.
  const resizeDocPanelBy = (delta: number) => {
    const w = clampDocPanel(docPanelWidth + delta, window.innerWidth);
    setDocPanelWidth(w);
    localStorage.setItem("didi_doc_panel_width", String(w));
  };
  // Avvia il drag del divisore: aggiorna la larghezza (clamp) e la persiste.
  const startDocPanelResize = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const onMove = (ev: MouseEvent) => {
      // Larghezza = distanza dal bordo destro della finestra (il pannello è a destra).
      const w = clampDocPanel(window.innerWidth - ev.clientX, window.innerWidth);
      setDocPanelWidth(w);
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      document.body.style.userSelect = "";
      setDocPanelWidth((w) => {
        localStorage.setItem("didi_doc_panel_width", String(w));
        return w;
      });
    };
    document.body.style.userSelect = "none";
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }, []);
  // Sessione aperta "adesso" (ref aggiornato a ogni render). Upload, analisi e OCR durano minuti: catturano la sessione
  // all'avvio e, quando riprendono, controllano che sia ancora quella aperta — altrimenti il loro risultato non deve
  // entrare nello stato (e quindi nel salvataggio) di un altro paziente.
  sessionRef.current = patientsAndSessions.currentSessionId;
  // "Epoca" della sessione: cresce a ogni cambio di sessione. Distingue «sono tornato alla sessione di origine» (epoca
  // cambiata) da «la conversazione della stessa sessione è stata sostituita sul posto, es. import ZIP» (epoca uguale).
  useEffect(() => {
    sessionEpochRef.current++;
  }, [patientsAndSessions.currentSessionId]);
  // Sessione in corso di RIAPERTURA (selectPatient): finché non è ripristinata non conta come "aperta", così i risultati
  // che arrivano nel frattempo passano dalla coda di scrittura (e la riapertura li rilegge) invece di finire in uno stato
  // che il ripristino sta per sostituire.
  const restoringSidRef = useRef<string | null>(null);
  const selectTokenRef = useRef(0);
  const importingRef = useRef(false);
  // Testi integrali non ancora salvati in document_texts (record dei metadati mancante): solo memoria, persi se si ricarica.
  const pendingTextsRef = useRef(new Map<string, string>());
  // Hash di contenuto non ancora assegnato al nuovo documento dopo una sostituzione (solo memoria; si ritenta alla validazione).
  const pendingHashesRef = useRef(new Map<string, string>());
  const selectPatientRef = useRef<((patient: Patient, opts?: { skipFlush?: boolean }) => Promise<void>) | null>(null);
  // Riapertura in corso: il workspace è inerte (niente modifiche) finché sessione e contenuti non sono pubblicati insieme.
  const [reopening, setReopening] = useState(false);
  const isOpen = (sid: string | null) => sid !== null && sessionRef.current === sid && restoringSidRef.current !== sid;
  // TUTTE le scritture di una sessione passano da una coda per sessione (autosave, validazione, logout, salvataggi di
  // transizione, risultati tardivi): una alla volta e in ordine. Così uno snapshot vecchio non sovrascrive un risultato
  // scritto dopo, e riaprire una sessione aspetta quelle in corso.
  // Salvataggio a revisione: si scrivono solo le colonne cambiate rispetto all'ultimo contenuto noto del database, e le
  // richieste accodate si fondono. `saveSession` si legge da un ref: `saveQueued` resta identico fra un render e l'altro,
  // così l'effetto dell'autosave riparte solo quando cambia davvero lo stato (F09).
  const saveSessionRef = useRef(patientsAndSessions.saveSession);
  saveSessionRef.current = patientsAndSessions.saveSession;
  const sessionSync = useRef(createSessionSync((sid, payload) => saveSessionRef.current(sid, payload as Parameters<typeof patientsAndSessions.saveSession>[1]))).current;
  // L'indicatore di salvataggio riguarda la sessione aperta: cambiando sessione riparte da zero.
  useEffect(() => {
    setSaveStatus(null);
  }, [patientsAndSessions.currentSessionId]);
  // Quando la coda di una sessione CHIUSA si svuota, il suo stato non si trattiene più (array anche grossi): alla riapertura
  // si rifà il seed.
  const writeQueue = useRef(
    createWriteQueue(undefined, (sid) => {
      if (sessionRef.current !== sid && restoringSidRef.current !== sid) sessionSync.release(sid);
    }),
  ).current;
  // Stato di salvataggio mostrato in header: l'ultimo esito quando non ci sono più salvataggi in corso.
  const [saveStatus, setSaveStatus] = useState<"saving" | "saved" | "error" | null>(null);
  // Per sessione: l'esito di una sessione chiusa non deve toccare l'header di quella aperta.
  const savesInFlight = useRef(new Map<string, number>());
  const saveQueued = useCallback(
    (sid: string, updates: Parameters<typeof patientsAndSessions.saveSession>[1]) => {
      savesInFlight.current.set(sid, (savesInFlight.current.get(sid) ?? 0) + 1);
      if (sessionRef.current === sid) setSaveStatus("saving");
      return writeQueue.enqueue(sid, sessionSync.request(sid, updates)).then((ok) => {
        const left = (savesInFlight.current.get(sid) ?? 1) - 1;
        if (left > 0) savesInFlight.current.set(sid, left);
        else savesInFlight.current.delete(sid);
        if (left === 0 && sessionRef.current === sid) setSaveStatus(ok ? "saved" : "error");
        return ok;
      });
    },
    [writeQueue, sessionSync],
  );
  // ── Conflitto fra schede (T2.7): la sessione aperta è stata modificata altrove ──
  const conflictForCurrent = patientsAndSessions.conflictSid !== null && patientsAndSessions.conflictSid === patientsAndSessions.currentSessionId;
  // Elenco delle sessioni del paziente della scheda aperta: si legge QUANDO la scheda si apre (una richiesta leggera, nessun polling).
  // null = in lettura; undefined = lettura non riuscita.
  const [infoSessions, setInfoSessions] = useState<SessionListItem[] | null | undefined>(null);
  const infoPatientId = infoPatient?.id ?? null;
  const { listSessionsForPatient } = patientsAndSessions;
  useEffect(() => {
    if (!infoPatientId) return;
    let cancelled = false;
    setInfoSessions(null);
    void listSessionsForPatient(infoPatientId).then((list) => {
      if (!cancelled) setInfoSessions(list);
    });
    return () => {
      cancelled = true;
    };
  }, [infoPatientId, listSessionsForPatient]);
  const [conflictDismissed, setConflictDismissed] = useState(false);
  const [conflictBusy, setConflictBusy] = useState(false);
  useEffect(() => {
    setConflictDismissed(false);
  }, [patientsAndSessions.conflictSid, patientsAndSessions.currentSessionId]);
  const handleConflictCopy = useCallback(async () => {
    const text = chat.messages
      .filter((m) => m.kind !== "system-note")
      .map((m) => `${m.role === "user" ? "Tu" : "NeReDi"}: ${m.text}`)
      .join("\n\n");
    try {
      await navigator.clipboard.writeText(text);
      ui.addToast("Conversazione copiata negli appunti.", "success");
    } catch {
      ui.addToast("Impossibile copiare negli appunti.", "error");
    }
  }, [chat.messages, ui]);
  // Crea (senza pubblicarla) una nuova sessione per lo STESSO paziente di quella aperta. null = non riuscita (avviso mostrato).
  const createSiblingSession = useCallback(
    async (failureMessage: string, sessionName?: string): Promise<string | null> => {
      const pid = patientsAndSessions.currentPatientDbId;
      const sid = patientsAndSessions.currentSessionId;
      if (!pid || !sid) return null;
      // Metadati del paziente aperto: dalla lista dei pazienti attivi, altrimenti (es. archiviato altrove) con una lettura mirata.
      const listed = patientsAndSessions.patients.find((p) => p.id === pid);
      const meta = listed ? null : await patientsAndSessions.getSessionMeta(sid);
      if (!listed && !meta) {
        // Senza i dati anagrafici la nuova sessione avrebbe codice e nome sbagliati: meglio fermarsi.
        ui.addToast(`${failureMessage} (dati del paziente non disponibili).`, "error");
        return null;
      }
      const patient = {
        patient_name: listed?.patient_name || meta?.patient_name || patientsAndSessions.patientName,
        anonymizer_patient_id: listed?.anonymizer_patient_id ?? meta?.anonymizer_patient_id,
        first_name: listed?.first_name ?? meta?.anonymizer_first_name,
        last_name: listed?.last_name ?? meta?.anonymizer_last_name,
      };
      const newSid = await patientsAndSessions.createSession(pid, patient.patient_name || "Nuova Sessione", patient.anonymizer_patient_id, patient.first_name, patient.last_name, { apply: false, sessionName });
      if (!newSid) ui.addToast(`${failureMessage}.`, "error");
      return newSid;
    },
    [patientsAndSessions, ui],
  );

  const handleConflictSaveAsCopy = useCallback(async () => {
    const pid = patientsAndSessions.currentPatientDbId;
    const sid = patientsAndSessions.currentSessionId;
    if (!pid || !sid) return;
    const snap = liveStateRef.current; // lo stato di QUESTA sessione, fissato adesso
    setConflictBusy(true);
    setReopening(true); // workspace inerte finché l'operazione non finisce: non si può cambiare paziente a metà
    try {
      // Nome distinguibile: le sessioni dello stesso paziente hanno tutte il nome del paziente, e senza un'etichetta non si riconoscerebbero.
      const newSid = await createSiblingSession("Impossibile creare la copia. Le tue modifiche sono ancora qui", `Copia del ${formatSessionStamp(new Date())}`);
      if (!newSid) return;
      const ok = await saveQueued(newSid, { ...snap });
      if (sessionRef.current !== sid) return; // la sessione aperta non è più quella: non si pubblica nulla
      if (!ok) {
        ui.addToast("Impossibile salvare la copia. Le tue modifiche sono ancora qui.", "error");
        return;
      }
      patientsAndSessions.setCurrentSessionId(newSid); // lo stato in memoria resta lo stesso: ora appartiene alla copia
      patientsAndSessions.markConflict(null);
      ui.addToast("Copia salvata come nuova sessione. La versione dell'altra scheda resta nell'elenco Sessioni della scheda del paziente.", "success");
    } finally {
      setConflictBusy(false);
      setReopening(false);
    }
  }, [patientsAndSessions, saveQueued, createSiblingSession, ui]);
  const handleConflictReload = useCallback(async () => {
    const sid = patientsAndSessions.currentSessionId;
    if (!sid) return;
    setConflictBusy(true);
    setReopening(true); // inerte durante la rilettura
    // Come nella riapertura normale: la sessione non conta come «aperta» finché non è ripubblicata, così i risultati che
    // arrivano nel frattempo passano dalla coda di scrittura (e la lettura li rilegge) invece di perdersi.
    restoringSidRef.current = sid;
    try {
      let full: Session | null = null;
      for (;;) {
        if ((await writeQueue.pending(sid)) === false) {
          ui.addToast("Salvataggio della sessione ancora in corso: riprova tra qualche istante.", "error");
          return;
        }
        const seq = writeQueue.seq(sid);
        full = await patientsAndSessions.loadSessionFull(sid, { apply: false });
        if (sessionRef.current !== sid) return;
        if (writeQueue.seq(sid) === seq) break;
      }
      if (!full) {
        ui.addToast("Impossibile ricaricare la sessione. Le tue modifiche sono ancora qui.", "error");
        return;
      }
      const dbMessages = full.messages ?? [];
      const dbDocs = full.documents_data ?? [];
      const dbFiles = full.files ?? [];
      sessionSync.seed(sid, { messages: dbMessages, documents_data: dbDocs, files: dbFiles });
      // Risultati di ripiego (scritture fallite) di questa sessione: si riapplicano sopra la versione aggiornata.
      const lateDocs = lateResultsRef.current.get(sid) ?? [];
      const lateReplies = lateRepliesRef.current.get(sid) ?? [];
      lateResultsRef.current.delete(sid);
      lateRepliesRef.current.delete(sid);
      const nextMessages = lateReplies.length > 0 ? appendUniqueMessages(dbMessages, lateReplies) : dbMessages;
      const nextDocs = lateDocs.length > 0 ? mergeAnalyses(dbDocs, lateDocs, true) : dbDocs;
      chat.setMessages(nextMessages);
      chat.seedSeenDocs(eligibleDocuments(nextDocs).map((d) => d.fileId));
      documents.setDocumentsData(nextDocs);
      documents.setFiles(dbFiles);
      patientsAndSessions.markConflict(null);
      setSaveStatus("saved");
      if (lateDocs.length > 0 || lateReplies.length > 0) {
        void saveQueued(sid, { ...(lateDocs.length > 0 ? { documents_data: nextDocs } : {}), ...(lateReplies.length > 0 ? { messages: nextMessages } : {}) });
      }
    } finally {
      if (restoringSidRef.current === sid) restoringSidRef.current = null;
      if (sessionRef.current === sid) {
        // Le analisi finite durante la rilettura non hanno spento l'indicatore (la sessione non contava come aperta): si riallinea.
        const active = sensingRef.current.get(sid);
        documents.setIsUploading(!!active && active.count > 0);
        documents.setUploadProgress(active?.progress ?? "");
      }
      setConflictBusy(false);
      setReopening(false);
    }
  }, [patientsAndSessions, chat, documents, sessionSync, saveQueued, writeQueue, ui]);

  // Stato corrente della sessione aperta (aggiornato a ogni render): serve a verificare, dopo un salvataggio, che nel
  // frattempo non sia cambiato altro (modifiche arrivate durante l'attesa, es. una risposta AI).
  const liveStateRef = useRef({ messages: chat.messages, documents_data: documents.documentsData, files: documents.files });
  liveStateRef.current = { messages: chat.messages, documents_data: documents.documentsData, files: documents.files };
  /** Salva la sessione corrente e, se nel frattempo è cambiato qualcosa, risalva fino a stabilità (altrimenti vale come non salvato). */
  const flushCurrent = useCallback(
    (sid: string) =>
      flushUntilStable(
        () => liveStateRef.current,
        (snap) => saveQueued(sid, { ...snap }),
        (a, b) => a.messages === b.messages && a.documents_data === b.documents_data && a.files === b.files,
      ),
    [saveQueued],
  );
  // Ripiego se la scrittura nella sessione di origine fallisce: analisi e risposte AI tenute in memoria e riconsegnate
  // (senza duplicati) alla riapertura. ponytail: solo in memoria (si perde con logout/ricarica); serve solo dopo un errore di rete/DB.
  const lateResultsRef = useRef(new Map<string, DocumentAnalysis[]>());
  const lateRepliesRef = useRef(new Map<string, Message[]>());
  // Sessioni che hanno ricevuto analisi tardive: alla riapertura si va in validazione.
  const lateDeliveredRef = useRef(new Set<string>());
  // Un'analisi finita dopo che l'utente ha aperto un'altra sessione si scrive nella sua sessione di ORIGINE.
  const deliverLateAnalyses = useCallback(
    (sid: string | null, results: DocumentAnalysis[]) => {
      if (!sid || results.length === 0) return;
      void writeQueue
        .enqueue(sid, () =>
          // keepValidated: le correzioni già validate dal fisioterapista non vengono mai sostituite da un risultato in ritardo.
          patientsAndSessions.updateSessionColumn(sid, "documents_data", (current) => mergeAnalyses(current, results, true)),
        )
        .then((ok) => {
          if (ok) {
            lateDeliveredRef.current.add(sid);
          } else {
            lateResultsRef.current.set(sid, mergeAnalyses(lateResultsRef.current.get(sid) ?? [], results));
          }
        });
    },
    [patientsAndSessions, writeQueue],
  );
  // Risposta AI arrivata dopo che la conversazione di origine non è più quella corrente:
  //  - stessa sessione e stessa epoca → la conversazione è stata SOSTITUITA sul posto (es. «Ricarica la versione aggiornata»):
  //    la risposta non ha più un posto e si scarta. (L'import ZIP non sostituisce più nulla: crea una sessione nuova, T4.6);
  //  - stessa sessione ma epoca diversa → l'utente è tornato alla sessione di origine: entra nella chat riaperta;
  //  - sessione diversa → si scrive nella sessione di origine (ripiego in memoria + avviso se la scrittura fallisce).
  orphanReplyRef.current = (origin, reply) => {
    if (isOpen(origin.id)) {
      if (sessionEpochRef.current === origin.epoch) {
        console.warn("Risposta AI scartata: la conversazione è stata sostituita mentre era in corso.");
        return;
      }
      chat.appendMessages([reply]);
      return;
    }
    void writeQueue
      .enqueue(origin.id, () => patientsAndSessions.updateSessionColumn(origin.id, "messages", (current) => appendUniqueMessages(current, [reply])))
      .then((ok) => {
        if (ok) return;
        lateRepliesRef.current.set(origin.id, appendUniqueMessages(lateRepliesRef.current.get(origin.id) ?? [], [reply]));
        ui.addToast("Una risposta dell'AI non è stata salvata subito nella sessione da cui era partita la domanda: verrà aggiunta alla riapertura.", "info");
      });
  };
  // Analisi documentali ATTIVE per sessione (quante e ultimo avanzamento). `isUploading`/`uploadProgress` sono stato
  // globale del workspace: al cambio sessione si allineano a quelle della sessione che si apre (spenti per una sessione
  // senza analisi in corso; riaccesi se si riapre una sessione la cui analisi sta ancora girando).
  const sensingRef = useRef(new Map<string, { count: number; progress: string }>());
  // Documenti con «Ri-analizza» o rilettura pagine in corso (serve anche all'avviso di chiusura della scheda, #12).
  const reprocessingRef = useRef(new Set<string>());
  // Vista derivata: phase se c'è un paziente selezionato, altrimenti patient home (computed, no state)
  const view: "patients" | "phase" = patientsAndSessions.currentPatientDbId ? "phase" : "patients";

  const isAdmin = auth.user?.email === ADMIN_EMAIL;

  const { startSensing, addDocumentFile, addFilesFromChat, reanalyzeDocument, rereadMissingPages, handleSetExclusion, handleToggleValidation } = useDocumentWorkflow({
    sessionRef, sensingRef, reprocessingRef, documents, patientsAndSessions, chat, settings, ui, setFileConflict, setPhase, isOpen, pendingTextsRef, pendingHashesRef, deliverLateAnalyses, saveQueued,
  });

  // ── Citazioni cliccabili: risolve il target (file/documento/wiki) e apre preview ──
  const [citationPreview, setCitationPreview] = useState<CitationPreview | null>(null);
  // Un click più recente (o la chiusura/cambio sessione) rende superate le richieste del precedente: non devono più scrivere
  // nel pannello (altrimenti un download lento sostituisce il messaggio/ documento del click successivo).
  const citationClickRef = useRef(0);
  // "Nuovo paziente" (sidebar o dashboard): porta alla schermata dedicata "Dati
  // anagrafici" invece che a un form inline. Alla conferma, createPatientAndStart
  // crea il paziente, avvia la sua sessione e passa direttamente alla fase upload.
  const [showNewPatientForm, setShowNewPatientForm] = useState(false);

  const { startChat, selectPatient, backToPatientsHome, goToNewPatient, createPatientAndStart, addDocumentsToPatient, handleExportSession, handleImportSession, saveCurrentSession, handleLogout } = useSessionWorkflow({
    auth, documents, patientsAndSessions, chat, ui, setPhase, setReopening, setInfoPatient, setCitationPreview, setShowNewPatientForm,
    citationClickRef, sessionRef, restoringSidRef, selectTokenRef, importingRef, selectPatientRef, lateResultsRef, lateRepliesRef, sensingRef, reprocessingRef,
    lateDeliveredRef, writeQueue, sessionSync, saveQueued, flushCurrent, createSiblingSession,
  });


  const openCitation = useCallback(
    async (target: string) => {
      const click = ++citationClickRef.current;
      const stale = () => click !== citationClickRef.current;
      // Il link può portare #<pagina> in coda (citations.ts la aggiunge quando il
      // RAG conosce la pagina più rilevante per quel documento). Va staccata PRIMA
      // di risolvere il nome file, altrimenti il lookup fallisce.
      const pageMatch = target.match(/^(.*)#(\d+)$/);
      // Le citazioni nei messaggi vecchi possono avere decorazioni nel target
      // ("📎 file.pdf", "DOCUMENTO: file.pdf"): vanno tolte prima del lookup,
      // altrimenti nessun nome file corrisponde.
      const cleanTarget = (pageMatch ? pageMatch[1] : target)
        .replace(/^\s*📎\s*/u, "")
        .replace(/^\s*(DOCUMENTO|FILE|ALLEGATO|FONTE|SOURCE)\s*:\s*/i, "")
        .trim();
      const page = pageMatch ? Number(pageMatch[2]) : undefined;

      const lower = cleanTarget.toLowerCase();
      const match = matchCitationInSession(lower, documents.files, documents.documentsData);
      if (match.kind === "ambiguous") {
        // Più documenti hanno questo nome: non si apre "il primo" (referti seriali!), si dice com'è.
        setCitationPreview({
          title: cleanTarget,
          kind: "text",
          text: `Più documenti hanno il nome «${cleanTarget}»: non è possibile stabilire quale sia quello citato. Aprilo dall'elenco dei documenti.`,
        });
        return;
      }
      const file = match.kind === "file" ? match.file : undefined;
      const doc = match.kind === "file" ? match.doc : match.kind === "doc" ? match.doc : undefined;
      const wikiItem = wiki.libraryItems.find((it) => it.title.toLowerCase() === lower);

      if (file) {
        const isPdf = (file.mimeType || "").includes("pdf") || file.name.toLowerCase().endsWith(".pdf");
        const isImage = (file.mimeType || "").startsWith("image/");
        let fileData = file.data;

        // Lazy-load: il base64 non è più persistito in sessione (ottimizzazione DB/egress).
        // Se manca ma il file è su Drive, ri-scaricalo on-demand e reidrata lo stato così i
        // click successivi sulla stessa citazione sono istantanei.
        if (!fileData && file.driveFileId && (isPdf || isImage)) {
          setCitationPreview({ title: file.name, kind: "text", text: "Caricamento documento da Drive…", driveWebViewLink: file.driveWebViewLink });
          const b64 = await documents.fetchDriveFileBase64(file.driveFileId);
          if (stale()) return;
          if (b64) {
            fileData = b64;
            documents.setFiles((prev) => prev.map((f) => (f.id === file.id ? { ...f, data: b64 } : f)));
          }
        }

        // Se abbiamo i byte → anteprima PDF/immagine; altrimenti fallback a testo estratto + link Drive.
        if (fileData && (isPdf || isImage)) {
          setCitationPreview({
            title: file.name,
            kind: isPdf ? "pdf" : "image",
            fileData,
            mimeType: file.mimeType,
            driveWebViewLink: file.driveWebViewLink,
            text: doc?.extractedText || file.extractedText,
            page: isPdf ? page : undefined,
          });
        } else {
          setCitationPreview({
            title: file.name,
            kind: "text",
            text: doc?.extractedText || file.extractedText || "Anteprima non disponibile. Apri il documento su Drive.",
            driveWebViewLink: file.driveWebViewLink,
          });
        }
        return;
      }
      if (doc) {
        setCitationPreview({
          title: doc.fileName,
          kind: "text",
          text: doc.extractedText || doc.summary,
        });
        return;
      }
      if (wikiItem) {
        // Il testo dell'articolo si scarica ora (la lista ha solo i metadati): una richiesta, poi resta in cache.
        setCitationPreview({ title: wikiItem.title, kind: "text", text: wikiItem.content ?? "Caricamento articolo…" });
        if (wikiItem.content === undefined) {
          const text = await wiki.getLibraryContent(wikiItem.id);
          if (stale()) return;
          setCitationPreview((cur) =>
            cur && cur.title === wikiItem.title ? { ...cur, text: text ?? "Impossibile caricare l'articolo." } : cur,
          );
        }
        return;
      }

      // Fallback DB: il RAG indicizza TUTTI i documenti del paziente, quindi la chat può
      // citare file caricati in sessioni precedenti, assenti dallo stato locale
      // files/documentsData. Risolvi da patient_documents e reidrata da Drive on-demand.
      const pid = patientsAndSessions.currentPatientDbId;
      if (pid) {
        setCitationPreview({ title: cleanTarget, kind: "text", text: "Ricerca documento…" });
        const rec = await documents.findPatientDocumentByName(pid, cleanTarget);
        if (stale()) return;
        if (rec === "ambiguous") {
          setCitationPreview({
            title: cleanTarget,
            kind: "text",
            text: `Più documenti del paziente hanno il nome «${cleanTarget}»: non è possibile stabilire quale sia quello citato.`,
          });
          return;
        }
        if (rec) {
          const mime = rec.driveMimeType || "";
          const isPdf = mime.includes("pdf") || lower.endsWith(".pdf");
          const isImage = mime.startsWith("image/");
          if (rec.driveFileId && (isPdf || isImage)) {
            setCitationPreview({
              title: rec.fileName || cleanTarget,
              kind: "text",
              text: "Caricamento documento da Drive…",
              driveWebViewLink: rec.driveWebViewLink,
            });
            const b64 = await documents.fetchDriveFileBase64(rec.driveFileId);
            if (stale()) return;
            if (b64) {
              setCitationPreview({
                title: rec.fileName || cleanTarget,
                kind: isPdf ? "pdf" : "image",
                fileData: b64,
                mimeType: mime || (isPdf ? "application/pdf" : undefined),
                driveWebViewLink: rec.driveWebViewLink,
                page: isPdf ? page : undefined,
              });
              return;
            }
            console.warn("Citazione: download da Drive fallito per", rec.fileName, "(driveFileId:", rec.driveFileId, ")");
          }
          // Niente byte da Drive: prova il testo estratto in cache (document_texts).
          const cached = await documents.getCachedDocumentText(rec.id);
          if (stale()) return;
          setCitationPreview({
            title: rec.fileName || cleanTarget,
            kind: "text",
            text: cached || "Anteprima non disponibile. Apri il documento su Drive.",
            driveWebViewLink: rec.driveWebViewLink,
          });
          return;
        }
      }

      // Non risolto: mostra comunque il riferimento grezzo e lascia traccia in console.
      console.warn("Citazione non risolta:", target, "(paziente:", pid, ")");
      setCitationPreview({ title: cleanTarget, kind: "text", text: "Riferimento non trovato tra i documenti o la libreria." });
    },
    [
      documents.files,
      documents.documentsData,
      wiki.libraryItems,
      wiki.getLibraryContent,
      documents.fetchDriveFileBase64,
      documents.setFiles,
      documents.findPatientDocumentByName,
      documents.getCachedDocumentText,
      patientsAndSessions.currentPatientDbId,
    ],
  );

  // ── Feedback messaggio: persiste rating sulla sessione corrente ──────────────
  const handleMessageFeedback = useCallback(
    (messageIndex: number, rating: "positive" | "negative") => {
      if (!patientsAndSessions.currentSessionId) return;
      void saveQueued(patientsAndSessions.currentSessionId, {
        feedback: { rating, comment: `messaggio #${messageIndex}` },
      });
      ui.addToast(rating === "positive" ? "Grazie per il feedback!" : "Feedback registrato.", "success");
    },
    [patientsAndSessions, ui],
  );


  return (
    <div className={`flex flex-col h-screen overflow-hidden bg-background${reopening ? " cursor-wait" : ""}`} inert={reopening} aria-busy={reopening}>
      {/* Top header */}
      <Header
        user={auth.user}
        patientName={patientsAndSessions.patientName}
        isAdmin={isAdmin}
        onLogout={handleLogout}
        onSettings={() =>
          settings.openSettings(auth.user.display_name, auth.user.gender)
        }
        onGoHome={backToPatientsHome}
        onShowAdminDashboard={() => setShowAdmin(true)}
        onShowLibrary={() => wiki.setShowLibrary(true)}
        saveStatus={saveStatus}
        onRetrySave={() => (conflictForCurrent ? setConflictDismissed(false) : void saveCurrentSession())}
      />
      {conflictForCurrent && !conflictDismissed && (
        <SessionConflictBanner
          busy={conflictBusy}
          onCopy={() => void handleConflictCopy()}
          onSaveAsCopy={() => void handleConflictSaveAsCopy()}
          onReload={() => void handleConflictReload()}
          onDismiss={() => setConflictDismissed(true)}
        />
      )}

      {/* Layout body */}
      <div className="flex-1 flex overflow-hidden">
        {/* Sidebar sinistra */}
        <Sidebar
          user={auth.user}
          currentPatientDbId={patientsAndSessions.currentPatientDbId}
          patientLabel={patientsAndSessions.patientName}
          phase={phase}
          onPhaseChange={(p) => {
            setRecordFor(null);
            setPhase(p);
          }}
          recordOpen={showRecord}
          onShowRecord={() => setRecordFor(patientsAndSessions.currentPatientDbId)}
          canGoToPhase={(p) => {
            // puoi tornare alle fasi completate
            if (p === "upload") return true;
            if (p === "validation") return documents.documentsData.length > 0 || phase === "validation";
            if (p === "reasoning") return chat.messages.length > 0 || phase === "reasoning";
            return false;
          }}
          onNewPatient={goToNewPatient}
          onShowLibrary={() => wiki.setShowLibrary(true)}
          onShowWikiGraph={() => wiki.setShowKnowledgeMap(true)}
          onShowSettings={() =>
            settings.openSettings(auth.user.display_name, auth.user.gender)
          }
          ui={ui}
        />

        {/* Main content */}
        <main className="flex-1 flex flex-col overflow-hidden min-w-0">
          {/* In fase chat il contenitore NON scrolla: lo scroll è interno al
              ChatPhase (solo l'area messaggi), così il composer resta fuori dal
              flusso scrollabile e nessuna bolla può sbucargli sotto/dietro. */}
          <div
            className={cn(
              "flex-1 overflow-y-auto px-9 py-8 [&::-webkit-scrollbar]:w-[5px] [&::-webkit-scrollbar-thumb]:bg-border [&::-webkit-scrollbar-thumb]:rounded-full",
              (phase === "reasoning" || showNewPatientForm || showRecord) && "overflow-hidden p-0 flex flex-col min-h-0",
            )}
          >
            {showNewPatientForm ? (
              <NewPatientForm
                onSubmit={createPatientAndStart}
                onCancel={() => setShowNewPatientForm(false)}
              />
            ) : showRecord ? (
              <ClinicalRecordPage
                patientName={patientsAndSessions.patientName}
                record={patientRecord.record}
                status={patientRecord.status}
                loaded={patientRecord.loaded}
                onField={patientRecord.setField}
                onAddRow={patientRecord.addRow}
                onUpdateRow={patientRecord.updateRow}
                onRemoveRow={patientRecord.removeRow}
              />
            ) : view === "patients" || !patientsAndSessions.currentPatientDbId ? (
              <PatientsHome
                patients={patientsAndSessions.patients}
                sessions={patientsAndSessions.sessions}
                userName={auth.user.display_name || auth.user.email?.split("@")[0]}
                onSelectPatient={selectPatient}
                onAddDocuments={addDocumentsToPatient}
                onOpenInfo={setInfoPatient}
                onNewPatient={goToNewPatient}
                onDeletePatient={async (patientId) => {
                  const result = await patientsAndSessions.deletePatient(patientId);
                  if (result.ok === true) {
                    ui.addToast("Eliminato definitivamente.", "success");
                  } else {
                    // Il paziente è ancora presente (nulla è «eliminato a metà»): si può riprovare.
                    ui.addToast(
                      result.reason === "partial"
                        ? result.failed === 1
                          ? "Eliminazione non completata: 1 documento non è stato cancellato da Drive o dall'indice. Il paziente è ancora presente: riprova."
                          : `Eliminazione non completata: ${result.failed ?? "alcuni"} documenti non sono stati cancellati da Drive o dall'indice. Il paziente è ancora presente: riprova.`
                        : "Eliminazione non riuscita. Il paziente è ancora presente: riprova più tardi.",
                      "error",
                    );
                  }
                }}
              />
            ) : (
              <>
                {phase === "upload" && (
                  <UploadPhase
                    patientName={patientsAndSessions.patientName}
                    files={documents.files}
                    documentsData={documents.documentsData}
                    onAddFile={addDocumentFile}
                    onRemoveFile={documents.removeFile}
                    onStartSensing={startSensing}
                    onStartChat={startChat}
                    isUploading={documents.isUploading}
                    uploadProgress={documents.uploadProgress}
                  />
                )}

                {phase === "validation" && (
                  <DocumentValidation
                    documentsData={documents.documentsData}
                    files={documents.files}
                    patientName={patientsAndSessions.patientName}
                    isAnalyzing={documents.isUploading}
                    progressText={documents.uploadProgress}
                    onUpdateItem={documents.updateDocItem}
                    onAddItem={documents.addDocItem}
                    onRemoveItem={documents.removeDocItem}
                    onUpdateSummary={documents.updateDocSummary}
                    onSetExclusion={handleSetExclusion}
                    onToggleValidation={handleToggleValidation}
                    onReanalyze={reanalyzeDocument}
                    onRereadPages={rereadMissingPages}
                    onDownloadDrive={async (driveFileId, fileName) => {
                      const ok = await documents.downloadFromDrive(driveFileId, fileName);
                      ui.addToast(ok ? "Download avviato." : "Download non riuscito.", ok ? "success" : "error");
                    }}
                    onEnsureFileData={documents.hydrateFileData}
                    onStartChat={startChat}
                  />
                )}

                {phase === "reasoning" && (
                  <ChatPhase
                    messages={chat.messages}
                    isProcessing={chat.isProcessing}
                    thinking={chat.thinking}
                    onSend={chat.sendMessage}
                    onCitationClick={openCitation}
                    onFeedback={handleMessageFeedback}
                    onExportSession={handleExportSession}
                    onImportSession={handleImportSession}
                    onRegenerate={chat.regenerateLast}
                    onAddFiles={addFilesFromChat}
                    pending={pendingDocuments(documents.files, documents.documentsData, documents.isUploading)}
                    onGoToValidation={() => setPhase("validation")}
                    webSearch={chat.webSearch}
                    onToggleWebSearch={() => chat.setWebSearch((v) => !v)}
                    patientName={patientsAndSessions.patientName}
                  />
                )}
              </>
            )}
          </div>
        </main>

        {/* Pannello documento laterale (citazioni in chat): colonna a tutta altezza,
            affiancata al main, con divisore trascinabile a mano per ridimensionarlo. */}
        {citationPreview && phase === "reasoning" && (
          <>
            <PanelDivider
              width={docPanelWidth}
              min={DOC_PANEL_MIN}
              max={docPanelMax(window.innerWidth)}
              onMouseDown={startDocPanelResize}
              onKeyResize={resizeDocPanelBy}
            />
            <DocumentSidePanel
              preview={citationPreview}
              width={docPanelWidth}
              onClose={() => {
                citationClickRef.current++; // richieste di anteprima ancora in corso non devono riaprire il pannello
                setCitationPreview(null);
              }}
            />
          </>
        )}
      </div>

      {/* Footer disclaimer: progetto di ricerca + responsabilità dati sensibili */}
      <footer className="flex items-start gap-2 px-[18px] py-2.5 border-t border-border bg-secondary/40 text-muted-foreground/70 text-[11px] leading-normal [&_strong]:text-muted-foreground">
        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-px" />
        <p>
          <strong>Progetto di ricerca.</strong> NeReDi è uno strumento sperimentale di supporto al
          ragionamento e non sostituisce il giudizio del professionista. I contenuti inseriti
          (inclusi eventuali dati personali e particolari, es. dati relativi alla salute) vengono
          trasmessi ed elaborati dai modelli di intelligenza artificiale Gemini di Google.
          Inserendo dati, l'utente dichiara di esserne titolare o autorizzato al trattamento e si
          assume ogni responsabilità in merito alla liceità del conferimento e al rispetto della
          normativa applicabile (incl. GDPR). Si raccomanda di anonimizzare i dati ove possibile.
        </p>
      </footer>

      {/* Modale impostazioni */}
      {settings.showSettings && (
        <SettingsModal
          settings={settings}
          user={auth.user}
          profile={profile}
          onClose={settings.closeSettings}
          onLinkGoogle={auth.linkGoogleIdentity}
          isLinkingGoogle={auth.isLinkingGoogle}
        />
      )}

      {/* Library modale (wiki) */}
      {wiki.showLibrary && (
        <LibraryModal
          libraryItems={wiki.libraryItems}
          onClose={() => wiki.setShowLibrary(false)}
          onShowWikiGraph={() => wiki.setShowKnowledgeMap(true)}
          loadContent={wiki.getLibraryContent}
        />
      )}

      {/* Wiki graph viewer embed */}
      {wiki.showKnowledgeMap && (
        <KnowledgeMapModal
          onClose={() => wiki.setShowKnowledgeMap(false)}
          wikiGraphData={wiki.wikiGraphData}
          isLoading={wiki.isWikiGraphLoading}
          onBuild={wiki.buildWikiGraph}
          onNodeClick={(id) => {
            const item = wiki.libraryItems.find((it) => it.id === id);
            if (item) {
              wiki.setActiveLibraryItem(item);
              wiki.setShowLibrary(true);
              wiki.setShowKnowledgeMap(false);
            }
          }}
        />
      )}

      {/* Anteprima citazione (click su [rif:...] nei messaggi) */}
      {/* In reasoning la citazione è mostrata nel pannello laterale accanto alla chat
          (vedi didi-chat-split-side); altrove (es. validazione) usa il modale. */}
      {citationPreview && phase !== "reasoning" && (
        <CitationPreviewModal preview={citationPreview} onClose={() => {
                citationClickRef.current++; // richieste di anteprima ancora in corso non devono riaprire il pannello
                setCitationPreview(null);
              }} />
      )}

      {/* Dialog conflitto file (duplicato reale per-paziente): Sovrascrivi / Annulla / Duplica */}
      {fileConflict && <FileConflictDialog state={fileConflict} />}

      {/* Scheda paziente (info + sessioni + aggiungi documenti) */}
      {infoPatient && (
        <PatientInfoModal
          patient={infoPatient}
          sessionCount={
            patientsAndSessions.sessions.filter((s) => s.patient_id === infoPatient.id).length
          }
          sessions={infoSessions}
          currentSessionId={patientsAndSessions.currentSessionId}
          onOpenSession={(sessionId) => {
            const p = infoPatient;
            setInfoPatient(null);
            void selectPatient(p, { sessionId });
          }}
          onClose={() => setInfoPatient(null)}
          onOpenChat={() => {
            const p = infoPatient;
            setInfoPatient(null);
            selectPatient(p);
          }}
          onOpenRecord={async () => {
            const p = infoPatient;
            setInfoPatient(null);
            await selectPatient(p);
            setRecordFor(p.id);
          }}
          onAddDocuments={() => addDocumentsToPatient(infoPatient)}
          onUpdateId={async (patientId, newId) => {
            const ok = await patientsAndSessions.updatePatient(patientId, {
              anonymizer_patient_id: newId,
            });
            if (ok) {
              // Riallinea la scheda aperta + il breadcrumb se è il paziente corrente.
              setInfoPatient((prev) =>
                prev && prev.id === patientId ? { ...prev, anonymizer_patient_id: newId } : prev,
              );
              ui.addToast("ID aggiornato.", "success");
            } else {
              ui.addToast("Aggiornamento ID non riuscito.", "error");
            }
          }}
        />
      )}

      {/* Admin Dashboard */}
      {isAdmin && showAdmin && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-[300] bg-black/40 backdrop-blur-sm flex items-center justify-center p-5">
              <Loader2 className="w-8 h-8 animate-spin text-primary" />
            </div>
          }
        >
          <AdminPageLazy
            onBack={() => setShowAdmin(false)}
            supabaseUrl={SUPABASE_URL}
          />
        </Suspense>
      )}

      {/* Toasts */}
      <ToastContainer toasts={ui.toasts} onRemove={ui.removeToast} />

      {/* Confirm Dialog */}
      {ui.confirmDialog && (
        <ConfirmDialogComponent dialog={ui.confirmDialog} onClose={ui.closeConfirm} />
      )}
    </div>
  );
}

// ============================================================================
// Guscio di autenticazione: caricamento, accesso, poi il workspace dell'account (con chiave = id utente).
// ============================================================================

export default function App() {
  const auth = useAuth();
  const ui = useUI(); // solo per la schermata di accesso: il workspace ha il proprio stato UI

  if (auth.isAuthLoading) {
    return (
      <div className="h-screen flex items-center justify-center bg-background">
        <div className="flex items-center gap-3 text-foreground">
          <Loader2 className="w-6 h-6 animate-spin text-primary" />
          <span className="font-semibold">Caricamento...</span>
        </div>
      </div>
    );
  }

  if (!auth.user) {
    return <AuthGate auth={auth} />;
  }

  return <AccessGate key={auth.user.id} auth={auth} userId={auth.user.id} email={auth.user.email} />;
}

// Il workspace (e tutti i suoi hook) si monta SOLO ad accesso approvato (Fase 7): prima, nessuna query su dati clinici.
function AccessGate({ auth, userId, email }: { auth: ReturnType<typeof useAuth>; userId: string; email?: string }) {
  const { status, rechecking, recheck } = useAccess(userId);
  if (status === "approved") return <Workspace auth={auth} />;
  return <PendingAccessScreen status={status} email={email} rechecking={rechecking} onRecheck={() => void recheck()} onLogout={() => void auth.logout()} />;
}
