# Dashboard Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restyle `PatientsHome` (the patients/pratiche dashboard — greeting, stat cards, inline "add patient" form, patient card grid) to the new design system, preserving every handler, state variable, and copy string exactly.

**Architecture:** Same two-step pattern used for `AuthGate` (Login phase) and `Header`/`Sidebar` (Shell phase): extract `PatientsHome`, currently inline in `src/App.tsx`, into `src/components/patients/PatientsHome.tsx` (pure move), then restyle it in a second pass. Because `.dds` is now globally scoped on `<body>` (Shell phase, Task 1), `PatientsHome` needs no local `.dds` wrapper of its own — it automatically inherits the new tokens as a descendant of `<body>`.

**Tech Stack:** React 19, TypeScript, Tailwind CSS v4, lucide-react icons.

## Global Constraints

- Zero behavior change: every handler, state variable, and prop stays exactly as it is today. Only JSX structure and `className`/`style` change.
- Zero copy change: every user-facing string stays byte-for-byte identical.
- **Do not add outer padding to `PatientsHome`'s root element.** Its parent, `.didi-content` (`index.html:488-489`, `padding: 32px 36px`), already provides the page padding — this is legacy CSS staying in place until a later phase migrates it. The original `PatientsHome` root is a bare `<div>` with no className for exactly this reason (it relies on its parent's padding); the restyled version must do the same, or padding will double up. Internal spacing between sections (margins between the greeting, stat row, and grid) is fine and expected — only the outer padding is off-limits.
- No new npm dependencies.
- `initialsOf` gets its own local copy in the new file (same pattern as `Sidebar.tsx` in the Shell phase) — `src/App.tsx` keeps its own copy too, since `PatientInfoModal` (not part of this phase) still uses it there.

---

### Task 1: Extract `PatientsHome` into its own file

**Files:**
- Create: `src/components/patients/PatientsHome.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- Produces: `export function PatientsHome({ patients, sessions, userRole, userName, onSelectPatient, onAddDocuments, onOpenInfo, onCreatePatient, onDeletePatient, focusNewPatientSignal }: PatientsHomeProps)` — same props as today.
- Consumed by: `src/App.tsx`, which calls `<PatientsHome ... />` with the same props (call site untouched).

- [ ] **Step 1: Create `src/components/patients/PatientsHome.tsx`**

Byte-for-byte move of the current `PatientsHome` function (`src/App.tsx`, locate with `grep -n "^function PatientsHome" src/App.tsx`):

```tsx
import { useState, useRef, useEffect, useMemo } from "react";
import { Plus, User as UserIcon, Clock, MessageSquare, FilePlus, Trash2 } from "lucide-react";
import type { Patient, Session } from "@/hooks/usePatientsAndSessions";

function initialsOf(name: string | undefined): string {
  if (!name) return "??";
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase()).join("") || "??";
}

