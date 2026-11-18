# Chat Phase Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extract and restyle the Chat/Reasoning screen — the most complex remaining inline screen in `src/App.tsx` — to the new design system, preserving every handler, state variable, and copy string exactly. Adds the "Fase 4 · <paziente>" eyebrow that the Phase Tracker phase's plan deferred to this migration.

**Architecture:** Same extract-then-restyle pattern as every prior phase. Five functions move together into `src/components/chat/ChatPhase.tsx`, because they form one cohesive rendering pipeline: `RagBadge` (RAG search-result pill), `MarkdownBody` (renders AI message markdown with clickable citation links), `ChatMessage` (a single bubble — user or AI — with persona badge, sources, RAG badge, feedback/copy/regenerate actions), `SystemNoteMessage` (the "document added mid-chat" divider), and `ChatPhase` itself (header, message list, composer). All five are restyled together in one pass for the same reason `AuthGate`'s four states and `DocumentValidation`'s four functions were: they compose one screen that must look visually consistent.

**Tech Stack:** React 19, TypeScript, Tailwind CSS v4, lucide-react icons, `react-markdown` + `remark-gfm` (unchanged, only the custom link-renderer's styling changes).

## Global Constraints

- Zero behavior change: every handler, state variable, and prop stays exactly as it is today. Only JSX structure and `className`/`style` change. `MarkdownBody`'s `ReactMarkdown`/`remarkGfm`/`urlTransform` configuration and citation-interception logic are logic, not styling — preserve them exactly, only the rendered link's visual style changes.
- Zero copy change: every user-facing string stays byte-for-byte identical.
- **The legacy `.markdown-body`/`.markdown-body-dark` CSS classes (defined in `index.html`) are explicitly OUT OF SCOPE for this phase** — they provide typography for the rendered markdown content (headings, lists, code blocks) inside AI messages. Porting that to Tailwind is a separate, larger effort; this phase restyles the chat UI chrome (bubbles, avatars, composer, badges) around the markdown content, not the markdown typography itself. Keep `className={cn("markdown-body", darkMode && "markdown-body-dark")}` exactly as-is on `MarkdownBody`'s wrapper.
- `personaTone(persona)` returns `"green" | "yellow" | "red" | "neutral"` (from `src/lib/chat/persona.ts`) — map green→emerald, yellow→amber, red→red/destructive, neutral→secondary, consistent with color groupings used in every prior phase (e.g. Upload's status badges).
- The `import("@/types").RagInfo` and `import("@/types").RagInfo` inline type references may be replaced with a proper top-level `import type { RagInfo } from "@/types";` during the extraction — same sanctioned cleanup pattern as the Upload phase's `DocumentAnalysis` import.
- The root element must use `flex-1 flex flex-col min-h-0 w-full` (matching `.didi-chatphase`'s actual mechanism: `flex: 1; display: flex; flex-direction: column; min-height: 0; width: 100%;`, `index.html:499`) — same reasoning as `NewPatientForm`'s root in the Dashboard Flow phase. Do NOT use `h-full`.
- No new npm dependencies.

---

### Task 1: Extract Chat components into `src/components/chat/ChatPhase.tsx`

**Files:**
- Create: `src/components/chat/ChatPhase.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- Produces: `export function ChatPhase({ messages, input, setInput, isProcessing, thinking, onSend, onCitationClick, onFeedback, onExportSession, onImportSession, onRegenerate, onAddFiles, webSearch, onToggleWebSearch, userRole, darkMode }: ChatPhaseProps)` — same props as today (this task; Task 2 adds one more: `patientName`). `RagBadge`, `MarkdownBody`, `ChatMessage`, `SystemNoteMessage` become private helpers in the same file (not exported). Verified during planning (`grep -rn "RagBadge\|MarkdownBody\|SystemNoteMessage\|\bChatMessage\b" src/` excluding `src/App.tsx` itself): zero matches — no naming collision anywhere else in `src/`, including the generically-named `ChatMessage`.
- Consumed by: `src/App.tsx`, which calls `<ChatPhase ... />` with the same props (call site untouched in this task).

- [ ] **Step 1: Create `src/components/chat/ChatPhase.tsx`**

Byte-for-byte move of five functions currently in `src/App.tsx` (locate with `grep -n "^function RagBadge\|^function MarkdownBody\|^function ChatMessage\|^function SystemNoteMessage\|^function ChatPhase" src/App.tsx`) — `RagBadge` (starts the block), through `ChatPhase` (ends the block, right before the `SettingsModal` section header comment):

```tsx
import { useState, useRef, useCallback, useEffect } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Search,
  AlertCircle,
  Sparkles,
  Copy,
  Check,
  ThumbsUp,
  ThumbsDown,
  RefreshCw,
  FilePlus,
  MessageSquare,
  Save,
  FileUp,
  Brain,
  Loader2,
  Paperclip,
  Send,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { formatItalianDateTime } from "@/lib/utils/format";
import { ACCEPTED_DOCUMENT_ACCEPT_ATTR } from "@/lib/utils/uploads";
import { extractPersona, personaTone } from "@/lib/chat/persona";
import type { RagInfo } from "@/types";

function RagBadge({ ragInfo }: { ragInfo: RagInfo }) {
  const map = {
    hit: {
      bg: "var(--ok-bg, rgba(34,197,94,0.12))",
      fg: "var(--ok, #16a34a)",
      icon: <Sparkles className="w-3 h-3" />,
      text:
        ragInfo.sources && ragInfo.sources.length > 0
          ? `RAG: ${ragInfo.count} passaggi da ${ragInfo.sources.join(", ")}`
          : `RAG: ${ragInfo.count} passaggi rilevanti`,
    },
    empty: {
      bg: "var(--surface-2)",
      fg: "var(--text-3)",
      icon: <Search className="w-3 h-3" />,
      text: "RAG: nessun passaggio pertinente — usato il contesto completo",
    },
    unavailable: {
      bg: "var(--warn-bg, rgba(245,158,11,0.12))",
      fg: "var(--warn, #d97706)",
      icon: <AlertCircle className="w-3 h-3" />,
      text: "RAG non disponibile (documenti non ancora indicizzati) — contesto completo",
    },
    off: { bg: "", fg: "", icon: null, text: "" },
  } as const;
  const s = map[ragInfo.status];
  return (
    <div
      className="inline-flex items-center gap-1.5 mt-2 px-2 py-1 rounded-md text-xs"
      style={{ background: s.bg, color: s.fg, fontWeight: 600 }}
      title="Esito della ricerca semantica nei documenti del paziente (RAG)"
    >
      {s.icon}
      <span>{s.text}</span>
    </div>
  );
}

// ============================================================================
// Corpo markdown di un messaggio AI: react-markdown + gfm con i link
// `citation:` intercettati e resi cliccabili.
// ============================================================================
function MarkdownBody({
  body,
  darkMode,
  onCitationClick,
}: {
  body: string;
  darkMode: boolean;
  onCitationClick: (target: string) => void;
}) {
  return (
    <div className={cn("markdown-body", darkMode && "markdown-body-dark")}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        // IMPORTANTE: di default react-markdown sanitizza gli URL e trasforma lo
        // schema custom `citation:` in stringa vuota → il link cadeva nel ramo
        // default (target=_blank href vuoto) aprendo una nuova scheda sulla home.
        // urlTransform identità preserva `citation:` così l'intercettiamo noi.
        urlTransform={(url) => url}
        components={{
          a: ({ href, children }) => {
            // Link citazione: intercetta e apre la preview invece di navigare.
            if (href && href.startsWith("citation:")) {
              const target = decodeURIComponent(href.slice("citation:".length));
              return (
                <button
                  type="button"
                  className="didi-citation-link"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onCitationClick(target);
                  }}
                >
                  {children}
                </button>
              );
            }
            // Solo i link http(s) reali aprono una nuova scheda; gli altri sono inerti.
            const isExternal = !!href && /^https?:\/\//i.test(href);
            if (!isExternal) {
              return <span>{children}</span>;
            }
            return (
              <a href={href} target="_blank" rel="noreferrer">
                {children}
              </a>
            );
          },
        }}
      >
        {body}
      </ReactMarkdown>
    </div>
  );
}

// ============================================================================
// Singolo messaggio chat: markdown (react-markdown + gfm), citazioni cliccabili,
// copia, e feedback (pollice su/giù) per i messaggi del modello.
// ============================================================================
function ChatMessage({
  message,
  index,
  darkMode,
  onCitationClick,
  onFeedback,
  onRegenerate,
}: {
  message: {
    role: string;
    text: string;
    sources?: Array<{ title?: string; uri?: string }>;
    ragInfo?: RagInfo;
    retryable?: boolean;
  };
  index: number;
  darkMode: boolean;
  onCitationClick: (target: string) => void;
  onFeedback: (messageIndex: number, rating: "positive" | "negative") => void;
  onRegenerate?: () => void;
}) {
  const isUser = message.role === "user";
  const [copied, setCopied] = useState(false);
  const [rated, setRated] = useState<"positive" | "negative" | null>(null);

  // Separa il marcatore [[PERSONA: ...]] dal corpo: il badge lo mostra, il testo no.
  const { persona, body } = extractPersona(message.text);

  const handleCopy = useCallback(() => {
    // Copia il testo "pulito" (senza persona e senza i marcatori citation: dei link).
    const plain = body.replace(/\[([^\]]+)\]\(citation:[^)]+\)/g, "$1");
    navigator.clipboard?.writeText(plain).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      },
      () => {},
    );
  }, [body]);

  return (
    <div style={{ display: "flex", justifyContent: isUser ? "flex-end" : "flex-start" }}>
      <div
        className={cn("didi-bubble", isUser ? "didi-bubble-user" : "didi-bubble-ai")}
        style={{ padding: "11px 15px", maxWidth: "84%", lineHeight: 1.65, boxShadow: "var(--sh-sm)" }}
      >
      {/* Badge persona attiva (solo messaggi AI): verde=Coach, giallo=Socratic, rosso=Red Team */}
      {!isUser && persona && (
        <div className="mb-2">
          <span className={cn("didi-persona-badge", `didi-persona-badge--${personaTone(persona)}`)}>
            {persona}
          </span>
        </div>
      )}
      <MarkdownBody body={body} darkMode={darkMode} onCitationClick={onCitationClick} />

      {message.sources && message.sources.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {message.sources.slice(0, 6).map((s, j) => (
            <a
              key={j}
              href={s.uri || "#"}
              target="_blank"
              rel="noreferrer"
              className="didi-badge didi-b-acc"
              style={{ textDecoration: "none" }}
            >
              📎 {s.title || "Fonte"}
            </a>
          ))}
        </div>
      )}

      {/* Feedback RAG: indica se la ricerca nei documenti ha trovato passaggi rilevanti */}
      {!isUser && message.ragInfo && message.ragInfo.status !== "off" && (
        <RagBadge ragInfo={message.ragInfo} />
      )}

      {/* Pulsante "Riprova" per errori AI retryable (più visibile delle azioni normali) */}
      {!isUser && message.retryable && onRegenerate && (
        <button
          className="didi-btn didi-btn-pri didi-btn-sm mt-2"
          onClick={onRegenerate}
          style={{ fontSize: 12, gap: 5 }}
        >
          <RefreshCw className="w-3.5 h-3.5" /> Riprova
        </button>
      )}

      {/* Azioni messaggio: solo sui messaggi del modello (le bolle utente restano pulite) */}
      {!isUser && !message.retryable && (
      <div className="flex items-center gap-1 mt-2">
        <button className="didi-msg-act" onClick={handleCopy} title="Copia messaggio">
          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
        </button>
        {!isUser && !message.retryable && (
          <>
            <button
              className="didi-msg-act"
              style={{ color: rated === "positive" ? "var(--success, #22c55e)" : undefined }}
              onClick={() => {
                setRated("positive");
                onFeedback(index, "positive");
              }}
              title="Risposta utile"
            >
              <ThumbsUp className="w-3.5 h-3.5" />
            </button>
            <button
              className="didi-msg-act"
              style={{ color: rated === "negative" ? "var(--danger, #ef4444)" : undefined }}
              onClick={() => {
                setRated("negative");
                onFeedback(index, "negative");
              }}
              title="Risposta non utile"
            >
              <ThumbsDown className="w-3.5 h-3.5" />
            </button>
            {onRegenerate && (
              <button className="didi-msg-act" onClick={onRegenerate} title="Rigenera risposta">
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            )}
          </>
        )}
      </div>
      )}
      </div>
    </div>
  );
}

