import { useRef } from "react";
import { useDialogA11y } from "@/hooks/useDialogA11y";
import { cn } from "@/lib/utils/cn";
import { ddsSerif } from "@/lib/utils/fonts";

const btnOutMd = "inline-flex items-center justify-center gap-2 text-[13.5px] font-semibold rounded-full px-[18px] h-[38px] bg-transparent text-foreground border border-border hover:bg-secondary transition-all active:scale-[0.97]";
const btnPriMd = "inline-flex items-center justify-center gap-2 text-[13.5px] font-semibold rounded-full px-[18px] h-[38px] bg-primary text-primary-foreground shadow-sm hover:brightness-105 transition-all active:scale-[0.97]";

export function ConfirmDialogComponent({
  dialog,
  onClose,
}: {
  dialog: {
    title: string;
    message: string;
    onConfirm: () => void;
    confirmLabel?: string;
    cancelLabel?: string;
    /** Chiamata quando si rinuncia (pulsante, Esc o clic fuori), non quando si conferma. */
    onCancel?: () => void;
    /** Il clic fuori dalla finestra NON la chiude (decisioni che non vanno prese per sbaglio). */
    persistent?: boolean;
    /** "primary" per un'azione non distruttiva (default: rosso). */
    tone?: "danger" | "primary";
    /** Terza scelta (es. un'alternativa più costosa): chiude la finestra senza chiamare né onConfirm né onCancel. */
    extra?: { label: string; onClick: () => void };
  };
  onClose: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const cancel = () => {
    dialog.onCancel?.();
    onClose();
  };
  // Focus sull'azione sicura (Annulla); Esc = annulla; Tab resta nella finestra.
  const { titleId, panelProps } = useDialogA11y(cancel, { role: "alertdialog", initialFocus: cancelRef });
  return (
    <div className="fixed inset-0 z-[300] bg-black/40 backdrop-blur-sm flex items-center justify-center p-5" onClick={dialog.persistent ? undefined : cancel}>
      <div
        {...panelProps}
        className="bg-card border border-border rounded-2xl shadow-xl overflow-hidden w-full max-w-[420px] p-6 outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id={titleId} className="font-bold text-lg mb-2 text-foreground" style={ddsSerif}>{dialog.title}</h3>
        <p className="text-sm mb-5 text-muted-foreground">{dialog.message}</p>
        <div className="flex gap-2 justify-end">
          <button ref={cancelRef} className={btnOutMd} onClick={cancel}>
            {dialog.cancelLabel ?? "Annulla"}
          </button>
          {dialog.extra && (
            <button
              className={btnOutMd}
              onClick={() => {
                dialog.extra!.onClick();
                onClose();
              }}
            >
              {dialog.extra.label}
            </button>
          )}
          <button
            className={cn(btnPriMd, dialog.tone !== "primary" && "bg-destructive text-destructive-foreground hover:brightness-110")}
            onClick={() => {
              dialog.onConfirm();
              onClose();
            }}
          >
            {dialog.confirmLabel ?? "Conferma"}
          </button>
        </div>
      </div>
    </div>
  );
}
