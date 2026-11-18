# Final Cleanup: FileConflictDialog, App Shell Remnants, Legacy CSS Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close out the new-design-system migration. Restyle the last un-migrated component (`FileConflictDialog.tsx`, extracted in an earlier phase but never restyled) and the last five legacy-class spots remaining in `src/App.tsx`'s own shell JSX (everything else in `App.tsx` was already reduced to a thin shell in the prior phase). Then, once zero `.didi-*` class references and zero `var(--...)` inline-style references remain anywhere under `src/`, remove the now-fully-unreferenced legacy CSS block from `index.html`.

**Architecture:** Task 1 is a restyle-only task (both targets are already in their final file locations — `FileConflictDialog.tsx` is already its own file, and the `App.tsx` spots are edited in place, no extraction needed). Task 2 is a repo-wide audit-and-delete of dead CSS in `index.html`, executed directly by the controller (not a subagent) because it requires cross-referencing the *entire* `src/` tree against the *entire* legacy `<style>` block — a holistic judgment call that doesn't decompose into an isolated, independently-specifiable subagent task the way every prior restyle task did. Task 3 is final verification.

**Tech Stack:** React, Tailwind v4 (`.dds` tokens from `src/styles.css`, global via `<body class="dds ...">`), `ddsSerif`/`ddsMono` helpers, `cn` helper, `framer-motion` (unchanged, `FileConflictDialog` already uses it).

**Scope note:** No Figma mockup exists for these. Same **light restyle** treatment already applied to Admin, Settings/Library/Knowledge Map, and the five accessory modals (2026-07-18 decision, extended here 2026-07-19 to cover the final two remaining pieces before the legacy CSS can be safely removed).

## Global Constraints

