// Hook: gestione documenti (upload, Drive integration, processing).
// Chiama le edge functions Supabase drive-upload/drive-download/drive-delete.

import { useStable } from "./useStable";
import { useState, useCallback, useRef } from "react";
import { supabase, SUPABASE_URL } from "@/integrations/supabase/external";
import type { Json } from "@/integrations/supabase/database-external";
import { generateId } from "@/lib/utils/ids";
import { computeSHA256 } from "@/lib/utils/hash";
import { createByteCache } from "@/lib/utils/byteCache";
import type { FileData, DocumentAnalysis, PatientDocumentRecord, ExtractedField } from "@/types";
import { applyItemEdit } from "@/lib/utils/analyses";

/** Tetto della cache dei documenti Drive: ~40 milioni di caratteri base64 (≈ 30 MB di file, ≈ 80 MB di RAM). */
const DRIVE_CACHE_MAX_CHARS = 40_000_000;

export function useDocuments(userId: string | null) {
  const [files, setFiles] = useState<FileData[]>([]);
  const [documentsData, setDocumentsData] = useState<DocumentAnalysis[]>([]);
  const [patientDocuments, setPatientDocuments] = useState<PatientDocumentRecord[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<string>("");
  // Cache in memoria dei documenti già scaricati da Drive (per driveFileId), con tetto di dimensione: riaprire lo stesso PDF,
  // ri-analizzarlo o esportarlo nella stessa sessione di lavoro non lo riscarica (T3.6). Solo RAM, sparisce col workspace
  // (cioè al logout): nessun dato clinico scritto nel browser. Le richieste identiche in corso si fondono.
  const driveCache = useRef(createByteCache(DRIVE_CACHE_MAX_CHARS)).current;
  const driveInFlight = useRef(new Map<string, Promise<string | null>>());
  // Generazione per file: cresce quando il file viene ricaricato o cancellato. Un download partito prima non può più
  // rimettere in cache (né consegnare) byte superati.
  const driveGen = useRef(new Map<string, number>());
  const invalidateDrive = useCallback(
    (driveFileId: string) => {
      driveGen.current.set(driveFileId, (driveGen.current.get(driveFileId) ?? 0) + 1);
      driveInFlight.current.delete(driveFileId);
      driveCache.delete(driveFileId);
    },
    [driveCache],
  );

  // Carica documenti per un paziente
  const loadPatientDocuments = useCallback(
    async (patientId: string) => {
      if (!userId) return;
      // Solo metadati: NON caricare i jsonb pesanti (document_data, file_data,
      // chunks_data, analysis_chunks contengono il base64 del file e l'analisi
      // completa). Pullarli per ogni documento di un paziente è il principale
      // costo di egress; questi blob si caricano on-demand dalla singola sessione.
      const { data, error } = await supabase
        .from("patient_documents")
        .select(
          "id, patient_id, patient_name, file_name, doc_type, drive_file_id, drive_web_view_link, drive_mime_type, drive_size_bytes, analysis_status, created_at, updated_at",
        )
        .eq("patient_id", patientId)
        .eq("user_id", userId)
        .order("created_at", { ascending: false });
      if (!error && data) setPatientDocuments(data as unknown as PatientDocumentRecord[]);
    },
    [userId],
  );

  // Aggiungi file da input (base64). Calcola anche il SHA-256 del contenuto per il
  // dedup reale (stesso contenuto = stesso hash, a prescindere dal nome).
  const addFile = useCallback(
    async (file: File): Promise<FileData | null> => {
      const contentHash = await computeSHA256(file).catch(() => undefined);
      return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => {
          const base64 = (reader.result as string).split(",")[1] || "";
          const fileData: FileData = {
            id: generateId(),
            name: file.name,
            mimeType: file.type || "application/octet-stream",
            data: base64,
            previewUrl: URL.createObjectURL(file),
            contentHash,
            status: "pending",
          };
          setFiles((prev) => [...prev, fileData]);
          resolve(fileData);
        };
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(file);
      });
    },
    [],
  );

  // Cerca un documento già presente per QUESTO paziente con lo stesso content_hash
  // (duplicato reale di contenuto). Per-paziente: pazienti diversi con file omonimi
  // NON sono considerati duplicati. Ritorna il record esistente o null.
  const findDuplicateByHash = useCallback(
    async (
      patientId: string,
      contentHash: string,
    ): Promise<{ id: string; fileName: string; driveFileId: string | null } | null> => {
      if (!userId || !contentHash) return null;
      const { data, error } = await supabase
        .from("patient_documents")
        .select("id, file_name, drive_file_id")
        .eq("user_id", userId)
        .eq("patient_id", patientId)
        .eq("content_hash", contentHash)
        .maybeSingle();
      if (error || !data) return null;
      return { id: data.id, fileName: data.file_name, driveFileId: data.drive_file_id };
    },
    [userId],
  );

  // Cerca un documento del paziente per nome file (case-insensitive) direttamente su DB.
  // Serve alle citazioni in chat: il RAG indicizza TUTTI i documenti del paziente, quindi
  // il modello può citare file caricati in sessioni precedenti, assenti dallo stato locale
  // `files`/`documentsData` della sessione corrente.
  const findPatientDocumentByName = useCallback(
    async (patientId: string, fileName: string): Promise<PatientDocumentRecord | "ambiguous" | null> => {
      if (!userId || !fileName) return null;
      // Escape dei wildcard LIKE (%, _): i nomi file contengono spesso underscore.
      const escaped = fileName.replace(/([\\%_])/g, "\\$1");
      const { data, error } = await supabase
        .from("patient_documents")
        .select("id, file_name, drive_file_id, drive_web_view_link, drive_mime_type")
        .eq("user_id", userId)
        .eq("patient_id", patientId)
        .ilike("file_name", escaped)
        // Ordine deterministico e 2 righe bastano per accorgersi di un omonimo (T4.8): mai "il primo che capita".
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .limit(2);
      if (error) {
        console.warn("Lookup documento per citazione fallito:", error);
        return null;
      }
      if ((data?.length ?? 0) > 1) return "ambiguous";
      const row = data?.[0];
      if (!row) return null;
      return {
        id: row.id,
        fileName: row.file_name ?? undefined,
        driveFileId: row.drive_file_id ?? undefined,
        driveWebViewLink: row.drive_web_view_link ?? undefined,
        driveMimeType: row.drive_mime_type ?? undefined,
      };
    },
    [userId],
  );

  // Upload file su Drive via edge function
  const uploadToDrive = useCallback(
    async (fileData: FileData, patientId: string, documentId: string): Promise<{ fileId: string; webViewLink: string } | null> => {
      const session = await supabase.auth.getSession();
      const token = session.data.session?.access_token;
      if (!token) {
        console.warn("No auth token for drive upload");
        return null;
      }

      const formData = new FormData();
      formData.append("patientId", patientId);
      formData.append("documentId", documentId);

      const blob = base64ToBlob(fileData.data, fileData.mimeType);
      formData.append("file", blob, fileData.name);

      try {
        const resp = await fetch(
          `${SUPABASE_URL}/functions/v1/drive-upload`,
          {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
            body: formData,
          },
        );
        if (!resp.ok) {
          const err = await resp.json();
          console.warn("Drive upload failed:", err);
          return null;
        }
        const result = await resp.json();
        invalidateDrive(result.fileId); // un file ricaricato con lo stesso id non deve servire la copia vecchia
        return { fileId: result.fileId, webViewLink: result.webViewLink };
      } catch (e) {
        console.warn("Drive upload error:", e);
        return null;
      }
    },
    [invalidateDrive],
  );

  // Scarica un file da Drive via edge function (stream → blob → salvataggio locale).
  const downloadFromDrive = useCallback(
    async (driveFileId: string, fileName: string): Promise<boolean> => {
      const session = await supabase.auth.getSession();
      const token = session.data.session?.access_token;
      if (!token) return false;
      try {
        // Già scaricato in questa sessione di lavoro? Si riusa la copia in memoria (nessuna richiesta, nessun egress).
        const cached = driveCache.get(driveFileId);
        let blob: Blob;
        if (cached !== undefined) {
          blob = base64ToBlob(cached, "application/octet-stream");
        } else {
          const resp = await fetch(
            `${SUPABASE_URL}/functions/v1/drive-download?fileId=${encodeURIComponent(driveFileId)}`,
            { headers: { Authorization: `Bearer ${token}` } },
          );
          if (!resp.ok) {
            console.warn("Drive download failed:", resp.status);
            return false;
          }
          blob = await resp.blob();
        }
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName || "documento";
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        return true;
      } catch (e) {
        console.warn("Drive download error:", e);
        return false;
      }
    },
    [driveCache],
  );

  // Scarica un file da Drive e ne restituisce il base64 IN-APP (senza download nel browser).
  // Usato per il lazy-loading: le sessioni non persistono più il base64 in DB (solo driveFileId),
  // quindi preview/ri-analisi/export ri-scaricano i byte da Drive on-demand.
  const downloadBase64 = useCallback(
    async (driveFileId: string): Promise<string | null> => {
      const session = await supabase.auth.getSession();
      const token = session.data.session?.access_token;
      if (!token) return null;
      const gen = driveGen.current.get(driveFileId) ?? 0;
      try {
        const resp = await fetch(
          `${SUPABASE_URL}/functions/v1/drive-download?fileId=${encodeURIComponent(driveFileId)}`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (!resp.ok) {
          console.warn("Drive fetch (base64) failed:", resp.status);
          return null;
        }
        const blob = await resp.blob();
        const b64 = await blobToBase64(blob);
        // Il file è stato ricaricato o cancellato mentre si scaricava: questi byte sono superati, non si consegnano.
        if ((driveGen.current.get(driveFileId) ?? 0) !== gen) return null;
        driveCache.set(driveFileId, b64);
        return b64;
      } catch (e) {
        console.warn("Drive fetch (base64) error:", e);
        return null;
      }
    },
    [driveCache],
  );

  const fetchDriveFileBase64 = useCallback(
    async (driveFileId: string): Promise<string | null> => {
      const cached = driveCache.get(driveFileId);
      if (cached !== undefined) return cached;
      const running = driveInFlight.current.get(driveFileId);
      if (running) return running;
      const request: Promise<string | null> = downloadBase64(driveFileId).finally(() => {
        if (driveInFlight.current.get(driveFileId) === request) driveInFlight.current.delete(driveFileId);
      });
      driveInFlight.current.set(driveFileId, request);
      return request;
    },
    [driveCache, downloadBase64],
  );

  // Ri-scarica da Drive il base64 di un file e lo rimette nello stato `files`.
  //
  // Serve perché saveSession NON persiste il binario dei file già su Drive (vedi
  // stripPersistedFileBytes): al ripristino di una sessione `data` è vuoto, quindi
  // l'anteprima non avrebbe byte da mostrare. L'idratazione è lazy — un file alla
  // volta, quando lo si apre — per non ri-scaricare l'intera cartella clinica.
  // I byte restano solo in memoria: il prossimo save li rimuove di nuovo.
  const hydrateFileData = useCallback(
    async (file: FileData): Promise<boolean> => {
      if (file.data) return true;
      if (!file.driveFileId) return false;
      // Doppio invio (StrictMode, o due pannelli sullo stesso file): `fetchDriveFileBase64` fonde le richieste in corso
      // (un solo download) e tutti i chiamanti ricevono lo stesso esito, riuscito o no.
      const b64 = await fetchDriveFileBase64(file.driveFileId);
      if (!b64) return false;
      setFiles((prev) => prev.map((f) => (f.id === file.id ? { ...f, data: b64 } : f)));
      return true;
    },
    [fetchDriveFileBase64],
  );

  // Elimina un file da Drive via edge function + rimuove il record patient_documents.
  const deleteFromDrive = useCallback(
    async (driveFileId: string, patientId?: string, documentId?: string): Promise<boolean> => {
      const session = await supabase.auth.getSession();
      const token = session.data.session?.access_token;
      if (!token) return false;
      try {
        const resp = await fetch(
          `${SUPABASE_URL}/functions/v1/drive-delete`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify({ fileId: driveFileId, patientId }),
          },
        );
        if (!resp.ok) {
          console.warn("Drive delete failed:", resp.status);
          return false;
        }
        invalidateDrive(driveFileId);
        // Rimuovi anche il record DB (se conosciamo il documentId).
        if (documentId) {
          await supabase.from("patient_documents").delete().eq("id", documentId);
          setPatientDocuments((prev) => prev.filter((d) => d.id !== documentId));
        }
        return true;
      } catch (e) {
        console.warn("Drive delete error:", e);
        return false;
      }
    },
    [invalidateDrive],
  );

  // Indicizza un documento per il RAG (chunk + contextualize + embed + insert).
  // Best-effort: in caso di errore la chat funziona comunque col contesto completo.
  const indexDocument = useCallback(
    async (params: {
      documentId: string;
      patientId: string;
      documentName: string;
      text: string;
      documentType?: string;
    }): Promise<{ ok: boolean; indexedUntil?: number }> => {
      if (!params.text?.trim()) return { ok: false };
      const session = await supabase.auth.getSession();
      const token = session.data.session?.access_token;
      if (!token) return { ok: false };
      try {
        const resp = await fetch(
          `${SUPABASE_URL}/functions/v1/index-document`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify(params),
          },
        );
        if (!resp.ok) {
          console.warn("index-document failed:", resp.status);
          return { ok: false };
        }
        const data = await resp.json();
        // `indexedUntil` arriva solo dalla versione aggiornata della funzione: se manca, nessuna dichiarazione di copertura parziale.
        return { ok: !!data?.ok, indexedUntil: typeof data?.indexedUntil === "number" ? data.indexedUntil : undefined };
      } catch (e) {
        console.warn("index-document error:", e);
        return { ok: false };
      }
    },
    [],
  );

  // Salva record patient_document nel DB
  const saveDocumentRecord = useCallback(
    async (record: {
      id: string;
      patientId: string;
      patientName?: string;
      fileName: string;
      contentHash?: string;
      documentData?: DocumentAnalysis;
      fileData?: FileData;
      driveFileId?: string;
      driveWebViewLink?: string;
      driveMimeType?: string;
      driveSizeBytes?: number;
    }) => {
      if (!userId) return false;
      const { error } = await supabase.from("patient_documents").insert({
        id: record.id,
        user_id: userId,
        patient_id: record.patientId,
        patient_name: record.patientName,
        file_name: record.fileName,
        content_hash: record.contentHash ?? null,
        // jsonb: i tipi generati Supabase espongono Json; cast al boundary DB.
        document_data: (record.documentData ?? null) as unknown as Json,
        file_data: (record.fileData ?? null) as unknown as Json,
        drive_file_id: record.driveFileId,
        drive_web_view_link: record.driveWebViewLink,
        drive_mime_type: record.driveMimeType,
        drive_size_bytes: record.driveSizeBytes,
      });
      if (error) {
        // Chiave duplicata sullo stesso id: un tentativo precedente può essere andato a buon fine con la risposta persa.
        // È un successo solo se il record esistente è davvero questo (stesso utente/paziente/file su Drive).
        if ((error as { code?: string }).code === "23505") {
          const { data: existing } = await supabase
            .from("patient_documents")
            .select("id, patient_id, drive_file_id")
            .eq("id", record.id)
            .eq("user_id", userId)
            .maybeSingle();
          const row = existing as { patient_id?: string; drive_file_id?: string | null } | null;
          if (row && row.patient_id === record.patientId && (row.drive_file_id ?? undefined) === record.driveFileId) return true;
        }
        console.warn("Save document record failed:", error);
        return false;
      }
      return true;
    },
    [userId],
  );

  // Sostituzione di un duplicato (T4.3): il nuovo record ha lo stesso `content_hash` del vecchio e il vincolo unique
  // (patient_id, content_hash) impedisce che coesistano. Il nuovo si salva quindi SENZA hash; solo dopo aver cancellato il
  // vecchio gli si assegna l'hash. Il vecchio non viene mai modificato: un'interruzione a metà lascia due documenti (nulla
  // di perso), mai un paziente senza nessuno dei due.
  const setDocumentHash = useCallback(
    async (documentId: string, hash: string): Promise<boolean> => {
      if (!userId) return false;
      const { error } = await supabase.from("patient_documents").update({ content_hash: hash }).eq("id", documentId).eq("user_id", userId);
      if (error) console.warn("Set document hash failed:", error);
      return !error;
    },
    [userId],
  );

  // Elimina il record di un documento (overwrite duplicato): rimuove patient_documents,
  // document_texts e document_chunks (RAG) associati. Best-effort sul Drive: il file
  // resta (sovrascrivibile dallo stesso documentId al re-upload con lo stesso nome).
  const deleteDocumentRecord = useCallback(
    async (documentId: string) => {
      if (!userId) return;
      await supabase.from("document_chunks").delete().eq("document_id", documentId);
      await supabase.from("document_texts").delete().eq("document_id", documentId);
      await supabase.from("patient_documents").delete().eq("id", documentId).eq("user_id", userId);
    },
    [userId],
  );

  // ── Cache testo estratto/OCR (tabella document_texts) ─────────────────────
  // Evita di rifare l'OCR (chiamate vision costose) quando si ri-analizza o si
  // riapre lo stesso documento: il testo estratto viene salvato una volta e riusato.

  // Legge il testo già estratto per un documento (null se non in cache).
  const getCachedDocumentText = useCallback(async (documentId: string): Promise<string | null> => {
    const { data, error } = await supabase
      .from("document_texts")
      .select("extracted_text")
      .eq("document_id", documentId)
      .maybeSingle();
    if (error || !data) return null;
    return data.extracted_text || null;
  }, []);

  // Salva (upsert) il testo estratto per un documento. Best-effort.
  const saveDocumentText = useCallback(
    async (documentId: string, text: string) => {
      if (!userId || !text.trim()) return false;
      const { error } = await supabase
        .from("document_texts")
        .upsert(
          { document_id: documentId, user_id: userId, extracted_text: text, updated_at: new Date().toISOString() },
          { onConflict: "document_id" },
        );
      if (error) {
        console.warn("Save document text failed:", error);
        return false;
      }
      return true;
    },
    [userId],
  );

  // File la cui analisi è stata annullata (eliminati o sovrascritti mentre erano in
  // elaborazione). `analyzeDocuments` interroga questo set: un file annullato non
  // produce risultati e non fa avanzare il progresso. Il set non viene mai svuotato:
  // gli id sono unici, e un'analisi ancora in volo deve restare annullata per sempre.
  const cancelledAnalysisRef = useRef<Set<string>>(new Set());
  const isAnalysisCancelled = useCallback((fileId: string) => cancelledAnalysisRef.current.has(fileId), []);
  const cancelAnalysis = useCallback((fileId: string) => {
    cancelledAnalysisRef.current.add(fileId);
    // Se l'analisi era già finita, il documento è in validazione: va tolto anche da lì,
    // altrimenti resta un documento fantasma senza file corrispondente.
    setDocumentsData((prev) => prev.filter((d) => d.fileId !== fileId));
  }, []);

  // Rimuovi file locale
  const removeFile = useCallback(
    (fileId: string) => {
      cancelAnalysis(fileId);
      setFiles((prev) => {
        const file = prev.find((f) => f.id === fileId);
        if (file?.previewUrl) URL.revokeObjectURL(file.previewUrl);
        return prev.filter((f) => f.id !== fileId);
      });
    },
    [cancelAnalysis],
  );

  // Pulisci tutti i file
  const clearFiles = useCallback(() => {
    files.forEach((f) => {
      if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
    });
    setFiles([]);
    setDocumentsData([]);
  }, [files]);

  // ── Editing dei parametri estratti (fase di validazione) ──────────────────

  // Aggiorna un campo (category/value/source) di un parametro estratto.
  const updateDocItem = useCallback(
    (fileId: string, itemId: string, field: ExtractedField, value: string) => {
      setDocumentsData((prev) =>
        prev.map((doc) =>
          doc.fileId === fileId
            ? { ...doc, data: doc.data.map((it) => (it.id === itemId ? applyItemEdit(it, field, value) : it)) }
            : doc,
        ),
      );
    },
    [],
  );

  // Aggiunge un parametro vuoto al documento.
  const addDocItem = useCallback((fileId: string) => {
    setDocumentsData((prev) =>
      prev.map((doc) =>
        doc.fileId === fileId
          ? { ...doc, data: [...doc.data, { id: generateId(), category: "", value: "", source: "", manual: true }] }
          : doc,
      ),
    );
  }, []);

  // Rimuove un parametro dal documento.
  const removeDocItem = useCallback((fileId: string, itemId: string) => {
    setDocumentsData((prev) =>
      prev.map((doc) =>
        doc.fileId === fileId ? { ...doc, data: doc.data.filter((it) => it.id !== itemId) } : doc,
      ),
    );
  }, []);

  // Aggiorna la sintesi discorsiva di un documento.
  const updateDocSummary = useCallback((fileId: string, summary: string) => {
    setDocumentsData((prev) => prev.map((doc) => (doc.fileId === fileId ? { ...doc, summary } : doc)));
  }, []);

  // "Sigilla" o riapre un documento: isValidated true/false + timestamp.
  const toggleValidation = useCallback((fileId: string) => {
    setDocumentsData((prev) =>
      prev.map((doc) =>
        doc.fileId === fileId
          ? {
              ...doc,
              isValidated: !doc.isValidated,
              lastValidatedAt: !doc.isValidated ? new Date().toISOString() : doc.lastValidatedAt,
            }
          : doc,
      ),
    );
  }, []);

  return useStable({
    files,
    setFiles,
    documentsData,
    setDocumentsData,
    patientDocuments,
    loadPatientDocuments,
    isUploading,
    setIsUploading,
    uploadProgress,
    setUploadProgress,
    addFile,
    uploadToDrive,
    downloadFromDrive,
    fetchDriveFileBase64,
    hydrateFileData,
    deleteFromDrive,
    indexDocument,
    getCachedDocumentText,
    saveDocumentText,
    findDuplicateByHash,
    findPatientDocumentByName,
    deleteDocumentRecord,
    setDocumentHash,
    saveDocumentRecord,
    removeFile,
    cancelAnalysis,
    isAnalysisCancelled,
    clearFiles,
    updateDocItem,
    addDocItem,
    removeDocItem,
    updateDocSummary,
    toggleValidation,
  });
}

// Helper: converti base64 in Blob
function base64ToBlob(base64: string, mimeType: string): Blob {
  const byteChars = atob(base64);
  const byteArrays: Uint8Array[] = [];
  for (let offset = 0; offset < byteChars.length; offset += 1024) {
    const slice = byteChars.slice(offset, offset + 1024);
    const byteNumbers = new Array(slice.length);
    for (let i = 0; i < slice.length; i++) {
      byteNumbers[i] = slice.charCodeAt(i);
    }
    byteArrays.push(new Uint8Array(byteNumbers));
  }
  return new Blob(byteArrays as BlobPart[], { type: mimeType });
}

// Helper: converti Blob in base64 puro (senza il prefisso data:...;base64,).
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}
