import { Check, AlertCircle, Bell, X } from "lucide-react";
import { cn } from "@/lib/utils/cn";

export function ToastContainer({
  toasts,
  onRemove,
}: {
  toasts: Array<{ id: string; message: string; type: string }>;
  onRemove: (id: string) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[999] pointer-events-none" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cn(
            "flex items-center gap-2.5 px-[18px] py-3 rounded-2xl text-[13.5px] font-semibold min-w-[280px] shadow-xl border pointer-events-auto",
            t.type === "success" && "bg-emerald-50 border-emerald-500 text-emerald-700",
            t.type === "error" && "bg-destructive/10 border-destructive text-destructive",
            t.type === "info" && "bg-accent border-primary/30 text-accent-foreground",
          )}
        >
          {t.type === "success" ? <Check className="w-4 h-4" /> : t.type === "error" ? <AlertCircle className="w-4 h-4" /> : <Bell className="w-4 h-4" />}
          <span>{t.message}</span>
          <button
            type="button"
            onClick={() => onRemove(t.id)}
            aria-label="Chiudi notifica"
            className="text-inherit opacity-70"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      ))}
    </div>
  );
}
