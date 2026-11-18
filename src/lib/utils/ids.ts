// Utilities per la generazione di ID persistenti e normalizzazione chiavi.

// Genera un ID univoco per nuovi record (pazienti, sessioni, documenti).
export function generateId(): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let id = "";
  for (let i = 0; i < 16; i++) {
    id += chars[Math.floor(Math.random() * chars.length)];
  }
  return `${Date.now().toString(36)}_${id}`;
}

// Genera un ID deterministico (hash) per un documento basato su patientId + filename.
// Stesso algoritmo della SQL function _didi_persistent_doc_id (migration 20260612100001).
// Usato sia lato client che server per garantire ID consistenti.
export function makePersistentDocumentId(patientId: string, fileName: string, fileId?: string): string {
  const source = `${patientId}:${fileName || fileId || "document"}`.toLowerCase();
  let hash = 0;
  for (let i = 0; i < source.length; i++) {
    hash = ((hash << 5) - hash + source.charCodeAt(i)) | 0;
  }
  return `doc_${Math.abs(hash).toString(36)}`;
}

// Normalizza una chiave per il matching (lowercase + trim).
// Usato per il raggruppamento pazienti e il match di file names nelle citation.
export function normalizeKey(value: any): string {
  return String(value || "").trim().toLowerCase();
}
