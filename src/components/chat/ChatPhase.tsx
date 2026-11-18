import { useState, useRef, useCallback, useEffect } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Search,
  AlertCircle,
  Sparkles,
  ChevronRight,
  FileText,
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
import { breakInlineListStarts } from "@/lib/chat/markdown";
import { plural } from "@/lib/utils/format";

// Riga "fonti" a fine messaggio: esito della ricerca RAG nei documenti del
// paziente, in linguaggio non tecnico (la usa il fisioterapista). Discreta di default:
// una riga muta; se ci sono fonti si può srotolare per vedere i documenti.
function RagBadge({ ragInfo, onCitationClick }: { ragInfo: RagInfo; onCitationClick: (target: string) => void }) {
  const [open, setOpen] = useState(false);
  const sources = ragInfo.status === "hit" && ragInfo.sources && ragInfo.sources.length > 0 ? ragInfo.sources : null;

  const label =
    ragInfo.status === "hit"
      ? sources
        ? `Basato su ${sources.length} ${sources.length === 1 ? "documento" : "documenti"} del paziente`
        : `Basato su ${ragInfo.count} ${plural(ragInfo.count, "passaggio", "passaggi")} dai documenti del paziente`
      : ragInfo.status === "empty"
        ? "Nessun documento del paziente pertinente per questa domanda"
        : "Documenti del paziente non ancora consultabili (indicizzazione in corso)";
  const icon =
    ragInfo.status === "hit" ? (
      <Sparkles className="w-3 h-3" />
    ) : ragInfo.status === "empty" ? (
      <Search className="w-3 h-3" />
    ) : (
      <AlertCircle className="w-3 h-3 text-amber-600" />
    );

  const rowClass = "inline-flex items-center gap-1.5 text-[11px] text-muted-foreground";
  return (
    <div className="mt-2" title="Esito della ricerca nei documenti del paziente (RAG)">
      {sources ? (
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className={cn(rowClass, "hover:text-foreground transition-colors")}
        >
          <ChevronRight className={cn("w-3 h-3 transition-transform", open && "rotate-90")} />
          {icon}
          <span>{label}</span>
          <span className="opacity-60">· {ragInfo.count} {plural(ragInfo.count, "passaggio", "passaggi")}</span>
        </button>
      ) : (
        <div className={rowClass}>
          {icon}
          <span>{label}</span>
        </div>
      )}
      {sources && open && (
        <div className="mt-1.5 ml-4 flex flex-wrap gap-1">
          {/* Stesso handler delle citazioni nel testo: il nome è il documentName
              del RAG, che openCitation risolve già (stato locale → DB → Drive). */}
          {sources.map((src) => (
            <button
              key={src}
              type="button"
              title={`Apri ${src}`}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onCitationClick(src);
              }}
              className="inline-flex items-center gap-1 max-w-[260px] px-2 py-0.5 rounded-md bg-secondary text-[11px] text-muted-foreground hover:bg-accent hover:text-primary transition-colors"
            >
              <FileText className="w-3 h-3 shrink-0" />
              <span className="truncate">{src}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// Corpo markdown di un messaggio AI: react-markdown + gfm con i link
// `citation:` intercettati e resi cliccabili.
// ============================================================================
function MarkdownBody({
  body,
  onCitationClick,
  inverted,
}: {
  body: string;
  onCitationClick: (target: string) => void;
  inverted?: boolean;
}) {
  return (
    <div className={cn("markdown-body", inverted && "markdown-body-on-primary")}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        // IMPORTANTE: di default react-markdown sanitizza gli URL e trasforma lo
        // schema custom `citation:` in stringa vuota → il link cadeva nel ramo
        // default (target=_blank href vuoto) aprendo una nuova scheda sulla home.
        // urlTransform identità preserva `citation:` così l'intercettiamo noi.
        urlTransform={(url) => url}
        components={{
          // T6.6: il testo dei documenti e della ricerca web NON è attendibile. Un'immagine remota nel markdown (`![](https://…?x=dati)`)
          // verrebbe scaricata dal browser del fisioterapista appena il messaggio compare: canale di esfiltrazione e di tracciamento. Mai caricata.
          img: ({ alt }) => <span className="text-muted-foreground italic">[immagine non caricata{alt ? `: ${alt}` : ""}]</span>,
          a: ({ href, children }) => {
            // Link citazione: intercetta e apre la preview invece di navigare.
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
          },
        }}
      >
        {breakInlineListStarts(body)}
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
    <div className={cn("flex", isUser ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[84%] px-4 py-3 rounded-2xl text-[13px] leading-relaxed",
          isUser
            ? // Il testo markdown (p/li/strong/h1-3/a) ha colori propri espliciti in
              // index.html (.markdown-body ...), CSS non-layered che vince sempre
              // sulle utility Tailwind (layered), a prescindere dalla specificità —
              // l'override va quindi fatto in index.html via .markdown-body-on-primary
              // (passato come prop `inverted` a MarkdownBody), non con classi Tailwind qui.
              "bg-primary text-primary-foreground rounded-tr-sm"
            : // .markdown-body strong ha un colore esplicito (quasi nero): lo
              // portiamo al primary (non un ripristino letterale di
              // .didi-bubble-ai strong { color: var(--accent) } — quel var(--accent)
              // veniva già sovrascritto da src/styles.css a un mint quasi invisibile
              // sulla card, un bug di contrasto preesistente; primary è più leggibile).
              "bg-card border border-border text-foreground rounded-tl-sm shadow-sm [&_.markdown-body_strong]:text-primary",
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
        <MarkdownBody body={body} onCitationClick={onCitationClick} inverted={isUser} />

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
          <RagBadge ragInfo={message.ragInfo} onCitationClick={onCitationClick} />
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
    <div className="flex items-center gap-2 my-1 px-3 py-2 rounded-lg text-[11px] bg-secondary/50 text-muted-foreground border border-dashed border-border">
      <FilePlus className="w-3.5 h-3.5 shrink-0 text-primary" />
      <span>
        {files.length === 1 ? "Documento aggiunto: " : `${files.length} documenti aggiunti: `}
        <span className="font-semibold text-foreground">{files.join(", ")}</span>
        {quando && <span className="text-muted-foreground/70"> — {quando}</span>}
      </span>
    </div>
  );
}

// ============================================================================
// Chat Phase — bubble user / AI con markdown formatting
// ============================================================================

export function ChatPhase({
  messages,
  isProcessing,
  thinking,
  onSend,
  onCitationClick,
  onFeedback,
  onExportSession,
  onImportSession,
  onRegenerate,
  onAddFiles,
  pending,
  onGoToValidation,
  webSearch,
  onToggleWebSearch,
  patientName,
}: {
  messages: Array<{
    role: string;
    text: string;
    sources?: Array<{ title?: string; uri?: string }>;
    kind?: "system-note";
    noteFiles?: string[];
    noteAt?: string;
  }>;
  isProcessing: boolean;
  thinking: boolean;
  onSend: (text: string) => Promise<void>;
  onCitationClick: (target: string) => void;
  onFeedback: (messageIndex: number, rating: "positive" | "negative") => void;
  onExportSession: () => void;
  onImportSession: (file: File) => void;
  onRegenerate: () => void;
  onAddFiles: (files: FileList | File[]) => void;
  /** Documenti che ancora non contribuiscono alle risposte (#32): avviso non bloccante con scorciatoia alla validazione. */
  pending?: { analyzing: number; toValidate: number };
  onGoToValidation?: () => void;
  webSearch: boolean;
  onToggleWebSearch: () => void;
  patientName: string;
}) {
  // Il testo in digitazione vive qui (T8.3): ogni tasto ri-renderizza solo la chat, non tutto il workspace.
  const [input, setInput] = useState("");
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
    setInput(""); // come prima: il campo si svuota all'invio
    onSend(input);
  }, [input, isProcessing, onSend]);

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
              Pronto per il ragionamento clinico
            </h3>
            <p className="text-[13px] text-muted-foreground mt-1">
              Descrivi il caso clinico o fai una domanda sui documenti caricati.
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

      {/* #32: regione sempre presente (la lettura vocale annuncia i cambiamenti); il contenuto compare solo se serve. Non blocca niente. */}
      <div role="status" aria-live="polite" className="shrink-0">
        {pending && (pending.analyzing > 0 || pending.toValidate > 0) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-6 py-2 border-t border-amber-300 bg-amber-50 text-[12.5px] text-amber-900">
            <span>
              {pending.analyzing > 0 && (
                <>
                  {pending.analyzing === 1 ? "1 documento in analisi" : `${pending.analyzing} documenti in analisi`}
                  {pending.toValidate > 0 ? "; " : ". "}
                </>
              )}
              {pending.toValidate > 0 && (
                <>
                  {pending.toValidate === 1 ? "1 documento non ancora validato" : `${pending.toValidate} documenti non ancora validati`}
                  {": per ora non "}
                  {pending.toValidate === 1 ? "viene usato" : "vengono usati"} nelle risposte.
                </>
              )}
            </span>
            {onGoToValidation && (
              <button type="button" onClick={onGoToValidation} className="font-semibold underline underline-offset-2 hover:no-underline">
                Vai alla validazione
              </button>
            )}
          </div>
        )}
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
          aria-label="Messaggio"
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
}
