// Chiudere o ricaricare la scheda perde lavoro? (#12) Vero se c'è qualcosa che non è ancora al sicuro: risultati AI arrivati ma non scritti,
// un'analisi di documenti in corso in QUALUNQUE sessione, una ri-analisi o rilettura di pagine in corso. Funzione pura, provata in leaveGuard.test.ts.
export function hasWorkInFlight(o: {
  lateResults: ReadonlyMap<string, unknown>;
  lateReplies: ReadonlyMap<string, unknown>;
  /** Analisi attive per sessione (`sensingRef` di App). */
  sensing: ReadonlyMap<string, { count: number }>;
  /** Documenti con «Ri-analizza» o rilettura pagine in corso. */
  reprocessing: ReadonlySet<string>;
}): boolean {
  if (o.lateResults.size > 0 || o.lateReplies.size > 0 || o.reprocessing.size > 0) return true;
  for (const a of o.sensing.values()) if (a.count > 0) return true;
  return false;
}
