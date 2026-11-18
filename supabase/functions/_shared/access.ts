// Fase 7 (T7.5, S10): controllo di approvazione per le Edge Function.
// Chiede al database `public.is_approved()` CON IL JWT DELL'UTENTE: la fonte di verità è una sola (la stessa delle policy RLS)
// e la funzione non ha bisogno della service role. Chiusa per difetto: errore, risposta inattesa o eccezione = nessun accesso.
// Senza import (solo tipi strutturali) così si prova offline con Vitest; il client lo costruisce ogni funzione.

export type ApprovalClient = {
  rpc: (fn: "is_approved") => PromiseLike<{ data: unknown; error: unknown }>;
};

export type ApprovalStatus = "approved" | "denied" | "error";

export async function approvalStatus(client: ApprovalClient): Promise<ApprovalStatus> {
  try {
    const { data, error } = await client.rpc("is_approved");
    if (error) return "error";
    return data === true ? "approved" : data === false ? "denied" : "error";
  } catch {
    return "error";
  }
}

/** `null` se l'utente è approvato; altrimenti la risposta da restituire (403 = non approvato, 503 = verifica non riuscita). */
export async function denyIfNotApproved(
  client: ApprovalClient,
  respond: (body: unknown, status: number) => Response,
  fnName: string,
): Promise<Response | null> {
  const s = await approvalStatus(client);
  if (s === "approved") return null;
  if (s === "denied") return respond({ error: "Accesso non ancora approvato.", code: "access_not_approved" }, 403);
  console.error(`[${fnName}] verifica di approvazione non riuscita (chiuso per difetto)`);
  return respond({ error: "Verifica dell'accesso non riuscita. Riprova tra poco.", code: "access_check_failed" }, 503);
}
