# Settings, Library & Knowledge Map Restyle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extract `SettingsModal`, `LibraryModal`, and `KnowledgeMapModal` out of `src/App.tsx` into their own files (matching the pattern already used for every other screen — `AuthGate`, `Header`, `Sidebar`, `PatientsHome`, `NewPatientForm`, `UploadPhase`, `DocumentValidation`, `ChatPhase`), then restyle all three from the legacy `.didi-modal-*`/`.didi-btn-*`/`.didi-inp`/`.didi-badge`/`.didi-role-tog` CSS classes to the `.dds` light design system tokens.

**Architecture:** Two-step per the established migration pattern: Task 1 is a byte-exact **move** (new files, updated `App.tsx` imports and call sites, zero visual/behavioral change). Task 2 is the **restyle** (Tailwind `.dds` token classes replacing legacy classes, `ddsSerif`/`ddsMono` typography added per the established convention, zero logic change). All three components share the same modal chrome (overlay, box, header, body, footer) and the same button/input/badge primitives, so Task 2 defines these as local class-string constants once per file (not a new shared component — consistent with how no other restyled screen in this migration introduced shared UI primitives).

**Tech Stack:** React, Tailwind v4 (`.dds` tokens from `src/styles.css`, already global via `<body class="dds ...">` in `index.html`), `ddsSerif`/`ddsMono` helpers from `src/lib/utils/fonts.ts`, `cn` helper from `src/lib/utils/cn.ts`.

**Scope note:** No Figma mockup exists for these three screens. Per explicit user decision (2026-07-18), this is the same **light restyle** treatment already applied to the Admin panel: apply `.dds` palette and typography, keep the exact current structure/logic/layout.

## Global Constraints

