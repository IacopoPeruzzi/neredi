# Login Screen Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restyle the login/register/password-recovery screen (`AuthGate`, currently inline in `src/App.tsx`) to the new design system established in the Foundations phase (`.dds` scope, new color tokens, Fraunces/DM Sans fonts), with zero change to behavior, state, handlers, or copy — visual restyle only.

**Architecture:** Two-step migration: first extract `AuthGate` (and its private `GoogleLogo` helper) verbatim into its own file, `src/components/auth/AuthGate.tsx`, matching the codebase's existing pattern of one file per screen-level component (`src/components/documents/DocumentValidation.tsx`, `src/components/admin/AdminPage.tsx`, etc.) — this keeps `src/App.tsx` from growing further as each phase touches it, and gives the restyle its own small, easy-to-review diff. Second, restyle that now-isolated file to the new design system in one cohesive pass — cohesive because `AuthGate` has four visual states (login tab, register tab, post-login role selection, password recovery) that must look consistent with each other, so partially restyling would leave a visibly inconsistent screen worse than not touching it at all.

**Tech Stack:** React 19, TypeScript, Tailwind CSS v4, lucide-react icons.

## Global Constraints

- Zero behavior change: every handler, state variable, and prop passed to/from `useAuth`/`useUI` stays exactly as it is today. This task changes JSX structure and `className`/`style` only.
- Zero copy change: every user-facing string (labels, placeholders, button text, error/help text) stays byte-for-byte identical. Do not port the Figma prototype's placeholder marketing copy or invented institutional branding (e.g. "Università di Siena", "UniSi", badges like "RLS attivo"/"GDPR compliant") — none of that text exists in the real app today, and inventing it would misrepresent the product. Reuse only the real app's existing copy ("DiDi Cloud", "Diagnostic Dialogue — Clinical Reasoning Partner", and so on).
- The restyled screen's root element must carry the `dds` class (from `src/styles.css`, Foundations phase) so the new color tokens and Tailwind utilities (`bg-primary`, `text-foreground`, `border-border`, etc.) resolve correctly. See `docs/superpowers/specs/2026-07-16-new-design-system-migration-design.md` for the full token reference.
- Use `ddsSerif` from `src/lib/utils/fonts.ts` (Foundations phase) for headings; body text uses the Tailwind default (no explicit font-family override needed once `.dds` inherits — see Task 2 Step 1 for the one exception).
- No new npm dependencies.
- `GoogleLogo`'s SVG (the official multicolor Google "G" logomark) must not be restyled or recolored — Google's brand guidelines require it rendered as-is. Only its containing button may be restyled.

---

### Task 1: Extract `AuthGate` into its own file

**Files:**
- Create: `src/components/auth/AuthGate.tsx`
- Modify: `src/App.tsx:74` (add import), `src/App.tsx:1137-1516` (delete — see Step 2)

**Interfaces:**
- Produces: `export function AuthGate({ auth, ui }: { auth: ReturnType<typeof useAuth>; ui: ReturnType<typeof useUI> })` — a named export, same signature as the current inline function, from `src/components/auth/AuthGate.tsx`.
- Consumed by: `src/App.tsx:843`, which already calls `<AuthGate auth={auth} ui={ui} />` and needs only an added import, no call-site change.

- [ ] **Step 1: Create `src/components/auth/AuthGate.tsx`**

This is a byte-for-byte move of the current `GoogleLogo` and `AuthGate` functions (currently `src/App.tsx:1138-1516`), unchanged except for: added imports, `export` added to the `AuthGate` declaration, and the theming note comment relocated to the top as file-level context.

