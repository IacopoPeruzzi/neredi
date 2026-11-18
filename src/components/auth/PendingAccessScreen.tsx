// Schermata mostrata finché l'accesso dell'account non è approvato (Fase 7, T7.1). Nessun dato clinico, nessun hook di workspace.
import { Loader2, Hourglass, ShieldAlert, RefreshCw, LogOut } from "lucide-react";
import type { AccessStatus } from "@/hooks/useAccess";
import { ddsSerif } from "@/lib/utils/fonts";

const COPY: Record<Exclude<AccessStatus, "checking" | "approved">, { title: string; body: string }> = {
  pending: {
    title: "Richiesta di accesso in attesa",
    body: "Il tuo account è registrato, ma l'accesso a NeReDi deve ancora essere approvato dall'amministrazione. Quando sarà approvato potrai entrare: ricontrolla tra poco.",
  },
  rejected: {
    title: "Richiesta di accesso non approvata",
    body: "L'accesso a NeReDi non è stato approvato per questo account. Se pensi si tratti di un errore, contatta l'amministrazione.",
  },
  error: {
    title: "Non riesco a verificare l'accesso",
    body: "Non è stato possibile controllare lo stato della tua richiesta. Controlla la connessione e riprova.",
  },
};

export function PendingAccessScreen({
  status,
  email,
  rechecking,
  onRecheck,
  onLogout,
}: {
  status: Exclude<AccessStatus, "approved">;
  email?: string;
  rechecking: boolean;
  onRecheck: () => void;
  onLogout: () => void;
}) {
  if (status === "checking") {
    return (
      <div className="h-screen flex items-center justify-center bg-background">
        <div className="flex items-center gap-3 text-foreground" role="status">
          <Loader2 className="w-6 h-6 animate-spin text-primary" />
          <span className="font-semibold">Verifica dell'accesso...</span>
        </div>
      </div>
    );
  }
  const { title, body } = COPY[status];
  const Icon = status === "pending" ? Hourglass : ShieldAlert;
  return (
    <div className="dds min-h-screen flex items-center justify-center bg-background px-4">
      <main className="w-full max-w-md text-center space-y-5">
        <div className="mx-auto w-12 h-12 rounded-xl bg-muted flex items-center justify-center">
          <Icon className="w-6 h-6 text-foreground" aria-hidden="true" />
        </div>
        <h1 className="text-[1.75rem] font-semibold text-foreground" style={ddsSerif}>
          {title}
        </h1>
        <p className="text-[14px] leading-relaxed text-muted-foreground" role="status">
          {body}
        </p>
        {email && <p className="text-[13px] text-muted-foreground">Account: <span className="font-medium text-foreground">{email}</span></p>}
        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={onRecheck}
            disabled={rechecking}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-primary-foreground text-[14px] font-medium disabled:opacity-60"
          >
            <RefreshCw className={rechecking ? "w-4 h-4 animate-spin" : "w-4 h-4"} aria-hidden="true" />
            Ricontrolla
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-border text-[14px] font-medium text-foreground"
          >
            <LogOut className="w-4 h-4" aria-hidden="true" />
            Esci
          </button>
        </div>
      </main>
    </div>
  );
}
