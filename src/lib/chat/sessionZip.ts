// Export/import di una sessione come file ZIP.
// Formato v2 (T4.5):
//   session_data.json → { version: 2, timestamp, feedback, documents, chatHistory, files: [{ id, name, mimeType, path }] }
//   original_documents/<NNN>_<nome> → i file originali (percorsi unici anche con nomi uguali)
// Formato legacy (didi_allcloud_cloudflare, senza `version`/`files`): original_documents/<nome>, senza manifesto. L'import lo
// legge ancora come prima. I documenti includono l'analisi completa (DocumentAnalysis con i parametri validati).

import JSZip from "jszip";
import { saveAs } from "file-saver";
import { generateId } from "@/lib/utils/ids";
import { sanitizeItemMetadata } from "@/lib/utils/analyses";
import type { Message, DocumentAnalysis, FileData, Feedback } from "@/types";

/** Errore di validazione di uno ZIP importato: il messaggio è leggibile e si può mostrare all'utente. */
export class ImportError extends Error {}

export interface SessionExportData {
  messages: Message[];
  documentsData: DocumentAnalysis[];
  files: FileData[];
  feedback: Feedback;
}

export interface SessionExportResult {
  /** Nomi dei file NON inclusi nello ZIP (senza byte recuperabili o con base64 non valido). */
  omitted: string[];
}

export interface SessionImportResult {
  messages: Message[];
  documentsData: DocumentAnalysis[];
  files: FileData[];
  feedback: Feedback;
}

// Converte base64 → Blob (per impacchettare i file originali nello ZIP).
function base64ToBlob(base64: string, mimeType: string): Blob {
  const byteChars = atob(base64);
  const byteNumbers = new Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) byteNumbers[i] = byteChars.charCodeAt(i);
  return new Blob([new Uint8Array(byteNumbers)], { type: mimeType });
}

const FOLDER = "original_documents";
const MAX_NAME = 120;

// Limiti dell'import (T4.6): uno ZIP è un input esterno e viene decompresso in memoria (poi diventa base64 e blob URL).
export const IMPORT_LIMITS = {
  zipBytes: 200 * 1024 * 1024, // dimensione del file ZIP
  jsonBytes: 20 * 1024 * 1024, // session_data.json decompresso
  files: 100, // documenti originali
  totalBytes: 400 * 1024 * 1024, // somma dei documenti decompressi
  messages: 5000,
  documents: 500,
};
const MB = (n: number) => `${Math.round(n / (1024 * 1024))} MB`;

/** Dimensione decompressa dichiarata dall'archivio (campo interno di JSZip, letto senza decomprimere); undefined se non disponibile. */
function declaredSize(entry: JSZip.JSZipObject): number | undefined {
  const size = (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize;
  return typeof size === "number" ? size : undefined;
}

/** Messaggi e analisi arrivano da un file esterno: si tengono solo gli elementi con la forma attesa. */
function sanitizeMessages(raw: unknown): Message[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((m): m is Message => !!m && typeof m === "object" && ((m as Message).role === "user" || (m as Message).role === "model") && typeof (m as Message).text === "string");
}
function sanitizeDocuments(raw: unknown): DocumentAnalysis[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((d): d is DocumentAnalysis => !!d && typeof d === "object" && typeof (d as DocumentAnalysis).fileId === "string" && typeof (d as DocumentAnalysis).fileName === "string")
    .map((d) => {
      const { excluded, professionalNote, failedAttempts, ...rest } = d;
      return {
        ...rest,
        data: Array.isArray(d.data) ? d.data.map((it) => (it && typeof it === "object" ? sanitizeItemMetadata(it) : it)) : [],
        summary: typeof d.summary === "string" ? d.summary : "",
        isValidated: d.isValidated === true,
        // Campi di T6.1: in un file importato valgono solo se del tipo giusto (un valore malformato non deve rompere la chat).
        ...(excluded === true ? { excluded: true } : {}),
        ...(typeof professionalNote === "string" ? { professionalNote } : {}),
        ...(typeof failedAttempts === "number" && Number.isFinite(failedAttempts) ? { failedAttempts } : {}),
      };
    });
}

/** Nome adatto a un percorso dello ZIP: niente separatori, caratteri di controllo né nomi vuoti. */
function safeName(name: string): string {
  const cleaned = name.replace(/[\\/\u0000-\u001f]/g, "_").trim().slice(0, MAX_NAME);
  return cleaned || "documento";
}

export async function exportSessionZip(data: SessionExportData): Promise<SessionExportResult> {
  const zip = new JSZip();
  const omitted: string[] = [];
  const manifest: Array<{ id: string; name: string; mimeType: string; path: string }> = [];

  const filesFolder = zip.folder(FOLDER);
  if (filesFolder) {
    for (const file of data.files) {
      // Salta i file senza byte (base64 strippato dalla sessione e non recuperabile da Drive):
      // meglio ometterli che scrivere un file da 0 byte nello ZIP — ma lo si segnala (omitted).
      if (!file.data) {
        omitted.push(file.name);
        continue;
      }
      try {
        // Prefisso numerico: due file con lo stesso nome hanno percorsi diversi e non si sovrascrivono.
        const path = `${FOLDER}/${String(manifest.length + 1).padStart(3, "0")}_${safeName(file.name)}`;
        zip.file(path, base64ToBlob(file.data, file.mimeType));
        manifest.push({ id: file.id, name: file.name, mimeType: file.mimeType, path });
      } catch {
        omitted.push(file.name); // base64 non valido: non si interrompe l'export
      }
    }
  }

  const sessionData = {
    version: 2,
    timestamp: new Date().toISOString(),
    feedback: data.feedback,
    documents: data.documentsData,
    chatHistory: data.messages,
    files: manifest,
  };
  zip.file("session_data.json", JSON.stringify(sessionData, null, 2));

  const content = await zip.generateAsync({ type: "blob" });
  saveAs(content, `NeReDi_Session_${Date.now()}.zip`);
  return { omitted };
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(",")[1] || "");
    reader.readAsDataURL(blob);
  });
}

