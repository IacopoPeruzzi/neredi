# Session Phase Tracker Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move session-phase tracking from the Header's horizontal tabs (migrated in the Shell phase) to a vertical checklist panel in the Sidebar, matching the Figma prototype, and add a "Fase N · [paziente]" eyebrow label to each phase screen (Upload, Validazione — Chat will get its eyebrow when that phase is migrated). See `docs/superpowers/specs/2026-07-16-new-design-system-migration-design.md`'s "Addendum 2" for the full rationale. Also refines `DocumentValidation`'s document tabs to a three-state pill style and adds the "X / N validati" progress bar shown in the prototype.

**Architecture:** Three changes: (1) `Sidebar` gains a "Sessione aperta" panel (only rendered when a session is open) showing a 4-item checklist — Dati paziente (always shown done, informational only), Documenti, Validazione, Chat — reusing the exact done/active/reachable logic the Header currently has; (2) `Header` loses its phase-tabs block and the `phase`/`onPhaseChange`/`canGoToPhase` props entirely, becoming just logo + breadcrumb + right-side actions; (3) `src/App.tsx` moves the phase-related props from the `<Header>` call site to the `<Sidebar>` call site.

**Tech Stack:** React 19, TypeScript, Tailwind CSS v4, lucide-react icons.

## Global Constraints

