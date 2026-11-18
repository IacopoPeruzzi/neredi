# Admin Panel Restyle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restyle the Admin panel (`AdminPage.tsx` + `AdminConversations.tsx`) from its current standalone dark theme (slate-950/purple) to the `.dds` light design system tokens, with zero change to structure, logic, or data flow.

**Architecture:** Both files are full-screen overlays (`fixed inset-0 z-[100]`) already nested inside `<body class="dds ...">` (set globally during the Shell phase), so the `.dds` CSS custom properties are already in scope — no wrapper class needed. This is a pure token/class swap: every `bg-slate-*`, `text-slate-*`, `border-slate-*`, and `purple-*` utility is replaced with the semantic `.dds` token (`bg-background`, `text-foreground`, `border-border`, `bg-primary`, etc., as mapped in Global Constraints below). Entity names (user/patient/session display names, the panel title) get the `ddsSerif` heading treatment; numeric/data values (costs, token counts, call counts) get `ddsMono`, matching the convention already established in `PatientsHome.tsx` and `NewPatientForm.tsx`. No JSX structure, prop, state, or handler changes.

**Tech Stack:** React, Tailwind v4 (`.dds` tokens from `src/styles.css`), `ddsSerif`/`ddsMono` helpers from `src/lib/utils/fonts.ts`.

**Scope note:** This phase has no Figma mockup to follow (the Admin panel is an internal diagnostics tool, not part of the prototype export). Per explicit user decision (2026-07-18), this is a **light restyle**: apply `.dds` palette and typography, keep the exact current structure/layout/logic. This is documented here rather than in the migration spec addenda since it's a self-contained scope decision for a single phase, not a change to the overall migration approach.

## Global Constraints