export async function importSessionZip(file: File): Promise<SessionImportResult> {
  if (file.size > IMPORT_LIMITS.zipBytes) throw new ImportError(`ZIP troppo grande (massimo ${MB(IMPORT_LIMITS.zipBytes)}).`);
  const zip = await JSZip.loadAsync(file);

  const sessionDataFile = zip.file("session_data.json");
  if (!sessionDataFile) throw new ImportError("File session_data.json non trovato nello ZIP.");
  const jsonSize = declaredSize(sessionDataFile);
  if (jsonSize !== undefined && jsonSize > IMPORT_LIMITS.jsonBytes) throw new ImportError("session_data.json troppo grande.");
  const sessionData = JSON.parse(await sessionDataFile.async("string"));
  if (!sessionData || typeof sessionData !== "object" || Array.isArray(sessionData)) throw new ImportError("session_data.json non ha la forma attesa.");
  if (Array.isArray(sessionData.chatHistory) && sessionData.chatHistory.length > IMPORT_LIMITS.messages) throw new ImportError("Troppi messaggi nello ZIP.");
  if (Array.isArray(sessionData.documents) && sessionData.documents.length > IMPORT_LIMITS.documents) throw new ImportError("Troppe analisi nello ZIP.");

  // 1) Elenco dei documenti da leggere, ricavato SENZA decomprimere nulla.
  type Planned = { entry: JSZip.JSZipObject; name: string; mimeType: string | null; oldId: string | null };
  const planned: Planned[] = [];
  const isV2 = sessionData.version === 2 && Array.isArray(sessionData.files);
  if (isV2) {
    // v2: il manifesto dice quali file ci sono, con id originale, nome e MIME. Voci valide = tutti i campi sono stringhe non
    // vuote e il percorso sta nella cartella dei documenti (le altre si saltano).
    const valid = (sessionData.files as Array<Record<string, unknown>>).filter(
      (e): e is { id: string; name: string; mimeType: string; path: string } =>
        !!e && [e.id, e.name, e.mimeType, e.path].every((v) => typeof v === "string" && v !== "") && (e.path as string).startsWith(`${FOLDER}/`),
    );
    // Un id ripetuto renderebbe ambiguo il ricollegamento delle analisi: meglio rifiutare lo ZIP che collegare il file sbagliato.
    if (new Set(valid.map((e) => e.id)).size !== valid.length) throw new ImportError("ZIP non valido: il manifesto contiene id di file duplicati.");
    for (const e of valid) {
      const entry = zip.file(e.path);
      if (entry) planned.push({ entry, name: e.name, mimeType: e.mimeType, oldId: e.id });
    }
  } else {
    // Legacy: cartella con i soli file, senza manifesto (comportamento invariato: id casuali, MIME dal contenuto).
    zip.folder(FOLDER)?.forEach((_relativePath, entry) => {
      if (!entry.dir) planned.push({ entry, name: entry.name.split("/").pop() || "document", mimeType: null, oldId: null });
    });
  }
  if (planned.length > IMPORT_LIMITS.files) throw new ImportError(`Troppi documenti nello ZIP (massimo ${IMPORT_LIMITS.files}).`);
  // Dimensioni dichiarate dall'archivio (JSZip verifica poi che coincidano con i byte reali): se la somma supera il limite
  // si rifiuta PRIMA di decomprimere qualunque documento.
  const declaredTotal = planned.reduce((sum, p) => sum + (declaredSize(p.entry) ?? 0), 0);
  if (declaredTotal > IMPORT_LIMITS.totalBytes) throw new ImportError(`Documenti troppo grandi (massimo ${MB(IMPORT_LIMITS.totalBytes)} in totale).`);

  // 2) Lettura in sequenza, con conteggio dei byte REALI; se qualcosa va storto si liberano i blob già creati.
  const importedFiles: FileData[] = [];
  const idMap = new Map<string, string>();
  let totalBytes = 0;
  try {
    for (const p of planned) {
      const bytes = await p.entry.async("uint8array");
      totalBytes += bytes.length;
      if (totalBytes > IMPORT_LIMITS.totalBytes) throw new ImportError(`Documenti troppo grandi (massimo ${MB(IMPORT_LIMITS.totalBytes)} in totale).`);
      const blob = new Blob([bytes], p.mimeType ? { type: p.mimeType } : undefined);
      const id = generateId();
      if (p.oldId) idMap.set(p.oldId, id);
      importedFiles.push({
        id,
        name: p.name,
        mimeType: p.mimeType ?? (blob.type || "application/pdf"),
        data: await blobToBase64(blob),
        previewUrl: URL.createObjectURL(blob),
        status: "success",
      });
    }
  } catch (e) {
    for (const f of importedFiles) if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
    throw e;
  }

  // Le analisi si ricollegano ai nuovi id (solo v2: nel legacy non c'è nulla con cui ricollegarle).
  const documentsData = sanitizeDocuments(sessionData.documents).map((d) => (idMap.has(d.fileId) ? { ...d, fileId: idMap.get(d.fileId)! } : d));

  return {
    messages: sanitizeMessages(sessionData.chatHistory),
    documentsData,
    files: importedFiles,
    feedback: sessionData.feedback && typeof sessionData.feedback === "object" ? sessionData.feedback : { rating: null, comment: "" },
  };
}
