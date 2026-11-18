// Coda di scritture per chiave (es. id sessione): le scritture della stessa chiave si eseguono UNA ALLA VOLTA, nell'ordine
// in cui vengono accodate; chiavi diverse non si bloccano a vicenda.
//
// Serve a evitare che uno snapshot vecchio (autosave, salvataggio all'uscita) sovrascriva un risultato scritto dopo
// (risposta AI o analisi arrivata in ritardo), e viceversa. Una scrittura che fallisce (errore) NON blocca le successive.

export interface WriteQueue {
  /** Accoda `write` per `key`. Restituisce l'esito (true = riuscita; errore o timeout = false). */
  enqueue(key: string, write: () => Promise<boolean>): Promise<boolean>;
  /** Fine delle scritture accodate finora per `key` (undefined se non ce ne sono in corso). */
  pending(key: string): Promise<boolean> | undefined;
  /** Quante scritture sono state accodate in tutto per `key`: cambia se ne arriva una nuova. */
  seq(key: string): number;
}

/**
 * La coda segue la fine EFFETTIVA di ogni scrittura: una scrittura andata in timeout non viene scavalcata dalla successiva
 * (altrimenti, finendo dopo, potrebbe cancellarne il risultato). Il timeout (contato dall'accodamento) serve solo a chi ATTENDE
 * l'esito (logout, riapertura), che riceve `false` e prosegue. ponytail: una richiesta bloccata per sempre fermerebbe le
 * scritture successive della stessa sessione; in pratica la rete la chiude con un errore.
 */
export function createWriteQueue(timeoutMs = 30_000, onIdle?: (key: string) => void): WriteQueue {
  const tails = new Map<string, Promise<void>>();
  const counts = new Map<string, number>();

  return {
    enqueue(key, write) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      let settle!: (ok: boolean) => void;
      const result = new Promise<boolean>((r) => (settle = r));
      const timer = setTimeout(() => settle(false), timeoutMs);
      const next = (tails.get(key) ?? Promise.resolve()).then(async () => {
        let ok = false;
        try {
          ok = await write();
        } catch {
          /* ok resta false */
        }
        clearTimeout(timer);
        settle(ok);
      });
      tails.set(key, next);
      void next.then(() => {
        if (tails.get(key) !== next) return;
        tails.delete(key);
        onIdle?.(key); // niente più scritture in coda per questa chiave

      });
      return result;
    },
    pending(key) {
      const tail = tails.get(key);
      if (!tail) return undefined;
      return new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), timeoutMs);
        void tail.then(() => {
          clearTimeout(timer);
          resolve(true);
        });
      });
    },
    seq: (key) => counts.get(key) ?? 0,
  };
}