- Task 1 must preserve 100% of current behavior — only `className`/inline-`style` changes for color/spacing-that-directly-replaces-a-removed-legacy-class, plus `ddsSerif`/`ddsMono` additions. No new props, no new state, no structural JSX changes.
- Reuse the exact same primitive mapping already established across every prior phase: modal-ov→`fixed inset-0 z-[N] bg-black/40 backdrop-blur-sm flex items-center justify-center p-5` (N = whatever z-index the original had — `FileConflictDialog` explicitly overrides to `100`, not the usual `300`, and that override must be preserved); modal-box→`bg-card border border-border rounded-2xl shadow-xl overflow-hidden`; modal-hd→`px-6 py-5 border-b border-border flex items-center gap-3`; modal-bd→`p-6`; modal-ft→`px-6 py-3.5 border-t border-border bg-secondary/40 flex ...` (flex-direction/alignment per the original's own override); `var(--accent)`→`text-primary`; `var(--text)`→`text-foreground`; `var(--text-2)`→`text-muted-foreground`; `var(--text-3)`→`text-muted-foreground/70`; `var(--warn)`/`var(--warn-bg)` (no direct `.dds` equivalent — no prior phase needed a "warning" semantic pair) → `text-amber-600`/`bg-amber-50`, matching the amber shade already used for warnings in the Admin panel restyle.
- `.didi-content`/`.didi-content--chat` sizing (`flex:1; overflow-y:auto; padding:32px 36px` / chat variant: `overflow:hidden; padding:0; display:flex; flex-direction:column; min-height:0`) is a load-bearing layout mechanic — `ChatPhase`'s own root (`flex-1 flex flex-col min-h-0 w-full`) depends on its parent already being a flex column with `min-height:0`. This is a **direct pixel-for-pixel port**, not a new layout decision: `flex-1 overflow-y-auto px-9 py-8` (32px=py-8, 36px=px-9, exact) as the base, with `cn()` conditionally adding `overflow-hidden p-0 flex flex-col min-h-0` for the chat/new-patient-form variant — `twMerge` (inside `cn`) correctly resolves the `overflow-y-auto`→`overflow-hidden` and `px-9 py-8`→`p-0` conflicts in favor of the later class.
- `.didi-doc-resizer`'s sizing (`flex:0 0 6px`) and hover/active accent-tint behavior is likewise a direct port: `flex-none basis-[6px] cursor-col-resize bg-transparent relative z-[5] hover:bg-primary/50 active:bg-primary/50`.
- `.didi-footer`'s padding/border/background/text values are a direct port: `flex items-start gap-2 px-[18px] py-2.5 border-t border-border bg-secondary/40 text-muted-foreground/70 text-[11px] leading-relaxed [&_strong]:text-muted-foreground`.
- `cn` must be imported from `@/lib/utils/cn` — it is already imported in `App.tsx` and does not need re-importing there; `FileConflictDialog.tsx` does not need `cn` (no conditional classes in this file).
- Typography: `ddsSerif` on `FileConflictDialog`'s title ("File già presente per questo paziente"); `ddsMono` on the SHA-256 hash display (a technical/numeric-style value, matching the convention used for IDs/counts elsewhere).
- Task 2 has no fixed target content — it is a verification-driven deletion. A CSS rule (or `:root` custom property) may be deleted from `index.html`'s `<style>` block ONLY if a repo-wide grep of `src/` confirms zero remaining references to it (as a class name, as a `var(--name)`, or — for keyframes/animations — as an `animation`/`className` reference). Do NOT delete anything with any surviving reference, and do NOT delete unrelated things (font `<link>` tags, `html, body, #root` base rules, `@keyframes` still referenced by a surviving class, the Tailwind `@import`/`.dds`/`@theme` block from `src/styles.css` which is a different file entirely and out of scope here).

---

### Task 1: Restyle FileConflictDialog.tsx and the remaining App.tsx shell spots

**Files:**
- Modify: `src/components/shared/FileConflictDialog.tsx` (full-file replacement)
- Modify: `src/App.tsx` (5 targeted edits, not a full-file replacement)

**Interfaces:**
- Consumes: no change to `FileConflictDialogProps`/`FileConflictDialogState`/`FileConflictChoice` (already exported, already imported correctly in `App.tsx`).
- Produces: nothing new for other tasks.

- [ ] **Step 1: Read the prepared FileConflictDialog target file**

Read `/private/tmp/claude-501/-Users-claudia-Desktop-didinew-didi-lovable-1/c8cc14d9-7b2c-44f5-8cd6-1e522c1b66fb/scratchpad/file-conflict-dialog-target.tsx` in full — the complete, final content for `src/components/shared/FileConflictDialog.tsx`.

- [ ] **Step 2: Replace FileConflictDialog.tsx's content**

Overwrite `src/components/shared/FileConflictDialog.tsx` with exactly the content from Step 1.

- [ ] **Step 3: Edit App.tsx — auth loading spinner**

Find (currently around `App.tsx:838-846`):

```tsx
    return (
      <div className="didi-auth-bg">
        <div className="flex items-center gap-3" style={{ color: "var(--sb-text)" }}>
          <Loader2 className="w-6 h-6 animate-spin" style={{ color: "var(--accent)" }} />
          <span style={{ fontWeight: 600 }}>Caricamento...</span>
        </div>
      </div>
    );
```

Replace with:

```tsx
    return (
      <div className="h-screen flex items-center justify-center bg-background">
        <div className="flex items-center gap-3 text-foreground">
          <Loader2 className="w-6 h-6 animate-spin text-primary" />
          <span className="font-semibold">Caricamento...</span>
        </div>
      </div>
    );
```

- [ ] **Step 4: Edit App.tsx — main content wrapper (`.didi-content`/`.didi-content--chat`)**

Find (currently around `App.tsx:901`):

```tsx
          <div className={cn("didi-content", (phase === "reasoning" || showNewPatientForm) && "didi-content--chat")}>
```

Replace with:

```tsx
          <div
            className={cn(
              "flex-1 overflow-y-auto px-9 py-8 [&::-webkit-scrollbar]:w-[5px] [&::-webkit-scrollbar-thumb]:bg-border [&::-webkit-scrollbar-thumb]:rounded-full",
              (phase === "reasoning" || showNewPatientForm) && "overflow-hidden p-0 flex flex-col min-h-0",
            )}
          >
```

- [ ] **Step 5: Edit App.tsx — document panel resizer**

Find (currently around `App.tsx:991-995`):

```tsx
            <div
              className="didi-doc-resizer"
              onMouseDown={startDocPanelResize}
              title="Trascina per ridimensionare"
            />
```

Replace with:

```tsx
            <div
              className="flex-none basis-[6px] cursor-col-resize bg-transparent relative z-[5] hover:bg-primary/50 active:bg-primary/50"
              onMouseDown={startDocPanelResize}
              title="Trascina per ridimensionare"
            />
```

- [ ] **Step 6: Edit App.tsx — footer disclaimer**

Find (currently around `App.tsx:1006-1007`):

```tsx
      <footer className="didi-footer">
        <AlertCircle className="w-3.5 h-3.5 shrink-0" style={{ marginTop: 1 }} />
```

Replace with:

```tsx
      <footer className="flex items-start gap-2 px-[18px] py-2.5 border-t border-border bg-secondary/40 text-muted-foreground/70 text-[11px] leading-relaxed [&_strong]:text-muted-foreground">
        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-px" />
```

(The rest of the `<p>...</p>` block that follows is untouched — no `var(--...)` or `.didi-*` references inside it.)

- [ ] **Step 7: Edit App.tsx — Admin Suspense fallback**

Find (currently around `App.tsx:1110-1112`):

```tsx
            <div className="didi-modal-ov">
              <Loader2 className="w-8 h-8 animate-spin" style={{ color: "var(--accent)" }} />
            </div>
```

Replace with:

```tsx
            <div className="fixed inset-0 z-[300] bg-black/40 backdrop-blur-sm flex items-center justify-center">
              <Loader2 className="w-8 h-8 animate-spin text-primary" />
            </div>
```

- [ ] **Step 8: Verify no logic drift**

Run: `git diff src/App.tsx src/components/shared/FileConflictDialog.tsx`

Confirm every changed line is a `className`/inline-`style` change, a `style={ddsSerif}`/`style={ddsMono}` addition, or the new `import { ddsSerif, ddsMono } from "@/lib/utils/fonts";` line in `FileConflictDialog.tsx`. No prop, state, handler, or JSX-branch change anywhere.

- [ ] **Step 9: Typecheck**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 10: Commit**

```bash
git add src/App.tsx src/components/shared/FileConflictDialog.tsx
git commit -m "feat(design): restyle FileConflictDialog e gli ultimi frammenti legacy della shell App.tsx"
```

---

### Task 2: Remove now-unreferenced legacy CSS from index.html

**Files:**
- Modify: `index.html`

**Interfaces:** N/A — this task only removes dead CSS, it does not touch any `<body>` structure, `<script>` tags, or the `<head>`'s font/meta tags.

This task is executed directly by the controller (not dispatched to a subagent) because it requires holistic cross-referencing of the entire `src/` tree against the entire legacy `<style>` block in `index.html` — there is no fixed target file to transcribe, and pre-computing the exact final `index.html` content in this plan document would mean doing the actual audit work here instead of during execution, with no way to verify it against the post-Task-1 repository state at plan-writing time.

- [ ] **Step 1: Confirm Task 1 landed**

Run: `git log --oneline -3` and confirm the Task 1 commit is present.

- [ ] **Step 2: Repo-wide grep for every remaining legacy reference**

Run, from the repo root:
```bash
grep -rn 'didi-' src/ | grep -v '\.test\.' 
grep -rn 'var(--' src/
```
Every hit is either (a) a comment mentioning a `didi-*` name for documentation purposes only (not a live `className`), or (b) a genuine live reference. Classify each hit.

- [ ] **Step 3: Cross-reference index.html's `<style>` block**

For every CSS selector and `@keyframes` block in `index.html`'s `<style>` block that targets a `.didi-*` class name, check whether that exact class name appears as a genuine live `className`/`class` reference anywhere in the Step 2 results. If it does not, the rule is dead — mark it for deletion. If it does, leave it untouched.

For every `:root` custom property (`--text`, `--text-2`, `--text-3`, `--accent`, `--accent-bg`, `--accent-border`, `--accent-shadow`, `--surface`, `--surface-2`, `--border`, `--border-s`, `--ok`, `--ok-bg`, `--warn`, `--warn-bg`, `--err`, `--err-bg`, `--sb-bg`, `--sb-text`, `--sb-border`, `--r-*`, `--sh-*`, `--tf`, `--tb`, `--font`, and any others present), check whether it is still referenced by any surviving `.didi-*` rule (kept per the check above) or by any remaining `var(--name)` usage found in Step 2. If a custom property has zero remaining consumers after the dead-rule deletions, it is also dead — mark it for deletion.

Do NOT delete: the `@import`/font `<link>` tags, `html, body, #root` base sizing rules, `.markdown-body` rules (still consumed by `ReactMarkdown` output in `ChatPhase.tsx` and `AdminConversations.tsx` — confirm this with `grep -rn "markdown-body" src/` before assuming otherwise), any `data-role`/`data-dark` attribute-selector rules if `App.tsx` or any component still sets those attributes on `<body>` (confirm with `grep -rn "data-role\|data-dark" src/`), and anything else not proven dead by the above process.

- [ ] **Step 4: Delete the confirmed-dead rules**

Remove each confirmed-dead CSS rule (and confirmed-dead `:root` custom property) from `index.html`'s `<style>` block. Leave everything else — including formatting/comments around surviving rules — untouched.

- [ ] **Step 5: Verify the build**

Run: `npm run build`
Expected: no errors (a missing CSS variable would not fail the build, since CSS custom properties fail silently — this is why Steps 2-3's grep audit, not the build, is the actual safety check).

- [ ] **Step 6: Commit**

```bash
git add index.html
git commit -m "chore: rimuovi il CSS legacy .didi-* ormai non referenziato"
```

---

### Task 3: Final verification and dev-server smoke test

**Files:** none modified — verification only.

- [ ] **Step 1: Full build**

Run: `npm run build`
Expected: build completes with no errors.

- [ ] **Step 2: Repo-wide final grep**

Run: `grep -rln 'didi-\|var(--' src/`
Expected: no output (zero files contain any remaining `.didi-*` class reference or `var(--...)` usage) — this is the proof that Task 2's deletions were safe and complete.

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 4: Dev server smoke test**

Run: `curl -s -o /dev/null -w "%{http_code}" http://localhost:3000` (start the dev server first with `npm run dev` if not already running, in the background)
Expected: `200`.

No commit for this task (verification only).
