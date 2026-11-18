// Scheda «Accessi» del pannello admin (T7.9): richieste di accesso in attesa / approvate / rifiutate.
// Passa dalla Edge Function `admin-access` (service role + verifica admin sul JWT). Revoca = l'utente torna «in attesa».
// In cima: l'interruttore «accesso aperto» (T7.12). Acceso, ogni utente con Google (email confermata) risulta approvato tranne i rifiutati;
// «per 24 ore» si spegne da solo (lo decide il database), «a tempo indeterminato» resta finché non lo chiudi.
import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/external";
import { ConfirmDialogComponent } from "@/components/shared/ConfirmDialog";

export interface AccessRequestRow {
  user_id: string;
  email: string;
  display_name: string | null;
  approved: boolean;
  requested_at: string;
  decided_at: string | null;
  rejected_at: string | null;
}
type Action = "approve" | "reject" | "revoke";
export interface AccessSettings {
  open: boolean;
  open_until: string | null;
  /** Aperto adesso (open e non scaduto): lo calcola il database. */
  effective: boolean;
  /** +1 a ogni operazione applicata (assegnata dal database): ogni scrittura dice quale revisione ha visto e si applica solo se è ancora quella. */
  revision: number;
}
type OpenDuration = "24h" | "indefinite";

const btn = "px-3 py-1.5 rounded-lg text-xs font-semibold transition disabled:opacity-50";
const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" }) : "—");

/** Il server ha RISPOSTO con un errore (quindi la richiesta non ha lasciato effetti incerti); timeout e errori di rete NO. */
class ServerError extends Error {}
/** Scaduto il tempo; `sent` dice se la richiesta era già partita (se no, non partirà mai: nessuna incertezza). */
class CallTimeout extends Error {
  constructor(message: string, readonly sent: boolean) {
    super(message);
  }
}
/** Dopo una scrittura inviata senza conferma (timeout/rete) l'operazione può completarsi in ritardo sul server: lo stato si riverifica dopo questo tempo. */
export const SETTLE_MS = 20_000;

/** Tempo massimo di una chiamata a admin-access: senza, una risposta che non arriva bloccherebbe l'interfaccia (le operazioni non si sovrappongono). */
export const CALL_TIMEOUT_MS = 15_000;

