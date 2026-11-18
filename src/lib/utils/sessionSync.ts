// Salvataggio "a revisione" di una sessione: si scrivono solo le colonne cambiate rispetto all'ultimo contenuto noto del
// database, e le richieste accodate si fondono (la prima che gira scrive lo stato più recente, le altre non trovano più nulla).
//
// "Cambiata" = riferimento diverso: gli array di stato (messaggi, documenti, file) sono immutabili, quindi un array nuovo è una
// modifica e lo stesso array è lo stesso contenuto. Nessun confronto profondo (i JSON possono essere grossi).

export const TRACKED_COLUMNS = ["messages", "documents_data", "files"] as const;
type Tracked = (typeof TRACKED_COLUMNS)[number];
type Columns = Partial<Record<Tracked, unknown>>;

/** Base di una sessione appena creata: nel database le tre colonne sono `[]`, quindi un array vuoto non è una modifica. */
const EMPTY = Symbol("empty");

export interface SessionSync {
  /** Sessione appena creata (colonne vuote nel database). */
  seedEmpty(sid: string): void;
  /** Dimentica lo stato di una sessione chiusa (non trattiene array grossi); alla riapertura si rifà il `seed`. */
  release(sid: string): void;
  /** Contenuto appena letto dal database (riapertura): è la base rispetto a cui si calcola cosa è "sporco". */
  seed(sid: string, columns: Columns): void;
  /**
   * Registra lo stato più recente della sessione e restituisce la scrittura da accodare. Le colonne tracciate si scrivono
   * solo se cambiate rispetto all'ultima scrittura riuscita (o al seed); le altre chiavi (`feedback`, …) si scrivono sempre.
   * Restituisce true anche quando non c'è nulla da scrivere.
   */
  request(sid: string, updates: Record<string, unknown>): () => Promise<boolean>;
}

export function createSessionSync(write: (sid: string, payload: Record<string, unknown>) => Promise<boolean>): SessionSync {
  const latest = new Map<string, Columns>();
  const saved = new Map<string, Columns>();
  // Chiavi non tracciate (feedback, …) la cui scrittura è fallita: si ritentano con la richiesta successiva.
  const failedExtras = new Map<string, Record<string, unknown>>();

  return {
    seedEmpty(sid) {
      saved.set(sid, { messages: EMPTY, documents_data: EMPTY, files: EMPTY });
      latest.delete(sid);
    },
    release(sid) {
      saved.delete(sid);
      latest.delete(sid);
    },
    seed(sid, columns) {
      saved.set(sid, { ...columns });
      latest.set(sid, { ...columns });
    },
    request(sid, updates) {
      const mine: Record<string, unknown> = {};
      const state = latest.get(sid) ?? {};
      for (const [key, value] of Object.entries(updates)) {
        if ((TRACKED_COLUMNS as readonly string[]).includes(key)) state[key as Tracked] = value;
        else mine[key] = value;
      }
      latest.set(sid, state);
      return async () => {
        const base = saved.get(sid) ?? {};
        const written: Columns = {};
        const extras = { ...(failedExtras.get(sid) ?? {}), ...mine };
        const payload: Record<string, unknown> = { ...extras };
        for (const col of TRACKED_COLUMNS) {
          const unchangedEmpty = base[col] === EMPTY && Array.isArray(state[col]) && state[col].length === 0;
          if (state[col] !== undefined && state[col] !== base[col] && !unchangedEmpty) {
            payload[col] = state[col];
            written[col] = state[col];
          }
        }
        if (Object.keys(payload).length === 0) return true;
        const ok = await write(sid, payload);
        if (ok) {
          saved.set(sid, { ...(saved.get(sid) ?? {}), ...written });
          failedExtras.delete(sid);
        } else if (Object.keys(extras).length > 0) {
          failedExtras.set(sid, extras);
        }
        return ok;
      };
    },
  };
}
