// Formati di documento accettati e messaggi di rifiuto.
//
// L'attributo `accept` di <input type="file"> è solo un filtro del dialogo di sistema:
// il drag & drop lo scavalca, e su alcuni browser si può selezionare "tutti i file".
// Quindi la validazione VERA sta qui e va chiamata da ogni punto in cui un file entra
// nell'app (fase upload, chat, drop).
//
// DOCX/XLSX sono stati RIMOSSI il 10/07/2026: erano accettati dall'uploader ma la
// pipeline di analisi non li leggeva. `decodeTextContent` estrae testo solo dai file
// di testo, e l'estrazione PDF non li tocca: al modello arrivava un prompt con
// "[Documento binario: application/vnd...]" e nessun contenuto. Il modello produceva
// comunque una sintesi plausibile — a partire dal nulla. Meglio un rifiuto esplicito.

export const ACCEPTED_DOCUMENT_EXTENSIONS = [
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".csv",
  ".txt",
  ".md",
] as const;

// Valore per l'attributo `accept` degli <input type="file">.
export const ACCEPTED_DOCUMENT_ACCEPT_ATTR = ACCEPTED_DOCUMENT_EXTENSIONS.join(",");

// Formati esplicitamente rifiutati con un messaggio dedicato: l'utente ha un'azione
// chiara da compiere (esportare in PDF) invece di un generico "formato non supportato".
const OFFICE_EXTENSIONS = [".docx", ".doc", ".xlsx", ".xls", ".pptx", ".ppt"];

/**
 * Motivo per cui il file NON può essere caricato, oppure null se è accettato.
 * Il messaggio è pensato per essere mostrato tale e quale in un toast.
 */
export function documentRejectionReason(file: File): string | null {
  const name = (file.name || "").toLowerCase();
  // lastIndexOf(".") === -1 su un nome senza estensione: slice(-1) restituirebbe
  // l'ultima lettera del nome, che finirebbe nel messaggio d'errore ("Formato non
  // supportato (e)"). Senza punto, nessuna estensione.
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot) : "";

  if (OFFICE_EXTENSIONS.includes(ext)) {
    return `I file Office non sono supportati: NeReDi non ne legge il contenuto. Esporta "${file.name}" in PDF e ricaricalo.`;
  }
  if (!ACCEPTED_DOCUMENT_EXTENSIONS.some((accepted) => name.endsWith(accepted))) {
    const quale = ext || "file senza estensione";
    return `Formato non supportato (${quale}). Carica PDF, immagini (PNG/JPG), CSV, TXT o MD.`;
  }
  return null;
}
