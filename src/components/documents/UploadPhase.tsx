import { useRef, useState } from "react";
import { FileUp, FileText, Trash2, Loader2, Sparkles, Check, Info, MessageSquare } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { ACCEPTED_DOCUMENT_ACCEPT_ATTR } from "@/lib/utils/uploads";
import type { FileData, DocumentAnalysis } from "@/types";
import { ddsSerif } from "@/lib/utils/fonts";

export function UploadPhase({
  patientName,
  files,
  documentsData,
  onAddFile,
  onRemoveFile,
  onStartSensing,
  onStartChat,
  isUploading,
  uploadProgress,
}: {
  patientName: string;
  files: FileData[];
  documentsData: DocumentAnalysis[];
  onAddFile: (file: File) => Promise<FileData | null>;
  onRemoveFile: (id: string) => void;
  onStartSensing: (explicitFiles?: FileData[]) => void;
  /** I documenti sono facoltativi: «Prosegui senza documenti» apre la chat sul caso (solo se non ce ne sono di analizzati). */
  onStartChat?: () => void;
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
    <div className="max-w-[880px]">
      <p className="text-[11px] text-muted-foreground mb-1">Fase 2 · {patientName || "Nuovo paziente"}</p>
      <h1 className="text-[22px] font-semibold text-foreground mb-1" style={ddsSerif}>
        {patientName || "Nuova Sessione"}
      </h1>
      <p className="text-[14px] text-muted-foreground mb-6">
        Carica i documenti clinici del paziente (PDF, referti, esami). Sono facoltativi: puoi anche passare direttamente alla chat e presentare il caso a voce.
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

      <div className="flex items-start gap-3 bg-accent/50 border border-border rounded-2xl px-5 py-4 mt-5">
        <Info className="w-4 h-4 text-primary mt-0.5 shrink-0" />
        <p className="text-[12px] text-muted-foreground leading-relaxed">
          <span className="font-medium text-foreground">Estrazione automatica del testo.</span>{" "}
          Il testo selezionabile viene estratto localmente dai PDF; le pagine scansionate vengono elaborate con OCR tramite Gemini (Google). I dati vengono trasmessi in modo cifrato.
        </p>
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
      {onStartChat && documentsData.length === 0 && (
        <button
          type="button"
          onClick={onStartChat}
          disabled={isUploading}
          className="w-full mt-5 flex items-center justify-center gap-2 py-3 border border-border bg-card text-foreground rounded-xl text-[14px] font-medium hover:bg-secondary/50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <MessageSquare className="w-4 h-4" /> Prosegui senza documenti
        </button>
      )}
    </div>
  );
}
