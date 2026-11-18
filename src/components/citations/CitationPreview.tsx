import { FileText, ExternalLink, X } from "lucide-react";
import { PdfPreview } from "@/components/documents/PdfPreview";
import { ddsSerif } from "@/lib/utils/fonts";
import { useDialogA11y } from "@/hooks/useDialogA11y";

const btnGhostSm = "inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-full px-3.5 h-[30px] text-muted-foreground border border-transparent hover:bg-secondary hover:text-foreground hover:border-border transition-all active:scale-[0.97]";

// Anteprima citazione: mostra il documento/wiki citato (PDF / immagine / testo).
export interface CitationPreview {
  title: string;
  kind: "pdf" | "image" | "text";
  fileData?: string;
  mimeType?: string;
  driveWebViewLink?: string;
  text?: string;
  // Pagina da cui aprire il PDF (dal chunk RAG più rilevante). Assente = pagina 1.
  page?: number;
}

// Corpo dell'anteprima, condiviso tra modale (validazione) e pannello laterale (chat).
export function CitationBody({ preview }: { preview: CitationPreview }) {
  if (preview.kind === "pdf") {
    return (
      <PdfPreview
        fileData={preview.fileData}
        mimeType={preview.mimeType}
        fileName={preview.title}
        driveWebViewLink={preview.driveWebViewLink}
        initialPage={preview.page}
      />
    );
  }
  if (preview.kind === "image" && preview.fileData) {
    return (
      <img
        src={`data:${preview.mimeType};base64,${preview.fileData}`}
        alt={preview.title}
        style={{ width: "100%", objectFit: "contain" }}
      />
    );
  }
  return (
    // role="status": messaggi come «Caricamento…» o «Più documenti hanno questo nome» vengono annunciati dagli screen reader.
    <pre role="status" className="text-sm whitespace-pre-wrap text-muted-foreground">
      {preview.text || "[Nessun contenuto disponibile]"}
    </pre>
  );
}

// Pannello laterale documento: affianca la chat (resta aperto mentre si continua a chattare).
export function DocumentSidePanel({ preview, width, onClose }: { preview: CitationPreview; width?: number; onClose: () => void }) {
  return (
    <div className="flex-none basis-[560px] min-w-[320px] max-w-[1000px] max-[900px]:basis-full max-[900px]:max-w-full flex flex-col h-full min-h-0 bg-card border-l border-border" style={width ? { flexBasis: width, width } : undefined}>
      <div className="flex items-center gap-2 px-3.5 py-3 border-b border-border">
        <FileText className="w-4 h-4 shrink-0 text-primary" />
        <span className="font-semibold text-sm flex-1 truncate text-foreground" style={ddsSerif}>
          {preview.title}
        </span>
        {preview.driveWebViewLink && (
          <a className={btnGhostSm} href={preview.driveWebViewLink} target="_blank" rel="noreferrer" title="Apri su Drive">
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        )}
        <button className={btnGhostSm} onClick={onClose} title="Chiudi">
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="flex-1 overflow-auto p-3 min-h-0">
        <CitationBody preview={preview} />
      </div>
    </div>
  );
}

export function CitationPreviewModal({
  preview,
  onClose,
}: {
  preview: CitationPreview;
  onClose: () => void;
}) {
  const dlg = useDialogA11y(onClose);
  return (
    <div className="fixed inset-0 z-[300] bg-black/40 backdrop-blur-sm flex items-center justify-center p-5" onClick={onClose}>
      <div {...dlg.panelProps} className="bg-card border border-border rounded-2xl shadow-xl overflow-hidden outline-none" style={{ width: 800, maxHeight: "90vh" }} onClick={(e) => e.stopPropagation()}>
        <div className="px-6 py-5 border-b border-border flex items-center gap-3">
          <FileText className="w-5 h-5 text-primary" />
          <h2 id={dlg.titleId} className="font-bold text-lg flex-1 truncate text-foreground" style={ddsSerif}>
            {preview.title}
          </h2>
          {preview.driveWebViewLink && (
            <a className={btnGhostSm} href={preview.driveWebViewLink} target="_blank" rel="noreferrer">
              Apri su Drive
            </a>
          )}
          <button className={btnGhostSm} onClick={onClose}>
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-6" style={{ minHeight: 400, maxHeight: "75vh", overflow: "auto" }}>
          <CitationBody preview={preview} />
        </div>
      </div>
    </div>
  );
}
