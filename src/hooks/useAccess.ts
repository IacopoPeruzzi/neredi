// Hook: la mia richiesta di accesso è stata approvata? (Fase 7, T7.1; interruttore «accesso aperto» T7.12)
// Una sola chiamata a `access_status()` (stessa regola di is_approved(): tiene conto anche dell'interruttore «accesso aperto»);
// se la funzione non esiste ancora (migrazione T7.12 non applicata) ripiega sulla vecchia select di 2 colonne sulla PROPRIA riga
// di `access_requests`, così un ordine di deploy sbagliato non chiude fuori tutti. Nessun polling: si ricontrolla solo su richiesta
// (pulsante) o quando la scheda torna visibile, al massimo una volta ogni FOCUS_RECHECK_MIN_MS. Chiuso per default:
// nessuna riga, errore di lettura o richiesta rifiutata NON aprono mai l'app (il vero blocco è lato server, T7.2–T7.5).
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/external";

export type AccessStatus = "checking" | "approved" | "pending" | "rejected" | "error";

export const FOCUS_RECHECK_MIN_MS = 30_000;

// PostgREST: funzione assente dalla cache dello schema (PGRST202, HTTP 404) o non definita in Postgres (42883).
function isMissingFunction(error: { code?: string } | null | undefined): boolean {
  return error?.code === "PGRST202" || error?.code === "42883";
}

export function useAccess(userId: string) {
  const [status, setStatus] = useState<AccessStatus>("checking");
  const [rechecking, setRechecking] = useState(false);
  const inFlight = useRef(false);
  const lastCheck = useRef(0);
  const approved = status === "approved";

  const check = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    lastCheck.current = Date.now();
    setRechecking(true);
    let next: AccessStatus;
    try {
      const { data, error } = await supabase.rpc("access_status");
      if (isMissingFunction(error)) {
        // Ripiego (migrazione T7.12 non ancora applicata): comportamento di prima, senza interruttore.
        const legacy = await supabase.from("access_requests").select("approved,rejected_at").eq("user_id", userId).maybeSingle();
        if (legacy.error) next = "error";
        else if (legacy.data?.rejected_at) next = "rejected";
        else next = legacy.data?.approved === true ? "approved" : "pending";
      } else if (error) {
        next = "error";
      } else if (
        data &&
        typeof data === "object" &&
        typeof (data as { approved?: unknown }).approved === "boolean" &&
        typeof (data as { rejected?: unknown }).rejected === "boolean"
      ) {
        // Entrambi i campi devono essere booleani veri: un campo mancante o di altro tipo non si interpreta (chiuso per difetto).
        const st = data as { approved: boolean; rejected: boolean };
        next = st.rejected ? "rejected" : st.approved ? "approved" : "pending";
      } else {
        next = "error"; // risposta inattesa: non si può verificare, quindi non si apre
      }
    } catch {
      next = "error";
    }
    inFlight.current = false;
    setStatus(next); // dopo lo smontaggio è un no-op in React 19: niente guardia
    setRechecking(false);
  }, [userId]);

  useEffect(() => {
    void check();
  }, [check]);

  // Approvato: niente più controlli (la revoca la fa rispettare il server a ogni richiesta).
  useEffect(() => {
    if (approved) return;
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastCheck.current >= FOCUS_RECHECK_MIN_MS) void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [approved, check]);

  return { status, rechecking, recheck: check };
}
