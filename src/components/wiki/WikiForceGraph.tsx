// Grafo force-directed degli articoli wiki (react-force-graph-2d).
// Replica del DashboardGraph del progetto originale (didi_allcloud_cloudflare):
// colori per categoria, nodo "index" evidenziato, label con sfondo, particelle
// direzionali sui link, legenda categorie in basso. Lazy-loaded.

import { useEffect, useRef, useState } from "react";
import ForceGraph2D from "react-force-graph-2d";
import { RefreshCw, Brain } from "lucide-react";

export interface GraphNode {
  id: string;
  name: string;
  group?: string; // categoria (mappata su categoryColors)
  val?: number;
}
export interface GraphLink {
  source: string;
  target: string;
  value?: number;
}

// Colori per categoria: le categorie sono le cartelle della wiki (src/lib/wiki/kb.ts, FOLDER_CATEGORIES) più quelle delle sorgenti.
const categoryColors: Record<string, string> = {
  Condizioni: "#ef4444",
  Regioni: "#3b82f6",
  Concetti: "#22c55e",
  Fonti: "#f59e0b",
  "Entità": "#9333ea",
  Sintesi: "#06b6d4",
  Metodologia: "#6366f1",
  Indice: "#000000",
  Generale: "#64748b",
};

function colorFor(node: any): string {
  return categoryColors[node.group] || categoryColors[node.category] || categoryColors.Generale;
}

export default function WikiForceGraph({
  nodes,
  links,
  isLoading,
  onNodeClick,
}: {
  nodes: GraphNode[];
  links: GraphLink[];
  isLoading?: boolean;
  onNodeClick?: (id: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const fgRef = useRef<any>(null);
  const [width, setWidth] = useState(800);

  // Larghezza responsiva (il grafo canvas ha bisogno di width esplicita).
  useEffect(() => {
    if (!containerRef.current) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) setWidth(entry.contentRect.width);
    });
    ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, []);

  // Tuning forze d3 (come l'originale): più repulsione, link più lunghi.
  useEffect(() => {
    if (fgRef.current) {
      fgRef.current.d3Force("charge")?.strength(-250);
      fgRef.current.d3Force("link")?.distance(120);
    }
  }, [nodes, links]);

  // react-force-graph muta gli oggetti: passiamo copie per non corrompere lo stato.
  const graphData = { nodes: nodes.map((n) => ({ ...n })), links: links.map((l) => ({ ...l })) };

  return (
    <div ref={containerRef} className="bg-secondary" style={{ height: 650, position: "relative" }}>
      {isLoading && (
        <div className="bg-secondary" style={{ position: "absolute", inset: 0, zIndex: 10, display: "flex", alignItems: "center", justifyContent: "center", backdropFilter: "blur(2px)" }}>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12 }}>
            <RefreshCw className="w-8 h-8 animate-spin text-primary" />
            <p className="text-sm font-medium text-muted-foreground/70">Caricamento Grafo della Conoscenza...</p>
          </div>
        </div>
      )}

      {!isLoading && nodes.length === 0 && (
        <div className="bg-secondary" style={{ position: "absolute", inset: 0, zIndex: 10, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div className="text-muted-foreground/70" style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
            <Brain size={32} opacity={0.5} />
            <p style={{ fontSize: 13 }}>Nessun dato disponibile per il grafo.</p>
          </div>
        </div>
      )}

      <ForceGraph2D
        ref={fgRef}
        graphData={graphData}
        nodeLabel="name"
        nodeColor={(node: any) => colorFor(node)}
        linkColor={() => "#cbd5e1"}
        nodeRelSize={6}
        linkDirectionalParticles={2}
        linkDirectionalParticleSpeed={0.005}
        nodeCanvasObject={(node: any, ctx: CanvasRenderingContext2D, globalScale: number) => {
          const label = node.name;
          const isIndex = node.id === "index";
          const radius = isIndex ? 10 : 6;

          const labelVisible = isIndex ? globalScale > 0.3 : globalScale > 0.8;
          const fontSize = 12 / globalScale;
          ctx.font = `${isIndex ? "bold" : "normal"} ${fontSize}px Sans-Serif`;

          if (isIndex && globalScale > 0.2) {
            ctx.shadowColor = "rgba(37, 99, 235, 0.4)";
            ctx.shadowBlur = 10 / globalScale;
          }

          ctx.beginPath();
          ctx.arc(node.x, node.y, radius, 0, 2 * Math.PI, false);
          ctx.fillStyle = isIndex ? "#2563eb" : colorFor(node);
          ctx.fill();
          ctx.shadowBlur = 0;

          ctx.strokeStyle = "#fff";
          ctx.lineWidth = (isIndex ? 2 : 1) / globalScale;
          ctx.stroke();

          if (labelVisible) {
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            const yOffset = isIndex ? -(radius + 10) : -(radius + 5);

            if (isIndex) {
              const textWidth = ctx.measureText(label).width;
              ctx.fillStyle = "rgba(37, 99, 235, 0.9)";
              const padding = 4 / globalScale;
              const rectH = fontSize + padding;
              const rectW = textWidth + padding * 2;
              ctx.beginPath();
              ctx.roundRect(node.x - rectW / 2, node.y + yOffset - rectH / 2, rectW, rectH, 3 / globalScale);
              ctx.fill();
              ctx.fillStyle = "#ffffff";
              ctx.fillText(label, node.x, node.y + yOffset);
            } else {
              if (globalScale > 1.2) {
                const textWidth = ctx.measureText(label).width;
                ctx.fillStyle = "rgba(255, 255, 255, 0.8)";
                ctx.fillRect(node.x - textWidth / 2 - 2, node.y + yOffset - fontSize / 2 - 1, textWidth + 4, fontSize + 2);
              }
              ctx.fillStyle = "#1e293b";
              ctx.fillText(label, node.x, node.y + yOffset);
            }
          }
        }}
        onNodeClick={(node: any) => onNodeClick?.(node.id)}
        width={width}
        height={650}
      />

      {/* Legenda categorie */}
      <div
        className="bg-card rounded-2xl border border-border shadow-sm"
        style={{
          position: "absolute",
          bottom: 16,
          left: 16,
          right: 16,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 16,
          backdropFilter: "blur(8px)",
          padding: "10px 16px",
          overflowX: "auto",
        }}
      >
        {Object.entries(categoryColors).map(([cat, color]) => (
          <div key={cat} style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
            <div style={{ width: 8, height: 8, borderRadius: "50%", backgroundColor: color }} />
            <span className="text-muted-foreground/70" style={{ fontSize: 9, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.07em", whiteSpace: "nowrap" }}>
              {cat}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
