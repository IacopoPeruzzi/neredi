import { useState, type FormEvent } from "react";
import { ArrowRight, Shield, X } from "lucide-react";
import { ddsSerif, ddsMono } from "@/lib/utils/fonts";

export function NewPatientForm({
  onSubmit,
  onCancel,
}: {
  onSubmit: (name: string, patientCode: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const valid = name.trim().length > 0;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid || submitting) return;
    setSubmitting(true);
    const ok = await onSubmit(name.trim(), code.trim());
    if (!ok) setSubmitting(false);
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 w-full">
      <div className="px-8 pt-7 pb-5 border-b border-border bg-background flex items-center justify-between shrink-0">
        <div>
          <p className="text-[11px] text-muted-foreground mb-1">Nuovo paziente</p>
          <h1 className="text-[20px] font-semibold text-foreground" style={ddsSerif}>Dati anagrafici</h1>
        </div>
        <button
          onClick={onCancel}
          className="p-2 rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
          title="Annulla"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto flex items-start justify-center px-8 pt-10 pb-8">
        <div className="w-full max-w-md">
          <p className="text-[14px] text-muted-foreground mb-8 leading-relaxed">
            Inserisci nome, cognome e ID del paziente prima di procedere con il caricamento dei documenti.
          </p>

          <form onSubmit={submit} className="space-y-5">
            <div>
              <label htmlFor="new-patient-name" className="block text-[12px] font-medium text-foreground mb-1.5">
                Nome e cognome
              </label>
              <input
                id="new-patient-name"
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Mario Rossi"
                className="w-full px-4 py-3 bg-card border border-border rounded-xl text-[14px] text-foreground placeholder:text-muted-foreground/40 focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary/40 transition-all shadow-sm"
              />
            </div>

            <div>
              <label htmlFor="new-patient-code" className="block text-[12px] font-medium text-foreground mb-1.5">
                ID paziente
              </label>
              <input
                id="new-patient-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="es. PAZ-2026-0042"
                className="w-full px-4 py-3 bg-card border border-border rounded-xl text-[14px] text-foreground placeholder:text-muted-foreground/40 focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary/40 transition-all shadow-sm"
                style={ddsMono}
              />
              <p className="text-[11px] text-muted-foreground mt-1.5">
                Facoltativo — se vuoto viene generato automaticamente.
              </p>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={!valid || submitting}
                className="w-full flex items-center justify-center gap-2 py-3 bg-primary text-primary-foreground rounded-xl text-[14px] font-medium hover:bg-primary/90 active:scale-[0.99] transition-all disabled:opacity-40 shadow-sm"
              >
                {submitting ? "Creazione…" : (
                  <>
                    Continua <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          </form>

          <div className="mt-8 bg-card border border-border rounded-2xl p-5 shadow-sm">
            <div className="flex items-center gap-2 mb-3">
              <Shield className="w-3.5 h-3.5 text-primary" />
              <span className="text-[12px] font-medium text-foreground">Privacy e sicurezza</span>
            </div>
            <p className="text-[12px] text-muted-foreground leading-relaxed">
              I dati del paziente sono cifrati a riposo e in transito. L&apos;accesso è limitato all&apos;utente corrente tramite RLS attivo su ogni tabella.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
