// T0.6 — scenari riutilizzabili per i test (nessun dato reale). Usano il Supabase finto di fakeSupabase.ts.
import { vi } from "vitest";

/** Promessa che si risolve/rifiuta a mano: per le risposte POSTICIPATE (es. analisi in volo mentre si cambia paziente). */
export function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Un fisioterapista con DUE pazienti (il caso di isolamento fra pazienti/sessioni). */
export const TWO_PATIENTS = {
  user: { id: "user-a", email: "anna@test.it", name: "Anna Verdi" },
  patients: [
    { id: "p1", patient_name: "Mario Rossi", anonymizer_patient_id: "PZ-001" },
    { id: "p2", patient_name: "Luisa Gialli", anonymizer_patient_id: "PZ-002" },
  ],
} as const;

/** Orologio finto per l'autosave e i timeout: tempo e timer controllati dal test. Restituisce `restore`. */
export function useFakeClock(start = "2026-10-16T09:00:00Z") {
  vi.useFakeTimers({ shouldAdvanceTime: false });
  vi.setSystemTime(new Date(start));
  return {
    /** Fa passare `ms` (timer compresi) e lascia girare le promesse. */
    advance: (ms: number) => vi.advanceTimersByTimeAsync(ms),
    restore: () => vi.useRealTimers(),
  };
}