export function PatientsHome({
  patients,
  sessions,
  userRole,
  userName,
  onSelectPatient,
  onAddDocuments,
  onOpenInfo,
  onCreatePatient,
  onDeletePatient,
  focusNewPatientSignal,
}: {
  patients: Patient[];
  sessions: Session[];
  userRole: "medico" | "avvocato";
  userName?: string;
  onSelectPatient: (patient: Patient) => void;
  onAddDocuments: (patient: Patient) => void;
  onOpenInfo: (patient: Patient) => void;
  onCreatePatient: (name: string, patientCode?: string) => Promise<string | null>;
  onDeletePatient: (patientId: string) => void;
  // Cambia quando l'utente preme "Nuovo paziente" nella sidebar: porta il form in vista
  // e mette il focus sul nome. Contatore, non booleano: ogni pressione deve riscattare.
  focusNewPatientSignal?: number;
}) {
  const isLawyer = userRole === "avvocato";
  const [newName, setNewName] = useState("");
  const [newCode, setNewCode] = useState("");
  const newNameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!focusNewPatientSignal) return;
    newNameRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    newNameRef.current?.focus();
  }, [focusNewPatientSignal]);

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

  const submit = async () => {
    if (!newName.trim()) return;
    const id = await onCreatePatient(newName.trim(), newCode.trim() || undefined);
    if (id) {
      setNewName("");
      setNewCode("");
    }
  };

  return (
    <div>
      {/* Greeting stile Claude: grande, nero, in grassetto */}
      {userName && (
        <h1 className="didi-greeting">
          Ciao, {userName} 👋
        </h1>
      )}

      {/* Riga: conteggi + pannello aggiungi paziente, tutto su una linea */}
      <div className="didi-home-row mb-8">
        <div className="didi-stat-card" style={{ minWidth: 140 }}>
          <div className="didi-stat-val">{patients.length}</div>
          <div className="text-sm mt-1" style={{ color: "var(--text-2)" }}>
            {userRole === "medico" ? "Pazienti" : "Pratiche"}
          </div>
        </div>
        <div className="didi-stat-card" style={{ minWidth: 140 }}>
          <div className="didi-stat-val">{sessions.length}</div>
          <div className="text-sm mt-1" style={{ color: "var(--text-2)" }}>Sessioni</div>
        </div>

        {/* Card "Aggiungi un nuovo paziente" */}
        <div className="didi-add-card">
          <div className="didi-add-card-head">
            <div className="didi-add-panel-icon">
              <Plus className="w-4 h-4" />
            </div>
            <div>
              <div className="font-bold text-sm" style={{ color: "var(--text)" }}>
                {isLawyer ? "Aggiungi una nuova pratica" : "Aggiungi un nuovo paziente"}
              </div>
              <div className="text-xs mt-0.5" style={{ color: "var(--text-2)" }}>
                {isLawyer
                  ? "Compila nome pratica e codice, poi premi Aggiungi."
                  : "Compila nome, cognome e ID paziente, poi premi Aggiungi."}
              </div>
            </div>
          </div>
          <div className="didi-add-card-form">
            <input
              ref={newNameRef}
              type="text"
              className="didi-inp"
              placeholder={isLawyer ? "Nome pratica/assistito" : "Nome e cognome"}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submit();
              }}
            />
            <input
              type="text"
              className="didi-inp"
              placeholder={isLawyer ? "Codice pratica" : "ID paziente"}
              value={newCode}
              onChange={(e) => setNewCode(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submit();
              }}
            />
            <button
              className="didi-btn didi-btn-pri didi-btn-md didi-add-btn"
              onClick={submit}
              disabled={!newName.trim()}
              title={!newName.trim() ? "Inserisci prima il nome del paziente" : undefined}
            >
              <Plus className="w-4 h-4" /> Aggiungi
            </button>
          </div>
        </div>
      </div>

      {/* Titolo elenco */}
      <div className="mb-5">
        <h2 className="text-2xl font-extrabold" style={{ color: "var(--text)", letterSpacing: "-0.3px" }}>
          {userRole === "medico" ? "I tuoi pazienti" : "Le tue pratiche"}
        </h2>
        <p className="text-sm mt-1" style={{ color: "var(--text-2)" }}>
          {patients.length > 0
            ? `${patients.length} ${userRole === "medico" ? "pazienti" : "pratiche"} · ${sessions.length} sessioni totali`
            : "Crea il primo paziente per iniziare."}
        </p>
      </div>

      {/* Grid pazienti */}
      {patients.length === 0 ? (
        <div className="didi-card p-10 text-center">
          <UserIcon className="w-10 h-10 mx-auto mb-3" style={{ color: "var(--text-3)" }} />
          <p style={{ color: "var(--text-2)" }}>
            Nessun paziente. Aggiungine uno qui sopra per iniziare.
          </p>
        </div>
      ) : (
        <div className="didi-pt-grid">
          {patients.map((p) => {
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
                className="didi-pt-card didi-slide-up cursor-pointer"
                onClick={() => onOpenInfo(p)}
                title="Apri scheda paziente"
              >
                <div className="didi-pt-top" />
                <div className="didi-pt-body">
                  <div className="flex items-center gap-3 mb-3">
                    <div className="didi-pt-av">{initialsOf(p.patient_name)}</div>
                    <div className="flex-1 min-w-0">
                      <div className="font-bold truncate" style={{ color: "var(--text)" }}>
                        {p.patient_name || "Paziente"}
                      </div>
                      <div className="text-xs truncate" style={{ color: "var(--text-3)" }}>
                        {p.anonymizer_patient_id || "—"}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    <span className="didi-badge didi-b-acc">{sessionCount} sessioni</span>
                    {lastLabel && (
                      <span className="didi-badge didi-b-neu" title="Ultima consultazione">
                        <Clock className="w-3 h-3" /> {lastLabel}
                      </span>
                    )}
                  </div>
                </div>
                <div className="didi-pt-actions">
                  <button
                    className="didi-btn didi-btn-ghost didi-btn-sm didi-pt-act-main"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectPatient(p);
                    }}
                  >
                    <MessageSquare className="w-3.5 h-3.5" /> Apri
                  </button>
                  <button
                    className="didi-btn didi-btn-ghost didi-btn-sm didi-pt-act-doc"
                    title="Aggiungi documento per questo paziente"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAddDocuments(p);
                    }}
                  >
                    <FilePlus className="w-3.5 h-3.5" /> Documento
                  </button>
                  <button
                    className="didi-btn didi-btn-ghost didi-btn-sm"
                    title="Elimina definitivamente"
                    onClick={(e) => {
                      e.stopPropagation();
                      const label = userRole === "medico" ? "il paziente" : "la pratica";
                      if (
                        window.confirm(
                          `Eliminare definitivamente ${label} "${p.patient_name || ""}" e tutte le sue sessioni e documenti? L'operazione non è reversibile.`,
                        )
                      ) {
                        onDeletePatient(p.id);
                      }
                    }}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
```

This step-1 code block still uses the legacy `didi-*` classes and `var(--text)`/`var(--text-2)`/`var(--text-3)` inline styles — intentional, this task is a **pure move**, not a restyle (Task 2 restyles it).

- [ ] **Step 2: Remove the moved `PatientsHome` function from `src/App.tsx`**

Delete the `function PatientsHome({ ... }) { ... }` block from `src/App.tsx` — locate its exact start/end with `grep -n "^function PatientsHome\|^// ====" src/App.tsx`. Keep `initialsOf` in `src/App.tsx` (still used by `PatientInfoModal`) and the section-header comment that follows `PatientsHome`.

- [ ] **Step 3: Add the import and check for now-unused icons in `src/App.tsx`**

Add the import (near the other component imports):

```tsx
import { PatientsHome } from "@/components/patients/PatientsHome";
```

`PatientsHome` used `Plus`, `User as UserIcon`, `Clock`, `MessageSquare`, `FilePlus`, `Trash2` from the shared `lucide-react` import block in `src/App.tsx`. Check each for remaining usage elsewhere in `src/App.tsx` (same method as prior extraction tasks — grep each name; if its only remaining match is the import line itself, remove it). Verify carefully: several of these (e.g. `Plus`, `Trash2`) are very likely still used elsewhere in the 2000+ line `App.tsx` by code that hasn't moved.

- [ ] **Step 4: Verify typecheck, build, and zero behavior change**

Run: `npm run lint` — expect exit code 0.
Run: `npm run build` — expect exit code 0.
Run: `npm run dev`, log in, confirm the dashboard (greeting, stat cards, add-patient form, patient grid, card actions) renders and behaves exactly as before — this task is a pure code move.

- [ ] **Step 5: Commit**

```bash
git add src/components/patients/PatientsHome.tsx src/App.tsx
git commit -m "$(cat <<'EOF'
refactor(patients): extract PatientsHome into its own file

Pure move, no behavior or visual change.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: Restyle `PatientsHome` to the new design system

**Files:**
- Modify: `src/components/patients/PatientsHome.tsx`

**Interfaces:**
- Produces: same `export function PatientsHome(...)` signature — no new/removed props.

- [ ] **Step 1: Replace the imports**

Current (from Task 1):

```tsx
import { useState, useRef, useEffect, useMemo } from "react";
import { Plus, User as UserIcon, Clock, MessageSquare, FilePlus, Trash2 } from "lucide-react";
import type { Patient, Session } from "@/hooks/usePatientsAndSessions";
```

Replace with (adds `ddsSerif`/`ddsMono`):

```tsx
import { useState, useRef, useEffect, useMemo } from "react";
import { Plus, User as UserIcon, Clock, MessageSquare, FilePlus, Trash2 } from "lucide-react";
import type { Patient, Session } from "@/hooks/usePatientsAndSessions";
import { ddsSerif, ddsMono } from "@/lib/utils/fonts";
```

- [ ] **Step 2: Replace the `return` statement**

The function body above the `return` (state, `submit`, `sessionCountByPatient`, `lastSessionByPatient`) is unchanged. Replace only the `return (...)` block with:

```tsx
  return (
    <div>
      {userName && (
        <h1 className="text-[26px] font-semibold text-foreground leading-tight mb-6" style={ddsSerif}>
          Ciao, {userName} 👋
        </h1>
      )}

      <div className="flex items-stretch gap-4 mb-8">
        <div className="bg-card rounded-2xl border border-border shadow-sm px-6 py-5 min-w-[140px] shrink-0">
          <div className="text-[36px] font-semibold text-foreground leading-none" style={ddsMono}>{patients.length}</div>
          <div className="text-[13px] text-muted-foreground mt-1.5">{userRole === "medico" ? "Pazienti" : "Pratiche"}</div>
        </div>
        <div className="bg-card rounded-2xl border border-border shadow-sm px-6 py-5 min-w-[140px] shrink-0">
          <div className="text-[36px] font-semibold text-foreground leading-none" style={ddsMono}>{sessions.length}</div>
          <div className="text-[13px] text-muted-foreground mt-1.5">Sessioni</div>
        </div>

        {/* Card "Aggiungi un nuovo paziente" */}
        <div className="flex-1 bg-card rounded-2xl border border-border shadow-sm p-5">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-9 h-9 rounded-xl bg-accent flex items-center justify-center shrink-0">
              <Plus className="w-4 h-4 text-primary" />
            </div>
            <div>
              <div className="text-[13px] font-semibold text-foreground">
                {isLawyer ? "Aggiungi una nuova pratica" : "Aggiungi un nuovo paziente"}
              </div>
              <div className="text-[12px] text-muted-foreground mt-0.5">
                {isLawyer
                  ? "Compila nome pratica e codice, poi premi Aggiungi."
                  : "Compila nome, cognome e ID paziente, poi premi Aggiungi."}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <input
              ref={newNameRef}
              type="text"
              placeholder={isLawyer ? "Nome pratica/assistito" : "Nome e cognome"}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submit();
              }}
              className="flex-1 px-3.5 py-2.5 bg-background border border-border rounded-xl text-[13px] text-foreground placeholder:text-muted-foreground/50 focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary/40 transition-all"
            />
            <input
              type="text"
              placeholder={isLawyer ? "Codice pratica" : "ID paziente"}
              value={newCode}
              onChange={(e) => setNewCode(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submit();
              }}
              className="flex-1 px-3.5 py-2.5 bg-background border border-border rounded-xl text-[13px] text-foreground placeholder:text-muted-foreground/50 focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary/40 transition-all"
            />
            <button
              onClick={submit}
              disabled={!newName.trim()}
              title={!newName.trim() ? "Inserisci prima il nome del paziente" : undefined}
              className="flex items-center gap-1.5 px-4 py-2.5 bg-primary text-primary-foreground rounded-xl text-[13px] font-medium hover:bg-primary/90 active:scale-[0.98] transition-all disabled:opacity-40 shadow-sm shrink-0"
            >
              <Plus className="w-4 h-4" /> Aggiungi
            </button>
          </div>
        </div>
      </div>

      <div className="mb-5">
        <h2 className="text-[20px] font-semibold text-foreground" style={ddsSerif}>
          {userRole === "medico" ? "I tuoi pazienti" : "Le tue pratiche"}
        </h2>
        <p className="text-[13px] text-muted-foreground mt-1">
          {patients.length > 0
            ? `${patients.length} ${userRole === "medico" ? "pazienti" : "pratiche"} · ${sessions.length} sessioni totali`
            : "Crea il primo paziente per iniziare."}
        </p>
      </div>

      {patients.length === 0 ? (
        <div className="bg-card rounded-2xl border border-border shadow-sm p-12 text-center">
          <UserIcon className="w-9 h-9 mx-auto mb-3 text-muted-foreground/50" />
          <p className="text-[14px] text-muted-foreground">
            Nessun paziente. Aggiungine uno qui sopra per iniziare.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {patients.map((p) => {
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
                className="bg-card rounded-2xl border border-border shadow-sm hover:shadow-md hover:border-border/60 transition-all cursor-pointer overflow-hidden"
              >
                <div className="h-1 bg-primary" />
                <div className="p-5">
                  <div className="flex items-center gap-3 mb-3">
                    <div className="w-9 h-9 rounded-full bg-accent flex items-center justify-center text-[12px] font-semibold text-primary shrink-0">
                      {initialsOf(p.patient_name)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-[14px] font-semibold text-foreground truncate">
                        {p.patient_name || "Paziente"}
                      </div>
                      <div className="text-[11px] text-muted-foreground truncate" style={ddsMono}>
                        {p.anonymizer_patient_id || "—"}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <span className="inline-flex items-center text-[11px] font-medium text-primary bg-accent px-2.5 py-1 rounded-full">
                      {sessionCount} sessioni
                    </span>
                    {lastLabel && (
                      <span
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground bg-secondary px-2.5 py-1 rounded-full"
                        title="Ultima consultazione"
                      >
                        <Clock className="w-3 h-3" /> {lastLabel}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1 px-3 py-2.5 border-t border-border">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectPatient(p);
                    }}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium text-foreground hover:bg-secondary transition-colors"
                  >
                    <MessageSquare className="w-3.5 h-3.5" /> Apri
                  </button>
                  <button
                    title="Aggiungi documento per questo paziente"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAddDocuments(p);
                    }}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
                  >
                    <FilePlus className="w-3.5 h-3.5" /> Documento
                  </button>
                  <button
                    title="Elimina definitivamente"
                    onClick={(e) => {
                      e.stopPropagation();
                      const label = userRole === "medico" ? "il paziente" : "la pratica";
                      if (
                        window.confirm(
                          `Eliminare definitivamente ${label} "${p.patient_name || ""}" e tutte le sue sessioni e documenti? L'operazione non è reversibile.`,
                        )
                      ) {
                        onDeletePatient(p.id);
                      }
                    }}
                    className="ml-auto p-1.5 rounded-lg text-muted-foreground/40 hover:text-destructive hover:bg-destructive/5 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
