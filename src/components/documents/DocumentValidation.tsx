// Fase di validazione documenti: split view documento ↔ parametri estratti.
// SINISTRA: anteprima documento (PDF via PdfPreview, immagine, o testo estratto).
// DESTRA: parametri estratti editabili (category/value/source) + add/remove.
// "Conferma e Valida" sigilla il documento (isValidated:true) abilitando la chat.
// Portato da didi_allcloud_cloudflare (index.tsx ~8233-8452), in componente dedicato.

import { useState, useRef, useLayoutEffect, useEffect, useCallback } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import {
  FileText,
  Image as ImageIcon,
  Plus,
  Trash2,
  CheckCircle2,
  ArrowRight,
  ExternalLink,
  RefreshCw,
  Download,
  Loader2,
  Check,
} from "lucide-react";
import { PdfPreview } from "./PdfPreview";
import type { DocumentAnalysis, FileData, ExtractedItem, ExtractedField, ReanalyzeRequest } from "@/types";
import { ReanalyzeDialog } from "./ReanalyzeDialog";
import { cn } from "@/lib/utils/cn";
import { ddsSerif } from "@/lib/utils/fonts";
import { blocksValidation, unreadPages, formatPageRanges, analyzedPrefix, isResolved, isEligible, canExclude, documentStatus, DOCUMENT_STATUS_LABEL, EXCLUDE_HIGHLIGHT_AFTER } from "@/lib/utils/analyses";
import { plural } from "@/lib/utils/format";

interface DocumentValidationProps {
  documentsData: DocumentAnalysis[];
  files: FileData[];
  patientName: string;
  // Analisi ancora in corso: i documenti compaiono man mano (streaming).
  isAnalyzing?: boolean;
  progressText?: string;
  onUpdateItem: (fileId: string, itemId: string, field: ExtractedField, value: string) => void;
  onAddItem: (fileId: string) => void;
  onRemoveItem: (fileId: string, itemId: string) => void;
  onUpdateSummary: (fileId: string, summary: string) => void;
  onToggleValidation: (fileId: string) => void;
  // «Prosegui senza questo documento» (solo se non è stato letto): lo esclude dalla conversazione, con una nota facoltativa.
  onSetExclusion: (fileId: string, excluded: boolean, note?: string) => void;
  onReanalyze: (fileId: string, request?: ReanalyzeRequest) => void;
  // Rilegge con OCR solo le pagine non lette e rifà l'analisi sul testo completato (usa crediti AI).
  onRereadPages: (fileId: string) => void;
  onDownloadDrive: (driveFileId: string, fileName: string) => void;
  // Ri-scarica da Drive i byte di un file la cui sessione è stata ripristinata (il
  // base64 non viene persistito). Risolve con false se il file non è recuperabile.
  onEnsureFileData: (file: FileData) => Promise<boolean>;
  onStartChat: () => void;
}