- Task 1 (extraction) must be a byte-for-byte move: every prop, state variable, handler, JSX branch, and conditional must be identical to the current `App.tsx` versions — only the wrapping (imports, `export function` instead of `function`, file location) changes.
- Task 2 (restyle) must preserve 100% of Task 1's behavior — only `className` strings change, plus (where specified) an added `style={ddsSerif}` / `style={ddsMono}`. No new props, no new state, no structural JSX changes, no new shared/exported abstractions beyond the local per-file class-string constants shown in the target files below.
- Restyle color/primitive mapping (legacy `.didi-*` classes/CSS vars → `.dds` tokens), applied consistently across all three files:
  - `.didi-modal-ov` → `fixed inset-0 z-[300] bg-black/40 backdrop-blur-sm flex items-center justify-center p-5`
  - `.didi-modal-box` → `bg-card border border-border rounded-2xl shadow-xl overflow-hidden` (inline `style` width/maxHeight values unchanged)
  - `.didi-modal-hd` → `px-6 py-5 border-b border-border flex items-center gap-3`
  - `.didi-modal-bd` → `p-6` (or `p-0` where the original had `style={{ padding: 0 }}`, as in `KnowledgeMapModal`)
  - `.didi-modal-ft` → `px-6 py-3.5 border-t border-border bg-secondary/40 flex justify-end gap-2`
  - `.didi-btn-ghost.didi-btn-sm` → local constant `btnGhostSm` (exact string in each target file below)
  - `.didi-btn-pri.didi-btn-sm` → local constant `btnPriSm` (`KnowledgeMapModal` only)
  - `.didi-btn-out.didi-btn-md` → local constant `btnOutMd`
  - `.didi-btn-pri.didi-btn-md` → local constant `btnPriMd`
  - `.didi-inp` → local constant `inputCls`
  - `.didi-lbl` → local constant `lblCls` (`SettingsModal` only)
  - `.didi-role-tog` → `flex bg-secondary border border-border rounded-full p-[3px] gap-0.5`
  - `.didi-role-btn` (inactive) → local constant `roleBtn`; `.didi-role-btn.active` → additional class `roleBtnActive` applied via `cn()` (`SettingsModal` only)
  - `.didi-badge.didi-b-acc` → local constant `badgeAcc`; `.didi-badge.didi-b-neu` → inline equivalent (`bg-secondary text-muted-foreground border border-border`, same base badge shape)
  - `.didi-divider` → `h-px bg-border my-4`
  - `.didi-card` (library list item) → `bg-card border border-border rounded-2xl overflow-hidden hover:shadow-md transition-shadow`
  - `var(--accent)` (icon color) → `text-primary`
  - `var(--text)` → `text-foreground`
  - `var(--text-2)` → `text-muted-foreground`
  - `var(--text-3)` → `text-muted-foreground/70`
  - `fontFamily: "var(--font)"` on the library article preview `<pre>` → removed (the element now inherits the page's default sans font, consistent with how body text elsewhere in the `.dds` migration is left unstyled rather than pinned to a specific font)
- Typography additions (import `{ ddsSerif }` — and `{ ddsMono }` where noted — from `@/lib/utils/fonts`):
  - `ddsSerif` on: every modal's `<h2>` title ("Impostazioni", the library article title, "Libreria Wiki", "Knowledge Map"), and the library list-item title (`it.title`).
  - `ddsMono` on: the "N articoli" count in `LibraryModal`, matching the convention already used for counts in `PatientsHome.tsx`.
- No change to any `useState`, `useEffect`, `useCallback`, filter/search logic, `startEdit`, `commitId`-style handlers, or the `onUpdateItem`/`onBuild`/`onNodeClick` callback contracts.
- `cn` must be imported from `@/lib/utils/cn` (the existing project helper) — do not define a local `cn` function in any of these files.
- The prepared target files below (controller-authored) are the exact, complete, final contents each new file must have after Task 1 (extraction) and Task 2 (restyle) respectively.

---

### Task 1: Extract SettingsModal, LibraryModal, and KnowledgeMapModal into their own files

**Files:**
- Create: `src/components/settings/SettingsModal.tsx`
- Create: `src/components/library/LibraryModal.tsx`
- Create: `src/components/library/KnowledgeMapModal.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- Consumes: nothing new. `SettingsModal` takes `{ settings: ReturnType<typeof useSettings>, user: AppUser, profile: ReturnType<typeof useProfile>, onClose, onLinkGoogle, isLinkingGoogle }`. `LibraryModal` takes `{ libraryItems: LibraryItem[], onClose, onShowWikiGraph, onUpdateItem }`. `KnowledgeMapModal` takes `{ onClose, wikiGraphData, isLoading, onBuild, onNodeClick? }` — all identical to the current inline signatures.
- Produces: three named exports (`SettingsModal`, `LibraryModal`, `KnowledgeMapModal`) that `App.tsx` imports and renders exactly as before, at the same call sites, with the same props.

- [ ] **Step 1: Read the three prepared extraction target files**

Read all three in full:
- `/private/tmp/claude-501/-Users-claudia-Desktop-didinew-didi-lovable-1/c8cc14d9-7b2c-44f5-8cd6-1e522c1b66fb/scratchpad/settings-modal-extracted.tsx`
- `/private/tmp/claude-501/-Users-claudia-Desktop-didinew-didi-lovable-1/c8cc14d9-7b2c-44f5-8cd6-1e522c1b66fb/scratchpad/library-modal-extracted.tsx`
- `/private/tmp/claude-501/-Users-claudia-Desktop-didinew-didi-lovable-1/c8cc14d9-7b2c-44f5-8cd6-1e522c1b66fb/scratchpad/knowledge-map-modal-extracted.tsx`

Each is the complete, final content for its new file — a byte-exact move of the corresponding function body out of `App.tsx` (`SettingsModal` currently at `App.tsx:1156-1338`, `LibraryModal` at `App.tsx:1344-1503`, `KnowledgeMapModal` at `App.tsx:1509-1561`), wrapped with the imports each file needs and changed from `function X(...)` to `export function X(...)`. No JSX, prop, state, or handler differs from the current `App.tsx` versions.

- [ ] **Step 2: Create the three new files**

Write each file's exact content (from Step 1) to its target path listed under Files above.

- [ ] **Step 3: Add imports to App.tsx**

In `src/App.tsx`, after the existing line `import { UploadPhase } from "@/components/documents/UploadPhase";` (currently line 60), add:

```tsx
import { SettingsModal } from "@/components/settings/SettingsModal";
import { LibraryModal } from "@/components/library/LibraryModal";
import { KnowledgeMapModal } from "@/components/library/KnowledgeMapModal";
```

- [ ] **Step 4: Remove the three function definitions from App.tsx**

Delete the following from `src/App.tsx`, as one contiguous block: starting at the `// ====...` / `// Settings Modal — tabs profilo / api / library` / `// ====...` comment header (currently lines 1152-1154, immediately after `initialsOf`'s closing `}` and one blank line), through the end of the `KnowledgeMapModal` function's closing `}` and the blank line after it (currently ending at line 1562) — this removes, in order: the `SettingsModal` header comment + function, the `LibraryModal` header comment + function, and the `KnowledgeMapModal` header comment + function. Leave exactly one blank line between `initialsOf`'s closing `}` and the `// ====...` header comment that follows (currently `PatientInfoModal`'s), matching the file's existing spacing convention elsewhere.

Do not touch `initialsOf` (just above the deleted block) or `PatientInfoModal` (just after it) — both stay exactly as they are.

- [ ] **Step 5: Remove the now-unused `WikiForceGraphLazy` lazy import in App.tsx**

Delete this line (currently `App.tsx:69`, right after the `AdminPageLazy` lazy-import line):

```tsx
const WikiForceGraphLazy = lazy(() => import("@/components/wiki/WikiForceGraph"));
```

It has moved into `KnowledgeMapModal.tsx` (see the extracted file from Step 1) and after Step 4 has no remaining reference in `App.tsx`.

- [ ] **Step 6: Remove now-unused icon imports from App.tsx's lucide-react import block**

In the `lucide-react` import block near the top of `App.tsx` (currently lines 13-34), remove these six entries — confirmed to have zero remaining JSX usage (`<IconName`) anywhere in `App.tsx` outside the block deleted in Step 4:
- `Settings,` (line 15)
- `User as UserIcon,` (line 19)
- `Brain,` (line 18)
- `BookOpen,` (line 25)
- `Key,` (line 27)
- `Library as LibraryIcon,` (line 32)

Do **not** remove `Shield`, `Loader2`, `Save`, or `RefreshCw` — each has at least one remaining JSX usage elsewhere in `App.tsx` (in `ChangePasswordModal` and other not-yet-migrated modals), verified independently by the controller. Before removing any of the six listed above, re-run `grep -n "<Settings\|<UserIcon\|<Brain\|<BookOpen\|<Key\|<LibraryIcon" src/App.tsx` yourself and confirm each remaining hit is inside a JSX tag name you can see is NOT `App.tsx` anymore (i.e., zero hits) before deleting — if you find any surviving hit, stop and report it instead of deleting that import.

- [ ] **Step 7: Remove the now-unused `LibraryItem` type import in App.tsx**

Change (currently line 51):
```tsx
import type { FileData, User as AppUser, LibraryItem } from "@/types";
```
to:
```tsx
import type { FileData, User as AppUser } from "@/types";
```
`LibraryItem` has zero remaining usage in `App.tsx` after Step 4 (verified: the only other matches of the substring "LibraryItem" in `App.tsx` are the unrelated identifiers `wiki.updateLibraryItem` and `wiki.setActiveLibraryItem`, not the type name itself).

- [ ] **Step 8: Verify call sites are untouched**

Run: `grep -n "<SettingsModal\|<LibraryModal\|<KnowledgeMapModal" src/App.tsx`

Confirm all three call sites (currently around `App.tsx:1030`, `1042`, `1052`) are present, unchanged, with the same props as before this task (`settings`, `user`, `profile`, `onClose`, `onLinkGoogle`, `isLinkingGoogle` for `SettingsModal`; `libraryItems`, `onClose`, `onShowWikiGraph`, `onUpdateItem` for `LibraryModal`; `onClose`, `wikiGraphData`, `isLoading`, `onBuild`, `onNodeClick` for `KnowledgeMapModal`).

- [ ] **Step 9: Typecheck**

Run: `npx tsc --noEmit`
Expected: no errors (this confirms both the new files compile and that Steps 6-7's import removals didn't break anything still in use).

- [ ] **Step 10: Commit**

```bash
git add src/App.tsx src/components/settings/SettingsModal.tsx src/components/library/LibraryModal.tsx src/components/library/KnowledgeMapModal.tsx
git commit -m "refactor: extract SettingsModal, LibraryModal e KnowledgeMapModal in file propri"
```

---

### Task 2: Restyle SettingsModal, LibraryModal, and KnowledgeMapModal

**Files:**
- Modify: `src/components/settings/SettingsModal.tsx` (full-file replacement)
- Modify: `src/components/library/LibraryModal.tsx` (full-file replacement)
- Modify: `src/components/library/KnowledgeMapModal.tsx` (full-file replacement)

**Interfaces:**
- Consumes: the same props each component had after Task 1 — unchanged.
- Produces: nothing new for other tasks. `App.tsx`'s imports and call sites (set up in Task 1) do not need to change.

- [ ] **Step 1: Read the three prepared restyle target files**

Read all three in full:
- `/private/tmp/claude-501/-Users-claudia-Desktop-didinew-didi-lovable-1/c8cc14d9-7b2c-44f5-8cd6-1e522c1b66fb/scratchpad/settings-modal-target.tsx`
- `/private/tmp/claude-501/-Users-claudia-Desktop-didinew-didi-lovable-1/c8cc14d9-7b2c-44f5-8cd6-1e522c1b66fb/scratchpad/library-modal-target.tsx`
- `/private/tmp/claude-501/-Users-claudia-Desktop-didinew-didi-lovable-1/c8cc14d9-7b2c-44f5-8cd6-1e522c1b66fb/scratchpad/knowledge-map-modal-target.tsx`

Each is the complete, final content for its file after this task, derived from the Task-1 extracted version by applying only the mapping in Global Constraints — every JSX branch, prop, and handler is preserved 1:1.

- [ ] **Step 2: Replace each file's content**

Overwrite each of the three files (paths under Files above) with exactly the corresponding content read in Step 1.

- [ ] **Step 3: Verify no logic drift**

Run: `git diff src/components/settings/SettingsModal.tsx src/components/library/LibraryModal.tsx src/components/library/KnowledgeMapModal.tsx`

Confirm in the diff that:
- No `useState`/`useEffect`/`useCallback` line changed except nothing (all untouched).
- `filtered`, `startEdit`, `commitId`-equivalent logic (there is none in these three files — do not add any), the `onBuild`/`onNodeClick` wiring, and the `settings.saveApiKey`/`settings.saveModel`/`profile.updateProfile` save-button handler are byte-identical to the Task-1 versions.
- Every changed line is a `className` string change, a `style={ddsSerif}`/`style={ddsMono}` addition, the new `import { ddsSerif }` / `import { ddsSerif, ddsMono }` line, or the new `import { cn } from "@/lib/utils/cn"` line (only where the file didn't already import it in Task 1 — `LibraryModal.tsx` needs it added, `SettingsModal.tsx` already had it).

- [ ] **Step 4: Typecheck**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add src/components/settings/SettingsModal.tsx src/components/library/LibraryModal.tsx src/components/library/KnowledgeMapModal.tsx
git commit -m "feat(design): restyle SettingsModal, LibraryModal e KnowledgeMapModal al nuovo design system"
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
Expected: only `src/App.tsx`, `src/components/settings/SettingsModal.tsx`, `src/components/library/LibraryModal.tsx`, and `src/components/library/KnowledgeMapModal.tsx` appear.

- [ ] **Step 3: Grep for leftover legacy classes**

Run: `grep -n "didi-modal\|didi-btn\|didi-inp\|didi-badge\|didi-role\|didi-divider\|didi-card\b\|didi-lbl" src/components/settings/SettingsModal.tsx src/components/library/LibraryModal.tsx src/components/library/KnowledgeMapModal.tsx`
Expected: no matches.

Run: `grep -n "var(--accent)\|var(--text)\|var(--text-2)\|var(--text-3)\|var(--font)" src/components/settings/SettingsModal.tsx src/components/library/LibraryModal.tsx src/components/library/KnowledgeMapModal.tsx`
Expected: no matches.

- [ ] **Step 4: Dev server smoke test**

Run: `curl -s -o /dev/null -w "%{http_code}" http://localhost:3000` (start the dev server first with `npm run dev` if not already running, in the background)
Expected: `200`.

No commit for this task (verification only).