```

Note: the root `<div>` has no className, matching the original exactly — see Global Constraints on why (avoids doubling the `.didi-content` padding).

- [ ] **Step 3: Verify typecheck and build**

Run: `npm run lint` — expect exit code 0.
Run: `npm run build` — expect exit code 0.

- [ ] **Step 4: Manually verify rendering and behavior**

Run: `npm run dev`, log in. Confirm:
1. Greeting renders (if `userName` present) in serif.
2. Two stat cards (patient/pratiche count, session count) plus the inline add-patient card sit in one row; entering a name (and optionally an ID/code) and pressing Enter or clicking "Aggiungi" creates a patient and clears the fields.
3. Patient grid: each card shows avatar, name, ID, session-count pill, last-consultation pill (if any), and a green top accent stripe; clicking the card body opens the patient info modal; "Apri" opens the chat; "Documento" opens the upload flow; the delete (trash) icon shows a confirm dialog and, on confirm, deletes the patient.
4. Empty state (no patients) shows the centered icon + message.
5. No double padding around the whole page (compare against the Shell-phase screenshot — the content should sit with the same margins as before, since `.didi-content`'s padding is unchanged and `PatientsHome`'s root has no padding of its own).
6. No console errors.

- [ ] **Step 5: Commit**

```bash
git add src/components/patients/PatientsHome.tsx
git commit -m "$(cat <<'EOF'
feat(design): restyle PatientsHome to the new design system

