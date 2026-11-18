import { useRef, useState } from "react";
import { BookOpen, X, Library as LibraryIcon } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import type { LibraryItem } from "@/types";
import { ddsSerif, ddsMono } from "@/lib/utils/fonts";
import { useDialogA11y } from "@/hooks/useDialogA11y";

const btnGhostSm = "inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-full px-3.5 h-[30px] text-muted-foreground border border-transparent hover:bg-secondary hover:text-foreground hover:border-border transition-all active:scale-[0.97]";
const btnOutMd = "inline-flex items-center justify-center gap-2 text-[13.5px] font-semibold rounded-full px-[18px] h-[38px] bg-transparent text-foreground border border-border hover:bg-secondary transition-all active:scale-[0.97] disabled:opacity-45 disabled:cursor-not-allowed disabled:pointer-events-none";
const inputCls = "bg-card border border-border rounded-lg px-3.5 py-2.5 text-sm text-foreground outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20 w-full placeholder:text-muted-foreground";
const badgeAcc = "inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full bg-accent text-primary";

export function LibraryModal({
  libraryItems,
  onClose,
  onShowWikiGraph,
  loadContent,
}: {
  libraryItems: LibraryItem[];
  /** Testo di un articolo (la lista carica solo i metadati): dalla cache o con una richiesta. `null` = errore. */
  loadContent: (id: string) => Promise<string | null>;
  onClose: () => void;
  onShowWikiGraph: () => void;
}) {
  const [search, setSearch] = useState("");
  const [activeItem, setActiveItem] = useState<LibraryItem | null>(null);

  const filtered = libraryItems.filter(
    (it) =>
      (it.title || "").toLowerCase().includes(search.toLowerCase()) ||
      (it.category || "").toLowerCase().includes(search.toLowerCase()),
  );

  // Apre un articolo: il testo si scarica ora (una richiesta) se non è già in memoria.
  const [contentError, setContentError] = useState(false);
  const openedId = useRef<string | null>(null);
  const openItem = (it: LibraryItem) => {
    openedId.current = it.id;
    setActiveItem(it);
    setContentError(false);
    if (it.content !== undefined) return;
    void loadContent(it.id).then((content) => {
      // Solo se l'articolo aperto è ancora questo (chiuso/riaperto un altro nel frattempo → risposta ignorata, anche l'errore).
      if (openedId.current !== it.id) return;
      if (content === null) setContentError(true);
      else setActiveItem((cur) => (cur && cur.id === it.id ? { ...cur, content } : cur));
    });
  };

  const dlg = useDialogA11y(() => {
    if (activeItem) {
      openedId.current = null;
      setActiveItem(null);
    } else onClose();
  }, { focusKey: activeItem?.id ?? null });

  if (activeItem) {
    return (
      <div className="fixed inset-0 z-[300] bg-black/40 backdrop-blur-sm flex items-center justify-center p-5" onClick={() => { openedId.current = null; setActiveItem(null); }}>
        <div {...dlg.panelProps} className="bg-card border border-border rounded-2xl shadow-xl overflow-hidden outline-none" style={{ width: 720, maxHeight: "85vh" }} onClick={(e) => e.stopPropagation()}>
          <div className="px-6 py-5 border-b border-border flex items-center gap-3">
            <BookOpen className="w-5 h-5 text-primary" />
            <h2 id={dlg.titleId} className="font-bold text-lg flex-1 truncate text-foreground" style={ddsSerif}>{activeItem.title}</h2>
            <button className={btnGhostSm} onClick={() => { openedId.current = null; setActiveItem(null); }}>
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="p-6" style={{ maxHeight: "65vh", overflow: "auto" }}>
            {activeItem.category && (
              <span className={cn(badgeAcc, "mb-3 inline-block")}>{activeItem.category}</span>
            )}
            <pre className="whitespace-pre-wrap text-sm text-muted-foreground">
              {contentError
                ? "Impossibile caricare l'articolo. Chiudi e riprova."
                : activeItem.content === undefined
                  ? "Caricamento…"
                  : activeItem.content || "(nessun contenuto)"}
            </pre>
          </div>
          <div className="px-6 py-3.5 border-t border-border bg-secondary/40 flex justify-end gap-2">
            <button className={btnOutMd} onClick={() => { openedId.current = null; setActiveItem(null); }}>
              Chiudi
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[300] bg-black/40 backdrop-blur-sm flex items-center justify-center p-5" onClick={onClose}>
      <div {...dlg.panelProps} className="bg-card border border-border rounded-2xl shadow-xl overflow-hidden outline-none" style={{ width: 640, maxHeight: "85vh" }} onClick={(e) => e.stopPropagation()}>
        <div className="px-6 py-5 border-b border-border flex items-center gap-3">
          <LibraryIcon className="w-5 h-5 text-primary" />
          <h2 id={dlg.titleId} className="font-bold text-lg flex-1 text-foreground" style={ddsSerif}>Libreria Wiki</h2>
          <button className={btnGhostSm} onClick={onClose}>
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6">
          <input
            type="text"
            aria-label="Cerca articoli"
            className={cn(inputCls, "mb-3")}
            placeholder="Cerca articoli..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />

          <div className="flex items-center justify-between mb-2">
            <span className="text-sm text-muted-foreground">
              <span style={ddsMono}>{filtered.length}</span> articoli
            </span>
            <button className={btnGhostSm} onClick={onShowWikiGraph}>
              <BookOpen className="w-3.5 h-3.5" /> Knowledge Map
            </button>
          </div>

          <div className="max-h-96 overflow-auto">
            {filtered.length === 0 ? (
              <p className="text-sm p-4 text-center text-muted-foreground/70">
                {libraryItems.length === 0
                  ? "Nessun articolo."
                  : "Nessun articolo corrisponde alla ricerca."}
              </p>
            ) : (
              filtered.map((it) => (
                <button
                  key={it.id}
                  className="bg-card border border-border rounded-2xl overflow-hidden hover:shadow-md transition-shadow block w-full text-left p-3 mb-2"
                  onClick={() => openItem(it)}
                >
                  <div className="font-semibold text-foreground" style={ddsSerif}>{it.title}</div>
                  {it.category && (
                    <span className={cn(badgeAcc, "mt-1 inline-block")}>
                      {it.category}
                    </span>
                  )}
                </button>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
