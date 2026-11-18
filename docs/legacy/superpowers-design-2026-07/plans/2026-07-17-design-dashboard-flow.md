# Dashboard Flow Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Adopt the Figma prototype's dashboard *layout* (searchable list instead of card grid) and *flow* (a dedicated "Dati anagrafici" step for creating a patient, reached from the sidebar's "Nuovo paziente" button, which then auto-navigates to the Documenti/upload phase) — not just its colors. This supersedes the grid-based restyle from the prior Dashboard phase for `PatientsHome`, and adds one new screen. See `docs/superpowers/specs/2026-07-16-new-design-system-migration-design.md`'s "Addendum — estensione di scope" section for the full rationale.

**Architecture:** Two changes: (1) rewrite `src/components/patients/PatientsHome.tsx`'s list rendering from a card grid to a searchable row list matching the prototype, removing the inline create-patient form (creation moves to a new dedicated screen); (2) add a new `src/components/patients/NewPatientForm.tsx` component and wire it into `src/App.tsx`'s navigation — clicking "Nuovo paziente" in the sidebar now shows this form instead of focusing an inline field, and submitting it creates the patient, starts its session, and navigates straight to the Documenti (upload) phase.

**Tech Stack:** React 19, TypeScript, Tailwind CSS v4, lucide-react icons.

## Global Constraints

- **Zero loss of existing functionality.** Every underlying operation (`usePatientsAndSessions.createPatient`, `createSession`, `deletePatient`, `selectPatient`, `addDocumentsToPatient`, session search/expand/rename in the sidebar, etc.) keeps working exactly as it does today. Only *where and how the user reaches patient creation*, and *how the patient list is displayed*, change.
- **The auto-navigation to the Documenti phase after creating a patient is an intentional, explicitly-requested flow improvement**, not a functionality change to guard against — today, creating a patient leaves the user on the dashboard with no automatic next step; the new flow takes them straight to upload, matching the prototype.
- Zero copy change for all *retained* strings (patient list, delete confirmation, etc.). The new "Dati anagrafici" screen introduces new copy (adopted from the prototype's `NewPatientForm`, adapted to the real single "Nome e cognome" field instead of the prototype's separate first/last name fields) — this is new content the user explicitly asked for by requesting the prototype's flow, not an violation of the "no invented copy" rule from earlier phases (which applied to *preserving* existing screens, not to this newly-adopted screen).
- No new npm dependencies.
- Every restyled element continues to rely on the globally-scoped `.dds` tokens (from the Foundations/Shell phases) — no local `.dds` wrapper needed on the new screen.
- `PatientsHome`'s root element keeps zero own padding (still nested inside the legacy `.didi-content` wrapper, unchanged) — same reasoning as the prior Dashboard phase. The new `NewPatientForm` screen, however, needs its own full-height layout (it replaces the *entire* `.didi-content` children, the same way `ChatPhase` does when the `didi-content--chat` variant is active). `ChatPhase`'s actual root is `<div className="didi-chatphase">`, backed by the legacy rule `.didi-chatphase { flex: 1; display: flex; flex-direction: column; min-height: 0; width: 100%; }` (`index.html:499`) — **not** `h-full flex flex-col` (that Tailwind idiom needs an ancestor with an explicit height all the way up, which this flex chain doesn't reliably have; `flex-1` + `min-h-0` is what actually makes it work inside `.didi-content--chat`'s `display:flex; flex-direction:column`). `NewPatientForm`'s root must use the Tailwind equivalent of `.didi-chatphase`'s rule, not `h-full`.

---

### Task 1: Redesign `PatientsHome` as a searchable list

**Files:**
- Modify: `src/components/patients/PatientsHome.tsx`

**Interfaces:**
- Produces: `export function PatientsHome({ patients, sessions, userRole, userName, onSelectPatient, onAddDocuments, onOpenInfo, onDeletePatient, onNewPatient }: PatientsHomeProps)` — **prop signature change** from the prior phase: removes `onCreatePatient` and `focusNewPatientSignal` (creation moves to the new `NewPatientForm` screen, Task 2), adds `onNewPatient: () => void` (invoked by the new "Nuovo paziente"/"Nuova pratica" button in the dashboard header, wired to the same handler the sidebar button already uses).
- Consumed by: `src/App.tsx`, updated in Task 2 to match this new prop signature.

- [ ] **Step 1: Replace the entire file content**

