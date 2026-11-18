import { useState, useMemo } from "react";
import { Plus, Search, User as UserIcon, MessageSquare, FilePlus, Trash2 } from "lucide-react";
import type { Patient, Session } from "@/hooks/usePatientsAndSessions";
import { ddsSerif, ddsMono } from "@/lib/utils/fonts";
import { plural } from "@/lib/utils/format";
import { ConfirmDialogComponent } from "@/components/shared/ConfirmDialog";

function initialsOf(name: string | undefined): string {
  if (!name) return "??";
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase()).join("") || "??";
}

export function PatientsHome({
  patients,
  sessions,
  userName,
  onSelectPatient,
  onAddDocuments,
  onOpenInfo,
  onDeletePatient,
  onNewPatient,
}: {
  patients: Patient[];
  sessions: Session[];
  userName?: string;
  onSelectPatient: (patient: Patient) => void;
  onAddDocuments: (patient: Patient) => void;
  onOpenInfo: (patient: Patient) => void;
  onDeletePatient: (patientId: string) => void;
  onNewPatient: () => void;
}) {
  const [search, setSearch] = useState("");
  const [pendingDelete, setPendingDelete] = useState<Patient | null>(null);

  // Pre-compute O(P+S)
  const sessionCountByPatient = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of sessions) {
      if (!s.patient_id) continue;
      m.set(s.patient_id, (m.get(s.patient_id) ?? 0) + 1);
    }
    return m;
  }, [sessions]);

  // Data dell'ultima consultazione per paziente (calcolata dalle sessioni già
  // in memoria: nessuna chiamata API o egress aggiuntivo).
  const lastSessionByPatient = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of sessions) {
      if (!s.patient_id) continue;
      const ts = s.updated_at || s.created_at;
      if (!ts) continue;
      const prev = m.get(s.patient_id);
      if (!prev || ts > prev) m.set(s.patient_id, ts);
    }
    return m;
  }, [sessions]);

  const q = search.trim().toLowerCase();
  const filtered = patients.filter((p) => {
    if (!q) return true;
    if ((p.patient_name || "").toLowerCase().includes(q)) return true;
    return (p.anonymizer_patient_id || "").toLowerCase().includes(q);
  });

  return (
    <div>
      <div className="flex items-end justify-between mb-6">
        <div>
          {userName && (
            <h1 className="text-[26px] font-semibold text-foreground leading-tight" style={ddsSerif}>
              Ciao, {userName} 👋
            </h1>
          )}
          <p className="text-[14px] text-muted-foreground mt-1">
            {patients.length} {plural(patients.length, "paziente", "pazienti")}
          </p>
        </div>
        <button
          onClick={onNewPatient}
          className="flex items-center gap-2 px-5 py-2.5 bg-primary text-primary-foreground rounded-xl text-[13px] font-medium hover:bg-primary/90 active:scale-[0.98] transition-all shadow-sm shrink-0"
        >
          <Plus className="w-4 h-4" /> Nuovo paziente
        </button>
      </div>

      <div className="relative mb-6 max-w-sm">
        <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <input
          value={search}
          aria-label="Cerca paziente"
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cerca paziente…"
          className="w-full pl-10 pr-4 py-2.5 bg-card border border-border rounded-xl text-[13px] placeholder:text-muted-foreground/50 focus:outline-none focus:ring-2 focus:ring-primary/15 focus:border-primary/30 transition-all shadow-sm"
        />
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-64 text-center">
          <div className="w-14 h-14 bg-card rounded-2xl flex items-center justify-center mb-4 shadow-sm border border-border">
            <UserIcon className="w-6 h-6 text-muted-foreground" />
          </div>
          <p className="text-[15px] font-medium text-foreground mb-1">
            {search ? "Nessun risultato." : "Nessun paziente."}
          </p>
          <p className="text-[13px] text-muted-foreground">
            {search ? "Prova a modificare la ricerca." : "Usa il pulsante qui sopra per crearne uno."}
          </p>
        </div>
      ) : (
        <div className="grid gap-3">
          {filtered.map((p) => {
            const sessionCount = sessionCountByPatient.get(p.id) ?? 0;
            const lastAt = lastSessionByPatient.get(p.id);
            const lastLabel = lastAt
              ? new Date(lastAt).toLocaleDateString("it-IT", {
                  day: "2-digit",
                  month: "short",
                  year: "numeric",
                })
              : null;
            return (
              <div
                key={p.id}
                onClick={() => onOpenInfo(p)}
                title="Apri scheda paziente"
                className="bg-card rounded-2xl border border-border px-6 py-5 flex items-center gap-5 shadow-sm hover:shadow-md hover:border-border/60 transition-all cursor-pointer"
              >
                <div className="w-9 h-9 rounded-full bg-accent flex items-center justify-center text-[13px] font-semibold text-primary shrink-0">
                  {initialsOf(p.patient_name)}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline gap-2">
                    <span className="text-[15px] font-semibold text-foreground truncate" style={ddsSerif}>
                      {p.patient_name || "Paziente"}
                    </span>
                    <span className="text-[12px] text-muted-foreground shrink-0" style={ddsMono}>
                      {p.anonymizer_patient_id || "—"}
                    </span>
                  </div>
                </div>

                <div className="hidden md:flex items-center gap-4 text-[11px] text-muted-foreground shrink-0">
                  <span className="flex items-center gap-1.5">
                    <MessageSquare className="w-3 h-3" />
                    <span style={ddsMono}>{sessionCount}</span> {plural(sessionCount, "sessione", "sessioni")}
                  </span>
                  {lastLabel && <span className="text-muted-foreground/60">{lastLabel}</span>}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onAddDocuments(p);
                    }}
                    title="Aggiungi documento per questo paziente"
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-border text-[12px] font-medium text-muted-foreground hover:text-foreground hover:bg-secondary transition-all"
                  >
                    <FilePlus className="w-3.5 h-3.5" />
                    <span className="hidden lg:inline">Documenti</span>
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectPatient(p);
                    }}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-primary text-primary-foreground text-[12px] font-medium hover:bg-primary/90 transition-all shadow-sm"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span className="hidden lg:inline">Chat</span>
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setPendingDelete(p);
                    }}
                    title="Elimina definitivamente"
                    className="p-2 rounded-xl border border-border text-muted-foreground/40 hover:text-destructive hover:border-destructive/30 hover:bg-destructive/5 transition-all"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {pendingDelete && (
        <ConfirmDialogComponent
          dialog={{
            title: "Eliminare il paziente?",
            message: `Eliminare definitivamente il paziente "${pendingDelete.patient_name || ""}" e tutte le sue sessioni e documenti? L'operazione non è reversibile.`,
            confirmLabel: "Elimina",
            onConfirm: () => onDeletePatient(pendingDelete.id),
          }}
          onClose={() => setPendingDelete(null)}
        />
      )}
    </div>
  );
}
