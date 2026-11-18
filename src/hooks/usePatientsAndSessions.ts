// Hook: gestione pazienti e sessioni.
// CRUD su tabelle patients e sessions via Supabase diretto.

import { useStable } from "./useStable";
import { useState, useCallback, useEffect, useRef } from "react";
import { supabase, SUPABASE_URL } from "@/integrations/supabase/external";
import type { Database } from "@/integrations/supabase/database-external";
import { generateId } from "@/lib/utils/ids";
import type { DocumentAnalysis, FileData } from "@/types";

export interface Patient {
  id: string;
  patient_name?: string;
  first_name?: string;
  last_name?: string;
  anonymizer_patient_id?: string;
  archived_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

/** Massimo di righe dell'elenco delle sessioni di un paziente (il tetto è dichiarato nella scheda, non silenzioso). */
export const SESSION_LIST_LIMIT = 50;

/** Riga dell'elenco delle sessioni di un paziente: nessun contenuto, solo ciò che serve a riconoscerle. */
export interface SessionListItem {
  id: string;
  session_name?: string | null; // la base restituisce null quando la sessione non ha nome
  created_at?: string | null;
  updated_at?: string | null;
}

export interface Session {
  id: string;
  patient_id?: string;
  patient_name?: string;
  session_name?: string;
  messages?: any[];
  documents_data?: DocumentAnalysis[];
  files?: FileData[];
  feedback?: any;
  anonymizer_patient_id?: string;
  anonymizer_first_name?: string;
  anonymizer_last_name?: string;
  created_at?: string;
  updated_at?: string;
}

// Rimuove il base64 pesante (data/previewUrl) da un FileData PRIMA di persisterlo nella sessione,
// ma SOLO se il file è recuperabile da Drive (driveFileId presente). Altrimenti lo lascia intatto
// (unica copia). Non muta l'oggetto originale (lavora su copia): lo stato in memoria resta completo.
export function stripPersistedFileBytes(f: FileData): FileData {
  if (!f.driveFileId) return f;
  return { ...f, data: "", previewUrl: "" };
}

/** Intervallo del polling della home (T3.5) e distanza minima fra due refresh al ritorno sulla scheda. */
const HOME_POLL_MS = 5 * 60_000;
const MIN_REFOCUS_REFRESH_MS = 30_000;

export function usePatientsAndSessions(userId: string | null) {
  const [patients, setPatients] = useState<Patient[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
  const [currentPatientDbId, setCurrentPatientDbId] = useState<string | null>(null);
  const [patientName, setPatientName] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Versione (`updated_at`) di ogni sessione come l'ha vista questa scheda l'ultima volta (lettura o scrittura riuscita).
  // Le scritture sono condizionate a quella versione: se un'altra scheda ha scritto nel frattempo, la riga non corrisponde
  // più e NON si sovrascrive nulla (conflitto fra schede, T2.7).
  // `null` = la riga ha davvero `updated_at` nullo (lo schema lo ammette): il confronto è `IS NULL`, non "nessun confronto".
  const versionsRef = useRef(new Map<string, string | null>());
  // Sessioni il cui contenuto è stato scritto da una scrittura mirata di questa scheda (updateSessionColumn): la versione
  // locale non corrisponde più al contenuto che questa scheda ha in memoria → va riletta prima di salvare altro.
  const staleRef = useRef(new Set<string>());
  // Sessione per cui è stato rilevato un conflitto: finché la responsabile non sceglie, non si scrive più nulla su di essa.
  const [conflictSid, setConflictSid] = useState<string | null>(null);
  const conflictRef = useRef<string | null>(null);
  const markConflict = useCallback((sid: string | null) => {
    conflictRef.current = sid;
    setConflictSid(sid);
  }, []);
  const rememberVersion = (sid: string, version: unknown) => {
    if (typeof version === "string") versionsRef.current.set(sid, version);
    else if (version === null) versionsRef.current.set(sid, null);
  };

  // Carica pazienti (solo attivi, no archived)
  const loadPatients = useCallback(async () => {
    if (!userId) return;
    const { data, error } = await supabase
      .from("patients")
      .select("id, patient_name, first_name, last_name, anonymizer_patient_id, archived_at, created_at, updated_at")
      .eq("user_id", userId)
      .is("archived_at", null)
      .order("updated_at", { ascending: false });
    if (!error && data) setPatients(data as Patient[]);
  }, [userId]);

  // Carica sessioni
  const loadSessions = useCallback(async () => {
    if (!userId) return;
    const { data, error } = await supabase
      .from("sessions")
      .select("id, patient_id, updated_at") // la home usa solo conteggio e data dell'ultima consultazione per paziente
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      // ponytail: tetto di 100 righe (~14 KB a ogni refresh, meno delle 50 righe a 9 colonne di prima, ~17 KB). Oltre le 100 sessioni
      // più recenti conteggi e «ultima consultazione» della home sono parziali; la soluzione è un riepilogo per paziente lato DB.
      .limit(100);
    if (!error && data) setSessions(data as Session[]);
  }, [userId]);

  // Elenco LEGGERO delle sessioni di UN paziente (scheda paziente): solo id, nome e date, mai i jsonb pesanti (messages/documents_data/files).
  // Una richiesta quando si apre la scheda (azione dell'utente, non polling), al massimo 50 righe (~8 KB senza compressione). `undefined` = errore di lettura.
  const listSessionsForPatient = useCallback(
    async (patientId: string): Promise<SessionListItem[] | undefined> => {
      if (!userId) return undefined;
      const { data, error } = await supabase
        .from("sessions")
        .select("id, session_name, created_at, updated_at")
        .eq("user_id", userId)
        .eq("patient_id", patientId)
        .order("updated_at", { ascending: false })
        .limit(SESSION_LIST_LIMIT);
      if (error) return undefined;
      return (data ?? []) as SessionListItem[];
    },
    [userId],
  );

  // Id della sessione più recente di UN paziente (query mirata, 1 riga): non dipende dalla lista in memoria, che può essere
  // vecchia o incompleta (F10). `undefined` = errore di lettura; `null` = il paziente non ha ancora sessioni.
  const latestSessionIdForPatient = useCallback(
    async (patientId: string): Promise<string | null | undefined> => {
      if (!userId) return undefined;
      const { data, error } = await supabase
        .from("sessions")
        .select("id")
        .eq("user_id", userId)
        .eq("patient_id", patientId)
        .order("updated_at", { ascending: false })
        .limit(1);
      if (error) return undefined;
      return (data as Array<{ id: string }> | null)?.[0]?.id ?? null;
    },
    [userId],
  );

  // Metadati anagrafici di UNA sessione (nome paziente e campi dell'anonimizzatore): servono solo a duplicarla.
  const getSessionMeta = useCallback(
    async (sessionId: string) => {
      if (!userId) return null;
      const { data, error } = await supabase
        .from("sessions")
        .select("patient_name, anonymizer_patient_id, anonymizer_first_name, anonymizer_last_name")
        .eq("id", sessionId)
        .eq("user_id", userId)
        .maybeSingle();
      if (error || !data) return null;
      return data as Pick<Session, "patient_name" | "anonymizer_patient_id" | "anonymizer_first_name" | "anonymizer_last_name">;
    },
    [userId],
  );

  // Sincronizzazione liste pazienti/sessioni — ottimizzata per egress.
  // Strategia:
  //   1. fetch iniziale al mount e a ogni ritorno sulla home;
  //   2. polling SOLO sulla home con tab visibile, ogni 5 minuti (T3.5: prima 30 s): le liste cambiano solo per scritture
  //      di altre schede/dispositivi, e dopo ogni scrittura di questa scheda si ricaricano da sole;
  //   3. nessun polling a tab nascosta; al ritorno sulla tab un refresh one-shot, ma non più di uno ogni 30 s
  //      (cambiare scheda avanti e indietro non deve moltiplicare le richieste).
  const onHome = currentPatientDbId === null;
  const lastRefreshRef = useRef(0);
  useEffect(() => {
    if (!userId) return;

    const refresh = () => {
      lastRefreshRef.current = Date.now();
      loadPatients();
      loadSessions();
    };

    refresh(); // fetch iniziale / al cambio vista

    const startPolling = () => {
      if (pollingRef.current) clearInterval(pollingRef.current);
      if (onHome && !document.hidden) {
        pollingRef.current = setInterval(refresh, HOME_POLL_MS);
      }
    };

    const handleVisibility = () => {
      if (document.hidden) {
        if (pollingRef.current) clearInterval(pollingRef.current);
        pollingRef.current = null;
      } else {
        if (Date.now() - lastRefreshRef.current >= MIN_REFOCUS_REFRESH_MS) refresh();
        startPolling();
      }
    };

    startPolling();
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      if (pollingRef.current) clearInterval(pollingRef.current);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [userId, onHome, loadPatients, loadSessions]);

  // Crea nuovo paziente. `patientCode` opzionale: se fornito è l'ID/codice paziente
  // mostrato (anonymizer_patient_id); altrimenti se ne genera uno (PZ-XXXXXXXX).
  const createPatient = useCallback(
    async (name: string, patientCode?: string, firstName?: string, lastName?: string, anagrafica?: Record<string, string>) => {
      if (!userId) return null;
      const id = generateId();
      const anonId = patientCode?.trim() || `PZ-${id.slice(0, 8).toUpperCase()}`;
      const { error } = await supabase.from("patients").insert({
        id,
        user_id: userId,
        patient_name: name,
        first_name: firstName || name.split(" ")[0] || "Paziente",
        last_name: lastName || name.split(" ").slice(1).join(" ") || "Nuovo",
        anonymizer_patient_id: anonId,
        // Cartella clinica: solo se c'è almeno un dato anagrafico (così senza dati non si dipende dalla colonna). Data di compilazione automatica.
        ...(anagrafica && Object.values(anagrafica).some((v) => v.trim())
          ? { clinical_record: { version: 1, fields: { anagrafica: { ...anagrafica, dataCompilazione: new Date().toISOString().slice(0, 10) } }, tables: {} } }
          : {}),
      });
      if (error) {
        console.warn("Create patient failed:", error);
        return null;
      }
      await loadPatients();
      return id;
    },
    [userId, loadPatients],
  );

  // Crea nuova sessione
  const createSession = useCallback(
    async (patientId: string, patientName_: string, anonPatientId?: string, anonFirstName?: string, anonLastName?: string, opts: { apply?: boolean; sessionName?: string } = {}) => {
      if (!userId) return null;
      const id = generateId();
      const { data: inserted, error } = await supabase.from("sessions").insert({
        id,
        user_id: userId,
        patient_id: patientId,
        patient_name: patientName_,
        ...(opts.sessionName ? { session_name: opts.sessionName } : {}),
        anonymizer_patient_id: anonPatientId || patientId,
        anonymizer_first_name: anonFirstName || "Paziente",
        anonymizer_last_name: anonLastName || patientId.slice(0, 8),
      }).select("updated_at").maybeSingle();
      if (error) {
        console.warn("Create session failed:", error);
        return null;
      }
      rememberVersion(id, (inserted as { updated_at?: string } | null)?.updated_at);
      // `apply: false`: chi chiama pubblica sessione e paziente insieme ai contenuti (vedi loadSessionFull).
      if (opts.apply !== false) {
        setCurrentSessionId(id);
        setCurrentPatientDbId(patientId);
        setPatientName(patientName_);
      }
      await loadSessions();
      return id;
    },
    [userId, loadSessions],
  );

  // Carica sessione completa (con messages, documents_data, files)
  // `apply: false` legge soltanto: chi chiama pubblica sessione e paziente quando ha anche i contenuti (ripristino atomico).
  const loadSessionFull = useCallback(async (sessionId: string, opts: { apply?: boolean } = {}) => {
    // Colonne esplicite: include i jsonb pesanti (messages/documents_data/files/feedback)
    // perché qui servono davvero, ma evita di esporre eventuali colonne extra.
    const { data, error } = await supabase
      .from("sessions")
      .select(
        "id, patient_id, patient_name, session_name, messages, documents_data, files, feedback, anonymizer_patient_id, anonymizer_first_name, anonymizer_last_name, created_at, updated_at",
      )
      .eq("id", sessionId)
      .maybeSingle();
    if (error || !data) return null;
    rememberVersion(data.id, data.updated_at);
    staleRef.current.delete(data.id); // riletta: la versione e il contenuto sono di nuovo allineati
    if (opts.apply !== false) {
      setCurrentSessionId(data.id);
      setCurrentPatientDbId(data.patient_id);
      setPatientName(data.patient_name || "");
    }
    // jsonb (messages/documents_data/files/feedback) sono Json nei tipi generati:
    // cast via unknown al boundary DB verso i domain type di Session.
    return data as unknown as Session;
  }, []);

  // Salva sessione (messages, documents_data, files)
  const saveSession = useCallback(
    async (sessionId: string, updates: Partial<Pick<Session, "messages" | "documents_data" | "files" | "session_name" | "feedback">>) => {
      if (!userId) return false;
      if (conflictRef.current === sessionId) return false; // in conflitto: nessuna scrittura finché non si sceglie come risolverlo
      if (staleRef.current.has(sessionId)) {
        // La sessione è stata modificata da una scrittura mirata di questa scheda: il contenuto in memoria è superato.
        markConflict(sessionId);
        return false;
      }
      setIsSaving(true);
      // OTTIMIZZAZIONE DB/EGRESS: non persistere il base64 (data/previewUrl) dei file che sono
      // GIÀ su Drive (driveFileId presente). Il binario vive su Google Drive; preview/ri-analisi/
      // export lo ri-scaricano on-demand (fetchDriveFileBase64). I file senza driveFileId (upload
      // Drive fallito) mantengono il base64 come UNICA copia → nessuna perdita dati.
      const payload = updates.files
        ? { ...updates, files: updates.files.map(stripPersistedFileBytes) }
        : updates;
      const hasVersion = versionsRef.current.has(sessionId);
      const known = versionsRef.current.get(sessionId) ?? null;
      let write = supabase
        .from("sessions")
        // domain type -> jsonb Json: cast via unknown al boundary DB.
        .update(payload as unknown as Database["public"]["Tables"]["sessions"]["Update"])
        .eq("id", sessionId)
        .eq("user_id", userId);
      if (hasVersion) write = known ? write.eq("updated_at", known) : write.is("updated_at", null);
      const { data: written, error } = await write.select("updated_at");
      setIsSaving(false);
      if (error) {
        console.warn("Save session failed:", error);
        return false;
      }
      if (!written || written.length === 0) {
        if (hasVersion) {
          // Nessuna riga con la versione che conoscevamo: un'altra scheda ha modificato la sessione. Non si sovrascrive.
          markConflict(sessionId);
        }
        return false; // 0 righe = nulla è stato scritto (sessione assente, policy, versione cambiata)
      }
      rememberVersion(sessionId, written?.[0]?.updated_at);
      return true;
    },
    [userId],
  );

  // Aggiorna UNA colonna jsonb di una sessione che può NON essere quella aperta: serve ai risultati arrivati dopo che
  // l'utente ha cambiato sessione (analisi documentale, risposta della chat), che devono finire nella loro sessione di
  // origine. EGRESS: legge solo quella colonna + updated_at e riscrive solo quella colonna (una select e un update,
  // solo in questo caso raro). La scrittura è condizionata a `updated_at` (concorrenza ottimistica): se la riga è cambiata
  // nel frattempo (es. un salvataggio di transizione) si rilegge e si riapplica, fino a 3 tentativi. Non tocca `isSaving`.
  const updateSessionColumn = useCallback(
    async <K extends "messages" | "documents_data">(
      sessionId: string,
      column: K,
      apply: (current: NonNullable<Session[K]>) => NonNullable<Session[K]>,
    ): Promise<boolean> => {
      if (!userId) return false;
      for (let attempt = 0; attempt < 3; attempt++) {
        const columns: string = `${column}, updated_at`;
        const { data: found, error } = await supabase.from("sessions").select(columns).eq("id", sessionId).eq("user_id", userId).maybeSingle();
        if (error || !found) return false;
        const data = found as unknown as Record<string, unknown> & { updated_at: string | null };
        const next = apply((data[column] ?? []) as NonNullable<Session[K]>);
        let write = supabase
          .from("sessions")
          .update({ [column]: next } as unknown as Database["public"]["Tables"]["sessions"]["Update"])
          .eq("id", sessionId)
          .eq("user_id", userId);
        // Concorrenza ottimistica anche con updated_at nullo (lo schema lo ammette): `.is(null)` invece di `.eq`.
        write = data.updated_at ? write.eq("updated_at", data.updated_at) : write.is("updated_at", null);
        const { data: written, error: writeError } = await write.select("id");
        if (writeError) {
          console.warn("Update session column failed:", writeError);
          return false;
        }
        if (written && written.length > 0) {
          staleRef.current.add(sessionId); // la versione che conosciamo (se la conosciamo) non è più quella della riga
          return true;
        }
        // 0 righe: la sessione è cambiata fra lettura e scrittura → si rilegge e si riapplica.
      }
      return false;
    },
    [userId],
  );

  // Archivia paziente
  const archivePatient = useCallback(
    async (patientId: string) => {
      if (!userId) return;
      const { error } = await supabase
        .from("patients")
        .update({ archived_at: new Date().toISOString() })
        .eq("id", patientId)
        .eq("user_id", userId);
      if (!error) await loadPatients();
    },
    [userId, loadPatients],
  );

  // Cancellazione DEFINITIVA del paziente. Prima si cancellano davvero i suoi dati esterni al database — file originali su
  // Drive, indice RAG, testi — con la Edge Function `delete-patient-data` (T4.9); solo se TUTTO è riuscito si elimina il
  // paziente (cascade su sessioni/documenti via FK). Se qualcosa non va il paziente RESTA e si può ritentare: nessun
  // «eliminato» a metà. Diversa da archivePatient (soft-delete con archived_at).
  const deletePatient = useCallback(
    async (patientId: string): Promise<{ ok: true } | { ok: false; reason: "service" | "partial" | "database"; failed?: number }> => {
      if (!userId) return { ok: false, reason: "service" };
      const session = await supabase.auth.getSession();
      const token = session.data.session?.access_token;
      if (!token) return { ok: false, reason: "service" };
      try {
        const resp = await fetch(`${SUPABASE_URL}/functions/v1/delete-patient-data`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ patientId }),
        });
        if (!resp.ok) {
          console.warn("delete-patient-data fallita:", resp.status);
          return { ok: false, reason: "service" };
        }
        const report = (await resp.json()) as { success?: boolean; failed?: unknown[] };
        if (report.success !== true) return { ok: false, reason: "partial", failed: Array.isArray(report.failed) ? report.failed.length : undefined };
      } catch (e) {
        console.warn("delete-patient-data non raggiungibile:", e);
        return { ok: false, reason: "service" };
      }
      const { error } = await supabase
        .from("patients")
        .delete()
        .eq("id", patientId)
        .eq("user_id", userId);
      if (error) {
        console.warn("Delete patient failed:", error);
        return { ok: false, reason: "database" };
      }
      if (currentPatientDbId === patientId) {
        setCurrentPatientDbId(null);
        setCurrentSessionId(null);
      }
      await loadPatients();
      return { ok: true };
    },
    [userId, currentPatientDbId, loadPatients],
  );