Visual restyle only — every handler and copy string is unchanged.
Root element keeps zero own padding (relies on the still-legacy
.didi-content wrapper's padding, unchanged in this phase).

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: End-to-end verification of the Dashboard phase

**Files:** none (verification only)

- [ ] **Step 1: Full production build**

Run: `npm run build` — expect exit code 0, no errors/warnings mentioning `PatientsHome.tsx`.

- [ ] **Step 2: Typecheck**

Run: `npm run lint` — expect exit code 0.

- [ ] **Step 3: Confirm no other screen was affected**

Run: `npm run dev`, log in, and click through: a patient's documents → a patient's chat → admin → settings → wiki → knowledge graph.

Expected: shell (header/sidebar, already migrated) + dashboard (now migrated) show the new design system consistently, while the *content* of documents/chat/admin/settings/wiki/graph screens (not yet migrated) still shows legacy styling.

- [ ] **Step 4: Confirm `git diff --stat` scope**

Run: `git diff --stat <plan-start-commit>..HEAD -- src/`
Expected: only `src/App.tsx` and `src/components/patients/PatientsHome.tsx` appear.

- [ ] **Step 5: Mark phase complete**

No commit needed (verification-only task). Dashboard is migrated; the next phase per the design spec is Upload → Validazione documenti → Chat.
