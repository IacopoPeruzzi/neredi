# Shell Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restyle the app shell — `Header` (top bar: logo, breadcrumb, phase tabs, actions) and `Sidebar` (left rail: patient/session browser) — to the new design system, and promote the `.dds` scope from Login's local usage to the whole authenticated app, so every future phase (Dashboard, Upload, Validation, Chat, Admin, Settings, Wiki, Graph) automatically inherits the new tokens without re-adding `.dds` itself.

**Architecture:** Three moves: (1) promote `.dds` to `<body>` in `index.html` — safe and inert for any screen not yet using the new utility classes, and it also resolves a risk flagged after the Foundations review (Radix/shadcn components render via `createPortal` to `document.body`, outside any component-local `.dds` wrapper; scoping at `<body>` covers portals too, ahead of the first Radix component landing in a later phase); (2) extract `Header` and `Sidebar` into their own files under `src/components/shell/`, following the same extract-then-restyle pattern used for `AuthGate` in the Login phase; (3) restyle both to the new design system's light `bg-sidebar` rail (replacing the current dark navy rail) with the new primary-green accent, preserving every handler, state variable, and piece of copy exactly.

**Tech Stack:** React 19, TypeScript, Tailwind CSS v4, lucide-react icons.

## Global Constraints

- Zero behavior change: every handler, state variable, and prop passed to/from hooks (`useUI`, `usePatientsAndSessions`, etc.) stays exactly as it is today. Only JSX structure and `className`/`style` change.
- Zero copy change: every user-facing string stays byte-for-byte identical.
- **Dark/light toggle removed from the restyled `Header`.** The new design system has no dark palette (per the Foundations-phase decision). Per explicit product decision, do not render the sun/moon toggle button in the restyled `Header` — the `darkMode`/`onToggleDarkMode` props stay in `Header`'s type signature (so `src/App.tsx`'s call site needs no change) but are simply unused in the new JSX. Do not delete the props or touch the call site.
- The new design system's `--sidebar` token (`#F0EDE6`, light beige) replaces the current dark navy sidebar (`--sb-bg`). This is an intentional, expected visual change — the whole point of adopting the new design system is its light, warm palette, and the Foundations-phase spec already documented this token.
- Geometry stays fixed: sidebar width 264px (matches the current `--sb-w` value), header height 60px (matches `--hdr-h`), header's logo segment is exactly 264px wide (matches sidebar width, preserving the current "L-shaped" unified rail where the logo segment and sidebar share one background band — now in the new light beige instead of dark navy).
- No new npm dependencies.

---

### Task 1: Promote `.dds` to `<body>` globally

**Files:**
- Modify: `index.html`

**Interfaces:**
- Produces: every element in the document (including future Radix/shadcn portals mounted to `document.body`) inherits the `.dds` CSS custom properties and can use the new Tailwind color utilities, without needing its own local `.dds` wrapper.
- Consumed by: Task 3 (`Header` restyle) and Task 5 (`Sidebar` restyle), both of which use `bg-sidebar`, `bg-primary`, etc. and need this scope to be in effect since neither component is a descendant of `AuthGate`'s local `.dds` wrapper.

- [ ] **Step 1: Add the `dds` class to `<body>` in `index.html`**

