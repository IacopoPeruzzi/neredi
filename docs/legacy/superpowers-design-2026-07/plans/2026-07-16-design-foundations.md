# Design System Foundations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the new design system's color tokens and fonts (from `/Users/claudia/Downloads/didi new design`) into the real app (`didi-lovable-1`) as additive, opt-in infrastructure — zero visual change to any existing screen — so the next phases (Login, Shell, Dashboard, ...) can build on it.

**Architecture:** Scope every new CSS custom property under a `.dds` class instead of bare `:root`, because several token names (`--border`, `--accent`) already exist in the app's legacy CSS variable system (`index.html`) with different values. Scoping under `.dds` means the new tokens only resolve inside elements that opt in (future migrated screens), while everything else keeps inheriting the legacy `:root` values untouched. Map those tokens into Tailwind v4 utilities via `@theme inline` (same mechanism the prototype itself uses), so migrated screens can use `bg-primary`, `text-foreground`, `border-border`, etc. Add the three new fonts (Fraunces, DM Sans, DM Mono) additively via a second Google Fonts `<link>`, without touching the existing default font — so no existing text re-renders in a different typeface yet.

**Tech Stack:** Vite 6, Tailwind CSS v4 (`@tailwindcss/vite`), React 19, TypeScript.

## Global Constraints

