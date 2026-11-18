// FileConflictDialog — dialog con 3 opzioni per gestire file duplicati.
// Triggered quando computeSHA256(file) collide con un patient_documents esistente.
//
// Opzioni:
//   - Sovrascrivi (primary): cancella il record esistente + upload nuovo
//   - Annulla: non carica questo file
//   - Duplica (sconsigliato): forza l'upload ignorando il vincolo unique
//
// Il componente è controllato dallo state `fileConflictDialog` in index.tsx.

import { motion } from "framer-motion";
import { Copy, FileWarning, RefreshCw, X } from "lucide-react";
import { ddsSerif, ddsMono } from "@/lib/utils/fonts";
import { useDialogA11y } from "@/hooks/useDialogA11y";

export type FileConflictChoice = "overwrite" | "cancel" | "duplicate";

export interface FileConflictDialogState {
  isOpen: boolean;
  fileName: string;
  existingFileName: string;
  contentHash: string;
  onResolve: (choice: FileConflictChoice) => void;
}

export interface FileConflictDialogProps {
  state: FileConflictDialogState;
}

const btnPriMd = "inline-flex items-center gap-2.5 text-[13.5px] font-semibold rounded-full px-[18px] h-[38px] bg-primary text-primary-foreground shadow-sm hover:brightness-105 transition-all active:scale-[0.97] justify-start";
const btnOutMd = "inline-flex items-center gap-2.5 text-[13.5px] font-semibold rounded-full px-[18px] h-[38px] bg-transparent text-foreground border border-border hover:bg-secondary transition-all active:scale-[0.97] justify-start";
const btnGhostMdBordered = "inline-flex items-center gap-2.5 text-[13.5px] font-semibold rounded-full px-[18px] h-[38px] bg-transparent text-muted-foreground border border-border hover:bg-secondary hover:text-foreground transition-all active:scale-[0.97] justify-start";

export function FileConflictDialog({ state }: FileConflictDialogProps) {
  return state.isOpen ? <FileConflictDialogOpen state={state} /> : null;
}

function FileConflictDialogOpen({ state }: FileConflictDialogProps) {
  const dlg = useDialogA11y(() => state.onResolve("cancel")); // Esc = «Annulla», la scelta sicura (non carica il file)
  return (
    <div className="fixed inset-0 z-[100] bg-black/40 backdrop-blur-sm flex items-center justify-center p-5">
      <motion.div
        {...dlg.panelProps}
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="bg-card border border-border rounded-2xl shadow-xl overflow-hidden outline-none"
        style={{ width: "100%", maxWidth: 480 }}
      >
        <div className="px-6 py-5 border-b border-border flex items-center gap-3">
          <div className="p-2 bg-amber-50 text-amber-600 rounded-lg">
            <FileWarning size={18} />
          </div>
          <div className="flex-1">
            <div id={dlg.titleId} className="text-[15px] font-bold text-foreground" style={ddsSerif}>
              File già presente per questo paziente
            </div>
          </div>
        </div>

        <div className="p-6">
          <p className="text-sm text-foreground leading-relaxed mb-3">
            <strong>{state.fileName}</strong> è identico (stesso contenuto) a{" "}
            <strong>{state.existingFileName}</strong>, già salvato per questo paziente.
          </p>

          <div
            className="text-[11px] text-muted-foreground/70 bg-secondary px-2.5 py-2 rounded-md mb-4 break-all"
            style={ddsMono}
            title="SHA-256 hex del contenuto"
          >
            SHA-256: {state.contentHash}
          </div>

          <p className="text-[13px] text-muted-foreground mb-1">
            Cosa vuoi fare?
          </p>
        </div>

        <div className="px-6 py-3.5 border-t border-border bg-secondary/40 flex flex-col gap-2 items-stretch">
          {/* Sovrascrivi (primary, raccomandato) */}
          <button
            className={btnPriMd}
            onClick={() => state.onResolve("overwrite")}
          >
            <RefreshCw size={16} />
            <span className="flex-1 text-left">
              <strong>Sovrascrivi</strong>
              <div className="text-[11px] opacity-85 mt-0.5">
                Sostituisci il documento esistente con questo nuovo contenuto
              </div>
            </span>
          </button>

          {/* Annulla */}
          <button
            className={btnOutMd}
            onClick={() => state.onResolve("cancel")}
          >
            <X size={16} />
            <span className="flex-1 text-left">
              <strong>Annulla</strong>
              <div className="text-[11px] opacity-85 mt-0.5">
                Non caricare questo file
              </div>
            </span>
          </button>

          {/* Duplica (sconsigliato) */}
          <button
            className={btnGhostMdBordered}
            onClick={() => state.onResolve("duplicate")}
          >
            <Copy size={16} className="text-muted-foreground/70" />
            <span className="flex-1 text-left">
              <strong className="text-muted-foreground/70">
                Duplica <span className="text-[11px]">(sconsigliato)</span>
              </strong>
              <div className="text-[11px] opacity-70 mt-0.5">
                Crea un duplicato per casi speciali (es. versioning)
              </div>
            </span>
          </button>
        </div>
      </motion.div>
    </div>
  );
}