  // Rinomina una sessione (session_name).
  const renameSession = useCallback(
    async (sessionId: string, name: string) => {
      if (!userId) return;
      const hasVersion = versionsRef.current.has(sessionId);
      const known = versionsRef.current.get(sessionId) ?? null;
      let rename = supabase.from("sessions").update({ session_name: name }).eq("id", sessionId).eq("user_id", userId);
      if (hasVersion) rename = known ? rename.eq("updated_at", known) : rename.is("updated_at", null);
      const { data: renamed, error } = await rename.select("updated_at");
      if (error) {
        console.warn("Rename session failed:", error);
        return;
      }
      if (hasVersion && (!renamed || renamed.length === 0)) {
        markConflict(sessionId); // un'altra scheda ha modificato la sessione: niente rinomina sopra la sua versione
        return;
      }
      rememberVersion(sessionId, renamed?.[0]?.updated_at); // la rinomina cambia updated_at: non è un conflitto con noi stessi
      await loadSessions();
    },
    [userId, loadSessions],
  );

  // Aggiorna i campi anagrafici di un paziente (es. ID/codice = anonymizer_patient_id).
  const updatePatient = useCallback(
    async (
      patientId: string,
      updates: Partial<Pick<Patient, "patient_name" | "first_name" | "last_name" | "anonymizer_patient_id">>,
    ) => {
      if (!userId) return false;
      const { error } = await supabase
        .from("patients")
        .update(updates)
        .eq("id", patientId)
        .eq("user_id", userId);
      if (error) {
        console.warn("Update patient failed:", error);
        return false;
      }
      await loadPatients();
      return true;
    },
    [userId, loadPatients],
  );

  return useStable({
    patients,
    sessions,
    loadPatients,
    loadSessions,
    currentSessionId,
    setCurrentSessionId,
    currentPatientDbId,
    setCurrentPatientDbId,
    patientName,
    setPatientName,
    isSaving,
    createPatient,
    createSession,
    loadSessionFull,
    latestSessionIdForPatient,
    listSessionsForPatient,
    getSessionMeta,
    conflictSid,
    markConflict,
    saveSession,
    updateSessionColumn,
    archivePatient,
    deletePatient,
    updatePatient,
    renameSession,
  });
}