export default function AdminAccess({
  supabaseUrl,
  onChanged,
  onOpenChange,
  timeoutMs = CALL_TIMEOUT_MS,
  settleMs = SETTLE_MS,
}: {
  supabaseUrl: string;
  onChanged?: (pending: number) => void;
  onOpenChange?: (open: boolean) => void;
  timeoutMs?: number;
  settleMs?: number;
}) {
  const [rows, setRows] = useState<AccessRequestRow[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState<AccessRequestRow | null>(null);
  // null = non disponibile (migrazione T7.12 non applicata); undefined = non ancora letto.
  const [settings, setSettings] = useState<AccessSettings | null | undefined>(undefined);
  const [confirmOpen, setConfirmOpen] = useState<OpenDuration | null>(null);
  // Un «Aggiorna» lento non deve sovrascrivere uno stato più recente (es. un'apertura appena confermata): ogni lettura e ogni scrittura
  // prende un numero d'ordine (la rilettura dopo una scrittura è sempre più recente di ogni lettura già in volo), e una risposta che non è l'ultima viene scartata.
  const generation = useRef(0);
  const [settingsNote, setSettingsNote] = useState("");
  // Scrittura inviata senza conferma (timeout/rete/gateway): finché non passa il tempo di assestamento lo stato mostrato può non essere quello vero.
  // Nessuna operazione può però sovrascrivere per errore la precedente: ogni scrittura porta la revisione vista e il database la rifiuta se è cambiata.
  const [settling, setSettling] = useState(false);

  const call = useCallback(
    async (body: Record<string, unknown>) => {
      // Il limite di tempo copre l'INTERA operazione (anche la lettura della sessione di Auth), non solo la fetch: se scade, la richiesta
      // viene annullata e una `getSession()` che finisse in ritardo non la avvia più.
      const ctrl = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let sent = false;
      const expired = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          ctrl.abort();
          reject(new CallTimeout("Il server non ha risposto in tempo. Premi «Aggiorna» per verificare lo stato.", sent));
        }, timeoutMs);
      });
      const run = (async () => {
        const { data: { session } } = await supabase.auth.getSession();
        if (ctrl.signal.aborted) throw new Error("Operazione scaduta."); // scaduta mentre si aspettava Auth: non si invia nulla
        sent = true;
        const res = await fetch(`${supabaseUrl}/functions/v1/admin-access`, {
          method: "POST",
          headers: { Authorization: `Bearer ${session?.access_token || ""}`, "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: ctrl.signal,
        });
        const data = await res.json().catch(() => ({}));
        // Definitivo = il server ha risposto con un errore applicativo (4xx, o 500 della funzione stessa). 502/503/504 arrivano dal gateway:
        // la richiesta può essere arrivata alla funzione, quindi NON sono definitivi (trattati come incerti nelle scritture).
        if (!res.ok) throw res.status < 500 || res.status === 500 ? new ServerError(data.error || "Operazione non riuscita.") : new Error(data.error || `Il server non ha risposto correttamente (${res.status}).`);
        return data;
      })();
      run.catch(() => {}); // se vince la scadenza, un rifiuto tardivo di `run` non deve restare non gestito
      try {
        return await Promise.race([run, expired]);
      } finally {
        clearTimeout(timer);
      }
    },
    [supabaseUrl, timeoutMs],
  );

  /** `ok` = elenco riletto; `verified` = anche lo stato dell'interruttore è stato riletto (non «errore temporaneo»). */
  const load = useCallback(async (): Promise<{ ok: boolean; verified: boolean }> => {
    const mine = ++generation.current;
    setError("");
    try {
      const data = await call({ action: "list" });
      if (mine !== generation.current) return { ok: true, verified: false }; // risposta vecchia, scartata: NON conta come verifica
      const list = data.requests as AccessRequestRow[];
      setRows(list);
      onChanged?.(list.filter((r) => !r.approved && !r.rejected_at).length);
      const verified = data.settings_status !== "error";
      if (!verified) {
        // Impostazioni non leggibili adesso (errore temporaneo): si CONSERVA l'ultimo stato confermato, non si azzera né si dichiara «assente».
        setSettingsNote("Non riesco a leggere lo stato dell'interruttore «accesso aperto» (errore temporaneo): quello mostrato è l'ultimo confermato. Premi «Aggiorna» per riprovare.");
      } else {
        setSettingsNote("");
        const st = (data.settings ?? null) as AccessSettings | null; // «missing» o campo assente (funzione vecchia) = interruttore non disponibile
        setSettings(st);
        onOpenChange?.(st?.effective === true);
      }
      return { ok: true, verified };
    } catch (e) {
      if (mine !== generation.current) return { ok: true, verified: false };
      setError((e as Error).message);
      return { ok: false, verified: false };
    }
  }, [call, onChanged, onOpenChange]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (action: Action, r: AccessRequestRow) => {
    setBusy(r.user_id);
    let failure = "";
    try {
      await call({ action, userId: r.user_id });
    } catch (e) {
      failure = (e as Error).message;
    }
    try {
      await load(); // dopo un errore (anche 409) l'elenco si riallinea…
    } finally {
      setBusy(null); // sempre: l'interfaccia non resta mai bloccata
    }
    if (failure) setError(failure); // …ma il messaggio resta visibile
  };

  const changeOpen = async (body: { open: false } | { open: true; duration: OpenDuration }) => {
    const current = settings;
    if (!current) return; // senza uno stato verificato (e quindi una revisione) non si scrive
    setBusy("switch");
    let failure = "";
    let confirmed: AccessSettings | null = null;
    let uncertain = false;
    try {
      const data = await call({ action: "set_open", ...body, expected_revision: current.revision });
      confirmed = (data.settings ?? null) as AccessSettings | null;
      if (data.applied === false) failure = "Lo stato dell'interruttore è cambiato nel frattempo (un'altra operazione è stata applicata prima della tua): non è stato modificato nulla. Qui sotto trovi lo stato attuale; ripeti l'operazione se serve.";
    } catch (e) {
      failure = (e as Error).message;
      // Incerto = richiesta forse arrivata ma senza risposta (timeout dopo l'invio, errore di rete): può completarsi in ritardo. Non lo è se il server ha
      // risposto con un errore, né se è scaduta prima di partire.
      uncertain = !(e instanceof ServerError) && !(e instanceof CallTimeout && !e.sent);
    }
    // Scrittura riuscita: lo stato confermato dal server si mostra SUBITO (anche se la rilettura che segue fallisse).
    if (confirmed && typeof confirmed.effective === "boolean") {
      setSettings(confirmed);
      onOpenChange?.(confirmed.effective);
    }
    // Occupato fino a DOPO la rilettura: nessuna operazione (né «Aggiorna») può sovrapporsi e scartare la verifica dello stato.
    let reread = { ok: false, verified: false };
    try {
      reread = await load(); // lo stato mostrato è sempre quello letto dal server, mai quello presunto
    } finally {
      setBusy(null); // sempre: l'interfaccia non resta mai bloccata
    }
    // Esito incerto (scrittura senza conferma E stato non riletto: lettura fallita o impostazioni illeggibili): niente «spento» presunto.
    if (!confirmed && !(reread.ok && reread.verified)) setSettings(undefined);
    // Scrittura inviata e mai confermata: anche una rilettura riuscita adesso potrebbe precedere un commit tardivo. Si riverifica dopo `settleMs`.
    if (uncertain && !confirmed) setSettling(true);
    if (failure) setError(failure);
  };

  // Riverifica automatica dopo l'assestamento (una volta): se il commit tardivo è arrivato, lo stato mostrato diventa quello vero.
  useEffect(() => {
    if (!settling) return;
    const t = setTimeout(() => {
      void load().then((r) => {
        if (!(r.ok && r.verified)) setSettings(undefined);
        setSettling(false);
      });
    }, settleMs);
    return () => clearTimeout(t);
  }, [settling, settleMs, load]);

  if (!rows && !error) return <div className="text-xs text-muted-foreground">Caricamento richieste…</div>;

  const pending = (rows ?? []).filter((r) => !r.approved && !r.rejected_at);
  const approved = (rows ?? []).filter((r) => r.approved);
  const rejected = (rows ?? []).filter((r) => !r.approved && r.rejected_at);

  const Row = ({ r, children }: { r: AccessRequestRow; children: React.ReactNode }) => (
    <li className="flex items-center justify-between gap-3 p-3 bg-card border border-border rounded-xl">
      <div className="min-w-0">
        <div className="text-sm font-semibold truncate">{r.display_name || r.email}</div>
        <div className="text-[11px] text-muted-foreground truncate">{r.email} · richiesta {fmt(r.requested_at)}{r.decided_at ? ` · decisa ${fmt(r.decided_at)}` : ""}</div>
      </div>
      <div className="flex gap-2 shrink-0">{children}</div>
    </li>
  );

  const isOpen = settings?.effective === true;
  const expired = !!settings && settings.open && !settings.effective && !!settings.open_until;

  return (
    <div className="space-y-6">
      {settingsNote && <p role="note" className="text-xs font-semibold text-destructive">{settingsNote}</p>}
      {settling && (
        <p role="note" className="text-xs font-semibold text-destructive">
          L'operazione è stata inviata ma il server non l'ha confermata: potrebbe completarsi in ritardo. Lo stato dell'interruttore verrà riverificato fra qualche secondo; fino ad allora non fare altro.
        </p>
      )}
      {settings === undefined && rows && !settling && (
        <p role="note" className="text-xs font-semibold text-destructive">Stato dell'interruttore «accesso aperto» non verificato: premi «Aggiorna» prima di fare altro.</p>
      )}
      {settings === null && (
        <p className="text-xs text-muted-foreground">L'interruttore «accesso aperto» non è disponibile su questo server (migrazione non ancora applicata).</p>
      )}
      {settings && isOpen && !settling && (
        <section aria-label="Accesso aperto" role="status" className="p-4 rounded-xl border-2 border-destructive bg-destructive/10 space-y-2">
          <div className="text-sm font-bold text-destructive">ACCESSO APERTO A TUTTI</div>
          <p className="text-xs text-foreground">
            Chiunque acceda con un account Google (email confermata) può usare NeReDi, l'AI e il Drive. Restano fuori solo gli utenti rifiutati.{" "}
            {settings.open_until ? `Si chiude da solo il ${fmt(settings.open_until)}.` : "È aperto a tempo indeterminato: resta così finché non lo chiudi tu."}
          </p>
          <button disabled={busy !== null} onClick={() => void changeOpen({ open: false })} className={`${btn} bg-primary text-primary-foreground`}>Chiudi ora</button>
        </section>
      )}
      {settings && !isOpen && !settling && (
        <section aria-label="Accesso aperto" className="p-4 rounded-xl border border-border bg-card space-y-2">
          <div className="text-sm font-bold">Accesso aperto a tutti: spento</div>
          <p className="text-xs text-muted-foreground">
            Oggi entra solo chi approvi tu. Accendendo l'interruttore tutti gli utenti con Google risultano approvati (i rifiutati restano fuori).
            {expired ? ` L'ultima apertura è scaduta il ${fmt(settings.open_until)}.` : ""}
          </p>
          <div className="flex flex-wrap gap-2">
            <button disabled={busy !== null} onClick={() => setConfirmOpen("24h")} className={`${btn} bg-secondary hover:bg-muted`}>Apri per 24 ore</button>
            <button disabled={busy !== null} onClick={() => setConfirmOpen("indefinite")} className={`${btn} bg-secondary hover:bg-muted`}>Apri a tempo indeterminato</button>
          </div>
        </section>
      )}

      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold">Richieste di accesso</h3>
        <button onClick={() => void load()} disabled={busy !== null} className={`${btn} bg-secondary hover:bg-muted flex items-center gap-1.5`} aria-label="Aggiorna elenco">
          <RefreshCw size={12} /> Aggiorna
        </button>
      </div>
      {error && <p role="alert" className="text-xs font-semibold text-destructive">{error}</p>}

      <section aria-label="In attesa">
        <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-2">In attesa ({pending.length})</h4>
        {isOpen && pending.length > 0 && <p className="text-[11px] text-muted-foreground mb-2">Finché l'accesso è aperto gli utenti in attesa possono già entrare; quando lo chiudi tornano fuori, a meno che tu non li approvi qui.</p>}
        <ul className="space-y-2">
          {pending.length === 0 && <li className="text-xs text-muted-foreground">Nessuna richiesta in attesa.</li>}
          {pending.map((r) => (
            <Row key={r.user_id} r={r}>
              <button disabled={busy !== null} onClick={() => void act("approve", r)} className={`${btn} bg-primary text-primary-foreground`}>Approva</button>
              <button disabled={busy !== null} onClick={() => void act("reject", r)} className={`${btn} bg-secondary hover:bg-muted`}>Rifiuta</button>
            </Row>
          ))}
        </ul>
      </section>

      <section aria-label="Approvate">
        <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-2">Approvate ({approved.length})</h4>
        <ul className="space-y-2">
          {approved.map((r) => (
            <Row key={r.user_id} r={r}>
              <button disabled={busy !== null} onClick={() => setConfirmRevoke(r)} className={`${btn} bg-secondary hover:bg-muted`}>Revoca</button>
            </Row>
          ))}
        </ul>
      </section>

      <section aria-label="Rifiutate">
        <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-2">Rifiutate ({rejected.length})</h4>
        <ul className="space-y-2">
          {rejected.map((r) => (
            <Row key={r.user_id} r={r}>
              <button disabled={busy !== null} onClick={() => void act("approve", r)} className={`${btn} bg-primary text-primary-foreground`}>Approva</button>
            </Row>
          ))}
        </ul>
      </section>

      {confirmOpen && (
        <ConfirmDialogComponent
          dialog={{
            title: confirmOpen === "24h" ? "Aprire l'accesso per 24 ore?" : "Aprire l'accesso a tempo indeterminato?",
            message:
              "Chiunque abbia un account Google (con email confermata) potrà entrare e usare NeReDi, l'AI (crediti Lovable) e il Drive, anche senza la tua approvazione. Gli utenti rifiutati restano fuori. " +
              (confirmOpen === "24h" ? "Si chiude da solo dopo 24 ore; puoi chiuderlo prima." : "Resta aperto finché non lo chiudi tu."),
            confirmLabel: confirmOpen === "24h" ? "Apri per 24 ore" : "Apri a tempo indeterminato",
            persistent: true,
            onConfirm: () => void changeOpen({ open: true, duration: confirmOpen }),
          }}
          onClose={() => setConfirmOpen(null)}
        />
      )}

      {confirmRevoke && (
        <ConfirmDialogComponent
          dialog={{
            title: "Revocare l'accesso?",
            message: `${confirmRevoke.email} tornerà «in attesa» e non potrà più usare NeReDi finché non lo riapprovi. I suoi dati non vengono toccati.`,
            confirmLabel: "Revoca",
            onConfirm: () => void act("revoke", confirmRevoke),
          }}
          onClose={() => setConfirmRevoke(null)}
        />
      )}
    </div>
  );
}