export function DocumentValidation({
  documentsData,
  files,
  patientName,
  isAnalyzing = false,
  progressText = "",
  onUpdateItem,
  onAddItem,
  onRemoveItem,
  onUpdateSummary,
  onToggleValidation,
  onSetExclusion,
  onReanalyze,
  onRereadPages,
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
  const firstUnvalidated = documentsData.find((d) => !isResolved(d)) ?? documentsData[0];
  // Se ci sono file in coda d'analisi, l'attivo iniziale è il primo pending (il "nuovo").
  const initialActiveId = pendingFiles[0]?.id ?? firstUnvalidated?.fileId;
  const [activeFileId, setActiveFileId] = useState<string | undefined>(initialActiveId);
  // L'utente ha scelto esplicitamente un tab? Allora non lo sovrascriviamo con l'auto-focus.
  const userPickedRef = useRef(false);
  const selectDoc = (id: string) => {
    userPickedRef.current = true;
    setActiveFileId(id);
  };

  // Un nuovo giro di analisi parte mentre la schermata è già aperta (0 → N documenti in elaborazione): si porta in primo piano il primo nuovo,
  // se l'utente non ha scelto a mano un altro tab. NIENTE salti mentre il giro prosegue (N → N-1): quando un documento termina resta selezionato
  // lui, ora con i suoi dati; il passaggio al successivo è sempre una scelta esplicita («Prossimo documento» o un tab).
  const prevPendingRef = useRef(pendingFiles.length);
  useEffect(() => {
    const prev = prevPendingRef.current;
    prevPendingRef.current = pendingFiles.length;
    if (pendingFiles.length === 0) {
      userPickedRef.current = false; // giro finito: il prossimo potrà di nuovo mettere in primo piano il nuovo documento
      return;
    }
    if (prev === 0 && !userPickedRef.current) setActiveFileId(pendingFiles[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingFiles.length]);

  // `activeFileId` è l'UNICA fonte di verità: risultato, segnaposto e file si ricavano da lui. Se il documento selezionato è ancora in elaborazione
  // si mostra il SUO segnaposto (mai i dati di un altro documento con il suo tab evidenziato). Si ripiega su un altro documento solo se l'ID
  // selezionato non esiste più (eliminato, sostituito…): e allora si aggiorna anche il tab attivo.
  const activeResult = documentsData.find((d) => d.fileId === activeFileId);
  const activePending = activeResult ? undefined : pendingFiles.find((f) => f.id === activeFileId);
  const selectionGone = !activeResult && !activePending;
  const activeDoc = activeResult ?? (selectionGone ? firstUnvalidated : undefined);
  // Selezione scomparsa: si passa a un documento pronto (il primo da rivedere) o, se non ce ne sono, a un altro in elaborazione; il tab attivo si aggiorna.
  const fallbackId = firstUnvalidated?.fileId ?? pendingFiles[0]?.id;
  useEffect(() => {
    if (selectionGone && fallbackId && activeFileId !== fallbackId) setActiveFileId(fallbackId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionGone, fallbackId]);
  const activeFile = files.find((f) => f.id === (activeDoc?.fileId ?? activePending?.id));

  // Prossimo documento da rivedere dopo quello attivo: determina sia l'etichetta del
  // pulsante di conferma ("...documento successivo" vs "...inizia la chat"), sia dove
  // avanzare in automatico un attimo dopo la conferma.
  const nextUnvalidated = documentsData.find((d) => !isResolved(d) && d.fileId !== activeDoc?.fileId);
  const nextUnvalidatedFileId = nextUnvalidated?.fileId;
  // useCallback con dipendenza sul solo id (primitivo, stabile) e non su setActiveFileId/
  // userPickedRef (già stabili di per sé): così la funzione cambia riferimento SOLO
  // quando cambia davvero il documento successivo, non a ogni render del genitore —
  // altrimenti l'effetto di auto-avanzamento in ParametersPane (che la usa come
  // dipendenza) si riavvierebbe ad ogni render invece di scattare una volta sola.
  const goToNextUnvalidated = useCallback(() => {
    if (nextUnvalidatedFileId) {
      userPickedRef.current = true;
      setActiveFileId(nextUnvalidatedFileId);
    }
  }, [nextUnvalidatedFileId]);

  // Tutti decisi (validati o esclusi) e almeno uno validato: una chat senza nessun documento non ha di che ragionare.
  const allValidated =
    documentsData.some(isEligible) && documentsData.every(isResolved) && pendingFiles.length === 0;

  // Risalto temporaneo su "Inizia la chat" nel momento esatto in cui si sblocca
  // (confermato l'ultimo documento): chiude visivamente il flusso di conferma,
  // che altrimenti finirebbe "nel vuoto" (la freccetta sparisce e basta).
  const [justUnlocked, setJustUnlocked] = useState(false);
  const wasAllValidatedRef = useRef(allValidated);
  useEffect(() => {
    const wasAllValidated = wasAllValidatedRef.current;
    wasAllValidatedRef.current = allValidated;
    if (allValidated && !wasAllValidated) {
      setJustUnlocked(true);
      const t = setTimeout(() => setJustUnlocked(false), 1600);
      return () => clearTimeout(t);
    }
  }, [allValidated]);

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
      {/* Sticky: "Avvia chat" deve restare raggiungibile anche scorrendo giù nel
          pannello documento/parametri (che da solo occupa 70vh), altrimenti una volta
          validato tutto bisognerebbe risalire per trovare il pulsante.
          Il contenitore scrollabile (App.tsx) ha px-9 py-8: lo sticky si aggancia al
          bordo interno del padding, quindi compensiamo con margini/padding negativi
          (-top-8 / -mx-9) perché la barra copra tutta la larghezza e arrivi al bordo
          visibile, senza lasciare passare i chip sotto. */}
      <div className="sticky -top-8 z-10 -mx-9 px-9 pt-8 pb-3 mb-3 bg-background border-b border-border/70 shadow-[0_6px_12px_-10px_rgba(0,0,0,0.25)]">
      <p className="text-[11px] text-muted-foreground mb-1">Fase 3 · {patientName || "Nuovo paziente"}</p>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-accent flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-4 h-4 text-primary" />
          </div>
          <div className="min-w-0">
            <h1 className="text-[20px] font-semibold text-foreground" style={ddsSerif}>
              Validazione parametri
            </h1>
            <p className="text-[13px] text-muted-foreground">
              Rivedi e correggi i dati estratti, poi conferma per renderli disponibili alla chat.
            </p>
          </div>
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
            "flex items-center gap-1.5 px-4 py-2.5 rounded-full text-[13px] font-medium transition-all duration-500 shrink-0",
            allValidated && !isAnalyzing
              ? "bg-primary text-primary-foreground hover:bg-primary/90 shadow-sm"
              : "bg-secondary text-muted-foreground/60 cursor-not-allowed",
            justUnlocked && "ring-4 ring-primary/30 ring-offset-2 ring-offset-background",
          )}
        >
          {isAnalyzing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          Avvia chat
          {allValidated && !isAnalyzing && <ArrowRight className="w-3.5 h-3.5" />}
        </button>
      </div>
      </div>

      {documentsData.length > 0 && (
        <div className="flex items-center gap-3 mb-3">
          <span className="text-[11px] text-muted-foreground shrink-0">
            {documentsData.filter((d) => d.isValidated).length} / {documentsData.length} validati
          </span>
          <div className="flex-1 h-1.5 bg-secondary rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-500 rounded-full transition-all duration-500"
              style={{
                width: `${(documentsData.filter((d) => d.isValidated).length / documentsData.length) * 100}%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Tab dei documenti (se più di uno, o se c'è un nuovo doc in analisi) */}
      {documentsData.length + pendingFiles.length > 1 && (
        <div className="flex gap-2 mb-3 flex-wrap">
          {documentsData.map((d) => {
            const active = d.fileId === activeDoc?.fileId;
            const status = documentStatus(d);
            return (
              <button
                key={d.fileId}
                onClick={() => selectDoc(d.fileId)}
                aria-current={active ? "true" : undefined}
                title={`${d.fileName} — ${DOCUMENT_STATUS_LABEL[status]}`}
                className={cn(
                  "flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-medium transition-all",
                  active
                    ? "bg-primary text-primary-foreground"
                    : d.isValidated
                      ? "bg-emerald-50 text-emerald-700"
                      : d.excluded
                        ? "bg-secondary text-muted-foreground line-through"
                        : "bg-secondary text-muted-foreground hover:text-foreground",
                )}
              >
                {!active && d.isValidated ? <Check className="w-3.5 h-3.5" /> : <FileText className="w-3.5 h-3.5" />}
                <span className="truncate max-w-[160px]">{d.fileName}</span>
                <span className="sr-only"> — {DOCUMENT_STATUS_LABEL[status]}</span>
                {!active && (status === "toValidate" || status === "partial" || status === "failed") && (
                  <span aria-hidden className={cn("w-1.5 h-1.5 rounded-full shrink-0", status === "failed" ? "bg-destructive" : "bg-amber-500")} />
                )}
              </button>
            );
          })}
          {/* Tab segnaposto per i documenti ancora in analisi (es. aggiunti dalla chat) */}
          {pendingFiles.map((f) => (
            <button
              key={f.id}
              onClick={() => selectDoc(f.id)}
              aria-current={f.id === activePending?.id ? "true" : undefined}
              title={`${f.name} — ${DOCUMENT_STATUS_LABEL.processing}`}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-medium transition-all",
                f.id === activeFileId ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:text-foreground",
              )}
            >
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span className="truncate max-w-[160px]">{f.name}</span>
              <span className="sr-only"> — {DOCUMENT_STATUS_LABEL.processing}</span>
            </button>
          ))}
        </div>
      )}

      {/* Banner analisi in corso: i documenti compaiono man mano, già validabili. */}
      {isAnalyzing && (
        <div className="flex items-center gap-2 mb-3 px-4 py-2.5 rounded-xl text-[13px] bg-accent text-primary">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          <span>
            {progressText || "Analisi in corso..."}
            {pendingFiles.length > 0 && ` · ${pendingFiles.length === 1 ? "1 documento in attesa di risultato" : `${pendingFiles.length} documenti in attesa di risultato`}`}
            {documentsData.length > 0 && " — puoi già rivedere e validare i documenti pronti."}
          </span>
        </div>
      )}
      {/* Annuncio per la lettura vocale: SOLO i cambiamenti che contano (quanti documenti restano in elaborazione), non ogni pagina letta. */}
      <p role="status" className="sr-only">
        {pendingFiles.length > 0
          ? `${pendingFiles.length === 1 ? "1 documento in elaborazione" : `${pendingFiles.length} documenti in elaborazione`}`
          : isAnalyzing
            ? "Analisi in corso"
            : ""}
      </p>
      {/* Stai guardando un documento già pronto mentre altri sono in elaborazione: lo si dice, così non si scambiano i suoi dati per quelli dei nuovi. */}
      {activeDoc && pendingFiles.length > 0 && (
        <p className="mb-3 px-1 text-[12.5px] text-muted-foreground">
          Stai rivedendo “{activeDoc.fileName}”. {pendingFiles.length === 1 ? "Un altro documento è" : `Altri ${pendingFiles.length} documenti sono`} in elaborazione.
        </p>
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
                onSetExclusion={onSetExclusion}
                onReanalyze={onReanalyze}
                onRereadPages={onRereadPages}
                hasNextUnvalidated={!!nextUnvalidated}
                onGoToNextUnvalidated={goToNextUnvalidated}
                pendingCount={pendingFiles.length}
              />
            </Panel>
          </Group>
        ) : (
          /* Documento attivo ancora in analisi (es. appena aggiunto dalla chat). */
          <div className="flex flex-col items-center justify-center text-center h-full p-10 text-muted-foreground">
            <Loader2 className="w-8 h-8 animate-spin mb-3 text-primary" />
            <p className="font-medium text-foreground">Elaborazione di “{activePending?.name}” in corso</p>
            <p className="text-[13px] mt-1 max-w-[360px]">I dati saranno disponibili al termine.</p>
            {progressText && <p className="text-[11px] mt-2 text-muted-foreground/70">{progressText}</p>}
          </div>
        )}
      </div>
    </div>
  );
}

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

// ── Pannello destro: parametri editabili ─────────────────────────────────────
function ParametersPane({
  doc,
  onUpdateItem,
  onAddItem,
  onRemoveItem,
  onUpdateSummary,
  onToggleValidation,
  onSetExclusion,
  onReanalyze,
  onRereadPages,
  hasNextUnvalidated,
  onGoToNextUnvalidated,
  pendingCount,
}: {
  doc: DocumentAnalysis;
  onUpdateItem: (fileId: string, itemId: string, field: ExtractedField, value: string) => void;
  onAddItem: (fileId: string) => void;
  onRemoveItem: (fileId: string, itemId: string) => void;
  onUpdateSummary: (fileId: string, summary: string) => void;
  onToggleValidation: (fileId: string) => void;
  onSetExclusion: (fileId: string, excluded: boolean, note?: string) => void;
  onReanalyze: (fileId: string, request?: ReanalyzeRequest) => void;
  onRereadPages: (fileId: string) => void;
  // C'è un altro documento non ancora validato oltre a questo: mostra "Prossimo
  // documento" dopo la conferma solo se serve davvero.
  hasNextUnvalidated: boolean;
  onGoToNextUnvalidated: () => void;
  /** Documenti ancora in elaborazione (per dirlo quando non resta altro da rivedere). */
  pendingCount: number;
}) {
  const unread = unreadPages(doc);
  const prefix = analyzedPrefix(doc);
  const unreadText = formatPageRanges(unread);
  // La presa d'atto vale per il documento mostrato e per quelle pagine: cambiando documento o elenco si azzera.
  const [acked, setAcked] = useState(false);
  const unreadKey = `${doc.fileId}|${unread.join(",")}`;
  useEffect(() => setAcked(false), [unreadKey]); // anche una ri-analisi con altre pagine mancanti azzera la presa d'atto
  const needsAck = unread.length > 0 && !doc.isValidated && !acked;
  // «Prosegui senza questo documento»: la nota si scrive qui e si conferma; cambiando documento il pannello si richiude.
  const [excluding, setExcluding] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => {
    setExcluding(false);
    setNote("");
  }, [doc.fileId]);
  // Finestra «Ri-analizza»: legata al documento mostrato (cambiando documento si chiude).
  const [reanalyzing, setReanalyzing] = useState(false);
  useEffect(() => setReanalyzing(false), [doc.fileId]);
  const strong = (doc.failedAttempts ?? 1) >= EXCLUDE_HIGHLIGHT_AFTER; // dopo 3 tentativi falliti l'uscita diventa l'azione principale
  return (
    <div className="h-full flex flex-col overflow-hidden">
      {reanalyzing && (
        <ReanalyzeDialog
          pagesTotal={doc.extraction?.pagesTotal}
          validated={!!doc.isValidated}
          onClose={() => setReanalyzing(false)}
          onConfirm={(request) => {
            setReanalyzing(false);
            onReanalyze(doc.fileId, request);
          }}
        />
      )}
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-border shrink-0">
        <div className="min-w-0">
          <span className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Revisione parametri</span>
          {/* Di chi sono questi dati: nome e stato del documento mostrato, sempre coerenti con tab e anteprima. */}
          <span className="mt-0.5 flex items-center gap-2 min-w-0">
            <span className="truncate text-[12.5px] font-medium text-foreground" title={doc.fileName}>{doc.fileName}</span>
            <span
              className={cn(
                "shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold",
                documentStatus(doc) === "validated" && "bg-emerald-50 text-emerald-700",
                documentStatus(doc) === "failed" && "bg-destructive/10 text-destructive",
                (documentStatus(doc) === "partial" || documentStatus(doc) === "toValidate") && "bg-amber-50 text-amber-800",
                documentStatus(doc) === "excluded" && "bg-secondary text-muted-foreground",
              )}
            >
              {DOCUMENT_STATUS_LABEL[documentStatus(doc)]}
            </span>
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setReanalyzing(true)}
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
        {(unread.length > 0 || doc.extraction?.truncatedAtChar) && !doc.hasError && (
          <div role="alert" className="mb-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-[12.5px] text-amber-900">
            <p className="font-semibold">Pagine non lette: {unreadText}</p>
            <p className="mt-0.5">
              {prefix ? `Analizzate le pagine 1–${prefix.upTo} di ${prefix.of}. ` : ""}
              Il documento è stato letto solo in parte: i dati qui sotto non coprono {unread.length === 1 ? "questa pagina" : "queste pagine"}.
              Controlla {unread.length === 1 ? "l'originale" : "gli originali"} prima di validare, oppure rileggi {unread.length === 1 ? "la pagina" : "le pagine"} con l&apos;OCR.
            </p>
            <button
              type="button"
              onClick={() => onRereadPages(doc.fileId)}
              title="Rilegge con OCR solo le pagine non lette e rifà l'analisi (usa crediti AI)"
              className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-amber-400 bg-white px-2.5 py-1 text-[11.5px] font-semibold text-amber-900 hover:bg-amber-100 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Rileggi pagine mancanti
            </button>
            {doc.extraction?.truncatedAtChar ? (
              <p className="mt-1.5 text-[11.5px]">Il documento è molto lungo: oltre i primi {doc.extraction.truncatedAtChar.toLocaleString("it-IT")} caratteri il testo non è stato analizzato.</p>
            ) : null}
          </div>
        )}
        {doc.hasError && (
          <div role="alert" className="mb-3 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-[12.5px] text-destructive">
            <p className="font-semibold">Documento non letto</p>
            <p className="mt-0.5 text-destructive/90">
              L&apos;analisi non è riuscita ({doc.summary.replace(/^\[Analisi non riuscita:\s*|\]$/g, "") || "errore sconosciuto"}). Finché non viene riletto
              non si può validare: premi «Ri-analizza».
            </p>
            {canExclude(doc) && !doc.excluded && (
              <div className="mt-2.5">
                {!excluding ? (
                  <button
                    type="button"
                    onClick={() => setExcluding(true)}
                    className={cn(
                      "px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors",
                      strong ? "bg-primary text-primary-foreground hover:bg-primary/90" : "border border-destructive/30 text-destructive hover:bg-destructive/10",
                    )}
                  >
                    Prosegui senza questo documento
                  </button>
                ) : (
                  <div className="text-foreground">
                    <label htmlFor={`nota-${doc.fileId}`} className="block text-[12px] font-medium">Nota del professionista (facoltativa)</label>
                    <textarea
                      id={`nota-${doc.fileId}`}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      rows={3}
                      placeholder="Es. referto di laboratorio del 12/03: Hb nella norma (letto sull'originale)."
                      className="w-full mt-1 px-3 py-2 bg-background border border-border rounded-xl text-[12.5px] focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                    <p className="mt-1 text-[11.5px] text-muted-foreground">
                      Il documento non entra nella conversazione. La nota resta in questa sessione e viene data all&apos;assistente come tua annotazione, non verificata.
                    </p>
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onSetExclusion(doc.fileId, true, note);
                          setExcluding(false);
                        }}
                        className="px-3 py-1.5 rounded-lg text-[12px] font-medium bg-primary text-primary-foreground hover:bg-primary/90"
                      >
                        Escludi e prosegui
                      </button>
                      <button type="button" onClick={() => setExcluding(false)} className="px-3 py-1.5 rounded-lg text-[12px] font-medium text-muted-foreground hover:bg-secondary">
                        Annulla
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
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
          <span className="text-[11px] font-semibold text-muted-foreground">{doc.data.length} {plural(doc.data.length, "parametro", "parametri")}</span>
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

      <div className="px-4 py-3 border-t border-border shrink-0 space-y-2">
        {!doc.isValidated && unread.length > 0 && !doc.hasError && (
          <label className="flex items-start gap-2 text-[12px] text-foreground cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={acked}
              onChange={(e) => setAcked(e.target.checked)}
            />
            <span>
              Confermo di validare il documento senza le pagine non lette ({unreadText}): le ho controllate nell&apos;originale o non servono.
            </span>
          </label>
        )}
        {doc.excluded ? (
          <>
            <div className="w-full py-3 rounded-xl text-[13px] font-medium text-center bg-secondary text-muted-foreground border border-border">
              Documento escluso dalla conversazione
              {doc.professionalNote ? <p className="mt-1 px-3 text-[12px] font-normal">Nota: {doc.professionalNote}</p> : null}
            </div>
            {pendingCount > 0 && !hasNextUnvalidated && (
              <p role="status" className="text-[12px] text-center text-muted-foreground">
                Gli altri documenti sono ancora in elaborazione.
              </p>
            )}
            {hasNextUnvalidated && (
              <button
                onClick={onGoToNextUnvalidated}
                className="w-full flex items-center justify-center gap-2 py-3 rounded-xl text-[14px] font-medium text-white bg-primary hover:bg-primary/90 transition-all shadow-sm"
              >
                Prossimo documento
                <ArrowRight className="w-4 h-4" />
              </button>
            )}
            <button
              onClick={() => onSetExclusion(doc.fileId, false)}
              className="w-full text-center py-1.5 text-[12px] font-medium text-muted-foreground hover:text-foreground transition-colors"
            >
              Reinserisci il documento
            </button>
          </>
        ) : !doc.isValidated ? (
          <button
            onClick={() => onToggleValidation(doc.fileId)}
            disabled={blocksValidation(doc) || needsAck}
            title={blocksValidation(doc) ? "Il documento non è stato letto: ri-analizzalo prima di validarlo" : needsAck ? "Conferma di aver preso atto delle pagine non lette" : undefined}
            className="w-full flex items-center justify-center gap-2 py-3 rounded-xl text-[14px] font-medium text-white bg-primary hover:bg-primary/90 transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-primary"
          >
            <CheckCircle2 className="w-4 h-4" />
            Conferma e valida
          </button>
        ) : (
          <>
            {/* Stato: documento validato. Non è un pulsante — è una conferma che resta
                visibile finché il fisioterapista non decide consapevolmente di andare avanti
                (pulsante sotto) o di tornare indietro ("Annulla validazione"). */}
            <div className="w-full flex items-center justify-center gap-2 py-3 rounded-xl text-[14px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
              <Check className="w-4 h-4" />
              Documento validato
            </div>
            {doc.indexing && typeof doc.indexing.detail === "string" && (
              <p role="status" className={cn("text-[11.5px] rounded-lg px-3 py-2 border", doc.indexing.status === "failed" ? "text-destructive border-destructive/30 bg-destructive/5" : "text-amber-800 border-amber-300 bg-amber-50")}>
                {doc.indexing.detail}
              </p>
            )}
            {pendingCount > 0 && !hasNextUnvalidated && (
              <p role="status" className="text-[12px] text-center text-muted-foreground">
                Gli altri documenti sono ancora in elaborazione.
              </p>
            )}
            {hasNextUnvalidated && (
              <button
                onClick={onGoToNextUnvalidated}
                className="w-full flex items-center justify-center gap-2 py-3 rounded-xl text-[14px] font-medium text-white bg-primary hover:bg-primary/90 transition-all shadow-sm"
              >
                Prossimo documento
                <ArrowRight className="w-4 h-4" />
              </button>
            )}
            <button
              onClick={() => onToggleValidation(doc.fileId)}
              className="w-full text-center py-1.5 text-[12px] font-medium text-muted-foreground hover:text-foreground transition-colors"
            >
              Annulla validazione
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// Raggruppa i parametri estratti per categoria, preservando l'ordine di prima apparizione.
function groupByCategory(items: ExtractedItem[]): Array<[string, ExtractedItem[]]> {
  const map = new Map<string, ExtractedItem[]>();
  for (const it of items) {
    const key = it.category || "Altro";
    const list = map.get(key) ?? [];
    list.push(it);
    map.set(key, list);
  }
  return Array.from(map.entries());
}

// Riga parametro compatta: una sola riga (valore) che si espande in textarea al focus;
// la fonte è mostrata piccola sotto e diventa editabile al focus. Delete su hover.
// Textarea che si auto-dimensiona al contenuto: mostra SEMPRE il testo intero
// (niente truncate/scroll/tooltip), e resta editabile in place.
function AutoTextarea({
  value,
  onChange,
  className,
  style,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  className?: string;
  style?: React.CSSProperties;
  placeholder?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const resize = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    // Trova l'antenato scrollabile e preserva la sua posizione: azzerare l'altezza
    // della textarea (necessario per misurare scrollHeight) altrimenti fa "saltare"
    // lo scroll del pannello verso l'alto.
    let scroller: HTMLElement | null = el.parentElement;
    while (scroller && scroller.scrollHeight <= scroller.clientHeight) {
      scroller = scroller.parentElement;
    }
    const prevScroll = scroller ? scroller.scrollTop : 0;

    // Resetta l'altezza prima di misurare: usare stringa vuota (non "0px" o "auto")
    // evita che scrollHeight riporti valori anomali su alcuni browser,
    // creando spazio vuoto sotto il testo.
    el.style.height = "";
    el.style.height = `${el.scrollHeight}px`;

    if (scroller && scroller.scrollTop !== prevScroll) scroller.scrollTop = prevScroll;
  };
  // useLayoutEffect: misura prima del paint (mount + ogni cambio di valore), niente flash.
  useLayoutEffect(() => {
    resize(ref.current);
  }, [value]);
  // Ricalcola l'altezza quando cambia la larghezza (es. ridimensionamento del pannello
  // o layout che si assesta dopo il mount): altrimenti il testo che ora sta su meno righe
  // lascia spazio bianco residuo sotto.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let lastWidth = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== lastWidth) {
        lastWidth = el.clientWidth;
        resize(el);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <textarea
      ref={ref}
      aria-label={placeholder}
      className={className}
      style={{ resize: "none", overflow: "hidden", display: "block", ...style }}
      rows={1}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function CompactParamRow({
  item,
  isLast,
  onUpdate,
  onRemove,
}: {
  item: ExtractedItem;
  isLast: boolean;
  onUpdate: (field: ExtractedField, value: string) => void;
  onRemove: () => void;
}) {
  // #31: indicatore «modificato» consultabile da tastiera e touch (un pulsante, non un semplice tooltip) con i valori di prima della modifica.
  const [showPrevious, setShowPrevious] = useState(false);
  const previous = item.original
    ? ([["value", "Valore"], ["category", "Categoria"], ["source", "Fonte"]] as const)
        .filter(([f]) => item.original![f] !== item[f])
        .map(([f, label]) => `${label}: ${item.original![f] || "(vuoto)"}`)
        .join(" · ")
    : "";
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
          aria-label="Fonte"
          className="w-full text-[11px] mt-0.5 text-muted-foreground bg-transparent border-none outline-none"
          value={item.source}
          onChange={(e) => onUpdate("source", e.target.value)}
          placeholder="fonte…"
        />
        {item.original && (
          <div className="mt-1">
            <button
              type="button"
              aria-expanded={showPrevious}
              onClick={() => setShowPrevious((v) => !v)}
              className="text-[10.5px] font-semibold text-amber-700 underline underline-offset-2 hover:no-underline"
            >
              modificato
            </button>
            {showPrevious && <p className="mt-0.5 text-[11px] text-muted-foreground">Prima della modifica: {previous}</p>}
          </div>
        )}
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
