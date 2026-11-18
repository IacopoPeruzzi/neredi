import { useState } from "react";
import { X, FileUp, MessageSquare, Check, RefreshCw, ClipboardList } from "lucide-react";
import { SESSION_LIST_LIMIT, type Patient, type SessionListItem } from "@/hooks/usePatientsAndSessions";
import { ddsSerif, ddsMono } from "@/lib/utils/fonts";
import { useDialogA11y } from "@/hooks/useDialogA11y";

function initialsOf(name: string | undefined): string {
  if (!name) return "??";
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase()).join("") || "??";
}

const btnGhostSm = "inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-full px-3.5 h-[30px] text-muted-foreground border border-transparent hover:bg-secondary hover:text-foreground hover:border-border transition-all active:scale-[0.97]";
const btnOutMd = "inline-flex items-center justify-center gap-2 text-[13.5px] font-semibold rounded-full px-[18px] h-[38px] bg-transparent text-foreground border border-border hover:bg-secondary transition-all active:scale-[0.97]";
const btnPriMd = "inline-flex items-center justify-center gap-2 text-[13.5px] font-semibold rounded-full px-[18px] h-[38px] bg-primary text-primary-foreground shadow-sm hover:brightness-105 transition-all active:scale-[0.97]";
const iconBtn = "inline-flex items-center justify-center w-[26px] h-[26px] rounded-lg text-muted-foreground/70 hover:bg-secondary hover:text-foreground transition-colors";

