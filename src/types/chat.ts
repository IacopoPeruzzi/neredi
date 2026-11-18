// Types relativi alla chat: messaggi, feedback, fonti per citation.

export interface GroundingSource {
  title: string;
  uri: string;
}

// Esito della ricerca RAG per un turno di chat (feedback visibile all'utente).
// - hit: trovati chunk rilevanti nei documenti del paziente
// - empty: RAG attivo ma nessun chunk pertinente → usato il contesto pieno
// - unavailable: rag-search non raggiungibile / documenti non ancora indicizzati
// - off: nessun paziente attivo, RAG non interrogato
export interface RagInfo {
  status: "hit" | "empty" | "unavailable" | "off";
  count: number;
  sources?: string[];
}

export interface Message {
  role: "user" | "model";
  text: string;
  sources?: GroundingSource[];
  searchHtml?: string;
  searchSummary?: string;
  isSearching?: boolean;
  ragInfo?: RagInfo;
  /** Identificativo stabile di una risposta consegnata fuori dalla chat corrente: una riconsegna ritentata non la duplica. */
  replyId?: string;
  /** Il messaggio è un errore AI retryable: mostra pulsante "Riprova". */
  retryable?: boolean;
  /**
   * Nota di sistema (non scritta né dall'utente né dal modello): un evento della
   * sessione, es. l'aggiunta di un documento a conversazione in corso. Ha `role:
   * "user"` perché per il modello è informazione che arriva dall'ambiente, e il suo
   * `text` entra nella memoria della chat; la UI però la disegna come nota, non
   * come bolla, e "Rigenera" la salta (non è una domanda da re-inviare).
   */
  kind?: "system-note";
  /** Nomi dei documenti aggiunti (solo per kind "system-note"). */
  noteFiles?: string[];
  /** Istante dell'evento, ISO (solo per kind "system-note"). */
  noteAt?: string;
}

export interface Feedback {
  rating: "positive" | "negative" | null;
  comment: string;
}