```tsx
import { useState, useMemo } from "react";
import { Plus, Search, User as UserIcon, MessageSquare, FilePlus, Trash2 } from "lucide-react";
import type { Patient, Session } from "@/hooks/usePatientsAndSessions";
import { ddsSerif, ddsMono } from "@/lib/utils/fonts";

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
  onDeletePatient,
  onNewPatient,
}: {
  patients: Patient[];
  sessions: Session[];
  userRole: "medico" | "avvocato";
  userName?: string;
  onSelectPatient: (patient: Patient) => void;
  onAddDocuments: (patient: Patient) => void;
  onOpenInfo: (patient: Patient) => void;
  onDeletePatient: (patientId: string) => void;
  onNewPatient: () => void;
}) {
  const isLawyer = userRole === "avvocato";
  const [search, setSearch] = useState("");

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
            {patients.length} {isLawyer ? "pratiche" : "pazienti"} con sessione avviata
          </p>
        </div>
        <button
          onClick={onNewPatient}
          className="flex items-center gap-2 px-5 py-2.5 bg-primary text-primary-foreground rounded-xl text-[13px] font-medium hover:bg-primary/90 active:scale-[0.98] transition-all shadow-sm shrink-0"
        >
          <Plus className="w-4 h-4" /> {isLawyer ? "Nuova pratica" : "Nuovo paziente"}
        </button>
      </div>

      <div className="relative mb-6 max-w-sm">
        <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={isLawyer ? "Cerca pratica…" : "Cerca paziente…"}
          className="w-full pl-10 pr-4 py-2.5 bg-card border border-border rounded-xl text-[13px] placeholder:text-muted-foreground/50 focus:outline-none focus:ring-2 focus:ring-primary/15 focus:border-primary/30 transition-all shadow-sm"
        />
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-64 text-center">
          <div className="w-14 h-14 bg-card rounded-2xl flex items-center justify-center mb-4 shadow-sm border border-border">
            <UserIcon className="w-6 h-6 text-muted-foreground" />
          </div>
          <p className="text-[15px] font-medium text-foreground mb-1">
            {search ? "Nessun risultato." : isLawyer ? "Nessuna pratica." : "Nessun paziente."}
          </p>
          <p className="text-[13px] text-muted-foreground">
            {search ? "Prova a modificare la ricerca." : isLawyer ? "Creane una dalla sidebar." : "Creane uno dalla sidebar."}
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
                    <span style={ddsMono}>{sessionCount}</span> sessioni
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
                      const label = isLawyer ? "la pratica" : "il paziente";
                      if (
                        window.confirm(
                          `Eliminare definitivamente ${label} "${p.patient_name || ""}" e tutte le sue sessioni e documenti? L'operazione non è reversibile.`,
                        )
                      ) {
                        onDeletePatient(p.id);
                      }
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
    </div>
  );
}
```

Note: the confirmation dialog text (`window.confirm(...)`) is byte-identical to the prior phase's copy — this string is *retained*, not new, so it stays exactly as-is per the zero-copy-change rule for retained functionality.

- [ ] **Step 2: Verify typecheck and build**

Run: `npm run lint` — expect exit code 0. (This will show errors at the `<PatientsHome ... />` call site in `src/App.tsx` until Task 2 updates it — that's expected; if Task 1 is done as an isolated commit, note the lint failure is resolved by Task 2, not a Task 1 defect. If you prefer a clean intermediate state, you may combine Tasks 1 and 2 into a single commit — see Task 2's note.)

- [ ] **Step 3: Commit**

Since this task's change alone leaves `src/App.tsx`'s call site mismatched with the new prop signature (a genuinely broken intermediate state — `tsc` will fail), do **not** commit Task 1 in isolation. Proceed directly to Task 2 and commit both together at the end of Task 2 Step 5.

---

### Task 2: Add the "Dati anagrafici" step and wire the new flow into `src/App.tsx`

**Files:**
- Create: `src/components/patients/NewPatientForm.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- Produces: `export function NewPatientForm({ userRole, onSubmit, onCancel }: { userRole: "medico" | "avvocato"; onSubmit: (name: string, patientCode: string) => Promise<boolean>; onCancel: () => void })` from `src/components/patients/NewPatientForm.tsx`.
- Consumed by: `src/App.tsx`, rendered when `showNewPatientForm` is `true`.

- [ ] **Step 1: Create `src/components/patients/NewPatientForm.tsx`**