// ============================================================================
// Nota di sistema: evento della sessione (documento aggiunto a chat in corso).
// Non è una bolla — non l'ha scritta né l'utente né il modello — quindi si disegna
// come riga separatrice, centrata e discreta. Il testo inviato al modello è un altro
// (message.text): qui si rende solo l'informazione utile all'occhio.
// ============================================================================
function SystemNoteMessage({ files, at }: { files: string[]; at?: string }) {
  const quando = at ? formatItalianDateTime(new Date(at)) : "";
  return (
    <div className="flex items-center gap-2 my-1 px-3 py-2 rounded-lg text-xs"
      style={{ background: "var(--bg-2)", color: "var(--text-2)", border: "1px dashed var(--border)" }}>
      <FilePlus className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
      <span>
        {files.length === 1 ? "Documento aggiunto: " : `${files.length} documenti aggiunti: `}
        <span className="font-semibold" style={{ color: "var(--text)" }}>{files.join(", ")}</span>
        {quando && <span style={{ color: "var(--text-3)" }}> — {quando}</span>}
      </span>
    </div>
  );
}

// ============================================================================
// Chat Phase — bubble user / AI con markdown formatting
// ============================================================================

export function ChatPhase({
  messages,
  input,
  setInput,
  isProcessing,
  thinking,
  onSend,
  onCitationClick,
  onFeedback,
  onExportSession,
  onImportSession,
  onRegenerate,
  onAddFiles,
  webSearch,
  onToggleWebSearch,
  userRole,
  darkMode,
}: {
  messages: Array<{
    role: string;
    text: string;
    sources?: Array<{ title?: string; uri?: string }>;
    kind?: "system-note";
    noteFiles?: string[];
    noteAt?: string;
  }>;
  input: string;
  setInput: (v: string) => void;
  isProcessing: boolean;
  thinking: boolean;
  onSend: (text: string) => Promise<void>;
  onCitationClick: (target: string) => void;
  onFeedback: (messageIndex: number, rating: "positive" | "negative") => void;
  onExportSession: () => void;
  onImportSession: (file: File) => void;
  onRegenerate: () => void;
  onAddFiles: (files: FileList | File[]) => void;
  webSearch: boolean;
  onToggleWebSearch: () => void;
  userRole: string;
  darkMode: boolean;
}) {
  const importInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const lastModelIndex = messages.map((m) => m.role).lastIndexOf("model");
  const chatEndRef = useRef<HTMLDivElement>(null);
  const lastSendRef = useRef(0);
  const MIN_SEND_INTERVAL = 1500; // debounce sicurezza

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, thinking]);

  const handleSend = useCallback(() => {
    const now = Date.now();
    if (isProcessing || !input.trim() || now - lastSendRef.current < MIN_SEND_INTERVAL) return;
    lastSendRef.current = now;
    onSend(input);
  }, [input, isProcessing, onSend]);

  return (
    <div className="didi-chatphase">
      <div className="flex items-center gap-3 mb-3 didi-chat-hd">
        <div className="didi-hdr-logo-icon" style={{ background: "var(--accent)" }}>
          <MessageSquare className="w-5 h-5" />
        </div>
        <h1 className="text-2xl font-extrabold flex-1" style={{ color: "var(--text)" }}>
          Chat
        </h1>
        <button className="didi-btn didi-btn-ghost didi-btn-sm" onClick={onExportSession} title="Esporta sessione (ZIP)">
          <Save className="w-3.5 h-3.5" /> Esporta
        </button>
        <button
          className="didi-btn didi-btn-ghost didi-btn-sm"
          onClick={() => importInputRef.current?.click()}
          title="Importa sessione (ZIP)"
        >
          <FileUp className="w-3.5 h-3.5" /> Importa
        </button>
        <input
          ref={importInputRef}
          type="file"
          accept=".zip"
          style={{ display: "none" }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onImportSession(f);
            e.target.value = "";
          }}
        />
      </div>

      <div className="didi-chat-scroll space-y-3">
        {messages.length === 0 && (
          <div className="didi-card p-10 text-center">
            <Brain className="w-10 h-10 mx-auto mb-3" style={{ color: "var(--accent)" }} />
            <h3 className="font-bold text-lg" style={{ color: "var(--text)" }}>
              {userRole === "medico" ? "Pronto per il ragionamento clinico" : "Pronto per l'analisi legale"}
            </h3>
            <p className="text-sm mt-1" style={{ color: "var(--text-2)" }}>
              {userRole === "medico"
                ? "Descrivi il caso clinico o fai una domanda sui documenti caricati."
                : "Descrivi il caso o chiedi un'analisi della documentazione."}
            </p>
          </div>
        )}

        {messages.map((m, i) =>
          m.kind === "system-note" ? (
            <SystemNoteMessage key={i} files={m.noteFiles || []} at={m.noteAt} />
          ) : (
            <ChatMessage
              key={i}
              message={m}
              index={i}
              darkMode={darkMode}
              onCitationClick={onCitationClick}
              onFeedback={onFeedback}
              onRegenerate={i === lastModelIndex && !isProcessing ? onRegenerate : undefined}
            />
          ),
        )}

        {thinking && (
          <div className="didi-bubble didi-bubble-ai" style={{ padding: "12px 16px" }}>
            <div className="flex items-center gap-2" style={{ color: "var(--text-2)" }}>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span className="text-sm">Sto pensando...</span>
            </div>
          </div>
        )}

        <div ref={chatEndRef} />
      </div>

      {/* Input area — con allegato (graffetta) e drag-and-drop documenti.
          .didi-chat-composer sta FUORI dall'area messaggi scrollabile (fratello di
          .didi-chat-scroll): nessuna bolla può quindi sbucargli sotto/dietro. */}
      <div
        className={cn("didi-chat-composer flex items-center gap-2", dragOver && "didi-chat-drop-over")}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (e.dataTransfer.files?.length) onAddFiles(e.dataTransfer.files);
        }}
      >
        {/* Allega documenti (graffetta) → validazione, poi ripresa chat */}
        <button
          className="didi-btn didi-btn-md"
          style={{ background: "var(--surface-2)", color: "var(--text-2)" }}
          onClick={() => docInputRef.current?.click()}
          disabled={isProcessing}
          title="Allega documenti (passeranno dalla validazione)"
        >
          <Paperclip className="w-4 h-4" />
        </button>
        <input
          ref={docInputRef}
          type="file"
          multiple
          accept={ACCEPTED_DOCUMENT_ACCEPT_ATTR}
          style={{ display: "none" }}
          onChange={(e) => {
            if (e.target.files?.length) onAddFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <button
          className="didi-btn didi-btn-md"
          style={{
            background: webSearch ? "var(--accent)" : "var(--surface-2)",
            color: webSearch ? "#fff" : "var(--text-2)",
          }}
          onClick={onToggleWebSearch}
          title={webSearch ? "Ricerca web attiva (Google Search)" : "Attiva ricerca web"}
        >
          <Search className="w-4 h-4" />
        </button>
        <input
          type="text"
          className="didi-inp"
          placeholder={
            dragOver
              ? "Rilascia qui i documenti…"
              : webSearch
                ? "Cerca sul web e nei documenti..."
                : "Scrivi un messaggio o trascina qui un documento..."
          }
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
          disabled={isProcessing}
        />
        <button
          className="didi-btn didi-btn-pri didi-btn-md"
          disabled={isProcessing || !input.trim()}
          onClick={handleSend}
        >
          <Send className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
```

This step-1 code block is a pure move (plus the sanctioned `RagInfo` type-import cleanup) — still uses legacy `didi-*` classes and `var(--...)` inline styles throughout. That's intentional; the restyle is Task 2.

- [ ] **Step 2: Remove the five moved functions from `src/App.tsx`**

Delete from `function RagBadge({...` through the end of `function ChatPhase({...} ... }` (its closing `}`), including the two section-header comment blocks in between (`// Corpo markdown...`, `// Singolo messaggio chat...`, `// Nota di sistema...`, `// Chat Phase...`) — they all move with their functions. Locate exact boundaries with `grep -n "^function RagBadge\|^function SettingsModal\|^// ====" src/App.tsx` (the block ends right before the `SettingsModal` section header comment).

- [ ] **Step 3: Add the import and check for now-unused icons/utilities in `src/App.tsx`**

Add the import (near the other component imports):

```tsx
import { ChatPhase } from "@/components/chat/ChatPhase";
```

The moved functions used these from `src/App.tsx`'s shared imports: icons `Search`, `AlertCircle`, `Sparkles`, `Copy`, `Check`, `ThumbsUp`, `ThumbsDown`, `RefreshCw`, `FilePlus`, `MessageSquare`, `Save`, `FileUp`, `Brain`, `Loader2`, `Paperclip`, `Send`; and `ReactMarkdown`, `remarkGfm`, `formatItalianDateTime`, `extractPersona`, `personaTone`.

`ReactMarkdown`/`remarkGfm` are definitely now dead in `src/App.tsx` — verified during planning (`grep -n "ReactMarkdown\|remarkGfm" src/App.tsx`): their only usages besides the import lines were inside `MarkdownBody`, which just moved. Remove both imports.

For the icons and the three `@/lib/chat/*`/`@/lib/utils/format` utilities, check each for remaining usage elsewhere in `src/App.tsx` (same method as every prior extraction task — grep each name; if its only remaining match is the import line itself, remove it). Several of these icons (`Search`, `RefreshCw`, `Loader2`, `Check`, `FileUp`) are very likely still used elsewhere in the file — several modals remain inline in `App.tsx` (`SettingsModal`, `LibraryModal`, `KnowledgeMapModal`, `PatientInfoModal`, `CitationPreviewModal`, `ChangePasswordModal`, `ToastContainer`, `ConfirmDialogComponent`) and may reference several of these icons — verify with grep rather than assuming either way.

- [ ] **Step 4: Verify typecheck, build, and zero behavior change**

Run: `npm run lint` — expect exit code 0.
Run: `npm run build` — expect exit code 0.
Run: `npm run dev`, log in, open a patient's chat, send a message, confirm the message list, composer, attach/web-search buttons, and (if reachable) copy/feedback/regenerate actions all render and behave exactly as before — this task is a pure code move.

- [ ] **Step 5: Commit**

```bash
git add src/components/chat/ChatPhase.tsx src/App.tsx
git commit -m "$(cat <<'EOF'
refactor(chat): extract ChatPhase and its helpers into their own file

Pure move (RagBadge, MarkdownBody, ChatMessage, SystemNoteMessage,
ChatPhase), no behavior or visual change. Replaced two inline
import("@/types").RagInfo references with a top-level type import as
part of moving the code to its own file.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: Restyle the Chat screen to the new design system

**Files:**
- Modify: `src/components/chat/ChatPhase.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- `ChatPhase` gains one new prop: `patientName: string` (additive, for the "Fase 4" eyebrow — same pattern as `DocumentValidation`'s `patientName` prop from the Phase Tracker phase).

- [ ] **Step 1: Replace the imports**

Current (from Task 1):

```tsx
import { useState, useRef, useCallback, useEffect } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Search,
  AlertCircle,
  Sparkles,
  Copy,
  Check,
  ThumbsUp,
  ThumbsDown,
  RefreshCw,
  FilePlus,
  MessageSquare,
  Save,
  FileUp,
  Brain,
  Loader2,
  Paperclip,
  Send,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { formatItalianDateTime } from "@/lib/utils/format";
import { ACCEPTED_DOCUMENT_ACCEPT_ATTR } from "@/lib/utils/uploads";
import { extractPersona, personaTone } from "@/lib/chat/persona";
import type { RagInfo } from "@/types";
```

Replace with (adds `ddsSerif`):

```tsx
import { useState, useRef, useCallback, useEffect } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Search,
  AlertCircle,
  Sparkles,
  Copy,
  Check,
  ThumbsUp,
  ThumbsDown,
  RefreshCw,
  FilePlus,
  MessageSquare,
  Save,
  FileUp,
  Brain,
  Loader2,
  Paperclip,
  Send,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { formatItalianDateTime } from "@/lib/utils/format";
import { ACCEPTED_DOCUMENT_ACCEPT_ATTR } from "@/lib/utils/uploads";
import { extractPersona, personaTone } from "@/lib/chat/persona";
import type { RagInfo } from "@/types";
import { ddsSerif } from "@/lib/utils/fonts";
```

- [ ] **Step 2: Replace `RagBadge`'s `return` statement**

Current:

```tsx
  const s = map[ragInfo.status];
  return (
    <div
      className="inline-flex items-center gap-1.5 mt-2 px-2 py-1 rounded-md text-xs"
      style={{ background: s.bg, color: s.fg, fontWeight: 600 }}
      title="Esito della ricerca semantica nei documenti del paziente (RAG)"
    >
      {s.icon}
      <span>{s.text}</span>
    </div>
  );
}
```

Replace the whole function (the `map` object's keys change from `bg`/`fg` to `className`, plus the return statement) with:

```tsx
function RagBadge({ ragInfo }: { ragInfo: RagInfo }) {
  const map = {
    hit: {
      className: "bg-emerald-50 text-emerald-700",
      icon: <Sparkles className="w-3 h-3" />,
      text:
        ragInfo.sources && ragInfo.sources.length > 0
          ? `RAG: ${ragInfo.count} passaggi da ${ragInfo.sources.join(", ")}`
          : `RAG: ${ragInfo.count} passaggi rilevanti`,
    },
    empty: {
      className: "bg-secondary text-muted-foreground",
      icon: <Search className="w-3 h-3" />,
      text: "RAG: nessun passaggio pertinente — usato il contesto completo",
    },
    unavailable: {
      className: "bg-amber-50 text-amber-700",
      icon: <AlertCircle className="w-3 h-3" />,
      text: "RAG non disponibile (documenti non ancora indicizzati) — contesto completo",
    },
    off: { className: "", icon: null, text: "" },
  } as const;
  const s = map[ragInfo.status];
  return (
    <div
      className={cn("inline-flex items-center gap-1.5 mt-2 px-2.5 py-1 rounded-full text-[11px] font-medium", s.className)}
      title="Esito della ricerca semantica nei documenti del paziente (RAG)"
    >
      {s.icon}
      <span>{s.text}</span>
    </div>
  );
}
```

- [ ] **Step 3: Restyle `MarkdownBody`'s link renderer**

Current (inside the `components={{ a: ({ href, children }) => { ... } }}` block):

```tsx
            if (href && href.startsWith("citation:")) {
              const target = decodeURIComponent(href.slice("citation:".length));
              return (
                <button
                  type="button"
                  className="didi-citation-link"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onCitationClick(target);
                  }}
                >
                  {children}
                </button>
              );
            }
            // Solo i link http(s) reali aprono una nuova scheda; gli altri sono inerti.
            const isExternal = !!href && /^https?:\/\//i.test(href);
            if (!isExternal) {
              return <span>{children}</span>;
            }
            return (
              <a href={href} target="_blank" rel="noreferrer">
                {children}
              </a>
            );
```

Replace with:

```tsx
            if (href && href.startsWith("citation:")) {
              const target = decodeURIComponent(href.slice("citation:".length));
              return (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-primary bg-accent hover:bg-accent/70 px-1.5 py-0.5 rounded-md transition-colors"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onCitationClick(target);
                  }}
                >
                  {children}
                </button>
              );
            }
            // Solo i link http(s) reali aprono una nuova scheda; gli altri sono inerti.
            const isExternal = !!href && /^https?:\/\//i.test(href);
            if (!isExternal) {
              return <span>{children}</span>;
            }
            return (
              <a href={href} target="_blank" rel="noreferrer" className="text-primary underline hover:text-primary/80">
                {children}
              </a>
            );
```

(The rest of `MarkdownBody` — `className={cn("markdown-body", darkMode && "markdown-body-dark")}`, the `ReactMarkdown` element's props — is unchanged per the Global Constraints.)

- [ ] **Step 4: Replace `ChatMessage`'s `return` statement**

Current (the whole `return (...)` block):

```tsx
  return (
    <div style={{ display: "flex", justifyContent: isUser ? "flex-end" : "flex-start" }}>
      <div
        className={cn("didi-bubble", isUser ? "didi-bubble-user" : "didi-bubble-ai")}
        style={{ padding: "11px 15px", maxWidth: "84%", lineHeight: 1.65, boxShadow: "var(--sh-sm)" }}
      >
      {/* Badge persona attiva (solo messaggi AI): verde=Coach, giallo=Socratic, rosso=Red Team */}
      {!isUser && persona && (
        <div className="mb-2">
          <span className={cn("didi-persona-badge", `didi-persona-badge--${personaTone(persona)}`)}>
            {persona}
          </span>
        </div>
      )}
      <MarkdownBody body={body} darkMode={darkMode} onCitationClick={onCitationClick} />

      {message.sources && message.sources.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {message.sources.slice(0, 6).map((s, j) => (
            <a
              key={j}
              href={s.uri || "#"}
              target="_blank"
              rel="noreferrer"
              className="didi-badge didi-b-acc"
              style={{ textDecoration: "none" }}
            >
              📎 {s.title || "Fonte"}
            </a>
          ))}
        </div>
      )}

      {/* Feedback RAG: indica se la ricerca nei documenti ha trovato passaggi rilevanti */}
      {!isUser && message.ragInfo && message.ragInfo.status !== "off" && (
        <RagBadge ragInfo={message.ragInfo} />
      )}

      {/* Pulsante "Riprova" per errori AI retryable (più visibile delle azioni normali) */}
      {!isUser && message.retryable && onRegenerate && (
        <button
          className="didi-btn didi-btn-pri didi-btn-sm mt-2"
          onClick={onRegenerate}
          style={{ fontSize: 12, gap: 5 }}
        >
          <RefreshCw className="w-3.5 h-3.5" /> Riprova
        </button>
      )}

      {/* Azioni messaggio: solo sui messaggi del modello (le bolle utente restano pulite) */}
      {!isUser && !message.retryable && (
      <div className="flex items-center gap-1 mt-2">
        <button className="didi-msg-act" onClick={handleCopy} title="Copia messaggio">
          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
        </button>
        {!isUser && !message.retryable && (
          <>
            <button
              className="didi-msg-act"
              style={{ color: rated === "positive" ? "var(--success, #22c55e)" : undefined }}
              onClick={() => {
                setRated("positive");
                onFeedback(index, "positive");
              }}
              title="Risposta utile"
            >
              <ThumbsUp className="w-3.5 h-3.5" />
            </button>
            <button
              className="didi-msg-act"
              style={{ color: rated === "negative" ? "var(--danger, #ef4444)" : undefined }}
              onClick={() => {
                setRated("negative");
                onFeedback(index, "negative");
              }}
              title="Risposta non utile"
            >
              <ThumbsDown className="w-3.5 h-3.5" />
            </button>
            {onRegenerate && (
              <button className="didi-msg-act" onClick={onRegenerate} title="Rigenera risposta">
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            )}
          </>
        )}
      </div>
      )}
      </div>
    </div>
  );
```

Replace with:

```tsx
  return (
    <div className={cn("flex", isUser ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[84%] px-4 py-3 rounded-2xl text-[13px] leading-relaxed",
          isUser
            ? "bg-primary text-primary-foreground rounded-tr-sm"
            : "bg-card border border-border text-foreground rounded-tl-sm shadow-sm",
        )}
      >
        {/* Badge persona attiva (solo messaggi AI): verde=Coach, giallo=Socratic, rosso=Red Team */}
        {!isUser && persona && (
          <div className="mb-2">
            <span
              className={cn(
                "inline-flex items-center text-[10px] font-semibold px-2 py-0.5 rounded-full",
                personaTone(persona) === "green"
                  ? "bg-emerald-50 text-emerald-700"
                  : personaTone(persona) === "yellow"
                    ? "bg-amber-50 text-amber-700"
                    : personaTone(persona) === "red"
                      ? "bg-red-50 text-red-700"
                      : "bg-secondary text-muted-foreground",
              )}
            >
              {persona}
            </span>
          </div>
        )}
        <MarkdownBody body={body} darkMode={darkMode} onCitationClick={onCitationClick} />

        {message.sources && message.sources.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {message.sources.slice(0, 6).map((s, j) => (
              <a
                key={j}
                href={s.uri || "#"}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-medium text-primary bg-accent px-2 py-1 rounded-lg no-underline hover:bg-accent/70 transition-colors"
              >
                📎 {s.title || "Fonte"}
              </a>
            ))}
          </div>
        )}

        {/* Feedback RAG: indica se la ricerca nei documenti ha trovato passaggi rilevanti */}
        {!isUser && message.ragInfo && message.ragInfo.status !== "off" && (
          <RagBadge ragInfo={message.ragInfo} />
        )}

        {/* Pulsante "Riprova" per errori AI retryable (più visibile delle azioni normali) */}
        {!isUser && message.retryable && onRegenerate && (
          <button
            onClick={onRegenerate}
            className="flex items-center gap-1.5 px-3 py-1.5 mt-2 bg-primary text-primary-foreground rounded-lg text-[12px] font-medium hover:bg-primary/90 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Riprova
          </button>
        )}

        {/* Azioni messaggio: solo sui messaggi del modello (le bolle utente restano pulite) */}
        {!isUser && !message.retryable && (
          <div className="flex items-center gap-1 mt-2">
            <button
              onClick={handleCopy}
              title="Copia messaggio"
              className="w-[26px] h-[26px] rounded-lg inline-flex items-center justify-center text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
            <button
              onClick={() => {
                setRated("positive");
                onFeedback(index, "positive");
              }}
              title="Risposta utile"
              className={cn(
                "w-[26px] h-[26px] rounded-lg inline-flex items-center justify-center transition-colors",
                rated === "positive" ? "text-emerald-600" : "text-muted-foreground hover:bg-secondary hover:text-foreground",
              )}
            >
              <ThumbsUp className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => {
                setRated("negative");
                onFeedback(index, "negative");
              }}
              title="Risposta non utile"
              className={cn(
                "w-[26px] h-[26px] rounded-lg inline-flex items-center justify-center transition-colors",
                rated === "negative" ? "text-destructive" : "text-muted-foreground hover:bg-secondary hover:text-foreground",
              )}
            >
              <ThumbsDown className="w-3.5 h-3.5" />
            </button>
            {onRegenerate && (
              <button
                onClick={onRegenerate}
                title="Rigenera risposta"
                className="w-[26px] h-[26px] rounded-lg inline-flex items-center justify-center text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
```

Note: every `onClick`/`onFeedback`/`onRegenerate` call keeps the exact same arguments (`index, "positive"`, `index, "negative"`, no-arg `onRegenerate()`, no-arg `handleCopy()`) — only the JSX structure/classNames changed, and the outer two nested `<div>`s collapsed into one `<div className="flex ...">` wrapping a single bubble `<div>` (removing the redundant inline `style={{display:"flex",...}}` wrapper in favor of the `flex`/`justify-end`/`justify-start` Tailwind classes — same visual result, cleaner markup).

- [ ] **Step 5: Replace `SystemNoteMessage`'s `return` statement**

Current:

```tsx
  return (
    <div className="flex items-center gap-2 my-1 px-3 py-2 rounded-lg text-xs"
      style={{ background: "var(--bg-2)", color: "var(--text-2)", border: "1px dashed var(--border)" }}>
      <FilePlus className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
      <span>
        {files.length === 1 ? "Documento aggiunto: " : `${files.length} documenti aggiunti: `}
        <span className="font-semibold" style={{ color: "var(--text)" }}>{files.join(", ")}</span>
        {quando && <span style={{ color: "var(--text-3)" }}> — {quando}</span>}
      </span>
    </div>
  );
```

Replace with:

```tsx
  return (
    <div className="flex items-center gap-2 my-1 px-3 py-2 rounded-lg text-[11px] bg-secondary/50 text-muted-foreground border border-dashed border-border">
      <FilePlus className="w-3.5 h-3.5 shrink-0 text-primary" />
      <span>
        {files.length === 1 ? "Documento aggiunto: " : `${files.length} documenti aggiunti: `}
        <span className="font-semibold text-foreground">{files.join(", ")}</span>
        {quando && <span className="text-muted-foreground/70"> — {quando}</span>}
      </span>
    </div>
  );
```

- [ ] **Step 6: Replace `ChatPhase`'s props type, function signature, and `return` statement**

Current signature:

```tsx
export function ChatPhase({
  messages,
  input,
  setInput,
  isProcessing,
  thinking,
  onSend,
  onCitationClick,
  onFeedback,
  onExportSession,
  onImportSession,
  onRegenerate,
  onAddFiles,
  webSearch,
  onToggleWebSearch,
  userRole,
  darkMode,
}: {
```

Replace with (adds `patientName` before `userRole`):

```tsx
export function ChatPhase({
  messages,
  input,
  setInput,
  isProcessing,
  thinking,
  onSend,
  onCitationClick,
  onFeedback,
  onExportSession,
  onImportSession,
  onRegenerate,
  onAddFiles,
  webSearch,
  onToggleWebSearch,
  patientName,
  userRole,
  darkMode,
}: {
```

Current type block's `userRole` line:

```tsx
  webSearch: boolean;
  onToggleWebSearch: () => void;
  userRole: string;
  darkMode: boolean;
```

Replace with:

```tsx
  webSearch: boolean;
  onToggleWebSearch: () => void;
  patientName: string;
  userRole: string;
  darkMode: boolean;
```

Current `return (...)` block:

```tsx
  return (
    <div className="didi-chatphase">
      <div className="flex items-center gap-3 mb-3 didi-chat-hd">
        <div className="didi-hdr-logo-icon" style={{ background: "var(--accent)" }}>
          <MessageSquare className="w-5 h-5" />
        </div>
        <h1 className="text-2xl font-extrabold flex-1" style={{ color: "var(--text)" }}>
          Chat
        </h1>
        <button className="didi-btn didi-btn-ghost didi-btn-sm" onClick={onExportSession} title="Esporta sessione (ZIP)">
          <Save className="w-3.5 h-3.5" /> Esporta
        </button>
        <button
          className="didi-btn didi-btn-ghost didi-btn-sm"
          onClick={() => importInputRef.current?.click()}
          title="Importa sessione (ZIP)"
        >
          <FileUp className="w-3.5 h-3.5" /> Importa
        </button>
        <input
          ref={importInputRef}
          type="file"
          accept=".zip"
          style={{ display: "none" }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onImportSession(f);
            e.target.value = "";
          }}
        />
      </div>

      <div className="didi-chat-scroll space-y-3">
        {messages.length === 0 && (
          <div className="didi-card p-10 text-center">
            <Brain className="w-10 h-10 mx-auto mb-3" style={{ color: "var(--accent)" }} />
            <h3 className="font-bold text-lg" style={{ color: "var(--text)" }}>
              {userRole === "medico" ? "Pronto per il ragionamento clinico" : "Pronto per l'analisi legale"}
            </h3>
            <p className="text-sm mt-1" style={{ color: "var(--text-2)" }}>
              {userRole === "medico"
                ? "Descrivi il caso clinico o fai una domanda sui documenti caricati."
                : "Descrivi il caso o chiedi un'analisi della documentazione."}
            </p>
          </div>
        )}

        {messages.map((m, i) =>
          m.kind === "system-note" ? (
            <SystemNoteMessage key={i} files={m.noteFiles || []} at={m.noteAt} />
          ) : (
            <ChatMessage
              key={i}
              message={m}
              index={i}
              darkMode={darkMode}
              onCitationClick={onCitationClick}
              onFeedback={onFeedback}
              onRegenerate={i === lastModelIndex && !isProcessing ? onRegenerate : undefined}
            />
          ),
        )}

        {thinking && (
          <div className="didi-bubble didi-bubble-ai" style={{ padding: "12px 16px" }}>
            <div className="flex items-center gap-2" style={{ color: "var(--text-2)" }}>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span className="text-sm">Sto pensando...</span>
            </div>
          </div>
        )}

        <div ref={chatEndRef} />
      </div>

      {/* Input area — con allegato (graffetta) e drag-and-drop documenti.
          .didi-chat-composer sta FUORI dall'area messaggi scrollabile (fratello di
          .didi-chat-scroll): nessuna bolla può quindi sbucargli sotto/dietro. */}
      <div
        className={cn("didi-chat-composer flex items-center gap-2", dragOver && "didi-chat-drop-over")}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (e.dataTransfer.files?.length) onAddFiles(e.dataTransfer.files);
        }}
      >
        {/* Allega documenti (graffetta) → validazione, poi ripresa chat */}
        <button
          className="didi-btn didi-btn-md"
          style={{ background: "var(--surface-2)", color: "var(--text-2)" }}
          onClick={() => docInputRef.current?.click()}
          disabled={isProcessing}
          title="Allega documenti (passeranno dalla validazione)"
        >
          <Paperclip className="w-4 h-4" />
        </button>
        <input
          ref={docInputRef}
          type="file"
          multiple
          accept={ACCEPTED_DOCUMENT_ACCEPT_ATTR}
          style={{ display: "none" }}
          onChange={(e) => {
            if (e.target.files?.length) onAddFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <button
          className="didi-btn didi-btn-md"
          style={{
            background: webSearch ? "var(--accent)" : "var(--surface-2)",
            color: webSearch ? "#fff" : "var(--text-2)",
          }}
          onClick={onToggleWebSearch}
          title={webSearch ? "Ricerca web attiva (Google Search)" : "Attiva ricerca web"}
        >
          <Search className="w-4 h-4" />
        </button>
        <input
          type="text"
          className="didi-inp"
          placeholder={
            dragOver
              ? "Rilascia qui i documenti…"
              : webSearch
                ? "Cerca sul web e nei documenti..."
                : "Scrivi un messaggio o trascina qui un documento..."
          }
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
          disabled={isProcessing}
        />
        <button
          className="didi-btn didi-btn-pri didi-btn-md"
          disabled={isProcessing || !input.trim()}
          onClick={handleSend}
        >
          <Send className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
```

Replace with:

```tsx
  return (
    <div className="flex-1 flex flex-col min-h-0 w-full">
      <div className="flex items-center gap-3 px-6 py-4 border-b border-border bg-background shrink-0">
        <div className="w-8 h-8 rounded-xl bg-accent flex items-center justify-center shrink-0">
          <MessageSquare className="w-4 h-4 text-primary" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-[11px] text-muted-foreground mb-0.5">Fase 4 · {patientName || "Nuovo paziente"}</p>
          <h1 className="text-[17px] font-semibold text-foreground" style={ddsSerif}>
            Chat
          </h1>
        </div>
        <button
          onClick={onExportSession}
          title="Esporta sessione (ZIP)"
          className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-[12px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
        >
          <Save className="w-3.5 h-3.5" /> Esporta
        </button>
        <button
          onClick={() => importInputRef.current?.click()}
          title="Importa sessione (ZIP)"
          className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-[12px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
        >
          <FileUp className="w-3.5 h-3.5" /> Importa
        </button>
        <input
          ref={importInputRef}
          type="file"
          accept=".zip"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onImportSession(f);
            e.target.value = "";
          }}
        />
      </div>

      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-3">
        {messages.length === 0 && (
          <div className="bg-card rounded-2xl border border-border shadow-sm p-10 text-center">
            <Brain className="w-9 h-9 mx-auto mb-3 text-primary" />
            <h3 className="text-[15px] font-semibold text-foreground">
              {userRole === "medico" ? "Pronto per il ragionamento clinico" : "Pronto per l'analisi legale"}
            </h3>
            <p className="text-[13px] text-muted-foreground mt-1">
              {userRole === "medico"
                ? "Descrivi il caso clinico o fai una domanda sui documenti caricati."
                : "Descrivi il caso o chiedi un'analisi della documentazione."}
            </p>
          </div>
        )}

        {messages.map((m, i) =>
          m.kind === "system-note" ? (
            <SystemNoteMessage key={i} files={m.noteFiles || []} at={m.noteAt} />
          ) : (
            <ChatMessage
              key={i}
              message={m}
              index={i}
              darkMode={darkMode}
              onCitationClick={onCitationClick}
              onFeedback={onFeedback}
              onRegenerate={i === lastModelIndex && !isProcessing ? onRegenerate : undefined}
            />
          ),
        )}

        {thinking && (
          <div className="max-w-[84%] px-4 py-3 rounded-2xl bg-card border border-border shadow-sm rounded-tl-sm">
            <div className="flex items-center gap-2 text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span className="text-[13px]">Sto pensando...</span>
            </div>
          </div>
        )}

        <div ref={chatEndRef} />
      </div>

      {/* Input area — con allegato (graffetta) e drag-and-drop documenti. Sta FUORI
          dall'area messaggi scrollabile (fratello del div sopra): nessuna bolla può
          quindi sbucargli sotto/dietro. */}
      <div
        className={cn(
          "flex items-center gap-2 px-6 py-4 border-t border-border bg-background shrink-0 transition-colors",
          dragOver && "bg-accent/40",
        )}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (e.dataTransfer.files?.length) onAddFiles(e.dataTransfer.files);
        }}
      >
        {/* Allega documenti (graffetta) → validazione, poi ripresa chat */}
        <button
          onClick={() => docInputRef.current?.click()}
          disabled={isProcessing}
          title="Allega documenti (passeranno dalla validazione)"
          className="flex items-center justify-center w-11 h-11 rounded-xl border border-border bg-card text-muted-foreground hover:text-foreground hover:bg-secondary/60 transition-all shrink-0 shadow-sm disabled:opacity-40"
        >
          <Paperclip className="w-4 h-4" />
        </button>
        <input
          ref={docInputRef}
          type="file"
          multiple
          accept={ACCEPTED_DOCUMENT_ACCEPT_ATTR}
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) onAddFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <button
          onClick={onToggleWebSearch}
          title={webSearch ? "Ricerca web attiva (Google Search)" : "Attiva ricerca web"}
          className={cn(
            "flex items-center justify-center w-11 h-11 rounded-xl border transition-all shrink-0 shadow-sm",
            webSearch
              ? "border-primary/30 bg-accent text-primary"
              : "border-border bg-card text-muted-foreground hover:text-foreground hover:bg-secondary/60",
          )}
        >
          <Search className="w-4 h-4" />
        </button>
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
          disabled={isProcessing}
          placeholder={
            dragOver
              ? "Rilascia qui i documenti…"
              : webSearch
                ? "Cerca sul web e nei documenti..."
                : "Scrivi un messaggio o trascina qui un documento..."
          }
          className="flex-1 px-4 py-3 bg-card border border-border rounded-xl text-[13px] text-foreground placeholder:text-muted-foreground/50 focus:outline-none focus:ring-2 focus:ring-primary/15 focus:border-primary/30 transition-all shadow-sm disabled:opacity-60"
        />
        <button
          onClick={handleSend}
          disabled={isProcessing || !input.trim()}
          className="px-4 py-3 bg-primary text-primary-foreground rounded-xl hover:bg-primary/90 active:scale-[0.98] transition-all disabled:opacity-40 shadow-sm shrink-0"
        >
          <Send className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
```

The function body ABOVE this `return` (`importInputRef`, `docInputRef`, `dragOver`, `lastModelIndex`, `chatEndRef`, `lastSendRef`, `MIN_SEND_INTERVAL`, the `useEffect` auto-scroll, `handleSend`) is unchanged — do not touch it.

- [ ] **Step 7: Pass `patientName` at the `<ChatPhase>` call site in `src/App.tsx`**

Current (locate with `grep -n "<ChatPhase" src/App.tsx`):

```tsx
                  <ChatPhase
                    messages={chat.messages}
                    input={chat.input}
                    setInput={chat.setInput}
                    isProcessing={chat.isProcessing}
                    thinking={chat.thinking}
                    onSend={chat.sendMessage}
                    onCitationClick={openCitation}
                    onFeedback={handleMessageFeedback}
                    onExportSession={handleExportSession}
                    onImportSession={handleImportSession}
                    onRegenerate={chat.regenerateLast}
                    onAddFiles={addFilesFromChat}
                    webSearch={chat.webSearch}
                    onToggleWebSearch={() => chat.setWebSearch((v) => !v)}
                    userRole={auth.userRole}
                    darkMode={ui.darkMode}
                  />
```

Replace with:

```tsx
                  <ChatPhase
                    messages={chat.messages}
                    input={chat.input}
                    setInput={chat.setInput}
                    isProcessing={chat.isProcessing}
                    thinking={chat.thinking}
                    onSend={chat.sendMessage}
                    onCitationClick={openCitation}
                    onFeedback={handleMessageFeedback}
                    onExportSession={handleExportSession}
                    onImportSession={handleImportSession}
                    onRegenerate={chat.regenerateLast}
                    onAddFiles={addFilesFromChat}
                    webSearch={chat.webSearch}
                    onToggleWebSearch={() => chat.setWebSearch((v) => !v)}
                    patientName={patientsAndSessions.patientName}
                    userRole={auth.userRole}
                    darkMode={ui.darkMode}
                  />
```

- [ ] **Step 8: Verify typecheck and build**

Run: `npm run lint` — expect exit code 0.
Run: `npm run build` — expect exit code 0.

- [ ] **Step 9: Manually verify rendering and behavior**

Run: `npm run dev`, log in, open a patient's chat (with existing message history if possible). Confirm:
1. Header shows "Fase 4 · <paziente>" eyebrow above "Chat", plus Esporta/Importa buttons.
2. Empty-state card (no messages yet) renders correctly for both `medico`/`avvocato` roles.
3. User bubbles are right-aligned, solid green; AI bubbles are left-aligned, white/card with border.
4. Persona badge (if a message has one), source chips, RAG badge, and the retry button (for a retryable error) all render with the new colors.
5. Copy/thumbs-up/thumbs-down/regenerate icon buttons on AI messages work and show their active/rated state.
6. System-note dividers (e.g. after attaching a document mid-chat) render as a dashed, muted row.
7. Composer: paperclip attach button, web-search toggle (active state highlighted), text input, send button — all work; drag-and-drop a file onto the composer area highlights it and adds the file.
8. Citation links inside AI markdown responses are clickable and open the citation preview (not a real navigation).
9. No console errors.

- [ ] **Step 10: Commit**

```bash
git add src/components/chat/ChatPhase.tsx src/App.tsx
git commit -m "$(cat <<'EOF'
feat(design): restyle ChatPhase to the new design system

Visual restyle only — every handler and copy string is unchanged.
Covers all five chat sub-components together (RagBadge, MarkdownBody,
ChatMessage, SystemNoteMessage, ChatPhase) since they compose one
screen that must look consistent. Adds the "Fase 4" eyebrow, matching
the numbering established in the phase-tracker redesign. The legacy
.markdown-body typography CSS is intentionally left in place — out of
scope for this phase (see plan's Global Constraints).

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: End-to-end verification of the Chat phase

**Files:** none (verification only)

- [ ] **Step 1: Full production build**

Run: `npm run build` — expect exit code 0, no errors/warnings mentioning `ChatPhase.tsx`.

- [ ] **Step 2: Typecheck**

Run: `npm run lint` — expect exit code 0.

- [ ] **Step 3: Confirm no other screen was affected**

Run: `npm run dev`, log in, and click through: dashboard → upload → validazione → admin → settings → wiki → knowledge graph.

Expected: only the Chat screen changed; the rest is unaffected. This completes the migration of all four session phases (Documenti, Validazione, Chat) plus the shell/dashboard — only Admin, Settings, Wiki, Grafo, and the accessory modals remain legacy-styled.

- [ ] **Step 4: Confirm `git diff --stat` scope**

Run: `git diff --stat <plan-start-commit>..HEAD -- src/`
Expected: only `src/App.tsx` and `src/components/chat/ChatPhase.tsx` appear.

- [ ] **Step 5: Mark phase complete**

No commit needed (verification-only task). Next phases per the design spec: Admin, Settings, Wiki, Grafo, then the accessory modals.