Find this line in `index.html` (in the `<body>` tag, exact current content depends on what else is on the tag — read the file first to confirm there's no existing `class`/`className` attribute to merge with):

```html
<body>
```

Replace with:

```html
<body class="dds">
```

If `<body>` already has other attributes (check the actual file before editing — do not assume), add `class="dds"` alongside them rather than overwriting.

- [ ] **Step 2: Verify zero visual regression on any not-yet-migrated screen**

Run: `npm run build` — expect exit code 0.

Run: `npm run dev`, open the app, log in, and view the dashboard (patients list), a patient's documents, admin, settings, wiki, and the knowledge graph.

Expected: all of these render exactly as before — they use only the legacy `didi-*` CSS classes and `var(--text)`/`var(--accent)`/etc., none of which reference the new `--background`/`--foreground`/`--primary`/etc. tokens now available on `.dds`. This step is inert for them. Only the (already-migrated) login screen and — once Tasks 2-6 land — the shell (`Header`/`Sidebar`) actually consume the new tokens.

- [ ] **Step 3: Commit**

```bash
git add index.html
git commit -m "$(cat <<'EOF'
feat(design): promote .dds scope to <body>

Makes the new design system's tokens available to every element in
the document, including future Radix/shadcn portals mounted to
document.body (which sit outside any component-local .dds wrapper).
Inert for every screen that doesn't yet use the new Tailwind color
utilities — only AuthGate (already migrated) and the shell
(next tasks) actually consume it.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: Extract `Header` into its own file

**Files:**
- Create: `src/components/shell/Header.tsx`
- Modify: `src/config/constants.ts` (add `Phase`, `PHASE_ORDER`, `PHASE_LABELS` — see rationale below)
- Modify: `src/App.tsx` (remove the inline `Header` function, import it and the phase constants from their new homes)

**Interfaces:**
- Produces: `export function Header({ user, userRole, patientName, darkMode, onToggleDarkMode, phase, onPhaseChange, canGoToPhase, isAdmin, onLogout, onSettings, onGoHome, onShowAdminDashboard, onShowLibrary }: HeaderProps)` from `src/components/shell/Header.tsx` — same props as today.
- Produces: `export type Phase = "upload" | "validation" | "reasoning"`, `export const PHASE_ORDER: Phase[]`, `export const PHASE_LABELS: Record<Phase, string>` from `src/config/constants.ts`.
- Consumed by: `src/App.tsx`, which today defines `Phase`/`PHASE_ORDER`/`PHASE_LABELS` locally (used for its own `useState<Phase>` and passed into `Header`) and calls `<Header ... />`.

**Why move `Phase`/`PHASE_ORDER`/`PHASE_LABELS`:** they're currently defined in `src/App.tsx` and used both there (`useState<Phase>`) and inside `Header`. Once `Header` moves to its own file, it needs these — importing them from `src/App.tsx` would create a circular module import (`App.tsx` → `Header.tsx` → `App.tsx`); moving them to `src/config/constants.ts` (which already holds small cross-cutting constants like `ADMIN_EMAIL`) avoids that and gives both files a shared, non-circular source.

- [ ] **Step 1: Add `Phase`, `PHASE_ORDER`, `PHASE_LABELS` to `src/config/constants.ts`**

Append to the end of `src/config/constants.ts`:

```ts

// ── Fasi del workflow paziente (upload → validazione → chat) ─────────────────
// Condiviso tra App.tsx (stato) e Header.tsx (tab di navigazione).
export type Phase = "upload" | "validation" | "reasoning";
export const PHASE_ORDER: Phase[] = ["upload", "validation", "reasoning"];
export const PHASE_LABELS: Record<Phase, string> = {
  upload: "Documenti",
  validation: "Validazione",
  reasoning: "Chat",
};
```

- [ ] **Step 2: Remove `Phase`/`PHASE_ORDER`/`PHASE_LABELS` from `src/App.tsx`**

Current `src/App.tsx:85-96`:

```tsx
// ============================================================================
// Fasi — ordine e label
// ============================================================================

type Phase = "upload" | "validation" | "reasoning";
const PHASE_ORDER: Phase[] = ["upload", "validation", "reasoning"];
const PHASE_LABELS: Record<Phase, string> = {
  upload: "Documenti",
  validation: "Validazione",
  reasoning: "Chat",
};

// ============================================================================
// App principale
// ============================================================================
```

Replace with:

```tsx
// ============================================================================
// App principale
// ============================================================================
```

Then add the import. Find the imports block (`src/App.tsx`, near `import { ADMIN_EMAIL } from "@/config/constants";`) and replace:

```tsx
import { ADMIN_EMAIL } from "@/config/constants";
```

with:

```tsx
import { ADMIN_EMAIL } from "@/config/constants";
import type { Phase } from "@/config/constants";
```

`PHASE_ORDER` and `PHASE_LABELS` are, as of this plan's writing, used only inside `Header` (verified: `grep -n "PHASE_ORDER\|PHASE_LABELS" src/App.tsx` matches only the definition and the `Header` function body, nothing else in `App.tsx`) — so `src/App.tsx` only needs the `Phase` type for its own `useState<Phase>`, not the two value exports. Step 5 re-verifies this after the `Header` function is actually removed, in case something changed.

- [ ] **Step 3: Create `src/components/shell/Header.tsx`**

Byte-for-byte move of the current `Header` function (`src/App.tsx`, the `function Header({...}) {...}` block — locate it with `grep -n "^function Header" src/App.tsx`), unchanged except for imports and `export`:

```tsx
import { RefreshCw, Check, Shield, Library as LibraryIcon, Settings, LogOut, Brain } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { PHASE_ORDER, PHASE_LABELS } from "@/config/constants";
import type { Phase } from "@/config/constants";
import type { User } from "@/types";

export function Header({
  user,
  userRole,
  patientName,
  darkMode,
  onToggleDarkMode,
  phase,
  onPhaseChange,
  canGoToPhase,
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
  phase: Phase;
  onPhaseChange: (p: Phase) => void;
  canGoToPhase: (p: Phase) => boolean;
  isAdmin: boolean;
  onLogout: () => void;
  onSettings: () => void;
  onGoHome: () => void;
  onShowAdminDashboard: () => void;
  onShowLibrary: () => void;
}) {
  const isLawyer = userRole === "avvocato";
  // data-dark su body è gestito da useUI.useEffect (single source of truth)

  const phaseDone = (p: Phase) => PHASE_ORDER.indexOf(p) < PHASE_ORDER.indexOf(phase);

  return (
    <header className="didi-hdr">
      {/* Logo + sidebar toggle */}
      <div className="didi-hdr-logo" onClick={onGoHome}>
        <div className="didi-hdr-logo-icon">
          <Brain className="w-5 h-5" />
        </div>
        <span className="didi-hdr-logo-name">DiDi</span>
        <span className="didi-hdr-logo-chip">CLOUD</span>
      </div>

      <div className="didi-hdr-center">
        {/* Breadcrumb: Home › <nome paziente/pratica corrente> */}
        <button className="didi-bc-home" onClick={onGoHome}>
          <RefreshCw className="w-3 h-3" /> {isLawyer ? "Pratiche" : "Pazienti"}
        </button>
        {patientName && (
          <>
            <span className="didi-bc-sep">›</span>
            <span className="didi-bc-cur">{patientName}</span>
          </>
        )}

        {/* Phase tabs (pill stile OLD) */}
        <div className="didi-phase-tabs" role="tablist" aria-label="Fasi del workflow">
          {PHASE_ORDER.map((p, i) => {
            const active = p === phase;
            const done = phaseDone(p);
            const disabled = !active && !done && !canGoToPhase(p);
            return (
              <button
                key={p}
                onClick={() => !disabled && onPhaseChange(p)}
                disabled={disabled}
                role="tab"
                aria-selected={active}
                className={cn(
                  "didi-phase-tab",
                  active && "active",
                  done && "done",
                  disabled && "disabled",
                )}
                title={PHASE_LABELS[p]}
              >
                <span className="didi-phase-num">{done ? <Check className="w-3 h-3" /> : i + 1}</span>
                {PHASE_LABELS[p]}
              </button>
            );
          })}
        </div>
      </div>

      <div className="didi-hdr-right">
        {/* Dark/light toggle con icona identificativa (sole/luna). Il tema medico/avvocato
            NON è scelibile: è determinato dal ruolo dell'utente (medico=blu, avvocato=arancio). */}
        <button
          onClick={onToggleDarkMode}
          className="didi-btn didi-btn-ghost didi-btn-sm"
          aria-label={darkMode ? "Passa al tema chiaro" : "Passa al tema scuro"}
          title={darkMode ? "Tema chiaro" : "Tema scuro"}
        >
          {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>

        {isAdmin && (
          <button
            className="didi-btn didi-btn-ghost didi-btn-sm"
            onClick={onShowAdminDashboard}
            title="Dashboard Admin"
          >
            <Shield className="w-3.5 h-3.5" /> Admin
          </button>
        )}

        <button
          className="didi-btn didi-btn-ghost didi-btn-sm"
          onClick={onShowLibrary}
          title="Libreria"
        >
          <LibraryIcon className="w-3.5 h-3.5" />
        </button>

        <button
          className="didi-btn didi-btn-ghost didi-btn-sm"
          onClick={onSettings}
          title="Impostazioni"
        >
          <Settings className="w-3.5 h-3.5" />
        </button>

        <button
          className="didi-btn didi-btn-ghost didi-btn-sm"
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

This step-3 code block still references `Sun`/`Moon` (the legacy dark-toggle icons) and the legacy `didi-*` classes — that's intentional, this task is a **pure move**, not a restyle (the restyle, including removing the toggle, happens in Task 3). Add `Sun, Moon` to the icon import line so this compiles standalone:

```tsx
import { RefreshCw, Check, Shield, Library as LibraryIcon, Settings, LogOut, Brain, Sun, Moon } from "lucide-react";
```

(This corrected import line replaces the one shown above it in this step — use `RefreshCw, Check, Shield, Library as LibraryIcon, Settings, LogOut, Brain, Sun, Moon`.)

- [ ] **Step 4: Remove the moved `Header` function from `src/App.tsx`**

Delete the `function Header({ ... }) { ... }` block from `src/App.tsx` — locate its exact start/end with `grep -n "^function Header\|^// ====" src/App.tsx` (the function is bounded above and below by `// ====...` comment separators, same pattern as `AuthGate` in the Login phase). Keep the `// Patients Home` section header comment that follows it.

- [ ] **Step 5: Add the import and check for now-unused icons in `src/App.tsx`**

Add the import (place it near the other component imports, e.g. after `import { AuthGate } from "@/components/auth/AuthGate";`):

```tsx
import { Header } from "@/components/shell/Header";
```

`Header` used `RefreshCw`, `Check`, `Shield`, `Library as LibraryIcon`, `Settings`, `LogOut`, `Brain`, `Sun`, `Moon` from the shared `lucide-react` import block in `src/App.tsx`. Check whether any are now unused elsewhere in `src/App.tsx` (same method as the Login phase's Task 1 Step 4 — grep each name; if its only remaining match is the import line itself, remove it from the import block).

- [ ] **Step 6: Verify typecheck, build, and zero behavior change**

Run: `npm run lint` — expect exit code 0.
Run: `npm run build` — expect exit code 0.
Run: `npm run dev`, log in, confirm the header (logo, breadcrumb, phase tabs, dark toggle, admin/library/settings/logout buttons) renders and behaves exactly as before — this task is a pure code move.

- [ ] **Step 7: Commit**

```bash
git add src/components/shell/Header.tsx src/config/constants.ts src/App.tsx
git commit -m "$(cat <<'EOF'
refactor(shell): extract Header into its own file

Pure move, no behavior or visual change. Phase/PHASE_ORDER/PHASE_LABELS
moved to src/config/constants.ts (shared by App.tsx and Header.tsx,
avoiding a circular import between them).

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: Restyle `Header` to the new design system

**Files:**
- Modify: `src/components/shell/Header.tsx`

**Interfaces:**
- Produces: same `export function Header(...)` signature, same rendered semantics — no new props, no removed props (`darkMode`/`onToggleDarkMode` stay in the type even though unused in JSX, per Global Constraints).

- [ ] **Step 1: Replace the imports**

Current (from Task 2):

```tsx
import { RefreshCw, Check, Shield, Library as LibraryIcon, Settings, LogOut, Brain, Sun, Moon } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { PHASE_ORDER, PHASE_LABELS } from "@/config/constants";
import type { Phase } from "@/config/constants";
import type { User } from "@/types";
```

Replace with (drops `Sun`/`Moon`, adds `ddsSerif`):

```tsx
import { RefreshCw, Check, Shield, Library as LibraryIcon, Settings, LogOut, Brain } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { PHASE_ORDER, PHASE_LABELS } from "@/config/constants";
import type { Phase } from "@/config/constants";
import type { User } from "@/types";
import { ddsSerif } from "@/lib/utils/fonts";
```

- [ ] **Step 2: Replace the `Header` function body**

Replace the entire `export function Header(...) { ... }` block with:

```tsx
export function Header({
  user,
  userRole,
  patientName,
  darkMode,
  onToggleDarkMode,
  phase,
  onPhaseChange,
  canGoToPhase,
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
  phase: Phase;
  onPhaseChange: (p: Phase) => void;
  canGoToPhase: (p: Phase) => boolean;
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
  void user;
  void darkMode;
  void onToggleDarkMode;

  const phaseDone = (p: Phase) => PHASE_ORDER.indexOf(p) < PHASE_ORDER.indexOf(phase);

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

        {/* Phase tabs */}
        <div className="flex items-center gap-0.5 ml-3" role="tablist" aria-label="Fasi del workflow">
          {PHASE_ORDER.map((p, i) => {
            const active = p === phase;
            const done = phaseDone(p);
            const disabled = !active && !done && !canGoToPhase(p);
            return (
              <button
                key={p}
                onClick={() => !disabled && onPhaseChange(p)}
                disabled={disabled}
                role="tab"
                aria-selected={active}
                title={PHASE_LABELS[p]}
                className={cn(
                  "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium transition-all",
                  active
                    ? "bg-accent text-primary"
                    : done
                      ? "text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                      : disabled
                        ? "opacity-40 cursor-not-allowed text-muted-foreground"
                        : "text-muted-foreground",
                )}
              >
                <span
                  className={cn(
                    "w-4 h-4 rounded-full flex items-center justify-center text-[10px] shrink-0",
                    active ? "bg-primary text-white" : done ? "bg-emerald-500 text-white" : "bg-secondary text-muted-foreground",
                  )}
                >
                  {done ? <Check className="w-2.5 h-2.5" /> : i + 1}
                </span>
                {PHASE_LABELS[p]}
              </button>
            );
          })}
        </div>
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

Note: `user` is unused in the restyled JSX (it was unused in the original too — `Header` receives `user` but never rendered anything from it directly; verify this by checking the Task 2 code block above, which never references `user` in its JSX either). The `void user; void darkMode; void onToggleDarkMode;` lines suppress no actual TypeScript error (this project's `tsconfig.json` has neither `noUnusedLocals` nor `noUnusedParameters` enabled — confirmed by reading `tsconfig.json`), but keep them anyway as explicit, self-documenting markers of intentionally-unused props, matching the comment above them.

- [ ] **Step 3: Verify typecheck and build**

Run: `npm run lint` — expect exit code 0.
Run: `npm run build` — expect exit code 0.

- [ ] **Step 4: Manually verify rendering and behavior**

Run: `npm run dev`, log in. Confirm:
1. Header shows the new light beige logo segment (264px wide) with a green rounded-square "brain" icon, "DiDi" in serif, and a green "CLOUD" pill.
2. No sun/moon toggle button is visible.
3. Breadcrumb "Pazienti"/"Pratiche" (depending on role) works; selecting a patient shows "› <nome>".
4. Phase tabs (Documenti/Validazione/Chat) show correct active/done/disabled states, numbered circles becoming checkmarks when done, and clicking a reachable tab navigates.
5. Admin button (if the logged-in user is the admin) opens the admin dashboard; Library/Settings/Logout buttons all still work.
6. No console errors.

- [ ] **Step 5: Commit**

```bash
git add src/components/shell/Header.tsx
git commit -m "$(cat <<'EOF'
feat(design): restyle Header to the new design system

Visual restyle only — every handler and copy string is unchanged.
Dark/light toggle removed per product decision (no dark palette yet
in the new design system); darkMode/onToggleDarkMode kept in the
prop signature so the App.tsx call site needs no change.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: Extract `Sidebar` into its own file

**Files:**
- Create: `src/components/shell/Sidebar.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- Produces: `export function Sidebar({ user, patients, sessions, currentPatientDbId, onSelectPatient, onNewPatient, onShowLibrary, onShowWikiGraph, onShowSettings, onRenameSession, ui }: SidebarProps)` from `src/components/shell/Sidebar.tsx` — same props as today.
- Consumed by: `src/App.tsx`, which calls `<Sidebar ... />` with the same props (call site untouched).

- [ ] **Step 1: Create `src/components/shell/Sidebar.tsx`**

Byte-for-byte move of the current `Sidebar` function (`src/App.tsx`, locate with `grep -n "^function Sidebar" src/App.tsx`):

```tsx
import { useState, useMemo } from "react";
import { Plus, Search, ChevronDown, ChevronUp, ChevronRight, RefreshCw, Library as LibraryIcon, BookOpen, Settings } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import type { User } from "@/types";
import type { Patient, Session } from "@/hooks/usePatientsAndSessions";
import type { useUI } from "@/hooks/useUI";

function initialsOf(name: string | undefined): string {
  if (!name) return "??";
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase()).join("") || "??";
}

export function Sidebar({
  user,
  patients,
  sessions,
  currentPatientDbId,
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
      <aside className="didi-sb collapsed">
        <button
          className="didi-sb-new"
          style={{ width: 36, padding: 0, borderRadius: "var(--r-md)" }}
          onClick={ui.toggleLeftSidebar}
          aria-label="Apri sidebar"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </aside>
    );
  }

  return (
    <aside className="didi-sb">
      <div className="didi-sb-top">
        <button className="didi-sb-new" onClick={onNewPatient}>
          <Plus className="w-4 h-4" /> {isLawyer ? "Nuova pratica" : "Nuovo paziente"}
        </button>
        <div className="didi-sb-srch">
          <Search className="w-4 h-4 didi-sb-srch-ic" />
          <input
            type="text"
            placeholder={isLawyer ? "Cerca pratica..." : "Cerca paziente..."}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      <div className="didi-sb-scroll">
        <div className="didi-sb-lbl">{isLawyer ? "Pratiche" : "Pazienti"}</div>
        {filteredPatients.length === 0 ? (
          <div className="px-3 py-2 text-sm" style={{ color: "var(--sb-text-2)" }}>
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
                  className={cn("didi-sb-patient", isActive && "active")}
                >
                  <div className="didi-sb-av">{initialsOf(p.patient_name)}</div>
                  <span className="flex-1 truncate">{p.patient_name || "Paziente"}</span>
                  {sessionsForPatient.length > 0 && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setExpandedPatient(expanded ? null : p.id);
                      }}
                      style={{ color: "inherit", opacity: 0.7 }}
                    >
                      {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                    </button>
                  )}
                </button>
                {expanded && sessionsForPatient.length > 0 && (
                  <div className="didi-sb-sessions">
                    {sessionsForPatient.map((s) =>
                      renamingSessionId === s.id ? (
                        <input
                          key={s.id}
                          autoFocus
                          className="didi-inp didi-sb-sess-rename"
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
                        />
                      ) : (
                        <div key={s.id} className="didi-sb-sess group" style={{ display: "flex", alignItems: "center" }}>
                          <button
                            className="flex items-center gap-2 flex-1 min-w-0"
                            style={{ background: "none", border: "none", color: "inherit", cursor: "pointer", textAlign: "left" }}
                            onClick={() => onSelectPatient(p)}
                          >
                            <span className="didi-sb-dot didi-sb-dot-ok" />
                            <span className="truncate">{s.session_name || "Sessione"}</span>
                          </button>
                          <button
                            className="didi-msg-act"
                            style={{ width: 22, height: 22 }}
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

      <div className="didi-sb-bot">
        <button className="didi-sb-footer-item" onClick={onShowLibrary}>
          <LibraryIcon className="w-4 h-4" /> Libreria
        </button>
        <button className="didi-sb-footer-item" onClick={onShowWikiGraph}>
          <BookOpen className="w-4 h-4" /> Knowledge Map
        </button>

        {/* Account dropdown */}
        <button
          className="didi-sb-footer-item"
          onClick={() => setShowAccount(!showAccount)}
          aria-expanded={showAccount}
        >
          <div
            className="didi-sb-av"
            style={{ width: 24, height: 24, fontSize: 9 }}
          >
            {initialsOf(user.display_name || user.email)}
          </div>
          <span className="flex-1 truncate">{user.display_name || user.email}</span>
          {showAccount ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        </button>
        {showAccount && (
          <div style={{ paddingLeft: 26 }}>
            <button className="didi-sb-footer-item" onClick={onShowSettings}>
              <Settings className="w-4 h-4" /> Impostazioni
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
```

Note: this file defines its **own local copy** of `initialsOf` rather than importing it from `src/App.tsx` (which still needs its own copy too — `PatientsHome` and `PatientInfoModal` in `src/App.tsx` also call `initialsOf` and are out of scope for this plan). Duplicating this 5-line pure function avoids a cross-file dependency for something this small; do not attempt to consolidate it into a shared utils file as part of this task — that's a separate concern from the Shell migration.

This step-1 code block still uses the legacy `didi-*` classes and `var(--sb-text-2)` — intentional, this is a pure move.

- [ ] **Step 2: Remove the moved `Sidebar` function from `src/App.tsx`**

Delete the `function Sidebar({ ... }) { ... }` block from `src/App.tsx` — locate its exact start/end with `grep -n "^function Sidebar\|^// ====" src/App.tsx`. Keep `initialsOf` in `src/App.tsx` (still used by `PatientsHome`/`PatientInfoModal`) and the `// Header` section comment that follows `Sidebar`.

- [ ] **Step 3: Add the import and check for now-unused icons in `src/App.tsx`**

Add the import (near the other component imports):

```tsx
import { Sidebar } from "@/components/shell/Sidebar";
```

`Sidebar` used `Plus`, `Search`, `ChevronDown`, `ChevronUp`, `ChevronRight`, `RefreshCw`, `Library as LibraryIcon`, `BookOpen`, `Settings` from the shared `lucide-react` import block. Check each for remaining usage elsewhere in `src/App.tsx` (same method as before) and remove any now-unused.

- [ ] **Step 4: Verify typecheck, build, and zero behavior change**

Run: `npm run lint` — expect exit code 0.
Run: `npm run build` — expect exit code 0.
Run: `npm run dev`, log in, confirm the sidebar (collapse/expand, new-patient button, search, patient list, session expand/rename, Libreria/Knowledge Map/account dropdown/Impostazioni) renders and behaves exactly as before.

- [ ] **Step 5: Commit**

```bash
git add src/components/shell/Sidebar.tsx src/App.tsx
git commit -m "$(cat <<'EOF'
refactor(shell): extract Sidebar into its own file

Pure move, no behavior or visual change.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: Restyle `Sidebar` to the new design system

**Files:**
- Modify: `src/components/shell/Sidebar.tsx`

**Interfaces:**
- Produces: same `export function Sidebar(...)` signature — no new/removed props.

- [ ] **Step 1: Replace the imports**

Current (from Task 4):

```tsx
import { useState, useMemo } from "react";
import { Plus, Search, ChevronDown, ChevronUp, ChevronRight, RefreshCw, Library as LibraryIcon, BookOpen, Settings } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import type { User } from "@/types";
import type { Patient, Session } from "@/hooks/usePatientsAndSessions";
import type { useUI } from "@/hooks/useUI";
```

No change needed to this block — every icon and import from Task 4 is still used in the restyled JSX below (the collapsed-rail chevron button and every footer/patient/session element keep the same icon set).

- [ ] **Step 2: Replace the `Sidebar` function's `return` statements**

The function body (state, `commitRename`, `filteredPatients`, `sessionCountMap`) is unchanged. Replace only the two `return (...)` blocks (the collapsed-sidebar early return, and the main return) with:

```tsx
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

- [ ] **Step 3: Verify typecheck and build**

Run: `npm run lint` — expect exit code 0.
Run: `npm run build` — expect exit code 0.

- [ ] **Step 4: Manually verify rendering and behavior**

Run: `npm run dev`, log in. Confirm:
1. Sidebar shows the new light beige (`bg-sidebar`) rail, 264px wide, matching the header's logo segment.
2. Collapse (chevron on sidebar footer — wait, there is no explicit collapse button in the expanded state in the current code; only `ui.toggleLeftSidebar` triggers it, likely from elsewhere in the UI — confirm how collapse is currently triggered by searching `toggleLeftSidebar` usage, and exercise that path) and re-expand both render correctly.
3. "Nuovo paziente"/"Nuova pratica" button, search input, and patient list all work; selecting a patient highlights it in green (`bg-primary`).
4. Expanding a patient's sessions, inline-renaming a session (Enter to save, Escape to cancel), and switching sessions all work.
5. Footer: Libreria, Knowledge Map, and the account dropdown (with nested Impostazioni) all work.
6. No console errors.

- [ ] **Step 5: Commit**

```bash
git add src/components/shell/Sidebar.tsx
git commit -m "$(cat <<'EOF'
feat(design): restyle Sidebar to the new design system

Visual restyle only — every handler and copy string is unchanged.
Dark navy rail replaced with the new design system's light bg-sidebar
token, matching the Header's logo segment.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 6: Restyle the outer shell wrapper in `src/App.tsx`

**Files:**
- Modify: `src/App.tsx`

**Interfaces:** none new — this only changes three `className` strings on layout `div`s that already exist; no props, handlers, or children change.

- [ ] **Step 1: Replace the three wrapper classNames**

Current `src/App.tsx` (around where `Header`/`Sidebar` are rendered — locate with `grep -n 'className="didi-app"\|className="didi-app-body"\|className="didi-app-main"' src/App.tsx`):

```tsx
    <div className="didi-app">
```

Replace with:

```tsx
    <div className="flex flex-col h-screen overflow-hidden bg-background">
```

Current:

```tsx
      <div className="didi-app-body">
```

Replace with:

```tsx
      <div className="flex-1 flex overflow-hidden">
```

Current:

```tsx
        <main className="didi-app-main">
```

Replace with:

```tsx
        <main className="flex-1 flex flex-col overflow-hidden min-w-0">
```

Do not touch the `didi-content`/`didi-content--chat` classes inside `<main>` — those belong to the Upload/Validation/Chat phase content, out of scope for this Shell plan (a later phase).

- [ ] **Step 2: Verify typecheck, build, and layout**

Run: `npm run lint` — expect exit code 0.
Run: `npm run build` — expect exit code 0.
Run: `npm run dev`, log in. Confirm the overall page layout (header full-width at the top, sidebar + main content side by side below it, no overflow/scrollbar issues, no layout shift) is identical to before — this is a pure Tailwind-equivalent of the same flex layout the `didi-app*` CSS classes already provided (`display:flex; flex-direction:column; height:100vh; overflow:hidden` etc. — verify these match `index.html`'s `.didi-app`/`.didi-app-body`/`.didi-app-main` rules before making this change, and report a mismatch instead of guessing if they don't).

- [ ] **Step 3: Commit**

```bash
git add src/App.tsx
git commit -m "$(cat <<'EOF'
feat(design): restyle shell layout wrapper to Tailwind utilities

Replaces the didi-app/didi-app-body/didi-app-main legacy CSS classes
with their Tailwind-utility equivalent, matching the geometry exactly
(flex column, 100vh, overflow hidden). No layout change — Header and
Sidebar (already migrated) now sit inside a wrapper using the same
utility-class idiom as the rest of the new design system.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 7: End-to-end verification of the Shell phase

**Files:** none (verification only)

- [ ] **Step 1: Full production build**

Run: `npm run build` — expect exit code 0, no errors/warnings mentioning `Header.tsx`, `Sidebar.tsx`, or `constants.ts`.

- [ ] **Step 2: Typecheck**

Run: `npm run lint` — expect exit code 0.

- [ ] **Step 3: Confirm no other screen was affected beyond the shell**

Run: `npm run dev`, log in, and click through: dashboard (patients list) → a patient's documents → a patient's chat → admin → settings → wiki → knowledge graph.

Expected: the shell (header + sidebar) around every one of these screens now shows the new design system consistently everywhere (since `Header`/`Sidebar` wrap all of them), while the *content area* of each of these screens (not yet migrated) still shows its legacy styling — the visual seam between the new shell and the old content is expected at this point in the migration and will close as later phases land.

- [ ] **Step 4: Confirm `git diff --stat` scope**

Run: `git diff --stat <plan-start-commit>..HEAD -- src/ index.html`
Expected: only `index.html`, `src/App.tsx`, `src/config/constants.ts`, `src/components/shell/Header.tsx`, `src/components/shell/Sidebar.tsx` appear — no file belonging to a not-yet-migrated screen was touched.

- [ ] **Step 5: Mark phase complete**

No commit needed (verification-only task). Shell is migrated; the next phase per the design spec is Dashboard (`PatientsHome`).
