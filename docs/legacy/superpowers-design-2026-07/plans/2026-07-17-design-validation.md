# Document Validation Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restyle `DocumentValidation` (the split-view document validation screen: PDF/image/text preview on the left, editable extracted parameters on the right) to the new design system, preserving every handler, state variable, and copy string exactly. Pure visual restyle — no flow changes requested for this screen.

**Architecture:** Unlike every prior phase, `DocumentValidation.tsx` is **already its own file** (`src/components/documents/DocumentValidation.tsx`) — no extraction needed, go straight to restyle. The file contains four functions that must all be restyled together in one pass, since they compose one visual screen that must look consistent (same reasoning as the Login phase's `AuthGate`, which restyled all 4 of its states in one task): the top-level `DocumentValidation` (header, doc tabs, analyzing banner, resizable split container, submit button), `DocumentPreviewPane` (left panel), `ParametersPane` (right panel), and `CompactParamRow` (a single editable parameter row). A fifth function, `AutoTextarea`, is pure textarea auto-resize logic with no visual styling of its own (callers pass it a `className`) — it is not touched, only the `className` its callers pass changes. `.dds` is already globally scoped on `<body>` — no local wrapper needed.

**Tech Stack:** React 19, TypeScript, Tailwind CSS v4, lucide-react icons, `react-resizable-panels` (`Group`/`Panel`/`Separator` — unchanged, only `Separator`'s visual styling changes).

## Global Constraints

- Zero behavior change: every handler, state variable, and prop stays exactly as it is today. Only JSX structure and `className`/`style` change. `AutoTextarea`'s internal resize logic (`useLayoutEffect`, `ResizeObserver`) is not touched at all.
- Zero copy change: every user-facing string stays byte-for-byte identical.
- The resizable split panel (`Group`/`Panel`/`Separator` from `react-resizable-panels`) keeps its exact `defaultSize`/`minSize`/`orientation` props — only the `Separator`'s visual appearance (the drag handle) is restyled, matching its current geometry: a 14px-wide hit target containing a 4px×48px pill that highlights on hover (`index.html:569-577`, `.didi-resize-handle`/`.didi-resize-grip`).
- The document status/validation color logic stays: active tab = primary-filled pill (was accent-filled), inactive = secondary/muted; the "Conferma e valida"/"Documento confermato" button switches from primary to a confirmed-green state exactly as it does today (was `var(--accent)` → `var(--success, #22c55e)`, becomes `bg-primary` → `bg-emerald-600`).
- No new npm dependencies.
- Add `import { cn } from "@/lib/utils/cn";` (not currently imported in this file — needed for the conditional classNames the restyle introduces, e.g. active/inactive tab state, last-row border).

---

### Task 1: Restyle `DocumentValidation.tsx`

**Files:**
- Modify: `src/components/documents/DocumentValidation.tsx`

**Interfaces:**
- Produces: same `export function DocumentValidation(...)` signature and the same internal helper functions (`DocumentPreviewPane`, `ParametersPane`, `groupByCategory`, `AutoTextarea`, `CompactParamRow`) — no new/removed props anywhere, no new exports.

- [ ] **Step 1: Replace the imports (lines 7-22)**

Current:

```tsx
import { useState, useRef, useLayoutEffect, useEffect } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import {
  FileText,
  Image as ImageIcon,
  Plus,
  Trash2,
  CheckCircle2,
  MessageSquare,
  ExternalLink,
  RefreshCw,
  Download,
  Loader2,
} from "lucide-react";
import { PdfPreview } from "./PdfPreview";
import type { DocumentAnalysis, FileData, ExtractedItem } from "@/types";
```

Replace with (adds `cn` and `ddsSerif`):

```tsx
import { useState, useRef, useLayoutEffect, useEffect } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import {
  FileText,
  Image as ImageIcon,
  Plus,
  Trash2,
  CheckCircle2,
  MessageSquare,
  ExternalLink,
  RefreshCw,
  Download,
  Loader2,
} from "lucide-react";
import { PdfPreview } from "./PdfPreview";
import type { DocumentAnalysis, FileData, ExtractedItem } from "@/types";
import { cn } from "@/lib/utils/cn";
import { ddsSerif } from "@/lib/utils/fonts";
```

- [ ] **Step 2: Replace the `DocumentValidation` function body (lines 43-248)**

The `DocumentValidationProps` interface (lines 24-41) is unchanged — do not touch it. Replace only the function body, from `export function DocumentValidation({` to its closing `}` (the one right before `// ── Pannello sinistro`), with:

```tsx
export function DocumentValidation({
  documentsData,
  files,
  isAnalyzing = false,
  progressText = "",
  onUpdateItem,
  onAddItem,
  onRemoveItem,
  onUpdateSummary,
  onToggleValidation,
  onReanalyze,
  onDownloadDrive,
  onEnsureFileData,
  onStartChat,
}: DocumentValidationProps) {
  // File caricati ma ancora SENZA risultato d'analisi (pending): es. un documento appena
  // aggiunto dalla chat che si sta analizzando. Mostriamo per questi un segnaposto
  // "analisi in corso" così l'utente vede subito il nuovo documento, non i vecchi.
  const analyzedIds = new Set(documentsData.map((d) => d.fileId));
  const pendingFiles = isAnalyzing ? files.filter((f) => !analyzedIds.has(f.id)) : [];

  // Documento attualmente in revisione. Default: il primo non ancora validato (o il primo).
  const firstUnvalidated = documentsData.find((d) => !d.isValidated) ?? documentsData[0];
  // Se ci sono file in coda d'analisi, l'attivo iniziale è il primo pending (il "nuovo").
  const initialActiveId = pendingFiles[0]?.id ?? firstUnvalidated?.fileId;
  const [activeFileId, setActiveFileId] = useState<string | undefined>(initialActiveId);
  // L'utente ha scelto esplicitamente un tab? Allora non lo sovrascriviamo con l'auto-focus.
  const userPickedRef = useRef(false);
  const selectDoc = (id: string) => {
    userPickedRef.current = true;
    setActiveFileId(id);
  };

  // Auto-focus del documento "nuovo": finché c'è un pending, tieni attivo il primo pending;
  // appena diventa pronto (entra in documentsData) resta selezionato quello. Non sovrascrive
  // una scelta manuale dell'utente.
  useEffect(() => {
    if (userPickedRef.current) return;
    const next = pendingFiles[0]?.id ?? firstUnvalidated?.fileId;
    if (next && next !== activeFileId) setActiveFileId(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingFiles.length, firstUnvalidated?.fileId]);

  const activeDoc =
    documentsData.find((d) => d.fileId === activeFileId) ?? firstUnvalidated;
  // Il file attivo può essere un pending (senza ancora un documentsData entry).
  const activePending = pendingFiles.find((f) => f.id === activeFileId);
  const activeFile = files.find((f) => f.id === (activeDoc?.fileId ?? activePending?.id));

  const allValidated =
    documentsData.length > 0 && documentsData.every((d) => d.isValidated) && pendingFiles.length === 0;

  // Schermata iniziale: nessun documento ancora pronto ma analisi in corso.
  if (!activeDoc && !activePending) {
    if (isAnalyzing) {
      return (
        <div className="bg-card rounded-2xl border border-border shadow-sm p-10 text-center max-w-[920px]">
          <Loader2 className="w-8 h-8 mx-auto animate-spin mb-3 text-primary" />
          <p className="text-muted-foreground">{progressText || "Analisi in corso..."}</p>
        </div>
      );
    }
    return (
      <div className="bg-card rounded-2xl border border-border shadow-sm p-10 text-center max-w-[920px]">
        <p className="text-muted-foreground">Nessun documento da validare.</p>
      </div>
    );
  }

  return (
    <div className="w-full">
      <div className="flex items-center gap-3 mb-4">
        <div className="w-9 h-9 rounded-xl bg-accent flex items-center justify-center shrink-0">
          <CheckCircle2 className="w-4 h-4 text-primary" />
        </div>
        <div>
          <h1 className="text-[20px] font-semibold text-foreground" style={ddsSerif}>
            Validazione parametri
          </h1>
          <p className="text-[13px] text-muted-foreground">
            Rivedi e correggi i dati estratti, poi conferma per renderli disponibili alla chat.
          </p>
        </div>
      </div>

      {/* Tab dei documenti (se più di uno, o se c'è un nuovo doc in analisi) */}
      {documentsData.length + pendingFiles.length > 1 && (
        <div className="flex gap-2 mb-3 flex-wrap">
          {documentsData.map((d) => (
            <button
              key={d.fileId}
              onClick={() => selectDoc(d.fileId)}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium transition-all",
                d.fileId === activeFileId ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:text-foreground",
              )}
            >
              {d.isValidated && <CheckCircle2 className="w-3.5 h-3.5" />}
              <span className="truncate max-w-[160px]">{d.fileName}</span>
            </button>
          ))}
          {/* Tab segnaposto per i documenti ancora in analisi (es. aggiunti dalla chat) */}
          {pendingFiles.map((f) => (
            <button
              key={f.id}
              onClick={() => selectDoc(f.id)}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium transition-all",
                f.id === activeFileId ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:text-foreground",
              )}
            >
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span className="truncate max-w-[160px]">{f.name}</span>
            </button>
          ))}
        </div>
      )}

      {/* Banner analisi in corso: i documenti compaiono man mano, già validabili. */}
      {isAnalyzing && (
        <div className="flex items-center gap-2 mb-3 px-4 py-2.5 rounded-xl text-[13px] bg-accent text-primary">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          <span>{progressText || "Analisi in corso..."} — puoi già rivedere e validare i documenti pronti.</span>
        </div>
      )}

      <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden" style={{ height: "70vh" }}>
        {activeDoc ? (
          <Group orientation="horizontal" style={{ height: "100%" }}>
            {/* SINISTRA: anteprima documento */}
            <Panel defaultSize={50} minSize={25}>
              <DocumentPreviewPane
                doc={activeDoc}
                file={activeFile}
                onDownloadDrive={onDownloadDrive}
                onEnsureFileData={onEnsureFileData}
              />
            </Panel>

            <Separator className="w-[14px] flex items-center justify-center cursor-col-resize bg-transparent shrink-0 group">
              <div className="w-1 h-12 rounded-full bg-border group-hover:bg-primary transition-colors" />
            </Separator>

            {/* DESTRA: parametri editabili */}
            <Panel defaultSize={50} minSize={25}>
              <ParametersPane
                doc={activeDoc}
                onUpdateItem={onUpdateItem}
                onAddItem={onAddItem}
                onRemoveItem={onRemoveItem}
                onUpdateSummary={onUpdateSummary}
                onToggleValidation={onToggleValidation}
                onReanalyze={onReanalyze}
              />
            </Panel>
          </Group>
        ) : (
          /* Documento attivo ancora in analisi (es. appena aggiunto dalla chat). */
          <div className="flex flex-col items-center justify-center text-center h-full p-10 text-muted-foreground">
            <Loader2 className="w-8 h-8 animate-spin mb-3 text-primary" />
            <p className="font-medium text-foreground">Analisi in corso del nuovo documento</p>
            <p className="text-[13px] mt-1 truncate max-w-[360px]">{activePending?.name}</p>
            {progressText && <p className="text-[11px] mt-2 text-muted-foreground/70">{progressText}</p>}
          </div>
        )}
      </div>

      <button
        onClick={onStartChat}
        disabled={!allValidated || isAnalyzing}
        title={
          isAnalyzing
            ? "Attendi la fine dell'analisi"
            : allValidated
              ? "Avvia la chat"
              : "Conferma tutti i documenti per continuare"
        }
        className={cn(
          "w-full flex items-center justify-center gap-2 py-3 rounded-xl text-[14px] font-medium mt-5 transition-all shadow-sm bg-primary text-primary-foreground",
          allValidated && !isAnalyzing ? "hover:bg-primary/90" : "opacity-60 cursor-not-allowed",
        )}
      >
        {isAnalyzing ? <Loader2 className="w-4 h-4 animate-spin" /> : <MessageSquare className="w-4 h-4" />}
        {isAnalyzing
          ? "Analisi in corso…"
          : allValidated
            ? "Inizia la chat"
            : "Conferma tutti i documenti per continuare"}
      </button>
    </div>
  );
}
```

- [ ] **Step 3: Replace `DocumentPreviewPane` (the function immediately following, up to its closing `}` before `// ── Pannello destro`)**

Replace with:

```tsx
// ── Pannello sinistro: anteprima documento ──────────────────────────────────
function DocumentPreviewPane({
  doc,
  file,
  onDownloadDrive,
  onEnsureFileData,
}: {
  doc: DocumentAnalysis;
  file?: FileData;
  onDownloadDrive: (driveFileId: string, fileName: string) => void;
  onEnsureFileData: (file: FileData) => Promise<boolean>;
}) {
  const mimeType = file?.mimeType || "";
  const isPdf = mimeType.includes("pdf") || (file?.name ?? "").toLowerCase().endsWith(".pdf");
  const isImage = mimeType.startsWith("image/");
  // Toggle testo/grafica: per i PDF/immagini si può comunque vedere il testo estratto.
  const [showText, setShowText] = useState(!isPdf && !isImage);

  // Sessione ripristinata: il binario non è nello stato (non viene persistito), va
  // ri-scaricato da Drive prima di poter mostrare qualsiasi anteprima grafica.
  const needsBytes = !!file && !file.data && !!file.driveFileId;
  const [bytesFailed, setBytesFailed] = useState(false);

  useEffect(() => {
    if (!needsBytes || !file) return;
    let cancelled = false;
    setBytesFailed(false);
    void onEnsureFileData(file).then((ok) => {
      if (!cancelled && !ok) setBytesFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [needsBytes, file, onEnsureFileData]);

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-border shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <FileText className="w-4 h-4 shrink-0 text-primary" />
          <span className="text-[13px] font-medium text-foreground truncate">{doc.fileName}</span>
        </div>
        <div className="flex items-center gap-1">
          {(isPdf || isImage) && (
            <button
              onClick={() => setShowText((v) => !v)}
              title={showText ? "Vedi grafica" : "Vedi testo"}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
            >
              {showText ? <ImageIcon className="w-3.5 h-3.5" /> : <FileText className="w-3.5 h-3.5" />}
              {showText ? "Grafica" : "Testo"}
            </button>
          )}
          {file?.driveFileId && (
            <button
              onClick={() => onDownloadDrive(file.driveFileId!, doc.fileName)}
              title="Scarica da Drive"
              className="p-1.5 rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          )}
          {file?.driveWebViewLink && (
            <a
              href={file.driveWebViewLink}
              target="_blank"
              rel="noreferrer"
              title="Apri su Drive"
              className="p-1.5 rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-auto">
        {showText || (!isPdf && !isImage) ? (
          <pre className="text-[12px] p-4 whitespace-pre-wrap text-muted-foreground m-0">
            {doc.extractedText || "[Nessun testo estratto disponibile per questo documento]"}
          </pre>
        ) : needsBytes && !bytesFailed ? (
          <div className="w-full h-full flex items-center justify-center gap-2 p-6 text-[13px] text-muted-foreground/70">
            <Loader2 className="w-4 h-4 animate-spin" />
            Recupero del documento da Drive…
          </div>
        ) : isPdf ? (
          <PdfPreview
            fileData={file?.data}
            mimeType={mimeType}
            fileName={doc.fileName}
            driveWebViewLink={file?.driveWebViewLink}
          />
        ) : isImage && file?.data ? (
          <img src={`data:${mimeType};base64,${file.data}`} alt={doc.fileName} className="w-full object-contain" />
        ) : (
          <div className="p-4 text-[13px] text-muted-foreground/70">Anteprima non disponibile per questo formato.</div>
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Replace `ParametersPane` (the function immediately following, up to its closing `}` before `// Raggruppa i parametri`)**

Replace with:

```tsx
// ── Pannello destro: parametri editabili ─────────────────────────────────────
function ParametersPane({
  doc,
  onUpdateItem,
  onAddItem,
  onRemoveItem,
  onUpdateSummary,
  onToggleValidation,
  onReanalyze,
}: {
  doc: DocumentAnalysis;
  onUpdateItem: (fileId: string, itemId: string, field: keyof ExtractedItem, value: string) => void;
  onAddItem: (fileId: string) => void;
  onRemoveItem: (fileId: string, itemId: string) => void;
  onUpdateSummary: (fileId: string, summary: string) => void;
  onToggleValidation: (fileId: string) => void;
  onReanalyze: (fileId: string) => void;
}) {
  return (
    <div className="h-full flex flex-col overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-border shrink-0">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          Revisione parametri
        </span>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => onReanalyze(doc.fileId)}
            title="Ri-analizza documento"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Ri-analizza
          </button>
          <button
            onClick={() => onAddItem(doc.fileId)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
          >
            <Plus className="w-3.5 h-3.5" /> Aggiungi
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-3">
        {/* Sintesi (collassabile per non occupare spazio) */}
        <details open className="mb-3">
          <summary className="text-[11px] font-semibold cursor-pointer text-muted-foreground">Sintesi</summary>
          <AutoTextarea
            className="w-full mt-1.5 px-3 py-2 bg-background border border-border rounded-xl text-[13px] text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20"
            value={doc.summary}
            onChange={(v) => onUpdateSummary(doc.fileId, v)}
            placeholder="Sintesi del documento..."
          />
        </details>

        <div className="flex items-center justify-between mb-2">
          <span className="text-[11px] font-semibold text-muted-foreground">{doc.data.length} parametri</span>
        </div>

        {doc.data.length === 0 ? (
          <p className="text-[13px] py-4 text-center text-muted-foreground">
            Nessun parametro estratto. Usa "Aggiungi" per inserirne uno.
          </p>
        ) : (
          groupByCategory(doc.data).map(([category, items]) => (
            <div key={category} className="mb-3">
              <div className="text-[11px] font-bold uppercase tracking-wide mb-1.5 px-1 text-primary">
                {category || "Altro"}
                <span className="ml-1 font-normal text-muted-foreground">({items.length})</span>
              </div>
              <div className="bg-card border border-border rounded-xl overflow-hidden">
                {items.map((item, idx) => (
                  <CompactParamRow
                    key={item.id}
                    item={item}
                    isLast={idx === items.length - 1}
                    onUpdate={(field, value) => onUpdateItem(doc.fileId, item.id, field, value)}
                    onRemove={() => onRemoveItem(doc.fileId, item.id)}
                  />
                ))}
              </div>
            </div>
          ))
        )}
      </div>

      <div className="px-4 py-3 border-t border-border shrink-0">
        <button
          onClick={() => onToggleValidation(doc.fileId)}
          className={cn(
            "w-full flex items-center justify-center gap-2 py-3 rounded-xl text-[14px] font-medium text-white transition-all shadow-sm",
            doc.isValidated ? "bg-emerald-600 hover:bg-emerald-700" : "bg-primary hover:bg-primary/90",
          )}
        >
          <CheckCircle2 className="w-4 h-4" />
          {doc.isValidated ? "Documento confermato" : "Conferma e valida"}
        </button>
      </div>
    </div>
  );
}
```

- [ ] **Step 5: Leave `groupByCategory` and `AutoTextarea` completely untouched**

These two functions (`groupByCategory`, `AutoTextarea`) contain no visual styling of their own — `groupByCategory` is pure data logic, `AutoTextarea` renders a bare `<textarea>` whose only styling comes from the `className`/`style` props its callers pass (already updated in Steps 2/4). Do not modify either function's body.

- [ ] **Step 6: Replace `CompactParamRow` (the final function in the file)**

Replace with:

```tsx
function CompactParamRow({
  item,
  isLast,
  onUpdate,
  onRemove,
}: {
  item: ExtractedItem;
  isLast: boolean;
  onUpdate: (field: keyof ExtractedItem, value: string) => void;
  onRemove: () => void;
}) {
  return (
    <div className={cn("group flex items-start gap-2 px-3 py-2", !isLast && "border-b border-border")}>
      <div className="flex-1 min-w-0">
        {/* Valore: sempre interamente visibile (textarea auto-grow), editabile in place. */}
        <AutoTextarea
          value={item.value}
          onChange={(v) => onUpdate("value", v)}
          placeholder="Valore"
          className="w-full text-[13px] text-foreground bg-transparent border-none outline-none py-0.5 leading-relaxed"
        />
        {/* Fonte: testo piccolo, editabile inline */}
        <input
          className="w-full text-[11px] mt-0.5 text-muted-foreground bg-transparent border-none outline-none"
          value={item.source}
          onChange={(e) => onUpdate("source", e.target.value)}
          placeholder="fonte…"
        />
      </div>
      <button
        onClick={onRemove}
        title="Rimuovi parametro"
        className="w-[26px] h-[26px] rounded-lg inline-flex items-center justify-center opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive hover:bg-destructive/5 transition-all shrink-0"
      >
        <Trash2 className="w-3 h-3" />
      </button>
    </div>
  );
}
```

- [ ] **Step 7: Verify typecheck and build**

Run: `npm run lint` — expect exit code 0.
Run: `npm run build` — expect exit code 0.

- [ ] **Step 8: Manually verify rendering and behavior**

Run: `npm run dev`, log in, navigate to a patient with multiple analyzed documents (or upload some and let analysis run) to reach Validazione. Confirm:
1. Header (icon, title, subtitle) renders.
2. Document tabs (when more than one document) switch the active document; validated docs show a checkmark; pending/analyzing docs show a spinner tab.
3. The "analisi in corso" banner appears while analysis is running.
4. Split view: left panel shows PDF/image/text preview with the Grafica/Testo toggle (for PDF/image files), Drive download/open-external buttons (when applicable); right panel shows the collapsible Sintesi textarea, grouped parameters by category, add/remove/re-analyze all work, and the resize handle between panels still drags smoothly.
5. "Conferma e valida" toggles to "Documento confermato" (green) and back.
6. The bottom "Inizia la chat" button is disabled until all documents are validated and analysis is finished, then becomes clickable.
7. No console errors.

- [ ] **Step 9: Commit**

```bash
git add src/components/documents/DocumentValidation.tsx
git commit -m "$(cat <<'EOF'
feat(design): restyle DocumentValidation to the new design system

Visual restyle only — every handler and copy string is unchanged.
Covers all four visual sub-components together (main screen, preview
pane, parameters pane, param row) since they compose one screen that
must look consistent. AutoTextarea's resize logic is untouched.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: End-to-end verification of the Validation phase

**Files:** none (verification only)

- [ ] **Step 1: Full production build**

Run: `npm run build` — expect exit code 0, no errors/warnings mentioning `DocumentValidation.tsx`.

- [ ] **Step 2: Typecheck**

Run: `npm run lint` — expect exit code 0.

- [ ] **Step 3: Confirm no other screen was affected**

Run: `npm run dev`, log in, and click through: dashboard → upload → chat → admin → settings → wiki → knowledge graph.

Expected: only the Validazione screen changed; the rest is unaffected (chat still legacy-styled at this point in the migration).

- [ ] **Step 4: Confirm `git diff --stat` scope**

Run: `git diff --stat <plan-start-commit>..HEAD -- src/`
Expected: only `src/components/documents/DocumentValidation.tsx` appears.

- [ ] **Step 5: Mark phase complete**

No commit needed (verification-only task). Next phase per the design spec: Chat/Reasoning (`ChatPhase`).
