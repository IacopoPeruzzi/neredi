// «Ri-analizza» (T5.14): scelta fra rilettura dal solo testo e rilettura che guarda anche le immagini delle pagine.
// Le scelte con immagini compaiono solo per i PDF con rapporto di lettura (pagesTotal). Nessuna stima di chiamate o crediti (scelta della responsabile).
import { useMemo, useRef, useState } from "react";
import { useDialogA11y } from "@/hooks/useDialogA11y";
import { cn } from "@/lib/utils/cn";
import { ddsSerif } from "@/lib/utils/fonts";
import { parsePageRanges, formatPageRanges } from "@/lib/utils/pageRanges";
import type { ReanalyzeRequest } from "@/types";

const btnOutMd = "inline-flex items-center justify-center gap-2 text-[13.5px] font-semibold rounded-full px-[18px] h-[38px] bg-transparent text-foreground border border-border hover:bg-secondary transition-all active:scale-[0.97]";
const btnPriMd = "inline-flex items-center justify-center gap-2 text-[13.5px] font-semibold rounded-full px-[18px] h-[38px] bg-primary text-primary-foreground shadow-sm hover:brightness-105 transition-all active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none";

/** Oltre questo numero di pagine non si mostrano le caselle (resta il campo «1-3, 7»). */
export const MAX_PAGE_CHECKBOXES = 40;

type Mode = "none" | "all" | "pages";

export function ReanalyzeDialog({
  pagesTotal,
  validated,
  onConfirm,
  onClose,
}: {
  /** Pagine del PDF; assente per CSV/TXT/immagini (resta la sola scelta dal testo). */
  pagesTotal?: number;
  validated: boolean;
  onConfirm: (request: ReanalyzeRequest) => void;
  onClose: () => void;
}) {
  const canImages = !!pagesTotal && pagesTotal > 0;
  const total = pagesTotal ?? 0;
  const [mode, setMode] = useState<Mode>("none");
  const [text, setText] = useState("");
  const cancelRef = useRef<HTMLButtonElement>(null);
  const { titleId, panelProps } = useDialogA11y(onClose, { role: "dialog", initialFocus: cancelRef });
  const parsed = useMemo(() => parsePageRanges(text, total), [text, total]);
  const selected = parsed.pages;
  const invalid = mode === "pages" && (!!parsed.error || selected.length === 0);

  const setSelected = (pages: number[]) => setText(formatPageRanges(pages));
  const toggle = (p: number) => setSelected(selected.includes(p) ? selected.filter((x) => x !== p) : [...selected, p].sort((a, b) => a - b));

  const confirm = () => {
    if (mode === "none") onConfirm({ images: "none" });
    else if (mode === "all") onConfirm({ images: "all" });
    else if (!invalid) onConfirm({ images: "pages", pages: selected });
  };

  const radio = (value: Mode, label: string, hint: string) => (
    <label className={cn("flex gap-2.5 items-start rounded-xl border px-3 py-2.5 cursor-pointer", mode === value ? "border-primary bg-secondary/50" : "border-border")}>
      <input type="radio" name="reanalyze-mode" className="mt-1" checked={mode === value} onChange={() => setMode(value)} />
      <span>
        <span className="block text-[13.5px] font-semibold text-foreground">{label}</span>
        <span className="block text-[12.5px] text-muted-foreground">{hint}</span>
      </span>
    </label>
  );

  return (
    <div className="fixed inset-0 z-[300] bg-black/40 backdrop-blur-sm flex items-center justify-center p-5" onClick={onClose}>
      <div {...panelProps} className="bg-card border border-border rounded-2xl shadow-xl w-full max-w-[480px] max-h-[90vh] overflow-auto p-6 outline-none" onClick={(e) => e.stopPropagation()}>
        <h3 id={titleId} className="font-bold text-lg mb-3 text-foreground" style={ddsSerif}>Ri-analizza il documento</h3>
        <div className="flex flex-col gap-2 mb-3">
          {radio("none", "Ri-analizza dal testo", "Come sempre: l'AI rilegge il testo già estratto.")}
          {canImages && radio("all", "Rileggi guardando tutte le pagine", "L'AI riceve il testo e anche l'immagine di ogni pagina. Utile per tabelle e moduli.")}
          {canImages && radio("pages", "Rileggi guardando alcune pagine", "Testo per tutto il documento, immagini solo per le pagine che scegli.")}
        </div>
        {canImages && mode === "pages" && (
          <div className="mb-3">
            {total <= MAX_PAGE_CHECKBOXES && (
              <fieldset className="mb-2">
                <legend className="sr-only">Pagine da guardare</legend>
                <div className="flex flex-wrap gap-1.5 mb-1.5">
                  {Array.from({ length: total }, (_, i) => i + 1).map((p) => (
                    <label key={p} className={cn("flex items-center gap-1 rounded-lg border px-2 py-1 text-[12px] cursor-pointer", selected.includes(p) ? "border-primary bg-secondary/50" : "border-border")}>
                      <input type="checkbox" checked={selected.includes(p)} onChange={() => toggle(p)} aria-label={`Pagina ${p}`} />
                      {p}
                    </label>
                  ))}
                </div>
                <div className="flex gap-3 text-[12px]">
                  <button type="button" className="underline text-muted-foreground" onClick={() => setSelected(Array.from({ length: total }, (_, i) => i + 1))}>Seleziona tutte</button>
                  <button type="button" className="underline text-muted-foreground" onClick={() => setText("")}>Nessuna</button>
                </div>
              </fieldset>
            )}
            <label className="block text-[12.5px] text-muted-foreground mb-1" htmlFor="reanalyze-pages">Pagine (ad esempio 1-3, 7) — il documento ha {total} {total === 1 ? "pagina" : "pagine"}</label>
            <input
              id="reanalyze-pages"
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-[13px]"
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-invalid={!!parsed.error}
              aria-describedby={parsed.error ? "reanalyze-pages-err" : undefined}
            />
            {parsed.error && <p id="reanalyze-pages-err" role="alert" className="text-[12.5px] text-destructive mt-1">{parsed.error}</p>}
          </div>
        )}
        <p className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900 mb-4">
          I dati estratti attuali verranno sostituiti: le modifiche fatte a mano (correzioni, voci aggiunte o eliminate) andranno perse e il documento tornerà da validare.
          {validated && " Il documento è già validato: la validazione verrà annullata."}
          {" "}La nota del professionista si conserva.
        </p>
        <div className="flex gap-2 justify-end">
          <button ref={cancelRef} className={btnOutMd} onClick={onClose}>Annulla</button>
          <button className={btnPriMd} onClick={confirm} disabled={invalid}>Conferma</button>
        </div>
      </div>
    </div>
  );
}