- Zero visual regression: after this phase, every existing screen must render pixel-identical to before (this is a pure infrastructure phase — no screen's JSX changes).
- New tokens are additive only: never remove, rename, or overwrite an existing CSS custom property in `index.html`'s `:root` block.
- Do **not** remap Tailwind's built-in `--radius-sm/md/lg/xl` theme keys — `rounded-lg` and `rounded-xl` are already used by unmigrated components (`src/components/admin/AdminPage.tsx`, `src/components/admin/AdminConversations.tsx`, `src/components/documents/PdfPreview.tsx`, `src/components/documents/DocumentValidation.tsx`); redefining those keys would change their rendered radius globally. Keep `--radius` as a plain scoped variable for later arbitrary-value use (`rounded-[var(--radius)]`) instead.
- Dark mode is out of scope (per design spec) — do not port the prototype's `.dark` block.
- No new npm dependencies in this phase — no radix-ui packages, no `class-variance-authority`. Those get added in whichever later phase first needs a shadcn/ui primitive.

---

### Task 1: Add scoped design tokens to `src/styles.css`

**Files:**
- Modify: `src/styles.css` (currently 1 line: `@import "tailwindcss";`)

**Interfaces:**
- Produces: a `.dds` CSS class that, when applied to an element, makes these CSS custom properties resolve for it and its descendants: `--background`, `--foreground`, `--card`, `--card-foreground`, `--popover`, `--popover-foreground`, `--primary`, `--primary-foreground`, `--secondary`, `--secondary-foreground`, `--muted`, `--muted-foreground`, `--accent`, `--accent-foreground`, `--destructive`, `--destructive-foreground`, `--border`, `--input`, `--input-background`, `--switch-background`, `--ring`, `--chart-1`..`--chart-5`, `--radius`, `--sidebar`, `--sidebar-foreground`, `--sidebar-primary`, `--sidebar-primary-foreground`, `--sidebar-accent`, `--sidebar-accent-foreground`, `--sidebar-border`, `--sidebar-ring`.
- Produces: Tailwind utility classes usable anywhere in JSX (but only render correctly inside a `.dds`-scoped subtree): `bg-background`, `text-foreground`, `bg-card`, `text-card-foreground`, `bg-popover`, `text-popover-foreground`, `bg-primary`, `text-primary-foreground`, `bg-secondary`, `text-secondary-foreground`, `bg-muted`, `text-muted-foreground`, `bg-accent`, `text-accent-foreground`, `bg-destructive`, `text-destructive-foreground`, `border-border`, `bg-input`, `ring-ring`, `bg-sidebar`, `text-sidebar-foreground`, `bg-sidebar-primary`, `text-sidebar-primary-foreground`, `bg-sidebar-accent`, `text-sidebar-accent-foreground`, `border-sidebar-border`, `ring-sidebar-ring`.
- Consumed by: every later migration phase (Login, Shell, Dashboard, ...), which will add `className="dds"` to the root container of the screen being migrated.

- [ ] **Step 1: Replace the contents of `src/styles.css`**

```css
@import "tailwindcss";

/* ── New design system tokens (scoped) ──────────────────────────────
   Additive and scoped under .dds so it coexists with the legacy CSS
   variables in index.html (which also define --border and --accent,
   with different values) without colliding. Apply the `dds` class to
   the root of any screen migrated to the new visual design; unmigrated
   screens never carry this class, so they keep resolving the legacy
   :root variables untouched. Once every screen is migrated, a cleanup
   task can promote these variables to bare :root and delete the legacy
   set in index.html. */
.dds {
  --background: #F7F5F0;
  --foreground: #1C1A16;
  --card: #FFFFFF;
  --card-foreground: #1C1A16;
  --popover: #FFFFFF;
  --popover-foreground: #1C1A16;
  --primary: #2D6A4F;
  --primary-foreground: #FFFFFF;
  --secondary: #EEEAE3;
  --secondary-foreground: #1C1A16;
  --muted: #EEEAE3;
  --muted-foreground: #8A8478;
  --accent: #E8F2EC;
  --accent-foreground: #1B4332;
  --destructive: #C0392B;
  --destructive-foreground: #FFFFFF;
  --border: rgba(28, 26, 22, 0.08);
  --input: transparent;
  --input-background: #EEEAE3;
  --switch-background: #C8C3B8;
  --ring: #2D6A4F;
  --chart-1: #2D6A4F;
  --chart-2: #52B788;
  --chart-3: #F59E0B;
  --chart-4: #74C69D;
  --chart-5: #EF4444;
  /* Not fed into Tailwind's --radius-* theme keys — see Global Constraints.
     Available for arbitrary-value classes, e.g. rounded-[var(--radius)]. */
  --radius: 0.75rem;
  --sidebar: #F0EDE6;
  --sidebar-foreground: #1C1A16;
  --sidebar-primary: #2D6A4F;
  --sidebar-primary-foreground: #FFFFFF;
  --sidebar-accent: #E8E4DC;
  --sidebar-accent-foreground: #1C1A16;
  --sidebar-border: rgba(28, 26, 22, 0.07);
  --sidebar-ring: #2D6A4F;
}

@theme inline {
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-card: var(--card);
  --color-card-foreground: var(--card-foreground);
  --color-popover: var(--popover);
  --color-popover-foreground: var(--popover-foreground);
  --color-primary: var(--primary);
  --color-primary-foreground: var(--primary-foreground);
  --color-secondary: var(--secondary);
  --color-secondary-foreground: var(--secondary-foreground);
  --color-muted: var(--muted);
  --color-muted-foreground: var(--muted-foreground);
  --color-accent: var(--accent);
  --color-accent-foreground: var(--accent-foreground);
  --color-destructive: var(--destructive);
  --color-destructive-foreground: var(--destructive-foreground);
  --color-border: var(--border);
  --color-input: var(--input);
  --color-input-background: var(--input-background);
  --color-switch-background: var(--switch-background);
  --color-ring: var(--ring);
  --color-chart-1: var(--chart-1);
  --color-chart-2: var(--chart-2);
  --color-chart-3: var(--chart-3);
  --color-chart-4: var(--chart-4);
  --color-chart-5: var(--chart-5);
  --color-sidebar: var(--sidebar);
  --color-sidebar-foreground: var(--sidebar-foreground);
  --color-sidebar-primary: var(--sidebar-primary);
  --color-sidebar-primary-foreground: var(--sidebar-primary-foreground);
  --color-sidebar-accent: var(--sidebar-accent);
  --color-sidebar-accent-foreground: var(--sidebar-accent-foreground);
  --color-sidebar-border: var(--sidebar-border);
  --color-sidebar-ring: var(--sidebar-ring);
}
```

- [ ] **Step 2: Verify the CSS is picked up without build errors**

Run: `npm run build`
Expected: build completes successfully (exit code 0), no Tailwind/PostCSS errors mentioning `styles.css`.

- [ ] **Step 3: Verify zero visual regression on the running app**

Run: `npm run dev`, open `http://localhost:3000` in a browser.
Expected: the login screen (and, after logging in, the dashboard/sidebar) look pixel-identical to how they looked before this change — same fonts, same blue accent color, same borders. This is expected because no JSX yet references `.dds` or any of the new utility classes.

- [ ] **Step 4: Commit**

```bash
git add src/styles.css
git commit -m "$(cat <<'EOF'
feat(design): add scoped design system tokens

Adds the new design system's color tokens (from didi new design
prototype) under a .dds class, mapped to Tailwind utilities via
@theme inline. Scoped rather than bare :root because --border and
--accent already exist with different values in the legacy CSS
system, so unmigrated screens are unaffected until they opt in.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: Add new fonts and typography helpers

**Files:**
- Modify: `index.html:9` (insert a new `<link>` line after the existing Google Fonts link)
- Create: `src/lib/utils/fonts.ts`

**Interfaces:**
- Produces: `ddsSerif`, `ddsSans`, `ddsMono` — each a `{ fontFamily: string }` object usable as a React inline `style` prop, exported from `src/lib/utils/fonts.ts`.
- Consumed by: later migration phases (Login, Shell, Dashboard, ...) on headings (`ddsSerif`), body text (`ddsSans`), and numeric/code values (`ddsMono`).

- [ ] **Step 1: Add the new Google Fonts link to `index.html`**

Current `index.html:7-9`:

```html
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="">
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@300..800&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
```

Replace with (adds one new `<link>`, keeps the existing one untouched so the default body font stays Plus Jakarta Sans):

```html
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="">
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@300..800&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,400;0,9..144,500;0,9..144,600;1,9..144,300;1,9..144,400&family=DM+Sans:ital,wght@0,400;0,500;0,600;1,400&family=DM+Mono:wght@400;500&display=swap" rel="stylesheet">
```

- [ ] **Step 2: Create `src/lib/utils/fonts.ts`**

```ts
// Typography helpers for the new design system (see .dds in styles.css).
// Apply as an inline `style` prop: <h1 style={ddsSerif}>...</h1>

export const ddsSerif = { fontFamily: "'Fraunces', serif" } as const;
export const ddsSans = { fontFamily: "'DM Sans', sans-serif" } as const;
export const ddsMono = { fontFamily: "'DM Mono', monospace" } as const;
```

- [ ] **Step 3: Verify typecheck passes**

Run: `npm run lint`
Expected: exits with code 0, no TypeScript errors.

- [ ] **Step 4: Verify fonts load without changing existing appearance**

Run: `npm run dev`, open `http://localhost:3000`, open browser devtools → Network tab, filter by "fonts.googleapis" or "fonts.gstatic".
Expected: requests for Fraunces, DM Sans, and DM Mono succeed (status 200), but the rendered page text still visibly uses Plus Jakarta Sans everywhere (no component imports `ddsSerif`/`ddsSans`/`ddsMono` yet).

- [ ] **Step 5: Commit**

```bash
git add index.html src/lib/utils/fonts.ts
git commit -m "$(cat <<'EOF'
feat(design): load new design system fonts

Adds Fraunces, DM Sans, and DM Mono via Google Fonts, additively
alongside the existing Plus Jakarta Sans / JetBrains Mono link, plus
ddsSerif/ddsSans/ddsMono style helpers for later migration phases.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: End-to-end verification of the foundations phase

**Files:** none (verification only)

- [ ] **Step 1: Full production build**

Run: `npm run build`
Expected: exit code 0, `dist/` produced, no errors or warnings mentioning `styles.css`, `.dds`, or the new font link.

- [ ] **Step 2: Typecheck**

Run: `npm run lint`
Expected: exit code 0.

- [ ] **Step 3: Manual visual walkthrough — confirm zero regression**

Run: `npm run dev`, open `http://localhost:3000`. Walk through, in order: login screen → dashboard (patients list) → open a patient's documents (upload screen) → open a patient's chat → admin page → settings modal → wiki/library modal → knowledge graph modal.

Expected: every screen looks exactly as it did before this plan — same colors (blue accent, not green), same fonts (Plus Jakarta Sans, not Fraunces/DM Sans), same border radii. This confirms the new tokens and fonts are fully inert until a future phase opts a screen into `.dds`.

- [ ] **Step 4: Mark phase complete**

No commit needed (verification-only task). Foundations are ready for Task list of the next plan: Login screen migration.
