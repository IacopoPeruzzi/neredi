# Upload Phase Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restyle `UploadPhase` (drag-and-drop document upload screen) to the new design system, preserving every handler, state variable, and copy string exactly. Pure visual restyle — no flow changes requested for this screen (unlike the Dashboard phase).

**Architecture:** Same extract-then-restyle pattern used for every prior phase: move `UploadPhase`, currently inline in `src/App.tsx`, into `src/components/documents/UploadPhase.tsx` (pure move), then restyle it. `.dds` is already globally scoped on `<body>` — no local wrapper needed.

**Tech Stack:** React 19, TypeScript, Tailwind CSS v4, lucide-react icons.

## Global Constraints

- Zero behavior change: every handler, state variable, and prop stays exactly as it is today. Only JSX structure and `className`/`style` change.
- Zero copy change: every user-facing string stays byte-for-byte identical.
- The four document-status badges (Validato/Elaborato/Pronto/In attesa/In elaborazione) must keep the exact same conditional logic and text, restyled using the same color grouping the legacy CSS already used: `didi-b-ok` (green) for both "Validato" and "Pronto", `didi-b-acc` (accent/primary) for "Elaborato", `didi-b-warn` (amber) for "In elaborazione", `didi-b-neu` (neutral) for "In attesa". Do not add new icons or elements to these badges beyond what's already there (e.g. no spinner icon on "In elaborazione" — the original is text-only).
- The root element keeps its existing `max-width: 880px` constraint (translate to Tailwind `max-w-[880px]`) and no other outer padding — it lives inside the legacy `.didi-content` wrapper (`padding: 32px 36px`, unchanged), same reasoning as every phase since Dashboard.
- No new npm dependencies.
- The `import("@/types").DocumentAnalysis` inline type import may be replaced with a proper top-level `import type { DocumentAnalysis } from "@/types";` during the extraction — this is a natural, in-scope cleanup of moving the code to its own file, not scope creep.

---

### Task 1: Extract `UploadPhase` into its own file

**Files:**
- Create: `src/components/documents/UploadPhase.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- Produces: `export function UploadPhase({ userRole, patientName, files, documentsData, onAddFile, onRemoveFile, onStartSensing, isUploading, uploadProgress }: UploadPhaseProps)` — same props as today.
- Consumed by: `src/App.tsx`, which calls `<UploadPhase ... />` with the same props (call site untouched).

- [ ] **Step 1: Create `src/components/documents/UploadPhase.tsx`**

Byte-for-byte move of the current `UploadPhase` function (`src/App.tsx`, locate with `grep -n "^function UploadPhase" src/App.tsx`):

```tsx
import { useRef, useState } from "react";
import { FileUp, FileText, Trash2, Loader2, Sparkles, Check } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { ACCEPTED_DOCUMENT_ACCEPT_ATTR } from "@/lib/utils/uploads";
import type { FileData, DocumentAnalysis } from "@/types";

