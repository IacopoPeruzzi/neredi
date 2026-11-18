import { AlertTriangle, X } from "lucide-react";

/**
 * Avviso non bloccante: la sessione è stata modificata da un'altra scheda e questa non ha potuto salvare per non
 * sovrascriverla. Nulla di ciò che l'utente ha scritto è perso: restano qui, e può scegliere cosa farne.
 */
export function SessionConflictBanner({
  busy,
  onCopy,
  onSaveAsCopy,
  onReload,
  onDismiss,
}: {
  busy: boolean;
  onCopy: () => void;
  onSaveAsCopy: () => void;
  onReload: () => void;
  onDismiss: () => void;
}) {
  const button =
    "px-3 py-1.5 rounded-lg text-[12px] font-medium border border-border bg-background hover:bg-secondary transition-colors disabled:opacity-50";
  return (
    <div role="alert" className="shrink-0 flex items-start gap-3 px-5 py-3 border-b border-border bg-secondary/60">
      <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-muted-foreground" />
      <div className="flex-1 min-w-0">
        <p className="text-[13px] font-semibold text-foreground">Questa sessione è stata modificata in un'altra scheda.</p>
        <p className="text-[12px] text-muted-foreground mt-0.5">
          Le tue ultime modifiche non sono state salvate, per non sovrascrivere quelle dell'altra scheda. Non hai perso nulla: sono ancora qui. Come vuoi procedere?
        </p>
        <div className="flex flex-wrap gap-2 mt-2">
          <button type="button" className={button} disabled={busy} onClick={onCopy}>
            Copia le mie modifiche
          </button>
          <button type="button" className={button} disabled={busy} onClick={onSaveAsCopy}>
            Salva come copia
          </button>
          <button type="button" className={button} disabled={busy} onClick={onReload}>
            Ricarica la versione aggiornata
          </button>
        </div>
      </div>
      <button type="button" onClick={onDismiss} title="Chiudi e continua" aria-label="Chiudi e continua" className="p-1 rounded-md text-muted-foreground hover:bg-secondary">
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