```tsx
import { useState, type FormEvent } from "react";
import { ArrowRight, Shield, X } from "lucide-react";
import { ddsSerif, ddsMono } from "@/lib/utils/fonts";

export function NewPatientForm({
  userRole,
  onSubmit,
  onCancel,
}: {
  userRole: "medico" | "avvocato";
  onSubmit: (name: string, patientCode: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const isLawyer = userRole === "avvocato";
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
          <p className="text-[11px] text-muted-foreground mb-1">{isLawyer ? "Nuova pratica" : "Nuovo paziente"}</p>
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
            {isLawyer
              ? "Inserisci nome e codice della pratica prima di procedere con il caricamento dei documenti."
              : "Inserisci nome, cognome e ID del paziente prima di procedere con il caricamento dei documenti."}
          </p>

          <form onSubmit={submit} className="space-y-5">
            <div>
              <label className="block text-[12px] font-medium text-foreground mb-1.5">
                {isLawyer ? "Nome pratica/assistito" : "Nome e cognome"}
              </label>
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={isLawyer ? "Nome pratica/assistito" : "Mario Rossi"}
                className="w-full px-4 py-3 bg-card border border-border rounded-xl text-[14px] text-foreground placeholder:text-muted-foreground/40 focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary/40 transition-all shadow-sm"
              />
            </div>

            <div>
              <label className="block text-[12px] font-medium text-foreground mb-1.5">
                {isLawyer ? "Codice pratica" : "ID paziente"}
              </label>
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder={isLawyer ? "Codice pratica" : "es. PAZ-2026-0042"}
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
```

- [ ] **Step 2: Add `showNewPatientForm` state and rewrite `goToNewPatient` in `src/App.tsx`**

Current `src/App.tsx:562-569`:

```tsx
  // "Nuovo paziente" (sidebar): il form di creazione vive solo nella dashboard, quindi
  // il pulsante ci riporta e chiede il focus sul campo nome. Contatore e non booleano:
  // premerlo due volte di fila deve ri-focalizzare, anche se siamo già in dashboard.
  const [focusNewPatientSignal, setFocusNewPatientSignal] = useState(0);
  const goToNewPatient = useCallback(() => {
    backToPatientsHome();
    setFocusNewPatientSignal((n) => n + 1);
  }, [backToPatientsHome]);
```

Replace with:

```tsx
  // "Nuovo paziente" (sidebar o dashboard): porta alla schermata dedicata "Dati
  // anagrafici" invece che a un form inline. Alla conferma, createPatientAndStart
  // crea il paziente, avvia la sua sessione e passa direttamente alla fase upload.
  const [showNewPatientForm, setShowNewPatientForm] = useState(false);
  const goToNewPatient = useCallback(() => {
    backToPatientsHome();
    setShowNewPatientForm(true);
  }, [backToPatientsHome]);

  const createPatientAndStart = useCallback(
    async (name: string, code: string) => {
      const id = await patientsAndSessions.createPatient(name, code || undefined);
      if (!id) {
        ui.addToast("Errore nella creazione del paziente", "error");
        return false;
      }
      ui.addToast("Paziente creato", "success");
      await patientsAndSessions.createSession(id, name, code || undefined);
      documents.clearFiles();
      chat.clearMessages();
      setPhase("upload");
      setShowNewPatientForm(false);
      return true;
    },
    [patientsAndSessions, documents, chat, ui],
  );
```

- [ ] **Step 3: Defensively reset `showNewPatientForm` in `selectPatient`**

If the user opens the "Dati anagrafici" screen and then selects an *existing* patient from the sidebar without cancelling first, the new screen must not stay stuck on top. Current `src/App.tsx` (inside `selectPatient`, locate with `grep -n "const selectPatient = useCallback" src/App.tsx`), the very first line of the function body:

```tsx
    async (patient: Patient) => {
      // Flush della sessione USCENTE prima di caricarne un'altra: se si cambia paziente
```

Replace with:

```tsx
    async (patient: Patient) => {
      setShowNewPatientForm(false);
      // Flush della sessione USCENTE prima di caricarne un'altra: se si cambia paziente
```

- [ ] **Step 4: Update the render logic and the `<PatientsHome>` call site**

Current `src/App.tsx:879-899`:

```tsx
          <div className={cn("didi-content", phase === "reasoning" && "didi-content--chat")}>
            {view === "patients" || !patientsAndSessions.currentPatientDbId ? (
              <PatientsHome
                patients={patientsAndSessions.patients}
                sessions={patientsAndSessions.sessions}
                userRole={auth.userRole}
                userName={auth.user.display_name || auth.user.email?.split("@")[0]}
                onSelectPatient={selectPatient}
                onAddDocuments={addDocumentsToPatient}
                onOpenInfo={setInfoPatient}
                focusNewPatientSignal={focusNewPatientSignal}
                onCreatePatient={async (name, code) => {
                  const id = await patientsAndSessions.createPatient(name, code);
                  if (id) ui.addToast("Paziente creato", "success");
                  return id;
                }}
                onDeletePatient={async (patientId) => {
                  await patientsAndSessions.deletePatient(patientId);
                  ui.addToast("Eliminato definitivamente.", "success");
                }}
              />
            ) : (
```

Replace with:

```tsx
          <div className={cn("didi-content", (phase === "reasoning" || showNewPatientForm) && "didi-content--chat")}>
            {showNewPatientForm ? (
              <NewPatientForm
                userRole={auth.userRole}
                onSubmit={createPatientAndStart}
                onCancel={() => setShowNewPatientForm(false)}
              />
            ) : view === "patients" || !patientsAndSessions.currentPatientDbId ? (
              <PatientsHome
                patients={patientsAndSessions.patients}
                sessions={patientsAndSessions.sessions}
                userRole={auth.userRole}
                userName={auth.user.display_name || auth.user.email?.split("@")[0]}
                onSelectPatient={selectPatient}
                onAddDocuments={addDocumentsToPatient}
                onOpenInfo={setInfoPatient}
                onNewPatient={goToNewPatient}
                onDeletePatient={async (patientId) => {
                  await patientsAndSessions.deletePatient(patientId);
                  ui.addToast("Eliminato definitivamente.", "success");
                }}
              />
            ) : (
```

Reusing the `didi-content--chat` variant for `showNewPatientForm` too is deliberate: that legacy CSS class removes `.didi-content`'s own padding and lets the child manage its own full-height layout (`overflow: hidden; padding: 0; display: flex; flex-direction: column; min-height: 0` — confirmed in `index.html:496`), which is exactly what `NewPatientForm`'s `<div className="flex-1 flex flex-col min-h-0 w-full">` root expects, matching the same pattern `ChatPhase`'s `.didi-chatphase` root already relies on. Do not use `.didi-content`'s default padded variant for this screen, or `NewPatientForm`'s own internal padding (`px-8 pt-7 pb-5`, etc.) will stack with `.didi-content`'s `32px 36px`, doubling it.

- [ ] **Step 5: Add the `NewPatientForm` import and remove the now-unused `useState` counter import concern**

Add near the other component imports in `src/App.tsx`:

```tsx
import { NewPatientForm } from "@/components/patients/NewPatientForm";
```

`useState` itself stays imported in `src/App.tsx` (used extensively elsewhere) — no import cleanup needed for that. Check whether any icon or other symbol became unused as a side effect of removing the old `onCreatePatient` inline arrow function (unlikely, since it didn't reference any icons), but run the usual grep-based check as a precaution.

- [ ] **Step 6: Verify typecheck, build, and behavior**

Run: `npm run lint` — expect exit code 0 (this is where Task 1's temporarily-broken call site gets fixed).
Run: `npm run build` — expect exit code 0.
Run: `npm run dev`, log in. Confirm:
1. Dashboard shows the new searchable list (not a grid), with a "Nuovo paziente"/"Nuova pratica" button top-right.
2. Typing in the search box filters the list by name/ID.
3. Clicking "Nuovo paziente" in the **sidebar** (already-migrated button) shows the new full-screen "Dati anagrafici" step, not the old inline dashboard form.
4. Clicking "Nuovo paziente" in the **dashboard header** (new button from Task 1) does the same.
5. On the "Dati anagrafici" screen: the Continua button is disabled until a name is entered; submitting creates the patient (check it appears in the sidebar's patient list and in Supabase) and navigates straight to the Documenti (upload) phase — no manual extra click needed.
6. The X (cancel) button on "Dati anagrafici" returns to the dashboard without creating anything.
7. Existing patient actions (Documenti, Chat, Elimina with confirm dialog, opening the info modal by clicking a row) all still work exactly as before.
8. No console errors.

- [ ] **Step 7: Commit (both Task 1 and Task 2 together)**

```bash
git add src/components/patients/PatientsHome.tsx src/components/patients/NewPatientForm.tsx src/App.tsx
git commit -m "$(cat <<'EOF'
feat(design): adopt prototype's dashboard list + new-patient flow

PatientsHome becomes a searchable list (was a card grid); patient
creation moves from an inline dashboard form to a dedicated "Dati
anagrafici" screen reached from "Nuovo paziente" (sidebar or
dashboard), which now auto-navigates to the Documenti phase after
creating the patient. All underlying operations (createPatient,
createSession, deletePatient, selectPatient, addDocumentsToPatient)
are unchanged — only how the user reaches them changes.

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

Run: `npm run dev`, log in, and click through: a patient's documents → a patient's chat → admin → settings → wiki → knowledge graph.

Expected: unchanged from before this plan — only the dashboard and the new-patient flow changed.

- [ ] **Step 4: Confirm `git diff --stat` scope**

Run: `git diff --stat <plan-start-commit>..HEAD -- src/`
Expected: only `src/App.tsx`, `src/components/patients/PatientsHome.tsx`, `src/components/patients/NewPatientForm.tsx` appear.

- [ ] **Step 5: Mark phase complete**

No commit needed (verification-only task).