const stampFmt = new Intl.DateTimeFormat("it-IT", { timeZone: "Europe/Rome", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
function when(raw?: string | null): string {
  const d = raw ? new Date(raw) : null;
  return d && !Number.isNaN(d.getTime()) ? stampFmt.format(d) : "";
}

// Elenco delle sessioni del paziente (solo se ce n'è più di una: con una sola non c'è nulla da scegliere). Nome = session_name se c'è
// (es. «Copia del 15/10 11:42»), altrimenti la data di creazione. «Apri» carica proprio quella sessione.
function SessionList({ sessions, currentSessionId, onOpen }: { sessions?: SessionListItem[] | null; currentSessionId?: string | null; onOpen: (id: string) => void }) {
  if (sessions === null) return <p className="mt-3 text-xs text-muted-foreground">Carico le sessioni…</p>;
  if (sessions === undefined) return <p className="mt-3 text-xs text-muted-foreground">Impossibile leggere l'elenco delle sessioni.</p>;
  if (sessions.length < 2) return null;
  return (
    <div className="mt-4">
      <p className="text-xs font-semibold text-muted-foreground/80 mb-1.5">Elenco sessioni</p>
      {sessions.length >= SESSION_LIST_LIMIT && <p className="text-[11.5px] text-muted-foreground mb-1.5">Sono mostrate le {SESSION_LIST_LIMIT} più recenti.</p>}
      <ul className="max-h-[220px] overflow-y-auto divide-y divide-border border border-border rounded-xl">
        {sessions.map((s, i) => {
          const isCurrent = s.id === currentSessionId;
          const name = s.session_name?.trim() || `Sessione del ${when(s.created_at) || "—"}`;
          return (
            <li key={s.id} className="flex items-center gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] text-foreground truncate" title={name}>
                  {name}
                  {i === 0 && <span className="ml-1.5 text-[10.5px] font-semibold text-primary">più recente</span>}
                  {isCurrent && <span className="ml-1.5 text-[10.5px] font-semibold text-muted-foreground">aperta ora</span>}
                </div>
                <div className="text-[11.5px] text-muted-foreground">Ultima modifica {when(s.updated_at) || "—"}</div>
              </div>
              <button className={btnGhostSm} onClick={() => onOpen(s.id)} disabled={isCurrent} aria-label={`Apri ${name}`}>
                Apri
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// Scheda paziente: info anagrafiche + azioni (apri chat / aggiungi documenti).
export function PatientInfoModal({
  patient,
  sessionCount,
  sessions,
  currentSessionId,
  onOpenSession,
  onClose,
  onOpenChat,
  onOpenRecord,
  onAddDocuments,
  onUpdateId,
}: {
  patient: Patient;
  sessionCount: number;
  /** Elenco leggero delle sessioni del paziente: null = in lettura, undefined = lettura non riuscita. */
  sessions?: SessionListItem[] | null;
  currentSessionId?: string | null;
  onOpenSession?: (sessionId: string) => void;
  onClose: () => void;
  onOpenChat: () => void;
  /** Apre la cartella clinica del paziente (la schermata dedicata). */
  onOpenRecord?: () => void;
  onAddDocuments: () => void;
  onUpdateId: (patientId: string, newId: string) => Promise<void>;
}) {
  const dlg = useDialogA11y(onClose);
  const [editingId, setEditingId] = useState(false);
  const [idValue, setIdValue] = useState(patient.anonymizer_patient_id || "");
  const [savingId, setSavingId] = useState(false);

  const commitId = async () => {
    const v = idValue.trim();
    if (!v || v === patient.anonymizer_patient_id) {
      setEditingId(false);
      setIdValue(patient.anonymizer_patient_id || "");
      return;
    }
    setSavingId(true);
    await onUpdateId(patient.id, v);
    setSavingId(false);
    setEditingId(false);
  };

  return (
    <div className="fixed inset-0 z-[300] bg-black/40 backdrop-blur-sm flex items-center justify-center p-5" onClick={onClose}>
      <div {...dlg.panelProps} className="bg-card border border-border rounded-2xl shadow-xl overflow-hidden outline-none" style={{ width: 460 }} onClick={(e) => e.stopPropagation()}>
        <div className="px-6 py-5 border-b border-border flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-primary text-primary-foreground text-sm font-extrabold flex items-center justify-center shrink-0">
            {initialsOf(patient.patient_name)}
          </div>
          <h2 id={dlg.titleId} className="font-bold text-lg flex-1 truncate text-foreground" style={ddsSerif}>
            {patient.patient_name || "Paziente"}
          </h2>
          <button className={btnGhostSm} onClick={onClose}>
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-6">
          <div className="text-sm text-muted-foreground">
            <div className="flex justify-between items-center gap-2 py-1.5 border-b border-border">
              <span className="text-muted-foreground/70">ID paziente</span>
              {editingId ? (
                <span className="flex items-center gap-1">
                  <input
                    autoFocus
                    aria-label="ID paziente"
                    className="bg-card border border-border rounded-lg outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20 text-foreground"
                    style={{ width: 160, padding: "2px 8px", fontSize: 13 }}
                    value={idValue}
                    onChange={(e) => setIdValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitId();
                      if (e.key === "Escape") {
                        e.preventDefault(); // annulla solo la modifica dell'id, non chiude il modale
                        setEditingId(false);
                        setIdValue(patient.anonymizer_patient_id || "");
                      }
                    }}
                    disabled={savingId}
                  />
                  <button className={iconBtn} onClick={commitId} title="Salva" disabled={savingId}>
                    <Check className="w-3.5 h-3.5" />
                  </button>
                </span>
              ) : (
                <span className="flex items-center gap-1.5">
                  <span className="text-foreground" style={ddsMono}>{patient.anonymizer_patient_id || "—"}</span>
                  <button className={iconBtn} onClick={() => setEditingId(true)} title="Modifica ID">
                    <RefreshCw className="w-3 h-3" />
                  </button>
                </span>
              )}
            </div>
            {patient.first_name && (
              <div className="flex justify-between py-1.5 border-b border-border">
                <span className="text-muted-foreground/70">Nome</span>
                <span className="text-foreground">{patient.first_name} {patient.last_name}</span>
              </div>
            )}
            <div className="flex justify-between py-1.5">
              <span className="text-muted-foreground/70">Sessioni</span>
              <span className="text-foreground" style={ddsMono}>{sessions ? (sessions.length >= SESSION_LIST_LIMIT ? `${SESSION_LIST_LIMIT}+` : sessions.length) : sessionCount}</span>
            </div>
          </div>
          {onOpenSession && <SessionList sessions={sessions} currentSessionId={currentSessionId} onOpen={onOpenSession} />}
        </div>
        <div className="px-6 py-3.5 border-t border-border bg-secondary/40 flex justify-end gap-2">
          {onOpenRecord && (
            <button className={btnOutMd} onClick={onOpenRecord}>
              <ClipboardList className="w-4 h-4" /> Cartella clinica
            </button>
          )}
          <button className={btnOutMd} onClick={onAddDocuments}>
            <FileUp className="w-4 h-4" /> Aggiungi documenti
          </button>
          <button className={btnPriMd} onClick={onOpenChat}>
            <MessageSquare className="w-4 h-4" /> Apri chat
          </button>
        </div>
      </div>
    </div>
  );
}