- Every existing prop, state variable, handler, `useEffect`, `useMemo`, `useCallback`, and JSX conditional branch must remain byte-identical in behavior — only `className` strings and (where specified below) an added `style={ddsSerif}` / `style={ddsMono}` attribute may change.
- Color token mapping (dark theme → `.dds` light tokens), applied consistently across both files:
  - `bg-slate-950` (page bg) → `bg-background`
  - `bg-slate-900` (header/card/panel bg) → `bg-card`
  - `bg-slate-900/40`, `bg-slate-900/60` → `bg-secondary/40`, `bg-card/60` (see exact usages below)
  - `bg-slate-800`, `bg-slate-800/40`, `bg-slate-800/50`, `bg-slate-800/60` (nested panels, hover states) → `bg-secondary` / `bg-secondary/40` / `bg-secondary/50` / `bg-secondary/40` (hover)
  - `bg-slate-700` (avatar circle) → `bg-secondary`
  - `border-slate-800`, `border-slate-700`, `border-slate-700/50` → `border-border` (opacity suffix becomes `border-border/60` where the original had `/50`)
  - `text-slate-100`, `text-white` → `text-foreground` (or `text-primary-foreground` only on a `bg-primary` surface)
  - `text-slate-300` → `text-foreground`
  - `text-slate-400`, `text-slate-500` → `text-muted-foreground` (`text-slate-500`/`text-slate-600` standalone in a few spots → `text-muted-foreground/70` or `text-muted-foreground/60` where the original clearly intended a dimmer tone than the primary `text-slate-400`)
  - `text-purple-300`, `text-purple-400`, `bg-purple-500/15`, `bg-purple-600`, `bg-purple-900/50` (brand/active accents) → `text-primary`, `bg-accent`, `bg-primary text-primary-foreground`, `bg-accent text-accent-foreground` respectively (the app's brand accent is now the green `primary` token, not purple — purple is retired everywhere in this phase for visual consistency with the rest of the migrated app)
  - `border-purple-500/20`, `hover:border-purple-500/40`, `focus:border-purple-500` → `border-primary/20`, `hover:border-primary/40`, `focus:border-primary`
  - `text-red-400` (error states) → `text-destructive`
  - `emerald-400/900`, `amber-400/900/950`, `blue-400/900/950` (semantic badges/gradients, kept as distinguishing non-brand accents) → their light-background-safe equivalents: `emerald-600/100`, `amber-600/700/100/50/200`, `blue-600/700/100/50/200` as shown in the target files below (dark-theme values were tuned for a dark background and are illegible on white/cream, so shade numbers shift, the hues do not)
- Typography additions (import `{ ddsSerif, ddsMono }` from `@/lib/utils/fonts` in both files):
  - `ddsSerif` (inline `style`) on: the "Pannello Amministrazione" title, and every prominent entity-name display (user `displayName`, patient `patient_name`, session `session_name`) in both list-card and detail-header contexts — matching the convention already used for patient names in `PatientsHome.tsx`.
  - `ddsMono` (inline `style`) on: all prominent numeric/monetary values — stat card big numbers, table numeric columns (counts, tokens, costs), user detail stat grid values, API key usage numbers — matching the convention already used for session counts in `PatientsHome.tsx`.
- No change to `AdminUser`/`AdminStats`/`AdminPatient`/`AdminSessionSummary`/`AdminSessionFull` interfaces, no change to any fetch/callback logic, no change to the `cn()` helper, no change to any import other than adding the two font-helper imports.
- The two target files below (prepared by the controller) are the exact, complete, final contents each file must have after this phase. Both were derived from the current files by applying only the mapping above — every JSX branch, prop, and handler is preserved 1:1 in the same order.

---

### Task 1: Restyle AdminPage.tsx

**Files:**
- Modify: `src/components/admin/AdminPage.tsx` (full-file replacement)

**Interfaces:**
- Consumes: nothing new — same `Props { onBack, supabaseUrl }` as before.
- Produces: nothing new for other tasks — `AdminConversations` is still rendered the same way (`<AdminConversations supabaseUrl={supabaseUrl} users={stats.users} />`), unaffected by this task's changes.

- [ ] **Step 1: Read the prepared target content**

Read `/private/tmp/claude-501/-Users-claudia-Desktop-didinew-didi-lovable-1/c8cc14d9-7b2c-44f5-8cd6-1e522c1b66fb/scratchpad/admin-page-target.tsx` in full. This is the complete, final content `src/components/admin/AdminPage.tsx` must have after this task — every line was derived from the current file with only the color-token mapping and font additions from Global Constraints applied. No JSX structure, state, prop, or logic differs from the current file.

- [ ] **Step 2: Replace the file content**

Overwrite `src/components/admin/AdminPage.tsx` with exactly the content read in Step 1 (same imports, interfaces, component body, JSX — verbatim).

- [ ] **Step 3: Verify no logic drift**

Run: `git diff src/components/admin/AdminPage.tsx`

Confirm in the diff that:
- No `interface` block changed.
- No `useState`/`useEffect`/`useMemo` line changed except nothing (these are untouched).
- Every changed line is a `className` string change, an added `style={ddsSerif}` / `style={ddsMono}`, or the new `import { ddsSerif, ddsMono } from '@/lib/utils/fonts';` line.
- The `AdminConversations` import and its usage (`<AdminConversations supabaseUrl={supabaseUrl} users={stats.users} />`) are unchanged.

- [ ] **Step 4: Typecheck**

Run: `npx tsc --noEmit`
Expected: no new errors introduced by this file (pre-existing unrelated errors, if any, are out of scope).

- [ ] **Step 5: Commit**

```bash
git add src/components/admin/AdminPage.tsx
git commit -m "feat(design): restyle AdminPage to the new design system"
```

---

### Task 2: Restyle AdminConversations.tsx

**Files:**
- Modify: `src/components/admin/AdminConversations.tsx` (full-file replacement)

**Interfaces:**
- Consumes: same `Props { supabaseUrl, users }` as before, `AdminUser` type from `@/types/admin` (unchanged).
- Produces: nothing new — this component has no consumers besides `AdminPage.tsx`'s existing render call, already unaffected by Task 1.

- [ ] **Step 1: Read the prepared target content**

Read `/private/tmp/claude-501/-Users-claudia-Desktop-didinew-didi-lovable-1/c8cc14d9-7b2c-44f5-8cd6-1e522c1b66fb/scratchpad/admin-conversations-target.tsx` in full. This is the complete, final content `src/components/admin/AdminConversations.tsx` must have after this task — every line was derived from the current file with only the color-token mapping and font additions from Global Constraints applied. All four "livello" (level 1-4: user list → patient list → session list → open conversation) branches, the `DriveFolderButton` component, and the `ReadOnlyChatMessage` component keep their exact current logic, state, and data-fetching behavior.

- [ ] **Step 2: Replace the file content**

Overwrite `src/components/admin/AdminConversations.tsx` with exactly the content read in Step 1 (same imports, interfaces, `callAdminConversations` helper, `DriveFolderButton`, `ReadOnlyChatMessage`, and main component body — verbatim).

- [ ] **Step 3: Verify no logic drift**

Run: `git diff src/components/admin/AdminConversations.tsx`

Confirm in the diff that:
- `callAdminConversations`, all four `useEffect`/`useCallback` data-fetching blocks, and all four level-branches' early-return structure are untouched.
- `DriveFolderButton`'s `state` machine (`idle`/`loading`/`none`) and its popup-then-navigate logic (including the comment explaining why the popup opens synchronously) are untouched.
- `ReadOnlyChatMessage`'s `extractPersona` usage and markdown-class-list string (the long `[&_p]:my-1.5 ...` arbitrary-variant chain) are untouched in structure — only its `bg-black/20` → `bg-black/10` and `border-white/15` → `border-border` token swaps (needed because the message bubble background moved from dark to light) should appear as changes.
- Every other changed line is a `className` string change, an added `style={ddsSerif}` / `style={ddsMono}`, or the new `import { ddsSerif, ddsMono } from '@/lib/utils/fonts';` line.

- [ ] **Step 4: Typecheck**

Run: `npx tsc --noEmit`
Expected: no new errors introduced by this file.

- [ ] **Step 5: Commit**

```bash
git add src/components/admin/AdminConversations.tsx
git commit -m "feat(design): restyle AdminConversations to the new design system"
```

---

### Task 3: Build verification and dev-server smoke test

**Files:** none modified — verification only.

**Interfaces:** N/A.

- [ ] **Step 1: Full build**

Run: `npm run build`
Expected: build completes with no errors.

- [ ] **Step 2: Confirm scope**

Run: `git diff --stat HEAD~2..HEAD` (or the equivalent range covering both Task 1 and Task 2 commits)
Expected: only `src/components/admin/AdminPage.tsx` and `src/components/admin/AdminConversations.tsx` appear — no other file touched.

- [ ] **Step 3: Grep for leftover dark-theme classes**

Run: `grep -n "slate-\|purple-[0-9]" src/components/admin/AdminPage.tsx src/components/admin/AdminConversations.tsx`
Expected: no matches (all `slate-*` and numbered `purple-*` utility classes fully replaced by `.dds` tokens).

- [ ] **Step 4: Dev server smoke test**

Run: `curl -s -o /dev/null -w "%{http_code}" http://localhost:3000` (start the dev server first with `npm run dev` if not already running, in the background)
Expected: `200`.

No commit for this task (verification only).
