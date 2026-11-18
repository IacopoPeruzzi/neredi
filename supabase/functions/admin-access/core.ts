// admin-access: logica delle decisioni sulle richieste di accesso (T7.9). Senza import: si prova offline con Vitest.
// Stati di `access_requests`: in attesa (approved=false, rejected_at nullo) · approvato (approved=true) · rifiutato (rejected_at valorizzato).
//   approva  : in attesa o rifiutato → approvato
//   rifiuta  : in attesa             → rifiutato
//   revoca   : approvato             → IN ATTESA (non rifiutato: i dati restano, si può riapprovare con un clic)
// Ogni transizione è un UPDATE condizionato allo stato di partenza: due admin che cliccano insieme non si pestano i piedi.
// Interruttore «accesso aperto» (T7.12): `list` ne restituisce lo stato; `set_open` lo accende («24h» o «indefinite», sempre esplicito: nessun
// valore predefinito, così un clic distratto non apre a tempo indeterminato) o lo spegne. La scadenza e il «effettivo» li calcola il DATABASE.

export type AccessRow = {
  user_id: string;
  email: string;
  approved: boolean;
  requested_at: string;
  decided_at: string | null;
  rejected_at: string | null;
};
export type AccessFrom = "pending" | "approved" | "not_approved";
export type AccessPatch = { approved: boolean; rejected_at: string | null; decided_at: string };

/** Stato dell'interruttore: `effective` = aperto adesso (open e non scaduto), `revision` = +1 a ogni operazione applicata: entrambi dal database. */
export type AccessSettings = { open: boolean; open_until: string | null; effective: boolean; revision: number };

/** L'interruttore non esiste su questo database (migrazione T7.12 non applicata): diverso da un errore temporaneo di lettura. */
export class SettingsMissing extends Error {}
export type SettingsStatus = "ok" | "missing" | "error";

export interface AccessDeps {
  list(): Promise<(AccessRow & { display_name: string | null })[]>;
  /** Stato dell'interruttore. Lancia `SettingsMissing` se la migrazione non è applicata, qualunque altro errore se la lettura fallisce. */
  getSettings(): Promise<AccessSettings>;
  /**
   * Scrive l'interruttore (hours: null = indeterminato, 24 = per 24 ore; spento: open=false). `expectedRevision` = la revisione che il chiamante
   * ha visto: se lo stato è cambiato nel frattempo il database NON applica (`applied: false`) e restituisce lo stato attuale.
   */
  setOpen(open: boolean, hours: 24 | null, byUserId: string, expectedRevision: number): Promise<AccessSettings & { applied: boolean }>;
  /** Righe effettivamente aggiornate (0 = utente inesistente o già in un altro stato). */
  transition(userId: string, from: AccessFrom, patch: AccessPatch): Promise<number>;
  now(): string;
}

/** Filtri SQL dello stato di partenza di ogni transizione (usati da index.ts nell'UPDATE condizionato). */
export function fromFilter(from: AccessFrom): { approved: boolean; rejectedNull: boolean } {
  return { approved: from === "approved", rejectedNull: from === "pending" };
}

/** Admin = email dell'utente autenticato in lista E confermata (un account con email non verificata non vale). */
export function isAdminUser(user: { email?: string | null; email_confirmed_at?: string | null } | null | undefined, admins: string[]): boolean {
  if (!user?.email_confirmed_at) return false;
  return admins.includes((user.email ?? "").toLowerCase().trim());
}

export type AccessResult = { status: number; body: unknown };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function runAccessAction(deps: AccessDeps, adminUserId: string, input: unknown): Promise<AccessResult> {
  const b = (input ?? {}) as { action?: unknown; userId?: unknown; open?: unknown; duration?: unknown; expected_revision?: unknown };
  if (b.action === "list") {
    const requests = await deps.list();
    // Le impostazioni sono accessorie: se non si leggono l'elenco delle richieste funziona lo stesso, ma lo si DICE: «missing» = migrazione
    // non applicata (nessun interruttore), «error» = lettura fallita adesso (il chiamante conserva l'ultimo stato confermato, non lo azzera).
    let settings: AccessSettings | null = null;
    let settings_status: SettingsStatus = "ok";
    try {
      settings = await deps.getSettings();
    } catch (e) {
      settings_status = e instanceof SettingsMissing ? "missing" : "error";
    }
    return { status: 200, body: { requests, settings, settings_status } };
  }

  if (b.action === "set_open") {
    if (typeof b.open !== "boolean") return { status: 400, body: { error: "Campo «open» (vero/falso) richiesto." } };
    // Revisione vista dal chiamante: OBBLIGATORIA (intero >= 0). Senza, la scrittura sarebbe incondizionata e una richiesta in ritardo potrebbe
    // sovrascrivere una scelta più recente; l'unica via senza revisione è il SQL Editor. Il confronto con quella attuale lo fa il database.
    const er = b.expected_revision;
    if (!(typeof er === "number" && Number.isSafeInteger(er) && er >= 0)) return { status: 400, body: { error: "Revisione dello stato mancante o non valida: ricarica la scheda." } };
    const expectedRevision = er;
    if (b.open && b.duration !== "24h" && b.duration !== "indefinite") return { status: 400, body: { error: "Scegli la durata: «24h» oppure «indefinite»." } };
    const r = await deps.setOpen(b.open, b.open && b.duration === "24h" ? 24 : null, adminUserId, expectedRevision);
    const { applied, ...settings } = r;
    return { status: 200, body: { ok: true, applied, settings } };
  }

  const action = b.action;
  if (action !== "approve" && action !== "reject" && action !== "revoke") return { status: 400, body: { error: "Azione non valida." } };
  const userId = typeof b.userId === "string" ? b.userId.trim() : "";
  if (!UUID.test(userId)) return { status: 400, body: { error: "userId non valido." } };
  // Un admin non può togliersi l'accesso da solo (resterebbe fuori dall'app e dal pannello).
  if (action === "revoke" && userId.toLowerCase() === adminUserId.toLowerCase()) return { status: 400, body: { error: "Non puoi revocare il tuo stesso accesso." } };

  const t = deps.now();
  const spec = {
    approve: { from: "not_approved" as const, patch: { approved: true, rejected_at: null, decided_at: t } },
    reject: { from: "pending" as const, patch: { approved: false, rejected_at: t, decided_at: t } },
    revoke: { from: "approved" as const, patch: { approved: false, rejected_at: null, decided_at: t } },
  }[action];
  const n = await deps.transition(userId, spec.from, spec.patch);
  if (n === 0) return { status: 409, body: { error: "La richiesta non esiste o è già in un altro stato. Aggiorna l'elenco." } };
  return { status: 200, body: { ok: true, action, userId } };
}
