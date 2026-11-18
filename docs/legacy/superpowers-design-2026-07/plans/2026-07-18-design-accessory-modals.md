# Accessory Modals Restyle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extract the last seven components still inline in `src/App.tsx` — `PatientInfoModal`, `CitationBody`, `DocumentSidePanel`, `CitationPreviewModal`, `ChangePasswordModal`, `ToastContainer`, `ConfirmDialogComponent` — into their own files, then restyle them from the legacy `.didi-modal-*`/`.didi-btn-*`/`.didi-inp`/`.didi-toast-*` CSS classes to the `.dds` light design system. After this phase, `src/App.tsx` contains only the app shell (state, hooks, wiring, and the `App` component itself) — every screen and modal in the app lives in its own file under `src/components/`.

**Architecture:** Two-step per the established migration pattern: Task 1 is a byte-exact **move** into 5 new files (zero visual/behavioral change). Task 2 is the **restyle** (Tailwind `.dds` token classes, `ddsSerif`/`ddsMono` typography, zero logic change). `CitationBody`, `DocumentSidePanel`, and `CitationPreviewModal` are tightly coupled (`CitationBody` is used by both of the other two, and all three share the `CitationPreview` type) and move together into one file; the other four each get their own file, mirroring how every other screen in this migration was split.

**Tech Stack:** React, Tailwind v4 (`.dds` tokens from `src/styles.css`, global via `<body class="dds ...">`), `ddsSerif`/`ddsMono` helpers from `src/lib/utils/fonts.ts`, `cn` helper from `src/lib/utils/cn.ts`.

**Scope note:** No Figma mockup exists for these five modals. Per the same user decision already applied to the Admin panel and to Settings/Library/Knowledge Map (2026-07-18), this is a **light restyle**: apply `.dds` palette and typography, keep the exact current structure/logic.

## Global Constraints

