// Divisore verticale del pannello documento (chat). Trascinabile col mouse e, per chi usa la tastiera (T9.2), focalizzabile:
// ← allarga il pannello (il divisore va a sinistra), → lo restringe; Maiusc = passo grande.
export const PANEL_STEP = 24;
export const DOC_PANEL_MIN = 320; // larghezza minima (px) del pannello documento in chat

/** Massimo consentito: lo spazio lasciato alla chat (360 px) o 1000 px, ma mai meno del minimo (a finestre strette vince il minimo). */
export function docPanelMax(viewportWidth: number): number {
  return Math.max(DOC_PANEL_MIN, Math.min(viewportWidth - 360, 1000));
}
export function clampDocPanel(width: number, viewportWidth: number): number {
  return Math.min(Math.max(width, DOC_PANEL_MIN), docPanelMax(viewportWidth));
}

export function PanelDivider({
  width,
  min,
  max,
  onMouseDown,
  onKeyResize,
}: {
  width: number;
  min: number;
  max: number;
  onMouseDown: (e: React.MouseEvent) => void;
  /** Variazione in px della larghezza del pannello (positiva = più largo). */
  onKeyResize: (delta: number) => void;
}) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Ridimensiona il pannello documento"
      aria-valuenow={Math.round(width)}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      className="flex-none basis-[6px] cursor-col-resize bg-transparent relative z-[5] hover:bg-primary/50 active:bg-primary/50 focus-visible:bg-primary/50 focus-visible:outline-none"
      onMouseDown={onMouseDown}
      onKeyDown={(e) => {
        const step = e.shiftKey ? PANEL_STEP * 4 : PANEL_STEP;
        if (e.key === "ArrowLeft") onKeyResize(step);
        else if (e.key === "ArrowRight") onKeyResize(-step);
        else return;
        e.preventDefault();
      }}
      title="Trascina o usa le frecce ← → per ridimensionare"
    />
  );
}
