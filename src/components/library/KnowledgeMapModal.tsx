import { useEffect, lazy, Suspense } from "react";
import { BookOpen, X, RefreshCw, Loader2 } from "lucide-react";
import { ddsSerif } from "@/lib/utils/fonts";
import { useDialogA11y } from "@/hooks/useDialogA11y";

// Grafo wiki force-directed (react-force-graph-2d è pesante): lazy on-demand.
const WikiForceGraphLazy = lazy(() => import("@/components/wiki/WikiForceGraph"));

const btnGhostSm = "inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-full px-3.5 h-[30px] text-muted-foreground border border-transparent hover:bg-secondary hover:text-foreground hover:border-border transition-all active:scale-[0.97]";
const btnPriSm = "inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-full px-3.5 h-[30px] bg-primary text-primary-foreground shadow-sm hover:brightness-105 transition-all active:scale-[0.97]";

export function KnowledgeMapModal({
  onClose,
  wikiGraphData,
  isLoading,
  onBuild,
  onNodeClick,
}: {
  onClose: () => void;
  wikiGraphData: { nodes: Array<{ id: string; name: string; group?: string }>; links: Array<{ source: string; target: string }> };
  isLoading: boolean;
  /** `force`: ricostruzione esplicita (ricarica i dati); senza, usa il grafo già costruito. */
  onBuild: (force?: boolean) => Promise<void> | void;
  onNodeClick?: (id: string) => void;
}) {
  const dlg = useDialogA11y(onClose);
  useEffect(() => {
    if (wikiGraphData.nodes.length === 0 && !isLoading) {
      onBuild();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="fixed inset-0 z-[300] bg-black/40 backdrop-blur-sm flex items-center justify-center p-5" onClick={onClose}>
      <div {...dlg.panelProps} className="bg-card border border-border rounded-2xl shadow-xl overflow-hidden outline-none" style={{ width: 900, maxHeight: "90vh" }} onClick={(e) => e.stopPropagation()}>
        <div className="px-6 py-5 border-b border-border flex items-center gap-3">
          <BookOpen className="w-5 h-5 text-primary" />
          <h2 id={dlg.titleId} className="font-bold text-lg flex-1 text-foreground" style={ddsSerif}>Knowledge Map</h2>
          <button className={btnPriSm} onClick={() => onBuild(true)}>
            <RefreshCw className="w-3.5 h-3.5" /> Ricostruisci
          </button>
          <button className={btnGhostSm} onClick={onClose}>
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-0">
          <Suspense
            fallback={
              <div className="flex items-center justify-center" style={{ height: 650 }}>
                <Loader2 className="w-8 h-8 animate-spin text-primary" />
              </div>
            }
          >
            <WikiForceGraphLazy
              nodes={wikiGraphData.nodes}
              links={wikiGraphData.links}
              isLoading={isLoading}
              onNodeClick={onNodeClick}
            />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