export function UploadPhase({
  userRole,
  patientName,
  files,
  documentsData,
  onAddFile,
  onRemoveFile,
  onStartSensing,
  isUploading,
  uploadProgress,
}: {
  userRole: string;
  patientName: string;
  files: FileData[];
  documentsData: DocumentAnalysis[];
  onAddFile: (file: File) => Promise<FileData | null>;
  onRemoveFile: (id: string) => void;
  onStartSensing: (explicitFiles?: FileData[]) => void;
  isUploading: boolean;
  uploadProgress: string;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);

  const addFiles = async (list: FileList | null) => {
    if (!list) return;
    for (const f of Array.from(list)) {
      await onAddFile(f);
    }
  };

  return (
    <div style={{ maxWidth: 880 }}>
      <h1 className="text-2xl font-extrabold mb-1" style={{ color: "var(--text)" }}>
        {patientName || "Nuova Sessione"}
      </h1>
      <p className="text-sm mb-6" style={{ color: "var(--text-2)" }}>
        {userRole === "medico"
          ? "Carica i documenti clinici del paziente (PDF, referti, esami)."
          : "Carica i documenti legali della pratica (sentenze, perizie, atti)."}
      </p>

      {/* Drop zone */}
      <div
        className={cn("didi-dropzone", dragOver && "over")}
        onClick={() => fileInputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          addFiles(e.dataTransfer.files);
        }}
      >
        <div className="didi-file-ic mx-auto" style={{ width: 48, height: 48, marginBottom: 12 }}>
          <FileUp className="w-6 h-6" />
        </div>
        <p className="font-bold text-base" style={{ color: "var(--text)" }}>
          Trascina qui i documenti
        </p>
        <p className="text-sm mt-1" style={{ color: "var(--text-2)" }}>
          oppure clicca per selezionare (PDF, immagini, testo)
        </p>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ACCEPTED_DOCUMENT_ACCEPT_ATTR}
          onChange={(e) => {
            addFiles(e.target.files);
            e.target.value = "";
          }}
          style={{ display: "none" }}
        />
      </div>

      {/* File list */}
      {files.length > 0 && (
        <div className="mt-5">
          <div className="didi-sb-lbl" style={{ padding: "0 0 8px" }}>
            Documenti ({files.length})
          </div>
          <div className="space-y-2">
            {files.map((f) => {
              // Stato reale del documento: se è già stato analizzato (esiste una voce
              // in documentsData) mostra "Elaborato"/"Validato", non "In elaborazione".
              const doc = documentsData.find((d) => d.fileId === f.id);
              return (
              <div key={f.id} className="didi-file-item">
                <div className="didi-file-ic">
                  <FileText className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold truncate" style={{ color: "var(--text)" }}>
                    {f.name}
                  </div>
                  <div className="flex items-center gap-2 mt-0.5">
                    {doc?.isValidated ? (
                      <span className="didi-badge didi-b-ok">Validato</span>
                    ) : doc ? (
                      <span className="didi-badge didi-b-acc">Elaborato</span>
                    ) : f.status === "success" ? (
                      <span className="didi-badge didi-b-ok">Pronto</span>
                    ) : f.status === "processing" ? (
                      <span className="didi-badge didi-b-warn">In elaborazione</span>
                    ) : (
                      <span className="didi-badge didi-b-neu">In attesa</span>
                    )}
                    <span className="text-xs" style={{ color: "var(--text-3)" }}>
                      {f.mimeType}
                    </span>
                  </div>
                </div>
                <button
                  className="didi-btn didi-btn-ghost didi-btn-sm"
                  onClick={() => onRemoveFile(f.id)}
                  title="Rimuovi"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              );
            })}
          </div>

          <button
            className="didi-btn didi-btn-pri didi-btn-lg mt-4"
            style={{ width: "100%" }}
            disabled={isUploading || files.length === 0}
            onClick={() => files.length > 0 && onStartSensing()}
          >
            {isUploading ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" />
                {uploadProgress || "Caricamento..."}
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" /> Avvia analisi AI
              </>
            )}
          </button>
        </div>
      )}

      {documentsData.length > 0 && (
        <div className="mt-5 p-4 rounded-2xl flex items-center gap-3" style={{ background: "var(--ok-bg)", color: "var(--ok)" }}>
          <Check className="w-5 h-5" />
          <span className="font-semibold text-sm">
            {documentsData.length === 1
              ? "Hai già 1 documento analizzato in questa sessione."
              : `Hai già ${documentsData.length} documenti analizzati in questa sessione.`}
          </span>
        </div>
      )}
    </div>
  );
}
```

Note: this step-1 code block already uses the top-level `import type { FileData, DocumentAnalysis } from "@/types";` instead of the original inline `import("@/types").DocumentAnalysis` — this is the one permitted cleanup per Global Constraints; everything else is an unmodified pure move (still legacy `didi-*` classes, `var(--text)` etc.).

- [ ] **Step 2: Remove the moved `UploadPhase` function from `src/App.tsx`**

Delete the `function UploadPhase({ ... }) { ... }` block from `src/App.tsx` — locate its exact start/end with `grep -n "^function UploadPhase\|^function RagBadge" src/App.tsx` (bounded by the `RagBadge` function that follows it — keep `RagBadge` and the comment line immediately before it, `// Badge esito ricerca RAG nei documenti del paziente (feedback visibile).`).

- [ ] **Step 3: Add the import and check for now-unused icons in `src/App.tsx`**

Add the import (near the other component imports):

```tsx
import { UploadPhase } from "@/components/documents/UploadPhase";
```

`UploadPhase` used `FileUp`, `FileText`, `Trash2`, `Loader2`, `Sparkles`, `Check` from the shared `lucide-react` import block in `src/App.tsx`. Check each for remaining usage elsewhere in `src/App.tsx` (same method as prior extraction tasks) and remove any now genuinely unused. Verify carefully — several of these (`Trash2`, `Loader2`, `Check`) are very likely still used elsewhere in the 2000+ line `App.tsx`.