- Zero loss of functionality: `onPhaseChange`/`canGoToPhase` (jumping between reachable phases) keep the exact same logic — they only move from being Header props to being Sidebar props.
- "Dati paziente" in the tracker is always rendered as done (checkmarked) and is not clickable — there is no dedicated screen to revisit once a session is open (it's governed by the transient `showNewPatientForm` boolean in `src/App.tsx`, not by the tracked `phase` state). Do not attempt to make it interactive.
- The patient/session list in the Sidebar (search, expand sessions, rename, footer) is completely unaffected — the tracker panel is additive, shown above the existing list, only when `currentPatientDbId` is set.
- `DocumentValidation` gains one new prop, `patientName: string` (not previously passed) — purely additive, no existing prop removed.
- No new npm dependencies.
- Zero copy change for all retained strings.

---

### Task 1: Move the phase tracker from Header to Sidebar

**Files:**
- Modify: `src/components/shell/Sidebar.tsx`
- Modify: `src/components/shell/Header.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- `Sidebar` gains four new props: `patientLabel: string`, `phase: Phase`, `onPhaseChange: (p: Phase) => void`, `canGoToPhase: (p: Phase) => boolean`.
- `Header` loses three props: `phase`, `onPhaseChange`, `canGoToPhase` (no longer in its type signature at all — not just unused, actually removed, since nothing in the new Header needs them).
- Consumed by: `src/App.tsx`, which moves these props from its `<Header>` call to its `<Sidebar>` call.

- [ ] **Step 1: Replace `src/components/shell/Sidebar.tsx` in full**

```tsx
import { useState, useMemo } from "react";
import {
  Plus,
  Search,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  RefreshCw,
  Library as LibraryIcon,
  BookOpen,
  Settings,
  Upload,
  CheckCircle2,
  MessageSquare,
  Check,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import type { User } from "@/types";
import type { Patient, Session } from "@/hooks/usePatientsAndSessions";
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
  patients,
  sessions,
  currentPatientDbId,
  patientLabel,
  phase,
  onPhaseChange,
  canGoToPhase,
  onSelectPatient,
  onNewPatient,
  onShowLibrary,
  onShowWikiGraph,
  onShowSettings,
  onRenameSession,
  ui,
}: {
  user: User;
  patients: Patient[];
  sessions: Session[];
  currentPatientDbId: string | null;
  // Nome del paziente/pratica della sessione aperta — intestazione del pannello tracker.
  patientLabel: string;
  phase: Phase;
  onPhaseChange: (p: Phase) => void;
  canGoToPhase: (p: Phase) => boolean;
  onSelectPatient: (patient: Patient) => void;
  // Porta alla dashboard e mette il focus sul form di creazione: la sidebar non ha
  // un campo nome, quindi qui non si può creare nulla — si va dove si crea.
  onNewPatient: () => void;
  onShowLibrary: () => void;
  onShowWikiGraph: () => void;
  onShowSettings: () => void;
  onRenameSession: (sessionId: string, name: string) => Promise<void>;
  ui: ReturnType<typeof useUI>;
}) {
  const [search, setSearch] = useState("");
  const [expandedPatient, setExpandedPatient] = useState<string | null>(null);
  const [showAccount, setShowAccount] = useState(false);
  // Rinomina sessione inline: id in editing + valore corrente.
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  const isLawyer = user.role === "avvocato";
  const inSession = !!currentPatientDbId;
  const phaseDone = (p: Phase) => PHASE_ORDER.indexOf(p) < PHASE_ORDER.indexOf(phase);

  const commitRename = async (sessionId: string) => {
    const name = renameValue.trim();
    if (name) await onRenameSession(sessionId, name);
    setRenamingSessionId(null);
    setRenameValue("");
  };

  const q = search.trim().toLowerCase();
  const filteredPatients = patients.filter((p) => {
    if (!q) return true;
    if ((p.patient_name || "").toLowerCase().includes(q)) return true;
    if ((p.anonymizer_patient_id || "").toLowerCase().includes(q)) return true;
    // Match anche per nome di una sessione del paziente.
    return sessions.some((s) => s.patient_id === p.id && (s.session_name || "").toLowerCase().includes(q));
  });

  // Pre-compute session count per patient: O(P+S) invece di O(P*S)
  const sessionCountMap = useMemo(() => {
    const m = new Map<string, Session[]>();
    for (const s of sessions) {
      if (!s.patient_id) continue;
      const list = m.get(s.patient_id) ?? [];
      list.push(s);
      m.set(s.patient_id, list);
    }
    return m;
  }, [sessions]);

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
      <div className="p-3 flex flex-col gap-2">
        <button
          onClick={onNewPatient}
          className="flex items-center justify-center gap-2 w-full py-2.5 bg-primary text-primary-foreground rounded-xl text-[13px] font-medium hover:bg-primary/90 active:scale-[0.98] transition-all shadow-sm"
        >
          <Plus className="w-4 h-4" /> {isLawyer ? "Nuova pratica" : "Nuovo paziente"}
        </button>
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-sidebar-foreground/40" />
          <input
            type="text"
            placeholder={isLawyer ? "Cerca pratica..." : "Cerca paziente..."}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-2 bg-background/60 border border-sidebar-border rounded-xl text-[12.5px] text-sidebar-foreground placeholder:text-sidebar-foreground/40 focus:outline-none focus:ring-2 focus:ring-primary/15 transition-all"
          />
        </div>
      </div>

      {/* Tracker fasi — solo quando una sessione è aperta */}
      {inSession && (
        <div className="px-3 pb-2">
          <p className="text-[10px] font-medium text-sidebar-foreground/50 uppercase tracking-wider px-2 mb-2">
            Sessione aperta
          </p>
          <div className="bg-background/60 rounded-xl p-2 space-y-0.5">
            <p className="text-[12px] font-semibold text-sidebar-foreground px-2 pt-1 pb-2 truncate" style={ddsSerif}>
              {patientLabel || (isLawyer ? "Nuova pratica" : "Nuovo paziente")}
            </p>
            {/* "Dati paziente": informativo, sempre completato una volta in sessione —
                non ha uno schermo dedicato da rivisitare (governato da showNewPatientForm
                in App.tsx, non dal `phase` tracciato qui). */}
            <div className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[12px] text-sidebar-foreground/70">
              <div className="w-4 h-4 rounded-full flex items-center justify-center shrink-0 bg-emerald-100">
                <Check className="w-2.5 h-2.5 text-emerald-600" />
              </div>
              Dati paziente
            </div>
            {PHASE_ORDER.map((p) => {
              const Icon = SESSION_PHASE_ICONS[p];
              const active = p === phase;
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

      <div className="flex-1 overflow-y-auto px-2 py-1">
        <div className="px-2 py-1.5 text-[10px] font-semibold text-sidebar-foreground/50 uppercase tracking-wider">
          {isLawyer ? "Pratiche" : "Pazienti"}
        </div>
        {filteredPatients.length === 0 ? (
          <div className="px-2 py-2 text-[12.5px] text-sidebar-foreground/50">
            {search
              ? "Nessun risultato."
              : isLawyer
                ? "Nessuna pratica. Creane una."
                : "Nessun paziente. Creane uno."}
          </div>
        ) : (
          filteredPatients.map((p) => {
            const isActive = p.id === currentPatientDbId;
            const expanded = expandedPatient === p.id;
            const sessionsForPatient = sessionCountMap.get(p.id) ?? [];
            return (
              <div key={p.id}>
                <button
                  onClick={() => onSelectPatient(p)}
                  className={cn(
                    "w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] transition-all text-left mb-0.5",
                    isActive ? "bg-primary text-primary-foreground shadow-sm" : "text-sidebar-foreground hover:bg-sidebar-accent",
                  )}
                >
                  <div
                    className={cn(
                      "w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-semibold shrink-0",
                      isActive ? "bg-white/20 text-white" : "bg-accent text-primary",
                    )}
                  >
                    {initialsOf(p.patient_name)}
                  </div>
                  <span className="flex-1 truncate">{p.patient_name || "Paziente"}</span>
                  {sessionsForPatient.length > 0 && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setExpandedPatient(expanded ? null : p.id);
                      }}
                      className={cn("shrink-0", isActive ? "text-white/70" : "text-sidebar-foreground/40")}
                    >
                      {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                    </button>
                  )}
                </button>
                {expanded && sessionsForPatient.length > 0 && (
                  <div className="pl-7 pr-1 pb-1 flex flex-col gap-0.5">
                    {sessionsForPatient.map((s) =>
                      renamingSessionId === s.id ? (
                        <input
                          key={s.id}
                          autoFocus
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          onBlur={() => commitRename(s.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") commitRename(s.id);
                            if (e.key === "Escape") {
                              setRenamingSessionId(null);
                              setRenameValue("");
                            }
                          }}
                          className="w-full px-2 py-1 bg-background border border-primary/40 rounded-lg text-[12px] text-sidebar-foreground focus:outline-none focus:ring-2 focus:ring-primary/20"
                        />
                      ) : (
                        <div key={s.id} className="flex items-center gap-2 group px-2 py-1.5 rounded-lg hover:bg-sidebar-accent transition-colors">
                          <button
                            className="flex items-center gap-2 flex-1 min-w-0 text-left text-[12px] text-sidebar-foreground/70 hover:text-sidebar-foreground transition-colors"
                            onClick={() => onSelectPatient(p)}
                          >
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                            <span className="truncate">{s.session_name || "Sessione"}</span>
                          </button>
                          <button
                            className="opacity-0 group-hover:opacity-100 p-1 text-sidebar-foreground/40 hover:text-sidebar-foreground transition-all shrink-0"
                            title="Rinomina sessione"
                            onClick={(e) => {
                              e.stopPropagation();
                              setRenamingSessionId(s.id);
                              setRenameValue(s.session_name || "");
                            }}
                          >
                            <RefreshCw className="w-3 h-3" />
                          </button>
                        </div>
                      ),
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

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
```

- [ ] **Step 2: Replace `src/components/shell/Header.tsx` in full**

```tsx
import { RefreshCw, Shield, Library as LibraryIcon, Settings, LogOut, Brain } from "lucide-react";
import type { User } from "@/types";
import { ddsSerif } from "@/lib/utils/fonts";

export function Header({
  user,
  userRole,
  patientName,
  darkMode,
  onToggleDarkMode,
  isAdmin,
  onLogout,
  onSettings,
  onGoHome,
  onShowAdminDashboard,
  onShowLibrary,
}: {
  user: User;
  userRole: "medico" | "avvocato";
  patientName: string;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  isAdmin: boolean;
  onLogout: () => void;
  onSettings: () => void;
  onGoHome: () => void;
  onShowAdminDashboard: () => void;
  onShowLibrary: () => void;
}) {
  const isLawyer = userRole === "avvocato";
  // data-dark su body è gestito da useUI.useEffect (single source of truth).
  // Il toggle chiaro/scuro non è renderizzato in questo header: il nuovo design
  // system non ha ancora una palette dark (vedi Foundations phase). darkMode/
  // onToggleDarkMode restano nella firma per non toccare il call site in App.tsx.
  // Le fasi della sessione non sono più mostrate qui: vivono nel tracker della
  // Sidebar (vedi Addendum 2 dello spec di migrazione).
  void user;
  void darkMode;
  void onToggleDarkMode;

  return (
    <header className="h-[60px] flex items-stretch shrink-0 bg-background border-b border-border relative z-[100]">
      {/* Logo — larghezza allineata alla sidebar, stessa banda bg-sidebar */}
      <button
        onClick={onGoHome}
        className="w-[264px] shrink-0 flex items-center px-[18px] gap-2.5 bg-sidebar border-r border-sidebar-border cursor-pointer select-none"
      >
        <div className="w-8 h-8 rounded-[10px] bg-primary flex items-center justify-center text-white shrink-0">
          <Brain className="w-4 h-4" />
        </div>
        <span className="text-[17px] font-semibold text-sidebar-foreground tracking-tight" style={ddsSerif}>DiDi</span>
        <span className="text-[9px] font-bold tracking-wide bg-primary text-white px-2 py-0.5 rounded-full">CLOUD</span>
      </button>

      <div className="flex-1 flex items-center px-5 gap-2.5 min-w-0">
        {/* Breadcrumb: Home › <nome paziente/pratica corrente> */}
        <button
          onClick={onGoHome}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[13px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors shrink-0"
        >
          <RefreshCw className="w-3 h-3" /> {isLawyer ? "Pratiche" : "Pazienti"}
        </button>
        {patientName && (
          <>
            <span className="text-muted-foreground/40 shrink-0">›</span>
            <span className="text-[13px] font-semibold text-foreground truncate">{patientName}</span>
          </>
        )}
      </div>

      <div className="flex items-center gap-1.5 px-3.5 shrink-0">
        {isAdmin && (
          <button
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-[12px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
            onClick={onShowAdminDashboard}
            title="Dashboard Admin"
          >
            <Shield className="w-3.5 h-3.5" /> Admin
          </button>
        )}

        <button
          className="p-2 rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
          onClick={onShowLibrary}
          title="Libreria"
        >
          <LibraryIcon className="w-3.5 h-3.5" />
        </button>

        <button
          className="p-2 rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
          onClick={onSettings}
          title="Impostazioni"
        >
          <Settings className="w-3.5 h-3.5" />
        </button>

        <button
          className="p-2 rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
          onClick={onLogout}
          title="Esci"
        >
          <LogOut className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
}
```

- [ ] **Step 3: Update the `<Header>` and `<Sidebar>` call sites in `src/App.tsx`**

Current (locate with `grep -n "<Header\|<Sidebar" src/App.tsx`):

```tsx
      <Header
        user={auth.user}
        userRole={auth.userRole}
        patientName={patientsAndSessions.patientName}
        darkMode={ui.darkMode}
        onToggleDarkMode={ui.toggleDarkMode}
        phase={phase}
        onPhaseChange={setPhase}
        canGoToPhase={(p) => {
          // puoi tornare alle fasi completate
          if (p === "upload") return true;
          if (p === "validation") return documents.documentsData.length > 0 || phase === "validation";
          if (p === "reasoning") return chat.messages.length > 0 || phase === "reasoning";
          return false;
        }}
        isAdmin={isAdmin}
        onLogout={auth.logout}
        onSettings={() =>
          settings.openSettings(auth.user.display_name, auth.user.gender)
        }
        onGoHome={backToPatientsHome}
        onShowAdminDashboard={() => setShowAdmin(true)}
        onShowLibrary={() => wiki.setShowLibrary(true)}
      />

      {/* Layout body */}
      <div className="flex-1 flex overflow-hidden">
        {/* Sidebar sinistra */}
        <Sidebar
          user={auth.user}
          patients={patientsAndSessions.patients}
          sessions={patientsAndSessions.sessions}
          currentPatientDbId={patientsAndSessions.currentPatientDbId}
          onSelectPatient={selectPatient}
          onNewPatient={goToNewPatient}
          onShowLibrary={() => wiki.setShowLibrary(true)}
          onShowWikiGraph={() => wiki.setShowKnowledgeMap(true)}
          onShowSettings={() =>
            settings.openSettings(auth.user.display_name, auth.user.gender)
          }
          onRenameSession={patientsAndSessions.renameSession}
          ui={ui}
        />
```

Replace with:

```tsx
      <Header
        user={auth.user}
        userRole={auth.userRole}
        patientName={patientsAndSessions.patientName}
        darkMode={ui.darkMode}
        onToggleDarkMode={ui.toggleDarkMode}
        isAdmin={isAdmin}
        onLogout={auth.logout}
        onSettings={() =>
          settings.openSettings(auth.user.display_name, auth.user.gender)
        }
        onGoHome={backToPatientsHome}
        onShowAdminDashboard={() => setShowAdmin(true)}
        onShowLibrary={() => wiki.setShowLibrary(true)}
      />

      {/* Layout body */}
      <div className="flex-1 flex overflow-hidden">
        {/* Sidebar sinistra */}
        <Sidebar
          user={auth.user}
          patients={patientsAndSessions.patients}
          sessions={patientsAndSessions.sessions}
          currentPatientDbId={patientsAndSessions.currentPatientDbId}
          patientLabel={patientsAndSessions.patientName}
          phase={phase}
          onPhaseChange={setPhase}
          canGoToPhase={(p) => {
            // puoi tornare alle fasi completate
            if (p === "upload") return true;
            if (p === "validation") return documents.documentsData.length > 0 || phase === "validation";
            if (p === "reasoning") return chat.messages.length > 0 || phase === "reasoning";
            return false;
          }}
          onSelectPatient={selectPatient}
          onNewPatient={goToNewPatient}
          onShowLibrary={() => wiki.setShowLibrary(true)}
          onShowWikiGraph={() => wiki.setShowKnowledgeMap(true)}
          onShowSettings={() =>
            settings.openSettings(auth.user.display_name, auth.user.gender)
          }
          onRenameSession={patientsAndSessions.renameSession}
          ui={ui}
        />
```

- [ ] **Step 4: Verify typecheck and build**

Run: `npm run lint` — expect exit code 0.
Run: `npm run build` — expect exit code 0.

- [ ] **Step 5: Manually verify rendering and behavior**

Run: `npm run dev`, log in. Confirm:
1. Header no longer shows phase tabs — just logo, breadcrumb ("Pazienti"/patient name), and the right-side actions (Admin/Libreria/Impostazioni/Esci).
2. On the dashboard (no session open), the Sidebar shows no "Sessione aperta" panel — just the new-patient button, search, and patient list, as before.
3. Opening a patient (Documenti/Chat) or creating a new one makes the "Sessione aperta" panel appear in the Sidebar: patient name, "Dati paziente" always checkmarked, and Documenti/Validazione/Chat showing correct done/active/locked states.
4. Clicking a reachable (done or unlocked) phase in the tracker navigates exactly like the old header tabs did; clicking an unreachable one does nothing (disabled).
5. Closing the session (clicking "Pazienti"/logo) makes the tracker panel disappear again.
6. The rest of the Sidebar (search, patient list, session expand/rename, footer) is unaffected.
7. No console errors.

- [ ] **Step 6: Commit**

```bash
git add src/components/shell/Sidebar.tsx src/components/shell/Header.tsx src/App.tsx
git commit -m "$(cat <<'EOF'
feat(design): move session phase tracker from Header to Sidebar

Matches the Figma prototype's navigation pattern: phase progress is
shown as a vertical checklist in the sidebar (with "Dati paziente"
always marked done, informational only) instead of horizontal tabs
in the header. onPhaseChange/canGoToPhase keep identical logic, only
their prop location moves from Header to Sidebar. Header simplifies
to logo + breadcrumb + actions.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: Add phase eyebrow + Validation progress bar

**Files:**
- Modify: `src/components/documents/UploadPhase.tsx`
- Modify: `src/components/documents/DocumentValidation.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- `DocumentValidation` gains one new prop: `patientName: string` (additive).

- [ ] **Step 1: Add the eyebrow to `UploadPhase`**

Current `src/components/documents/UploadPhase.tsx` (the heading, near the top of the `return`):

```tsx
      <h1 className="text-[22px] font-semibold text-foreground mb-1" style={ddsSerif}>
        {patientName || "Nuova Sessione"}
      </h1>
```

Replace with:

```tsx
      <p className="text-[11px] text-muted-foreground mb-1">Fase 2 · {patientName || "Nuovo paziente"}</p>
      <h1 className="text-[22px] font-semibold text-foreground mb-1" style={ddsSerif}>
        {patientName || "Nuova Sessione"}
      </h1>
```

- [ ] **Step 2: Add the `patientName` prop to `DocumentValidationProps` and thread it through**

Current `src/components/documents/DocumentValidation.tsx` interface (near the top):

```tsx
interface DocumentValidationProps {
  documentsData: DocumentAnalysis[];
  files: FileData[];
```

Replace with:

```tsx
interface DocumentValidationProps {
  documentsData: DocumentAnalysis[];
  files: FileData[];
  patientName: string;
```

Current function signature/destructuring:

```tsx
export function DocumentValidation({
  documentsData,
  files,
  isAnalyzing = false,
```

Replace with:

```tsx
export function DocumentValidation({
  documentsData,
  files,
  patientName,
  isAnalyzing = false,
```

- [ ] **Step 3: Add the eyebrow and progress bar to `DocumentValidation`'s main return**

Current (the header block, right after the opening `<div className="w-full">`):

```tsx
      <div className="flex items-center gap-3 mb-4">
        <div className="w-9 h-9 rounded-xl bg-accent flex items-center justify-center shrink-0">
          <CheckCircle2 className="w-4 h-4 text-primary" />
        </div>
        <div>
          <h1 className="text-[20px] font-semibold text-foreground" style={ddsSerif}>
            Validazione parametri
          </h1>
          <p className="text-[13px] text-muted-foreground">
            Rivedi e correggi i dati estratti, poi conferma per renderli disponibili alla chat.
          </p>
        </div>
      </div>
```

Replace with:

```tsx
      <p className="text-[11px] text-muted-foreground mb-1">Fase 3 · {patientName || "Nuovo paziente"}</p>
      <div className="flex items-center gap-3 mb-4">
        <div className="w-9 h-9 rounded-xl bg-accent flex items-center justify-center shrink-0">
          <CheckCircle2 className="w-4 h-4 text-primary" />
        </div>
        <div>
          <h1 className="text-[20px] font-semibold text-foreground" style={ddsSerif}>
            Validazione parametri
          </h1>
          <p className="text-[13px] text-muted-foreground">
            Rivedi e correggi i dati estratti, poi conferma per renderli disponibili alla chat.
          </p>
        </div>
      </div>

      {documentsData.length > 0 && (
        <div className="flex items-center gap-3 mb-3">
          <span className="text-[11px] text-muted-foreground shrink-0">
            {documentsData.filter((d) => d.isValidated).length} / {documentsData.length} validati
          </span>
          <div className="flex-1 h-1.5 bg-secondary rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-500 rounded-full transition-all duration-500"
              style={{
                width: `${(documentsData.filter((d) => d.isValidated).length / documentsData.length) * 100}%`,
              }}
            />
          </div>
        </div>
      )}
```

- [ ] **Step 4: Refine the document tabs to a three-state pill style**

Current tabs block (both the `documentsData.map` and `pendingFiles.map` inside the `{documentsData.length + pendingFiles.length > 1 && (...)}` block):

```tsx
          {documentsData.map((d) => (
            <button
              key={d.fileId}
              onClick={() => selectDoc(d.fileId)}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium transition-all",
                d.fileId === activeFileId ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:text-foreground",
              )}
            >
              {d.isValidated && <CheckCircle2 className="w-3.5 h-3.5" />}
              <span className="truncate max-w-[160px]">{d.fileName}</span>
            </button>
          ))}
          {/* Tab segnaposto per i documenti ancora in analisi (es. aggiunti dalla chat) */}
          {pendingFiles.map((f) => (
            <button
              key={f.id}
              onClick={() => selectDoc(f.id)}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium transition-all",
                f.id === activeFileId ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:text-foreground",
              )}
            >
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span className="truncate max-w-[160px]">{f.name}</span>
            </button>
          ))}
```

Replace with:

```tsx
          {documentsData.map((d) => {
            const active = d.fileId === activeFileId;
            return (
              <button
                key={d.fileId}
                onClick={() => selectDoc(d.fileId)}
                className={cn(
                  "flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-medium transition-all",
                  active
                    ? "bg-primary text-primary-foreground"
                    : d.isValidated
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-secondary text-muted-foreground hover:text-foreground",
                )}
              >
                {!active && d.isValidated ? <Check className="w-3.5 h-3.5" /> : <FileText className="w-3.5 h-3.5" />}
                <span className="truncate max-w-[160px]">{d.fileName}</span>
              </button>
            );
          })}
          {/* Tab segnaposto per i documenti ancora in analisi (es. aggiunti dalla chat) */}
          {pendingFiles.map((f) => (
            <button
              key={f.id}
              onClick={() => selectDoc(f.id)}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-medium transition-all",
                f.id === activeFileId ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:text-foreground",
              )}
            >
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span className="truncate max-w-[160px]">{f.name}</span>
            </button>
          ))}
```

Add `Check` to the `lucide-react` import line (currently `FileText, Image as ImageIcon, Plus, Trash2, CheckCircle2, MessageSquare, ExternalLink, RefreshCw, Download, Loader2`):

```tsx
import {
  FileText,
  Image as ImageIcon,
  Plus,
  Trash2,
  CheckCircle2,
  MessageSquare,
  ExternalLink,
  RefreshCw,
  Download,
  Loader2,
  Check,
} from "lucide-react";
```

- [ ] **Step 5: Pass `patientName` at the `<DocumentValidation>` call site in `src/App.tsx`**

Current (locate with `grep -n "<DocumentValidation" src/App.tsx`):

```tsx
                  <DocumentValidation
                    documentsData={documents.documentsData}
                    files={documents.files}
```

Replace with:

```tsx
                  <DocumentValidation
                    documentsData={documents.documentsData}
                    files={documents.files}
                    patientName={patientsAndSessions.patientName}
```

- [ ] **Step 6: Verify typecheck and build**

Run: `npm run lint` — expect exit code 0.
Run: `npm run build` — expect exit code 0.

- [ ] **Step 7: Manually verify rendering and behavior**

Run: `npm run dev`, log in, open a patient. Confirm:
1. Documenti (upload) screen shows "Fase 2 · <nome paziente>" above the title.
2. Validazione screen shows "Fase 3 · <nome paziente>" above the title, and — once at least one document is analyzed — the "X / N validati" progress bar with a green fill proportional to validated count.
3. Document tabs: the active tab is a solid green pill with a file icon; a validated-but-inactive tab is a light green pill with a checkmark; a not-yet-validated-and-inactive tab is a light gray pill with a file icon; a still-analyzing tab keeps its spinner.
4. Everything from the Validation phase's prior review (resizable panels, parameter editing, confirm button) still works — this task only touches the header/tabs area, not the split panel.
5. No console errors.

- [ ] **Step 8: Commit**

```bash
git add src/components/documents/UploadPhase.tsx src/components/documents/DocumentValidation.tsx src/App.tsx
git commit -m "$(cat <<'EOF'
feat(design): add phase eyebrow and validation progress bar

Matches the Figma prototype: "Fase N · <paziente>" label above the
Documenti and Validazione titles, and a "X / N validati" progress
bar plus three-state document tab pills (active/validated/pending)
on the Validazione screen. Numbering matches the new sidebar tracker
(Dati paziente=1, Documenti=2, Validazione=3, Chat=4).

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: End-to-end verification

**Files:** none (verification only)

- [ ] **Step 1: Full production build**

Run: `npm run build` — expect exit code 0.

- [ ] **Step 2: Typecheck**

Run: `npm run lint` — expect exit code 0.

- [ ] **Step 3: Confirm no other screen was affected**

Run: `npm run dev`, log in, and click through: dashboard → chat → admin → settings → wiki → knowledge graph.

Expected: dashboard and shell (header/sidebar) reflect the new tracker; chat/admin/settings/wiki/graph are unaffected (chat still legacy-styled at this point in the migration, just without header phase tabs above it — confirm the header still renders sensibly with no tabs on every screen, not just Documenti/Validazione).

- [ ] **Step 4: Confirm `git diff --stat` scope**

Run: `git diff --stat <plan-start-commit>..HEAD -- src/`
Expected: only `src/App.tsx`, `src/components/shell/Sidebar.tsx`, `src/components/shell/Header.tsx`, `src/components/documents/UploadPhase.tsx`, `src/components/documents/DocumentValidation.tsx` appear.

- [ ] **Step 5: Mark phase complete**

No commit needed (verification-only task). Next phase per the design spec: Chat/Reasoning (`ChatPhase`) — remember to add its "Fase 4 · <paziente>" eyebrow when migrating it, to match the numbering established here.
