import { useState } from "react";
import {
  Plus,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  Library as LibraryIcon,
  BookOpen,
  Settings,
  Upload,
  CheckCircle2,
  MessageSquare,
  Check,
  ClipboardList,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import type { User } from "@/types";
import type { useUI } from "@/hooks/useUI";
import { PHASE_ORDER, PHASE_LABELS } from "@/config/constants";
import type { Phase } from "@/config/constants";
import { ddsSerif } from "@/lib/utils/fonts";

function initialsOf(name: string | undefined): string {
  if (!name) return "??";
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase()).join("") || "??";
}

// Icona per ciascuna fase tracciata (usata solo quando la fase non è ancora completata —
// una volta completata mostra sempre il segno di spunta, indipendentemente dall'icona).
const SESSION_PHASE_ICONS: Record<Phase, typeof Upload> = {
  upload: Upload,
  validation: CheckCircle2,
  reasoning: MessageSquare,
};

export function Sidebar({
  user,
  currentPatientDbId,
  patientLabel,
  phase,
  onPhaseChange,
  recordOpen = false,
  onShowRecord,
  canGoToPhase,
  onNewPatient,
  onShowLibrary,
  onShowWikiGraph,
  onShowSettings,
  ui,
}: {
  user: User;
  currentPatientDbId: string | null;
  // Nome del paziente della sessione aperta — intestazione del pannello tracker.
  patientLabel: string;
  phase: Phase;
  onPhaseChange: (p: Phase) => void;
  /** La schermata «Cartella clinica» è aperta: evidenzia la voce e spegne quella della fase. */
  recordOpen?: boolean;
  onShowRecord?: () => void;
  canGoToPhase: (p: Phase) => boolean;
  // Porta alla dashboard e mette il focus sul form di creazione: la sidebar non ha
  // un campo nome, quindi qui non si può creare nulla — si va dove si crea.
  onNewPatient: () => void;
  onShowLibrary: () => void;
  onShowWikiGraph: () => void;
  onShowSettings: () => void;
  ui: ReturnType<typeof useUI>;
}) {
  const [showAccount, setShowAccount] = useState(false);

  const inSession = !!currentPatientDbId;
  const phaseDone = (p: Phase) => PHASE_ORDER.indexOf(p) < PHASE_ORDER.indexOf(phase);

  if (!ui.isLeftSidebarOpen) {
    // Sidebar collassata — solo chevron per riaprirla
    return (
      <aside className="w-9 h-full flex flex-col shrink-0 bg-sidebar border-r border-sidebar-border">
        <button
          onClick={ui.toggleLeftSidebar}
          aria-label="Apri sidebar"
          className="w-9 h-9 flex items-center justify-center text-sidebar-foreground/50 hover:text-sidebar-foreground transition-colors"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </aside>
    );
  }

  return (
    <aside className="w-[264px] h-full flex flex-col shrink-0 bg-sidebar border-r border-sidebar-border overflow-hidden">
      <div className="p-3">
        <button
          onClick={onNewPatient}
          className="flex items-center justify-center gap-2 w-full py-2.5 bg-primary text-primary-foreground rounded-xl text-[13px] font-medium hover:bg-primary/90 active:scale-[0.98] transition-all shadow-sm"
        >
          <Plus className="w-4 h-4" /> Nuovo paziente
        </button>
      </div>

      {/* Tracker fasi — solo quando una sessione è aperta */}
      {inSession && (
        <div className="px-3 pb-2">
          <p className="text-[10px] font-medium text-sidebar-foreground/50 uppercase tracking-wider px-2 mb-2">
            Sessione aperta
          </p>
          <div className="bg-background/60 rounded-xl p-2 space-y-0.5">
            <p className="text-[12px] font-semibold text-sidebar-foreground px-2 pt-1 pb-2 truncate" style={ddsSerif}>
              {patientLabel || "Nuovo paziente"}
            </p>
            {/* Cartella clinica del paziente: anagrafica, anamnesi, esame fisico, diagnosi e piano. Sempre raggiungibile. */}
            <button
              onClick={onShowRecord}
              disabled={!onShowRecord}
              aria-current={recordOpen ? "page" : undefined}
              className={cn(
                "w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[12px] transition-all text-left",
                recordOpen ? "bg-card text-primary font-medium shadow-sm" : "text-sidebar-foreground/80 hover:bg-sidebar-accent/60 cursor-pointer",
              )}
            >
              <div className={cn("w-4 h-4 rounded-full flex items-center justify-center shrink-0", recordOpen ? "bg-primary/15" : "bg-emerald-100")}>
                <ClipboardList className={cn("w-2.5 h-2.5", recordOpen ? "text-primary" : "text-emerald-600")} />
              </div>
              Cartella clinica
            </button>
            {PHASE_ORDER.map((p) => {
              const Icon = SESSION_PHASE_ICONS[p];
              const active = p === phase && !recordOpen;
              const done = phaseDone(p);
              const reachable = active || done || canGoToPhase(p);
              return (
                <button
                  key={p}
                  onClick={() => reachable && onPhaseChange(p)}
                  disabled={!reachable}
                  className={cn(
                    "w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[12px] transition-all text-left",
                    active
                      ? "bg-card text-primary font-medium shadow-sm"
                      : reachable
                        ? "text-sidebar-foreground/80 hover:bg-sidebar-accent/60 cursor-pointer"
                        : "text-sidebar-foreground/40 cursor-default",
                  )}
                >
                  <div
                    className={cn(
                      "w-4 h-4 rounded-full flex items-center justify-center shrink-0",
                      done ? "bg-emerald-100" : active ? "bg-primary/15" : "bg-sidebar-border/50",
                    )}
                  >
                    {done ? (
                      <Check className="w-2.5 h-2.5 text-emerald-600" />
                    ) : (
                      <Icon className={cn("w-2.5 h-2.5", active ? "text-primary" : "text-sidebar-foreground/40")} />
                    )}
                  </div>
                  {PHASE_LABELS[p]}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Spacer: tiene il footer ancorato in basso, come quando c'era la lista pazienti. */}
      <div className="flex-1" />

      <div className="p-2 border-t border-sidebar-border flex flex-col gap-0.5">
        <button
          className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground transition-all"
          onClick={onShowLibrary}
        >
          <LibraryIcon className="w-4 h-4" /> Libreria
        </button>
        <button
          className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground transition-all"
          onClick={onShowWikiGraph}
        >
          <BookOpen className="w-4 h-4" /> Knowledge Map
        </button>

        {/* Account dropdown */}
        <button
          className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground transition-all"
          onClick={() => setShowAccount(!showAccount)}
          aria-expanded={showAccount}
        >
          <div className="w-6 h-6 rounded-full bg-accent flex items-center justify-center text-[9px] font-semibold text-primary shrink-0">
            {initialsOf(user.display_name || user.email)}
          </div>
          <span className="flex-1 truncate text-left">{user.display_name || user.email}</span>
          {showAccount ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        </button>
        {showAccount && (
          <div className="pl-7">
            <button
              className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[12.5px] text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground transition-all w-full"
              onClick={onShowSettings}
            >
              <Settings className="w-3.5 h-3.5" /> Impostazioni
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