```tsx
// Login / registrazione / recupero password.
//
// Nota: data-role e data-dark vengono applicati a <body> da useUI
// (single source of truth) — questo componente non li imposta.

import { useState } from "react";
import { LogIn, UserPlus, AlertCircle, Eye, EyeOff, Loader2, Bell, Save, Brain } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { useAuth, INVITE_CODE } from "@/hooks/useAuth";
import { useUI } from "@/hooks/useUI";

// Logo Google "G" multicolore ufficiale (SVG inline, nessuna dipendenza esterna)
function GoogleLogo() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 18 18"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <path fill="#4285F4" d="M17.64 9.205c0-.639-.057-1.253-.164-1.841H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.715v2.258h2.908c1.702-1.567 2.684-3.874 2.684-6.613Z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.583-5.036-3.71H.957v2.332A8.997 8.997 0 0 0 9 18Z" />
      <path fill="#FBBC05" d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332Z" />
      <path fill="#EA4335" d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58Z" />
    </svg>
  );
}

export function AuthGate({ auth, ui }: { auth: ReturnType<typeof useAuth>; ui: ReturnType<typeof useUI> }) {
  // Form email/password in "Registrati": collassato di default, Google è la
  // prima opzione. Si resetta al cambio tab per evitare stati residui confusi.
  const [showEmailPasswordForm, setShowEmailPasswordForm] = useState(false);

  return (
    <div className="didi-auth-bg">
      <div className="didi-auth-card didi-fade-in">
        <div className="didi-auth-hd">
          <div className="flex justify-center mb-4">
            <div className="w-14 h-14 rounded-2xl flex items-center justify-center" style={{ background: "var(--accent)", color: "#fff" }}>
              <Brain className="w-7 h-7" />
            </div>
          </div>
          <h1 className="text-xl font-extrabold tracking-tight" style={{ color: "var(--text)" }}>
            DiDi <span style={{ color: "var(--accent)" }}>Cloud</span>
          </h1>
          <p className="text-sm mt-1" style={{ color: "var(--text-2)" }}>
            Diagnostic Dialogue — Clinical Reasoning Partner
          </p>
        </div>

        {!auth.showRoleSelectionModal ? (
          <div className="didi-auth-bd">
            {/* Tabs login / register */}
            <div className="didi-role-tog" role="tablist">
              <button
                type="button"
                onClick={() => {
                  auth.setAuthMode("login");
                  setShowEmailPasswordForm(false);
                }}
                className={cn("didi-role-btn", auth.authMode === "login" && "active")}
                style={{ flex: 1, justifyContent: "center" }}
              >
                <LogIn className="w-4 h-4" /> Accedi
              </button>
              <button
                type="button"
                onClick={() => {
                  auth.setAuthMode("register");
                  setShowEmailPasswordForm(false);
                }}
                className={cn("didi-role-btn", auth.authMode === "register" && "active")}
                style={{ flex: 1, justifyContent: "center" }}
              >
                <UserPlus className="w-4 h-4" /> Registrati
              </button>
            </div>

            {auth.authError && (
              <div className="didi-toast didi-toast-err">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{auth.authError}</span>
              </div>
            )}

            {/* Google come prima opzione, in cima sia in Accedi che in Registrati */}
            <button
              type="button"
              disabled={auth.authLoading}
              className="didi-btn didi-btn-google didi-btn-lg"
              style={{ width: "100%" }}
              onClick={() => {
                // In registrazione il codice invito resta la porta d'ingresso:
                // vale anche per Google, non solo per email/password.
                if (auth.authMode === "register" && auth.authInviteCode !== INVITE_CODE) {
                  auth.setAuthError("Codice invito non valido.");
                  return;
                }
                auth.signInWithGoogle(auth.authInviteCode || undefined);
              }}
              title="Login o registrazione rapida tramite Google"
              aria-label="Continua con Google"
            >
              <GoogleLogo />
              Continua con Google
            </button>

            {auth.authMode === "login" ? (
              <>
                <div className="didi-auth-divider" aria-hidden="true">
                  <span>oppure</span>
                </div>

                <div>
                  <label className="didi-lbl">Email</label>
                  <input
                    type="email"
                    className="didi-inp"
                    placeholder="tu@example.com"
                    value={auth.authEmail}
                    onChange={(e) => auth.setAuthEmail(e.target.value)}
                  />
                </div>

                {!auth.showRecoveryPassword && (
                  <div>
                    <label className="didi-lbl">Password</label>
                    <div className="relative">
                      <input
                        type={auth.showPassword ? "text" : "password"}
                        className="didi-inp pr-10"
                        placeholder="••••••••"
                        value={auth.authPassword}
                        onChange={(e) => auth.setAuthPassword(e.target.value)}
                      />
                      <button
                        type="button"
                        onClick={() => auth.setShowPassword(!auth.showPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2"
                        style={{ color: "var(--text-3)" }}
                      >
                        {auth.showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  disabled={auth.authLoading}
                  className="didi-btn didi-btn-pri didi-btn-lg"
                  style={{ width: "100%" }}
                  onClick={() => auth.login(auth.authEmail, auth.authPassword)}
                >
                  {auth.authLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogIn className="w-4 h-4" />}
                  Accedi
                </button>

                <button
                  type="button"
                  onClick={() => auth.setShowRecoveryPassword(true)}
                  className="text-sm self-center mt-1"
                  style={{ color: "var(--text-2)" }}
                >
                  Password dimenticata?
                </button>
              </>
            ) : (
              <>
                <div>
                  <label className="didi-lbl">Ruolo</label>
                  <div className="didi-role-tog">
                    <button
                      type="button"
                      onClick={() => auth.setSelectedRoleOption("medico")}
                      className={cn("didi-role-btn flex-1 justify-center", auth.selectedRoleOption === "medico" && "active")}
                    >
                      🩺 Medico
                    </button>
                    <button
                      type="button"
                      onClick={() => auth.setSelectedRoleOption("avvocato")}
                      className={cn("didi-role-btn flex-1 justify-center", auth.selectedRoleOption === "avvocato" && "active")}
                    >
                      ⚖️ Avvocato
                    </button>
                  </div>
                </div>

                <div>
                  <label className="didi-lbl">Codice invito</label>
                  <input
                    type="text"
                    className="didi-inp"
                    placeholder="Codice di registrazione"
                    value={auth.authInviteCode}
                    onChange={(e) => auth.setAuthInviteCode(e.target.value)}
                  />
                </div>

                <div className="didi-auth-divider" aria-hidden="true">
                  <span>oppure</span>
                </div>

                {!showEmailPasswordForm ? (
                  <button
                    type="button"
                    className="didi-btn didi-btn-out didi-btn-lg"
                    style={{ width: "100%" }}
                    onClick={() => setShowEmailPasswordForm(true)}
                  >
                    Registrati con mail e password
                  </button>
                ) : (
                  <>
                    <div>
                      <label className="didi-lbl">Nome completo</label>
                      <input
                        type="text"
                        className="didi-inp"
                        placeholder="Mario Rossi"
                        value={auth.authName}
                        onChange={(e) => auth.setAuthName(e.target.value)}
                      />
                    </div>

                    <div>
                      <label className="didi-lbl">Email</label>
                      <input
                        type="email"
                        className="didi-inp"
                        placeholder="tu@example.com"
                        value={auth.authEmail}
                        onChange={(e) => auth.setAuthEmail(e.target.value)}
                      />
                    </div>

                    <div>
                      <label className="didi-lbl">Password</label>
                      <div className="relative">
                        <input
                          type={auth.showPassword ? "text" : "password"}
                          className="didi-inp pr-10"
                          placeholder="••••••••"
                          value={auth.authPassword}
                          onChange={(e) => auth.setAuthPassword(e.target.value)}
                        />
                        <button
                          type="button"
                          onClick={() => auth.setShowPassword(!auth.showPassword)}
                          className="absolute right-3 top-1/2 -translate-y-1/2"
                          style={{ color: "var(--text-3)" }}
                        >
                          {auth.showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={auth.authLoading}
                      className="didi-btn didi-btn-pri didi-btn-lg"
                      style={{ width: "100%" }}
                      onClick={() =>
                        auth.register(
                          auth.authEmail,
                          auth.authPassword,
                          auth.authName,
                          auth.selectedRoleOption || "medico",
                          auth.authInviteCode,
                        )
                      }
                    >
                      {auth.authLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
                      Registrati
                    </button>
                  </>
                )}
              </>
            )}

            <p
              className="text-xs text-center leading-relaxed"
              style={{ color: "var(--text-3)" }}
            >
              L'account viene creato automaticamente al primo accesso.<br />
              Potrai scegliere il tuo ruolo (medico/avvocato) nelle impostazioni.
            </p>
          </div>
        ) : (
          /* Role Selection post-login */
          <div className="didi-auth-bd">
            <h2 className="text-xl font-bold text-center" style={{ color: "var(--text)" }}>
              Scegli il tuo ruolo
            </h2>
            <p className="text-sm text-center" style={{ color: "var(--text-2)" }}>
              Medico: ragionamento clinico e diagnostico<br />
              Avvocato: analisi medico-legale e responsabilità professionale
            </p>

            <div className="didi-role-tog mt-2">
              <button
                type="button"
                onClick={() => {
                  auth.setSelectedRoleOption("medico");
                  auth.setUserRole("medico");
                  ui.setThemeRole("medico");
                  auth.setShowRoleSelectionModal(false);
                }}
                className={cn("didi-role-btn flex-1 justify-center", auth.selectedRoleOption === "medico" && "active")}
                style={{ padding: "11px 18px", fontSize: 14 }}
              >
                🩺 Medico
              </button>
              <button
                type="button"
                onClick={() => {
                  auth.setSelectedRoleOption("avvocato");
                  auth.setUserRole("avvocato");
                  ui.setThemeRole("avvocato");
                  auth.setShowRoleSelectionModal(false);
                }}
                className={cn("didi-role-btn flex-1 justify-center", auth.selectedRoleOption === "avvocato" && "active")}
                style={{ padding: "11px 18px", fontSize: 14 }}
              >
                ⚖️ Avvocato
              </button>
            </div>
          </div>
        )}

        {/* Password Recovery */}
        {auth.showRecoveryPassword && auth.authMode === "login" && (
          <div className="didi-auth-bd" style={{ borderTop: "1.5px solid var(--border)" }}>
            <div className="flex items-center gap-2" style={{ color: "var(--accent)" }}>
              <Bell className="w-5 h-5" />
              <h3 className="font-bold text-lg" style={{ color: "var(--text)" }}>Recupera password</h3>
            </div>
            {auth.recoveryStep === "email" && (
              <>
                <input
                  type="email"
                  className="didi-inp"
                  placeholder="La tua email"
                  value={auth.recoveryEmail}
                  onChange={(e) => auth.setRecoveryEmail(e.target.value)}
                />
                <button
                  type="button"
                  className="didi-btn didi-btn-pri didi-btn-lg"
                  style={{ width: "100%" }}
                  onClick={async () => {
                    try {
                      await auth.sendPasswordReset(auth.recoveryEmail);
                      ui.addToast("Email di recupero inviata. Controlla la tua casella.", "success");
                      auth.setShowRecoveryPassword(false);
                      auth.setAuthMode("login");
                    } catch {
                      ui.addToast("Errore nell'invio dell'email di recupero.", "error");
                    }
                  }}
                >
                  <Save className="w-4 h-4" /> Invia link di recupero
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                auth.setShowRecoveryPassword(false);
                auth.setRecoveryStep("email");
              }}
              className="text-sm self-center"
              style={{ color: "var(--text-2)" }}
            >
              Torna al login
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
```