- [ ] **Step 4: Verify typecheck, build, and zero behavior change**

Run: `npm run lint` — expect exit code 0.
Run: `npm run build` — expect exit code 0.
Run: `npm run dev`, log in, navigate to a patient's Documenti phase, confirm drag-and-drop, click-to-browse, file list with status badges, and "Avvia analisi AI" all render and behave exactly as before — this task is a pure code move.

- [ ] **Step 5: Commit**

```bash
git add src/components/documents/UploadPhase.tsx src/App.tsx
git commit -m "$(cat <<'EOF'
refactor(documents): extract UploadPhase into its own file

Pure move, no behavior or visual change. Replaced the inline
import("@/types").DocumentAnalysis with a top-level type import as
part of moving the code to its own file.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: Restyle `UploadPhase` to the new design system

**Files:**
- Modify: `src/components/documents/UploadPhase.tsx`

**Interfaces:**
- Produces: same `export function UploadPhase(...)` signature — no new/removed props.

- [ ] **Step 1: Replace the imports**

Current (from Task 1):

```tsx
import { useRef, useState } from "react";
import { FileUp, FileText, Trash2, Loader2, Sparkles, Check } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { ACCEPTED_DOCUMENT_ACCEPT_ATTR } from "@/lib/utils/uploads";
import type { FileData, DocumentAnalysis } from "@/types";
```

No change needed — every import from Task 1 is still used in the restyled JSX below (no `ddsSerif`/`ddsMono` needed this time, since the heading uses the same sans-serif weight treatment as the body, matching how the prototype renders the patient-name heading in this specific screen — plain bold, not the serif treatment used for page titles elsewhere).

- [ ] **Step 2: Replace the `return` statement**

The function body above the `return` (state, `addFiles`) is unchanged. Replace only the `return (...)` block with:

```tsx
  return (
    <div className="max-w-[880px]">
      <h1 className="text-[22px] font-semibold text-foreground mb-1">
        {patientName || "Nuova Sessione"}
      </h1>
      <p className="text-[14px] text-muted-foreground mb-6">
        {userRole === "medico"
          ? "Carica i documenti clinici del paziente (PDF, referti, esami)."
          : "Carica i documenti legali della pratica (sentenze, perizie, atti)."}
      </p>

      {/* Drop zone */}
      <div
        onClick={() => fileInputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          addFiles(e.dataTransfer.files);
        }}
        className={cn(
          "rounded-2xl border-2 border-dashed py-16 px-8 text-center cursor-pointer transition-all",
          dragOver ? "border-primary bg-accent" : "border-border bg-card hover:border-primary/30 hover:bg-accent/30",
        )}
      >
        <div
          className={cn(
            "w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-5 transition-colors",
            dragOver ? "bg-primary/10" : "bg-secondary",
          )}
        >
          <FileUp className={cn("w-6 h-6", dragOver ? "text-primary" : "text-muted-foreground")} />
        </div>
        <p className="text-[15px] font-medium text-foreground mb-2">Trascina qui i documenti</p>
        <p className="text-[12px] text-muted-foreground">oppure clicca per selezionare (PDF, immagini, testo)</p>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ACCEPTED_DOCUMENT_ACCEPT_ATTR}
          onChange={(e) => {
            addFiles(e.target.files);
            e.target.value = "";
          }}
          className="hidden"
        />
      </div>

      {/* File list */}
      {files.length > 0 && (
        <div className="mt-5">
          <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider mb-2">
            Documenti ({files.length})
          </div>
          <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
            {files.map((f, idx) => {
              // Stato reale del documento: se è già stato analizzato (esiste una voce
              // in documentsData) mostra "Elaborato"/"Validato", non "In elaborazione".
              const doc = documentsData.find((d) => d.fileId === f.id);
              return (
                <div
                  key={f.id}
                  className={cn(
                    "flex items-center gap-3.5 px-5 py-4 hover:bg-secondary/30 transition-colors",
                    idx < files.length - 1 && "border-b border-border",
                  )}
                >
                  <div className="w-9 h-9 bg-accent/60 rounded-xl flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4 text-primary/60" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-[13px] font-medium text-foreground truncate">{f.name}</div>
                    <div className="flex items-center gap-2 mt-0.5">
                      {doc?.isValidated ? (
                        <span className="inline-flex items-center text-[11px] font-medium text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full">
                          Validato
                        </span>
                      ) : doc ? (
                        <span className="inline-flex items-center text-[11px] font-medium text-primary bg-accent px-2.5 py-1 rounded-full">
                          Elaborato
                        </span>
                      ) : f.status === "success" ? (
                        <span className="inline-flex items-center text-[11px] font-medium text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full">
                          Pronto
                        </span>
                      ) : f.status === "processing" ? (
                        <span className="inline-flex items-center text-[11px] font-medium text-amber-700 bg-amber-50 px-2.5 py-1 rounded-full">
                          In elaborazione
                        </span>
                      ) : (
                        <span className="inline-flex items-center text-[11px] font-medium text-muted-foreground bg-secondary px-2.5 py-1 rounded-full">
                          In attesa
                        </span>
                      )}
                      <span className="text-[11px] text-muted-foreground/60">{f.mimeType}</span>
                    </div>
                  </div>
                  <button
                    onClick={() => onRemoveFile(f.id)}
                    title="Rimuovi"
                    className="text-muted-foreground/40 hover:text-destructive transition-colors p-1.5"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>

          <button
            onClick={() => files.length > 0 && onStartSensing()}
            disabled={isUploading || files.length === 0}
            className="w-full flex items-center justify-center gap-2 py-3 bg-primary text-primary-foreground rounded-xl text-[14px] font-medium hover:bg-primary/90 active:scale-[0.99] transition-all disabled:opacity-40 shadow-sm mt-4"
          >
            {isUploading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                {uploadProgress || "Caricamento..."}
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" /> Avvia analisi AI
              </>
            )}
          </button>
        </div>
      )}

      {documentsData.length > 0 && (
        <div className="mt-5 flex items-center gap-3 bg-emerald-50 border border-emerald-200 rounded-2xl px-5 py-4">
          <Check className="w-5 h-5 text-emerald-600 shrink-0" />
          <span className="text-[13px] font-medium text-emerald-800">
            {documentsData.length === 1
              ? "Hai già 1 documento analizzato in questa sessione."
              : `Hai già ${documentsData.length} documenti analizzati in questa sessione.`}
          </span>
        </div>
      )}
    </div>
  );
```

- [ ] **Step 3: Verify typecheck and build**

Run: `npm run lint` — expect exit code 0.
Run: `npm run build` — expect exit code 0.

- [ ] **Step 4: Manually verify rendering and behavior**

Run: `npm run dev`, log in, navigate to a patient's Documenti phase. Confirm:
1. Drop zone: dashed border, hover/drag-over state highlights it (border turns green, icon background tints), click opens the file picker, drag-and-drop adds files.
2. File list: each row shows a file icon, name, correct status pill (Validato/Elaborato/Pronto/In elaborazione/In attesa — verify by checking documents in different states if possible) and MIME type; the trash icon removes a file.
3. "Avvia analisi AI" button is disabled with no files, shows a spinner + progress text while uploading, otherwise shows the sparkle icon + label; clicking it (with files present) starts analysis.
4. The green "already analyzed" banner appears once `documentsData` has entries, with correct singular/plural text.
5. No console errors.

- [ ] **Step 5: Commit**

```bash
git add src/components/documents/UploadPhase.tsx
git commit -m "$(cat <<'EOF'
feat(design): restyle UploadPhase to the new design system

Visual restyle only — every handler and copy string is unchanged.
Status badge color groupings preserved exactly (Validato/Pronto
green, Elaborato accent, In elaborazione amber, In attesa neutral).

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: End-to-end verification of the Upload phase

**Files:** none (verification only)

- [ ] **Step 1: Full production build**

Run: `npm run build` — expect exit code 0, no errors/warnings mentioning `UploadPhase.tsx`.

- [ ] **Step 2: Typecheck**

Run: `npm run lint` — expect exit code 0.

- [ ] **Step 3: Confirm no other screen was affected**

Run: `npm run dev`, log in, and click through: validazione documenti → chat → admin → settings → wiki → knowledge graph.

Expected: only the Documenti (upload) screen changed; the rest still shows legacy styling as expected at this point in the migration.

- [ ] **Step 4: Confirm `git diff --stat` scope**

Run: `git diff --stat <plan-start-commit>..HEAD -- src/`
Expected: only `src/App.tsx` and `src/components/documents/UploadPhase.tsx` appear.

- [ ] **Step 5: Mark phase complete**

No commit needed (verification-only task). Next phase per the design spec: Validazione documenti (`DocumentValidation.tsx`).