- Task 1 (extraction) must be a byte-for-byte move: every prop, state, handler, JSX branch, and conditional in the five new files must be identical to what is currently in `App.tsx` — only the wrapping (imports, `export function`/`export interface`, file location) changes.
- Task 2 (restyle) must preserve 100% of Task 1's behavior — only `className` strings change, plus (where specified) an added `style={ddsSerif}`/`style={ddsMono}`, plus the two named exceptions below (destructive-button token swap, `DocumentSidePanel` sizing). No new props, no new state, no new shared/exported abstractions beyond the local per-file class-string constants shown in the target files.
- Restyle color/primitive mapping (legacy `.didi-*` classes/CSS vars → `.dds` tokens), applied consistently, reusing the exact constants already established in the Admin and Settings/Library/Knowledge Map phases:
  - `.didi-modal-ov` → `fixed inset-0 z-[300] bg-black/40 backdrop-blur-sm flex items-center justify-center p-5`
  - `.didi-modal-box` → `bg-card border border-border rounded-2xl shadow-xl overflow-hidden` (inline `style` width/padding values unchanged)
  - `.didi-modal-hd` → `px-6 py-5 border-b border-border flex items-center gap-3`
  - `.didi-modal-bd` → `p-6` (no `space-y-*` added — the original had no gap between stacked fields, and neither restyled version should, matching the precedent set in `SettingsModal.tsx`)
  - `.didi-modal-ft` → `px-6 py-3.5 border-t border-border bg-secondary/40 flex justify-end gap-2`
  - `.didi-btn-ghost.didi-btn-sm` → local constant `btnGhostSm`; `.didi-btn-out.didi-btn-md` → `btnOutMd`; `.didi-btn-pri.didi-btn-md` → `btnPriMd` (exact strings in each target file below, identical across files)
  - `.didi-inp` → local constant `inputCls`; `.didi-lbl` → local constant `lblCls`
  - `.didi-msg-act` (small icon-only action button) → local constant `iconBtn` (`PatientInfoModal` only)
  - `var(--accent)` (icon color) → `text-primary`; `var(--text)` → `text-foreground`; `var(--text-2)` → `text-muted-foreground`; `var(--text-3)` → `text-muted-foreground/70`
  - `var(--err)` (destructive confirm-button override) → `bg-destructive text-destructive-foreground` applied via `cn(btnPriMd, "bg-destructive text-destructive-foreground hover:brightness-110")` (`ConfirmDialogComponent` only) — `cn` uses `twMerge`, so the destructive classes correctly win over `btnPriMd`'s `bg-primary`/`text-primary-foreground`
  - `.didi-toast-ok` / `.didi-toast-err` / `.didi-toast-info` → `bg-emerald-50 border-emerald-500 text-emerald-700` / `bg-destructive/10 border-destructive text-destructive` / `bg-accent border-primary/30 text-accent-foreground` respectively (`ToastContainer` only)
  - `.didi-pt-av` (patient avatar square) → `w-10 h-10 rounded-lg bg-primary text-primary-foreground text-sm font-extrabold flex items-center justify-center shrink-0` (`PatientInfoModal` only)
  - `.didi-doc-side` — its default sizing (`flex: 0 0 560px; min-width: 320px; max-width: 1000px`, plus `@media (max-width: 900px) { flex-basis: 100%; max-width: 100% }`) must be preserved exactly via `flex-none basis-[560px] min-w-[320px] max-w-[1000px] max-[900px]:basis-full max-[900px]:max-w-full` — this is a sizing/layout rule carried over unchanged from the legacy CSS, not a new layout decision (`DocumentSidePanel` only; the `width` prop's inline-style override, when provided, still wins over the Tailwind default via CSS specificity, exactly as before)
- Typography additions (import `{ ddsSerif }` — and `{ ddsMono }` where noted — from `@/lib/utils/fonts`):
  - `ddsSerif` on: `PatientInfoModal`'s patient/pratica name title, `DocumentSidePanel`'s and `CitationPreviewModal`'s document title, `ChangePasswordModal`'s "Cambia password" title, `ConfirmDialogComponent`'s dialog title.
  - `ddsMono` on: `PatientInfoModal`'s ID-paziente value and session count (matching the numeric-value convention already used in `PatientsHome.tsx`/Admin).
- `cn` must be imported from `@/lib/utils/cn` wherever it's used — never reimplemented locally.
- The prepared target files below (controller-authored) are the exact, complete, final contents each new file must have after Task 1 (extraction) and Task 2 (restyle) respectively.

---

### Task 1: Extract the five remaining inline components into their own files

**Files:**
- Create: `src/components/patients/PatientInfoModal.tsx`
- Create: `src/components/citations/CitationPreview.tsx` (exports `CitationPreview` interface, `CitationBody`, `DocumentSidePanel`, `CitationPreviewModal`)
- Create: `src/components/auth/ChangePasswordModal.tsx`
- Create: `src/components/shared/ToastContainer.tsx`
- Create: `src/components/shared/ConfirmDialog.tsx` (exports `ConfirmDialogComponent`)
- Modify: `src/App.tsx`

**Interfaces:**
- Consumes: nothing new — every component keeps its current prop signature exactly (see each extracted target file for the exact type).
- Produces: five files whose exports `App.tsx` imports and renders at the same call sites with the same props as before. `CitationPreview` becomes an exported type from `@/components/citations/CitationPreview` — `App.tsx`'s own `citationPreview` state (and every `setCitationPreview(...)` call throughout the file) switches from the local `interface CitationPreview` to this import.

- [ ] **Step 1: Read the five prepared extraction target files**

Read all five in full:
- `/private/tmp/claude-501/-Users-claudia-Desktop-didinew-didi-lovable-1/c8cc14d9-7b2c-44f5-8cd6-1e522c1b66fb/scratchpad/patient-info-modal-extracted.tsx`
- `/private/tmp/claude-501/-Users-claudia-Desktop-didinew-didi-lovable-1/c8cc14d9-7b2c-44f5-8cd6-1e522c1b66fb/scratchpad/citation-preview-extracted.tsx`
- `/private/tmp/claude-501/-Users-claudia-Desktop-didinew-didi-lovable-1/c8cc14d9-7b2c-44f5-8cd6-1e522c1b66fb/scratchpad/change-password-modal-extracted.tsx`
- `/private/tmp/claude-501/-Users-claudia-Desktop-didinew-didi-lovable-1/c8cc14d9-7b2c-44f5-8cd6-1e522c1b66fb/scratchpad/toast-container-extracted.tsx`
- `/private/tmp/claude-501/-Users-claudia-Desktop-didinew-didi-lovable-1/c8cc14d9-7b2c-44f5-8cd6-1e522c1b66fb/scratchpad/confirm-dialog-extracted.tsx`

Each is the complete, final content for its new file — a byte-exact move of the corresponding function body(ies) out of the current `src/App.tsx` (`PatientInfoModal` at lines 1150-1254, `CitationPreview`/`CitationBody`/`DocumentSidePanel`/`CitationPreviewModal` at lines 1259-1354, `ChangePasswordModal` at lines 1360-1435, `ToastContainer` at lines 1441-1470, `ConfirmDialogComponent` at lines 1476-1506), wrapped with the imports each file needs and changed to `export function`/`export interface`. `initialsOf` (currently `App.tsx:1141-1145`) moves into `PatientInfoModal.tsx` as a local, non-exported helper — it is used nowhere else in `App.tsx`.

- [ ] **Step 2: Create the five new files**

Write each file's exact content (from Step 1) to its target path listed under Files above.

- [ ] **Step 3: Add imports to App.tsx**

After the existing line `import { KnowledgeMapModal } from "@/components/library/KnowledgeMapModal";`, add:

```tsx
import { PatientInfoModal } from "@/components/patients/PatientInfoModal";
import { CitationPreviewModal, DocumentSidePanel } from "@/components/citations/CitationPreview";
import type { CitationPreview } from "@/components/citations/CitationPreview";
import { ChangePasswordModal } from "@/components/auth/ChangePasswordModal";
import { ToastContainer } from "@/components/shared/ToastContainer";
import { ConfirmDialogComponent } from "@/components/shared/ConfirmDialog";
```

(`CitationBody` is not imported here — it is only used internally by `DocumentSidePanel` and `CitationPreviewModal`, both of which now live in the same new file as `CitationBody` itself, so `App.tsx` never needs to import it directly.)

- [ ] **Step 4: Replace the local `CitationPreview` interface with the import**

Delete the local `interface CitationPreview { ... }` block (currently `App.tsx:1259-1268`, including its preceding `// ====...` header comment at lines 1256-1258) — it is now covered by the `import type { CitationPreview }` added in Step 3. Every other usage of the `CitationPreview` name in `App.tsx` (the `useState<CitationPreview | null>` at line 542, and all the `setCitationPreview({...})` call sites) needs no further change — they already reference the name `CitationPreview`, which now resolves to the imported type instead of the local interface.

- [ ] **Step 5: Remove the seven function definitions and their header comments from App.tsx**

Delete everything from the `// ====...` / `// Helpers condivisi` / `// ====...` header comment (currently `App.tsx:1137-1139`, immediately after the main `App` component's closing `}` at line 1135 and one blank line) through the end of the file (currently ending at `App.tsx:1506`, the closing `}` of `ConfirmDialogComponent`). This removes, in order: the `initialsOf` helper, `PatientInfoModal`, the (already-handled-in-Step-4) `CitationPreview` interface plus `CitationBody`/`DocumentSidePanel`/`CitationPreviewModal`, `ChangePasswordModal`, `ToastContainer`, and `ConfirmDialogComponent` — i.e. everything after the `App` component. After this step, `src/App.tsx` ends with the `App` component's closing `}` (currently line 1135) as the last line of the file (plus any trailing newline).

- [ ] **Step 6: Remove now-unused icon imports from App.tsx's lucide-react import block**

In the `lucide-react` import block near the top of `App.tsx`, remove these ten entries — confirmed to have zero remaining JSX usage (`<IconName`) anywhere in the `App` component (lines 70-1135) after Steps 4-5:
`FileUp`, `MessageSquare`, `Check`, `X`, `FileText`, `RefreshCw`, `Shield`, `Save`, `Bell`, `ExternalLink`.

Do **not** remove `ChevronLeft`, `AlertCircle`, `Loader2`, or `MoreHorizontal` — each has at least one remaining JSX usage inside the `App` component itself (verified independently by the controller: `AlertCircle` in the footer disclaimer, `Loader2` in two loading states). Before removing any of the ten listed above, re-run `grep -n "<FileUp\|<MessageSquare\|<Check\b\|<X\b\|<FileText\|<RefreshCw\|<Shield\|<Save\b\|<Bell\|<ExternalLink" src/App.tsx` yourself and confirm zero hits remain — if you find any surviving hit, stop and report it instead of deleting that import.

- [ ] **Step 7: Verify call sites are untouched**

Run: `grep -n "<PatientInfoModal\|<CitationPreviewModal\|<DocumentSidePanel\|<ChangePasswordModal\|<ToastContainer\|<ConfirmDialogComponent" src/App.tsx`

Confirm all six call sites are present, unchanged, with the same props as before this task.

- [ ] **Step 8: Typecheck**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 9: Commit**

```bash
git add src/App.tsx src/components/patients/PatientInfoModal.tsx src/components/citations/CitationPreview.tsx src/components/auth/ChangePasswordModal.tsx src/components/shared/ToastContainer.tsx src/components/shared/ConfirmDialog.tsx
git commit -m "refactor: estrai le ultime modali (PatientInfo, CitationPreview, ChangePassword, Toast, ConfirmDialog) in file propri"
```

---

### Task 2: Restyle the five extracted files

**Files:**
- Modify: `src/components/patients/PatientInfoModal.tsx` (full-file replacement)
- Modify: `src/components/citations/CitationPreview.tsx` (full-file replacement)
- Modify: `src/components/auth/ChangePasswordModal.tsx` (full-file replacement)
- Modify: `src/components/shared/ToastContainer.tsx` (full-file replacement)
- Modify: `src/components/shared/ConfirmDialog.tsx` (full-file replacement)

**Interfaces:**
- Consumes: the same props each component had after Task 1 — unchanged.
- Produces: nothing new for other tasks. `App.tsx`'s imports and call sites (set up in Task 1) do not need to change.

- [ ] **Step 1: Read the five prepared restyle target files**

Read all five in full:
- `/private/tmp/claude-501/-Users-claudia-Desktop-didinew-didi-lovable-1/c8cc14d9-7b2c-44f5-8cd6-1e522c1b66fb/scratchpad/patient-info-modal-target.tsx`
- `/private/tmp/claude-501/-Users-claudia-Desktop-didinew-didi-lovable-1/c8cc14d9-7b2c-44f5-8cd6-1e522c1b66fb/scratchpad/citation-preview-target.tsx`
- `/private/tmp/claude-501/-Users-claudia-Desktop-didinew-didi-lovable-1/c8cc14d9-7b2c-44f5-8cd6-1e522c1b66fb/scratchpad/change-password-modal-target.tsx`
- `/private/tmp/claude-501/-Users-claudia-Desktop-didinew-didi-lovable-1/c8cc14d9-7b2c-44f5-8cd6-1e522c1b66fb/scratchpad/toast-container-target.tsx`
- `/private/tmp/claude-501/-Users-claudia-Desktop-didinew-didi-lovable-1/c8cc14d9-7b2c-44f5-8cd6-1e522c1b66fb/scratchpad/confirm-dialog-target.tsx`

Each is the complete, final content for its file after this task, derived from the Task-1 extracted version by applying only the mapping in Global Constraints — every JSX branch, prop, and handler is preserved 1:1 except the two named exceptions (destructive-button token swap in `ConfirmDialogComponent`, `DocumentSidePanel` sizing classes replacing the legacy `.didi-doc-side` rule set).

- [ ] **Step 2: Replace each file's content**

Overwrite each of the five files (paths under Files above) with exactly the corresponding content read in Step 1.

- [ ] **Step 3: Verify no logic drift**

Run: `git diff src/components/patients/PatientInfoModal.tsx src/components/citations/CitationPreview.tsx src/components/auth/ChangePasswordModal.tsx src/components/shared/ToastContainer.tsx src/components/shared/ConfirmDialog.tsx`

Confirm in the diff that:
- `PatientInfoModal`'s `commitId` handler, `editingId`/`idValue`/`savingId` state, and Enter/Escape key handling are byte-identical to the Task-1 version.
- `CitationBody`'s three-way `kind` branch (`pdf`/`image`/text-fallback), `DocumentSidePanel`'s `width` prop wiring, and `CitationPreviewModal`'s `driveWebViewLink` conditional are untouched.
- `ChangePasswordModal`'s full `onClick` handler chain (`setChangePasswordLoading` → `updatePassword` → success/catch/finally) is untouched.
- `ToastContainer`'s `toasts.length === 0` early return and `.map()` are untouched.
- `ConfirmDialogComponent`'s `onConfirm` → `onClose` sequencing is untouched.
- Every other changed line is a `className` string change, a `style={ddsSerif}`/`style={ddsMono}` addition, an import line, or one of the two explicitly-authorized exceptions above.

- [ ] **Step 4: Typecheck**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add src/components/patients/PatientInfoModal.tsx src/components/citations/CitationPreview.tsx src/components/auth/ChangePasswordModal.tsx src/components/shared/ToastContainer.tsx src/components/shared/ConfirmDialog.tsx
git commit -m "feat(design): restyle le ultime modali al nuovo design system"
```

---

### Task 3: Build verification and dev-server smoke test

**Files:** none modified — verification only.

**Interfaces:** N/A.

- [ ] **Step 1: Full build**

Run: `npm run build`
Expected: build completes with no errors.

- [ ] **Step 2: Confirm scope**

Run: `git diff --stat` against the commit recorded before Task 1 started (the controller records this base commit before dispatching Task 1).
Expected: only `src/App.tsx` and the five new component files appear.

- [ ] **Step 3: Grep for leftover legacy classes**

Run: `grep -n "didi-modal\|didi-btn\|didi-inp\|didi-badge\|didi-lbl\|didi-toast\|didi-pt-av\|didi-msg-act\|didi-doc-side\|didi-doc-side-hd\|didi-doc-side-bd" src/components/patients/PatientInfoModal.tsx src/components/citations/CitationPreview.tsx src/components/auth/ChangePasswordModal.tsx src/components/shared/ToastContainer.tsx src/components/shared/ConfirmDialog.tsx`
Expected: no matches.

Run: `grep -n "var(--" src/components/patients/PatientInfoModal.tsx src/components/citations/CitationPreview.tsx src/components/auth/ChangePasswordModal.tsx src/components/shared/ToastContainer.tsx src/components/shared/ConfirmDialog.tsx`
Expected: no matches.

- [ ] **Step 4: Confirm App.tsx no longer defines any UI component besides App itself**

Run: `grep -n "^function \|^export default function" src/App.tsx`
Expected: only `export default function App() {` (no other `function X(` lines).

- [ ] **Step 5: Dev server smoke test**

Run: `curl -s -o /dev/null -w "%{http_code}" http://localhost:3000` (start the dev server first with `npm run dev` if not already running, in the background)
Expected: `200`.

No commit for this task (verification only).
