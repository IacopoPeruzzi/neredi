// Types relativi a documenti paziente (PDF, CSV, etc.).
// Usati sia in fase di upload/process che in chat e libreria documenti.

export type FileDataStatus = "pending" | "processing" | "success" | "error";

export interface FileData {
  id: string;
  name: string;
  mimeType: string;
  data: string; // Base64
  previewUrl: string;
  // ID del file su Google Drive (popolato da drive-upload).
  driveFileId?: string;
  driveWebViewLink?: string;
  /**
   * Il file è su Drive ma il suo record in `patient_documents` NON è stato salvato (T4.2): finché il record manca il file
   * non è considerato «su Drive» (`driveFileId` assente → i byte restano in sessione) e il salvataggio dei soli metadati si
   * riprova alla validazione, senza un nuovo upload.
   */
  pendingDrive?: { fileId: string; webViewLink: string };
  // Legacy: path in Supabase Storage `documents` bucket (file pre-migrazione).
  storagePath?: string;
  // SHA-256 del contenuto binario: usato per il dedup REALE (stesso contenuto),
  // indipendente dal nome del file. Calcolato all'aggiunta.
  contentHash?: string;
  extractedText?: string;
  status?: FileDataStatus;
  progress?: string;
  progressPercent?: number;
  etaText?: string;
}

/** I tre campi che il fisioterapista può correggere in validazione. */
export type ExtractedField = "category" | "value" | "source";
/** Valori di una voce prima della prima correzione. */
export interface ItemSnapshot {
  category: string;
  value: string;
  source: string;
}

export interface ExtractedItem {
  id: string;
  category: string;
  value: string;
  source: string;
  /** Valori PRIMA della prima modifica del fisioterapista (#31). Mai al modello né nell'indice RAG (`itemsForModel`, `validatedItemsText`). Assente = mai modificata (o dati vecchi). */
  original?: ItemSnapshot;
  /** Voce aggiunta a mano dal fisioterapista: non ha un «originale». */
  manual?: true;
}

export interface DocTypeData {
  tipo: "medico";
  sottotipo: string;
  confidenza: number;
}

export type DocType = DocTypeData | null;

/** Cosa è stato davvero letto di un PDF/immagine (T5.4). Assente per CSV/TXT e per le analisi salvate prima di questo campo. */
export interface ExtractionReport {
  pagesTotal: number;
  textPages: number; // pagine lette dal testo digitale
  ocrPages: number; // pagine lette con OCR riuscito
  failedPages: number[]; // pagine da leggere che NON sono state lette (OCR fallito, pagina non elaborabile)
  skippedPages: number[]; // pagine non lette per scelta (es. conferma rifiutata, annullamento)
  truncatedAtChar?: number; // T5.8
}

/**
 * Cosa chiede il fisioterapista con «Ri-analizza» (T5.14). Tutte e tre rifanno l'estrazione dell'INTERO documento e SOSTITUISCONO i dati attuali:
 *  - "none": dal testo già letto (come prima, nessuna immagine);
 *  - "all": l'AI riceve anche l'immagine di ogni pagina;
 *  - "pages": l'AI riceve anche l'immagine delle pagine indicate.
 */
export type ReanalyzeRequest = { images: "none" } | { images: "all" } | { images: "pages"; pages: number[] };

export interface DocumentAnalysis {
  fileId: string;
  fileName: string;
  summary: string;
  data: ExtractedItem[];
  isValidated: boolean;
  // Data CLINICA del documento (data del referto/prelievo/visita/atto), ISO YYYY-MM-DD
  // se determinabile. Distinta da insertedAt (timestamp di upload nel DB). Usata per
  // ordinare cronologicamente i documenti nel contesto della chat.
  documentDate?: string;
  // ESITO/CONCLUSIONE del documento quando descrive un evento con un risultato
  // (atto operatorio, lettera di dimissione, verbale di PS): es. "sanguinamento
  // controllato con causticazione", "paziente dimesso in condizioni stabili". Segnale
  // strutturato che aiuta il modello a NON dare per attivo/in corso uno stato clinico
  // che un documento più recente descrive come già risolto. undefined se non pertinente.
  esito?: string;
  insertedAt?: string;
  lastValidatedAt?: string;
  extractedText?: string;
  docType?: DocType;
  hasError?: boolean;
  extraction?: ExtractionReport;
  /** Analisi non riuscite di fila (T6.1): la 1ª abilita «Prosegui senza questo documento», dalla 3ª l'opzione è in evidenza. */
  failedAttempts?: number;
  /** Il fisioterapista ha scelto di proseguire SENZA questo documento (illeggibile): non entra nella conversazione né nell'indice. */
  excluded?: boolean;
  /** Nota del professionista sul documento escluso (facoltativa): resta nella sessione e viene data al modello; mai indicizzata. */
  professionalNote?: string;
  /** Esito dell'indicizzazione per la ricerca (T6.3): assente = completa o non ancora fatta. */
  indexing?: { status: "partial" | "failed"; detail: string };
}

export interface PatientDocumentRecord {
  id: string;
  patientId?: string;
  patientName?: string;
  fileName?: string;
  documentData?: DocumentAnalysis;
  file?: FileData;
  fullPath?: string;
  driveFileId?: string;
  driveWebViewLink?: string;
  driveMimeType?: string;
  driveSizeBytes?: number;
  updatedAt?: any;
  createdAt?: any;
}