Note: this step-1 code block still references the legacy `didi-*` classes and `var(--text)`/`var(--accent)` etc. — that's intentional, this task is a **pure move**, not a restyle. The restyle happens in Task 2.

- [ ] **Step 2: Remove the moved code from `src/App.tsx`**

Delete lines 1137 through 1516 of `src/App.tsx` inclusive — this is the exact byte range of the `GoogleLogo` function, the `AuthGate` function, and their surrounding comment separators, all of which moved to Step 1 verbatim. The range starts right after the closing `}` of `initialsOf` (keep `initialsOf` — it's used elsewhere: `Sidebar`, `PatientsHome`, `PatientInfoModal`) and ends right before the `Sidebar` section header comment (keep that header).

After deletion, `src/App.tsx` at that point must read exactly:

```tsx
function initialsOf(name: string | undefined): string {
  if (!name) return "??";
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase()).join("") || "??";
}

// ============================================================================
// Sidebar (sinistra) — pazienti e footer items
// ============================================================================

function Sidebar({
```

- [ ] **Step 3: Add the import in `src/App.tsx`**

Current `src/App.tsx:74`:

```tsx
import { DocumentValidation } from "@/components/documents/DocumentValidation";
```

Replace with (adds one line directly after):

```tsx
import { DocumentValidation } from "@/components/documents/DocumentValidation";
import { AuthGate } from "@/components/auth/AuthGate";
```

- [ ] **Step 4: Verify the icon import list in `src/App.tsx` still has no unused entries**

`AuthGate` used several icons from the shared `lucide-react` import block at `src/App.tsx:13-55` (`LogIn`, `UserPlus`, `Eye`, `EyeOff`, `AlertCircle`, `Loader2`, `Bell`, `Save`, `Brain`). Check whether any of them are now unused elsewhere in `src/App.tsx` after the move — search each name:

Run: `grep -n "LogIn\|UserPlus\b" src/App.tsx` (repeat for `AlertCircle`, `Loader2`, `Bell`, `Save`, `Brain` — `Eye`/`EyeOff` are common substrings, search `<Eye \|<EyeOff `). For any icon whose only remaining match in the file is its own `import` line, remove it from the `src/App.tsx:13-55` import block (TypeScript's `tsc --noEmit` does not error on unused imports by default in this project — check `tsconfig.json` for `noUnusedLocals`; if it is not set, leaving an unused import doesn't fail the build, but remove it anyway for cleanliness since you're already touching this import block).

- [ ] **Step 5: Verify typecheck and build**

Run: `npm run lint`
Expected: exit code 0, no errors (no "cannot find name" for the icons/helpers that moved, no unused-import errors if `noUnusedLocals` is set).

Run: `npm run build`
Expected: exit code 0.

- [ ] **Step 6: Verify zero behavior/visual change**

Run: `npm run dev`, open the app in a browser. Confirm:
- The login screen renders identically to before this task (same card layout, same blue accent, same Plus Jakarta Sans font) — this task is a pure code move, the JSX and classNames are untouched.
- Tab between "Accedi" and "Registrati" — both render correctly.
- Toggle password visibility (eye icon) — works.
- Click "Password dimenticata?" — recovery panel appears.

- [ ] **Step 7: Commit**

```bash
git add src/components/auth/AuthGate.tsx src/App.tsx
git commit -m "$(cat <<'EOF'
refactor(auth): extract AuthGate into its own file

Pure move, no behavior or visual change — src/App.tsx was growing
with every screen it contains; AuthGate now follows the same
one-file-per-screen pattern as DocumentValidation, AdminPage, etc.,
making the upcoming visual restyle (next task) a small, isolated diff.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: Restyle `AuthGate` to the new design system

**Files:**
- Modify: `src/components/auth/AuthGate.tsx` (full rewrite of the `AuthGate` function body — the `GoogleLogo` function's SVG content stays untouched per the Global Constraints, only its wrapping button's classes change)

**Interfaces:**
- Produces: same `export function AuthGate({ auth, ui })` signature, same rendered DOM semantics (a login form), no new props.
- Consumes: `.dds` class and CSS custom properties from `src/styles.css` (Foundations phase); `ddsSerif` from `src/lib/utils/fonts.ts` (Foundations phase).

- [ ] **Step 1: Replace the imports at the top of `src/components/auth/AuthGate.tsx`**

Current (from Task 1):

```tsx
import { useState } from "react";
import { LogIn, UserPlus, AlertCircle, Eye, EyeOff, Loader2, Bell, Save, Brain } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { useAuth, INVITE_CODE } from "@/hooks/useAuth";
import { useUI } from "@/hooks/useUI";
```

Replace with (adds `ddsSerif`):

```tsx
import { useState } from "react";
import { LogIn, UserPlus, AlertCircle, Eye, EyeOff, Loader2, Bell, Save, Brain } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { useAuth, INVITE_CODE } from "@/hooks/useAuth";
import { useUI } from "@/hooks/useUI";
import { ddsSerif } from "@/lib/utils/fonts";
```

- [ ] **Step 2: Replace the `AuthGate` function body**

Replace the entire `export function AuthGate(...) { ... }` block (everything from `export function AuthGate` to its closing `}`) with:

```tsx
export function AuthGate({ auth, ui }: { auth: ReturnType<typeof useAuth>; ui: ReturnType<typeof useUI> }) {
  // Form email/password in "Registrati": collassato di default, Google è la
  // prima opzione. Si resetta al cambio tab per evitare stati residui confusi.
  const [showEmailPasswordForm, setShowEmailPasswordForm] = useState(false);

  const tabButtonClass = (active: boolean) =>
    cn(
      "flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-[13px] font-medium transition-all",
      active ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
    );

  const roleButtonClass = (active: boolean) =>
    cn(
      "flex-1 flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg text-[13px] font-medium transition-all",
      active ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
    );

  const inputClass = "w-full px-4 py-3 bg-card border border-border rounded-xl text-[14px] text-foreground placeholder:text-muted-foreground/50 focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary/40 transition-all shadow-sm";

  return (
    <div className="dds min-h-screen flex bg-background">
      {/* Left branding panel — decorative only, real copy, hidden below lg */}
      <div className="hidden lg:flex w-[42%] flex-col justify-center px-14 py-12 bg-foreground relative overflow-hidden">
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute top-0 right-0 w-[420px] h-[420px] rounded-full bg-white/[0.03] translate-x-1/3 -translate-y-1/3" />
          <div className="absolute bottom-0 left-0 w-80 h-80 rounded-full bg-white/[0.03] -translate-x-1/3 translate-y-1/3" />
        </div>
        <div className="relative">
          <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center mb-10">
            <Brain className="w-5 h-5 text-white" />
          </div>
          <h1 className="text-white text-[2.75rem] font-semibold leading-[1.1] mb-4" style={ddsSerif}>
            DiDi <em className="font-normal text-white/60">Cloud</em>
          </h1>
          <p className="text-white/50 text-[15px] leading-relaxed max-w-[300px]">
            Diagnostic Dialogue — Clinical Reasoning Partner
          </p>
        </div>
      </div>

      {/* Right panel — interactive content */}
      <div className="flex-1 flex items-center justify-center px-6 py-10 overflow-y-auto">
        <div className="w-full max-w-[380px]">
          <div className="mb-8 text-center lg:hidden">
            <div className="w-12 h-12 rounded-xl bg-accent flex items-center justify-center mx-auto mb-3">
              <Brain className="w-6 h-6 text-primary" />
            </div>
            <h1 className="text-[20px] font-semibold text-foreground" style={ddsSerif}>
              DiDi Cloud
            </h1>
            <p className="text-[13px] text-muted-foreground mt-1">Diagnostic Dialogue — Clinical Reasoning Partner</p>
          </div>

          {!auth.showRoleSelectionModal ? (
            <div className="space-y-5">
              {/* Tabs login / register */}
              <div className="flex items-center gap-1 bg-secondary rounded-xl p-1" role="tablist">
                <button
                  type="button"
                  onClick={() => {
                    auth.setAuthMode("login");
                    setShowEmailPasswordForm(false);
                  }}
                  className={tabButtonClass(auth.authMode === "login")}
                >
                  <LogIn className="w-3.5 h-3.5" /> Accedi
                </button>
                <button
                  type="button"
                  onClick={() => {
                    auth.setAuthMode("register");
                    setShowEmailPasswordForm(false);
                  }}
                  className={tabButtonClass(auth.authMode === "register")}
                >
                  <UserPlus className="w-3.5 h-3.5" /> Registrati
                </button>
              </div>

              {auth.authError && (
                <div className="flex items-start gap-2 bg-destructive/5 border border-destructive/20 text-destructive rounded-xl px-4 py-3 text-[13px]">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{auth.authError}</span>
                </div>
              )}

              {/* Google come prima opzione, in cima sia in Accedi che in Registrati */}
              <button
                type="button"
                disabled={auth.authLoading}
                className="w-full flex items-center justify-center gap-2 py-3 border border-border bg-card rounded-xl text-[14px] font-medium text-foreground hover:bg-secondary/50 active:scale-[0.99] transition-all disabled:opacity-50 shadow-sm"
                onClick={() => {
                  // In registrazione il codice invito resta la porta d'ingresso:
                  // vale anche per Google, non solo per email/password.
                  if (auth.authMode === "register" && auth.authInviteCode !== INVITE_CODE) {
                    auth.setAuthError("Codice invito non valido.");
                    return;
                  }
                  auth.signInWithGoogle(auth.authInviteCode || undefined);
                }}
                title="Login o registrazione rapida tramite Google"
                aria-label="Continua con Google"
              >
                <GoogleLogo />
                Continua con Google
              </button>

              {auth.authMode === "login" ? (
                <>
                  <div className="flex items-center gap-3 text-[11px] text-muted-foreground/60 uppercase tracking-wide" aria-hidden="true">
                    <div className="flex-1 h-px bg-border" /> oppure <div className="flex-1 h-px bg-border" />
                  </div>

                  <div>
                    <label className="block text-[13px] font-medium text-foreground mb-1.5">Email</label>
                    <input
                      type="email"
                      className={inputClass}
                      placeholder="tu@example.com"
                      value={auth.authEmail}
                      onChange={(e) => auth.setAuthEmail(e.target.value)}
                    />
                  </div>

                  {!auth.showRecoveryPassword && (
                    <div>
                      <label className="block text-[13px] font-medium text-foreground mb-1.5">Password</label>
                      <div className="relative">
                        <input
                          type={auth.showPassword ? "text" : "password"}
                          className={cn(inputClass, "pr-10")}
                          placeholder="••••••••"
                          value={auth.authPassword}
                          onChange={(e) => auth.setAuthPassword(e.target.value)}
                        />
                        <button
                          type="button"
                          onClick={() => auth.setShowPassword(!auth.showPassword)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                        >
                          {auth.showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={auth.authLoading}
                    className="w-full flex items-center justify-center gap-2 py-3 bg-primary text-primary-foreground rounded-xl text-[14px] font-medium hover:bg-primary/90 active:scale-[0.99] transition-all disabled:opacity-50 shadow-sm"
                    onClick={() => auth.login(auth.authEmail, auth.authPassword)}
                  >
                    {auth.authLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogIn className="w-4 h-4" />}
                    Accedi
                  </button>

                  <button
                    type="button"
                    onClick={() => auth.setShowRecoveryPassword(true)}
                    className="w-full text-center text-[13px] text-muted-foreground hover:text-foreground transition-colors"
                  >
                    Password dimenticata?
                  </button>
                </>
              ) : (
                <>
                  <div>
                    <label className="block text-[13px] font-medium text-foreground mb-1.5">Ruolo</label>
                    <div className="flex items-center gap-1 bg-secondary rounded-xl p-1">
                      <button
                        type="button"
                        onClick={() => auth.setSelectedRoleOption("medico")}
                        className={roleButtonClass(auth.selectedRoleOption === "medico")}
                      >
                        🩺 Medico
                      </button>
                      <button
                        type="button"
                        onClick={() => auth.setSelectedRoleOption("avvocato")}
                        className={roleButtonClass(auth.selectedRoleOption === "avvocato")}
                      >
                        ⚖️ Avvocato
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[13px] font-medium text-foreground mb-1.5">Codice invito</label>
                    <input
                      type="text"
                      className={inputClass}
                      placeholder="Codice di registrazione"
                      value={auth.authInviteCode}
                      onChange={(e) => auth.setAuthInviteCode(e.target.value)}
                    />
                  </div>

                  <div className="flex items-center gap-3 text-[11px] text-muted-foreground/60 uppercase tracking-wide" aria-hidden="true">
                    <div className="flex-1 h-px bg-border" /> oppure <div className="flex-1 h-px bg-border" />
                  </div>

                  {!showEmailPasswordForm ? (
                    <button
                      type="button"
                      className="w-full flex items-center justify-center gap-2 py-3 border border-border bg-card rounded-xl text-[14px] font-medium text-foreground hover:bg-secondary/50 active:scale-[0.99] transition-all shadow-sm"
                      onClick={() => setShowEmailPasswordForm(true)}
                    >
                      Registrati con mail e password
                    </button>
                  ) : (
                    <>
                      <div>
                        <label className="block text-[13px] font-medium text-foreground mb-1.5">Nome completo</label>
                        <input
                          type="text"
                          className={inputClass}
                          placeholder="Mario Rossi"
                          value={auth.authName}
                          onChange={(e) => auth.setAuthName(e.target.value)}
                        />
                      </div>

                      <div>
                        <label className="block text-[13px] font-medium text-foreground mb-1.5">Email</label>
                        <input
                          type="email"
                          className={inputClass}
                          placeholder="tu@example.com"
                          value={auth.authEmail}
                          onChange={(e) => auth.setAuthEmail(e.target.value)}
                        />
                      </div>

                      <div>
                        <label className="block text-[13px] font-medium text-foreground mb-1.5">Password</label>
                        <div className="relative">
                          <input
                            type={auth.showPassword ? "text" : "password"}
                            className={cn(inputClass, "pr-10")}
                            placeholder="••••••••"
                            value={auth.authPassword}
                            onChange={(e) => auth.setAuthPassword(e.target.value)}
                          />
                          <button
                            type="button"
                            onClick={() => auth.setShowPassword(!auth.showPassword)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                          >
                            {auth.showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={auth.authLoading}
                        className="w-full flex items-center justify-center gap-2 py-3 bg-primary text-primary-foreground rounded-xl text-[14px] font-medium hover:bg-primary/90 active:scale-[0.99] transition-all disabled:opacity-50 shadow-sm"
                        onClick={() =>
                          auth.register(
                            auth.authEmail,
                            auth.authPassword,
                            auth.authName,
                            auth.selectedRoleOption || "medico",
                            auth.authInviteCode,
                          )
                        }
                      >
                        {auth.authLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
                        Registrati
                      </button>
                    </>
                  )}
                </>
              )}

              <p className="text-[12px] text-center text-muted-foreground/60 leading-relaxed">
                L'account viene creato automaticamente al primo accesso.<br />
                Potrai scegliere il tuo ruolo (medico/avvocato) nelle impostazioni.
              </p>
            </div>
          ) : (
            /* Role Selection post-login */
            <div className="space-y-5">
              <h2 className="text-[20px] font-semibold text-foreground text-center" style={ddsSerif}>
                Scegli il tuo ruolo
              </h2>
              <p className="text-[13px] text-muted-foreground text-center leading-relaxed">
                Medico: ragionamento clinico e diagnostico<br />
                Avvocato: analisi medico-legale e responsabilità professionale
              </p>

              <div className="flex items-center gap-1 bg-secondary rounded-xl p-1">
                <button
                  type="button"
                  onClick={() => {
                    auth.setSelectedRoleOption("medico");
                    auth.setUserRole("medico");
                    ui.setThemeRole("medico");
                    auth.setShowRoleSelectionModal(false);
                  }}
                  className={roleButtonClass(auth.selectedRoleOption === "medico")}
                >
                  🩺 Medico
                </button>
                <button
                  type="button"
                  onClick={() => {
                    auth.setSelectedRoleOption("avvocato");
                    auth.setUserRole("avvocato");
                    ui.setThemeRole("avvocato");
                    auth.setShowRoleSelectionModal(false);
                  }}
                  className={roleButtonClass(auth.selectedRoleOption === "avvocato")}
                >
                  ⚖️ Avvocato
                </button>
              </div>
            </div>
          )}

          {/* Password Recovery */}
          {auth.showRecoveryPassword && auth.authMode === "login" && (
            <div className="mt-6 pt-6 border-t border-border space-y-4">
              <div className="flex items-center gap-2 text-primary">
                <Bell className="w-4 h-4" />
                <h3 className="text-[15px] font-semibold text-foreground" style={ddsSerif}>Recupera password</h3>
              </div>
              {auth.recoveryStep === "email" && (
                <>
                  <input
                    type="email"
                    className={inputClass}
                    placeholder="La tua email"
                    value={auth.recoveryEmail}
                    onChange={(e) => auth.setRecoveryEmail(e.target.value)}
                  />
                  <button
                    type="button"
                    className="w-full flex items-center justify-center gap-2 py-3 bg-primary text-primary-foreground rounded-xl text-[14px] font-medium hover:bg-primary/90 active:scale-[0.99] transition-all shadow-sm"
                    onClick={async () => {
                      try {
                        await auth.sendPasswordReset(auth.recoveryEmail);
                        ui.addToast("Email di recupero inviata. Controlla la tua casella.", "success");
                        auth.setShowRecoveryPassword(false);
                        auth.setAuthMode("login");
                      } catch {
                        ui.addToast("Errore nell'invio dell'email di recupero.", "error");
                      }
                    }}
                  >
                    <Save className="w-4 h-4" /> Invia link di recupero
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  auth.setShowRecoveryPassword(false);
                  auth.setRecoveryStep("email");
                }}
                className="w-full text-center text-[13px] text-muted-foreground hover:text-foreground transition-colors"
              >
                Torna al login
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Verify typecheck and build**

Run: `npm run lint`
Expected: exit code 0.

Run: `npm run build`
Expected: exit code 0.

- [ ] **Step 4: Manually verify every state renders correctly and behavior is unchanged**

Run: `npm run dev`, open the app in a browser (logged out). Walk through:
1. **Login tab (default):** split screen — left dark green-tinted panel with "DiDi Cloud" branding (only visible on a wide/desktop viewport; narrow it below `lg` and confirm the compact centered header appears instead), right panel with the Accedi/Registrati segmented control, Google button, divider, Email/Password fields, primary "Accedi" button, "Password dimenticata?" link.
2. **Type an invalid email/password and submit** (or trigger any existing validation) — confirm the error banner renders in the new destructive-red styled box.
3. **Toggle password visibility** — eye icon swaps, input type toggles between `password`/`text`.
4. **Switch to "Registrati" tab** — role toggle (Medico/Avvocato), invite code field, "Registrati con mail e password" outline button; click it — nome/email/password fields plus primary "Registrati" button appear.
5. **Click "Password dimenticata?"** on the login tab — recovery panel appears below with email field and "Invia link di recupero" button, and "Torna al login" link.
6. Confirm no console errors in the browser devtools during any of these interactions.

- [ ] **Step 5: Commit**

```bash
git add src/components/auth/AuthGate.tsx
git commit -m "$(cat <<'EOF'
feat(design): restyle AuthGate to the new design system

Visual restyle only — every handler, state variable, and copy string
is unchanged. Split-screen layout (branding panel + form) matching
the new design system, all four AuthGate states (login, register,
role selection, password recovery) migrated together since they
must look consistent with each other.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: End-to-end verification of the Login phase

**Files:** none (verification only)

- [ ] **Step 1: Full production build**

Run: `npm run build`
Expected: exit code 0, no errors or warnings mentioning `AuthGate.tsx`.

- [ ] **Step 2: Typecheck**

Run: `npm run lint`
Expected: exit code 0.

- [ ] **Step 3: Confirm no other screen was affected**

Run: `npm run dev`, open the app, log in (or use existing test credentials), and click through: dashboard (patients list) → a patient's documents → a patient's chat → admin → settings → wiki → knowledge graph.

Expected: every one of these screens still renders with the legacy visual style (blue accent, Plus Jakarta Sans), exactly as before — only the login screen (now logged out / before authentication) uses the new design system. This confirms the `.dds` scoping from the Foundations phase is holding: the new tokens on the login screen have no effect on the rest of the app.

- [ ] **Step 4: Mark phase complete**

No commit needed (verification-only task). Login is migrated; the next phase per the design spec is Shell (Sidebar + Header).
