// Accessibilità comune delle finestre modali (T9.1): ruolo e etichetta, focus iniziale dentro la finestra, Tab che resta
// dentro, Esc che chiude (solo la finestra più in alto se sono impilate) e focus restituito a chi l'aveva prima.
import { useEffect, useId, useRef, type RefObject } from "react";

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

// Pila delle finestre aperte: Esc e Tab riguardano solo l'ultima. Una finestra dentro un'altra sta sempre sopra di essa, anche se
// le due nascono nello stesso render (gli effetti dei figli girano prima di quelli del padre).
const stack: Array<{ id: symbol; panel: HTMLElement | null }> = [];

export function useDialogA11y(
  onClose: () => void,
  opts: { role?: "dialog" | "alertdialog"; initialFocus?: RefObject<HTMLElement | null>; focusKey?: unknown } = {},
) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const initialFocus = opts.initialFocus;

  useEffect(() => {
    const me = Symbol("dialog");
    const panel = panelRef.current;
    const entry = { id: me, panel };
    const inside = stack.findIndex((o) => o.panel && panel && panel !== o.panel && panel.contains(o.panel));
    if (inside >= 0) stack.splice(inside, 0, entry); // le finestre già presenti dentro la mia stanno sopra
    else stack.push(entry);
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (stack[stack.length - 1] === entry) (initialFocus?.current ?? panel?.querySelector<HTMLElement>(FOCUSABLE) ?? panel)?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1]?.id !== me || e.defaultPrevented) return; // defaultPrevented: un controllo interno ha già gestito il tasto
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
        return;
      }
      const panel = panelRef.current; // riletto: il pannello può cambiare (es. da elenco a dettaglio)
      if (e.key !== "Tab" || !panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!panel.contains(active)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      const i = stack.findIndex((o) => o.id === me);
      if (i >= 0) stack.splice(i, 1);
      if (previous && previous.isConnected) previous.focus();
    };
  }, [initialFocus]);

  // Cambio di contenuto nella stessa finestra (es. da elenco a dettaglio): l'elemento che aveva il focus è sparito, lo si riporta dentro.
  const focusKey = opts.focusKey;
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) (panel.querySelector<HTMLElement>(FOCUSABLE) ?? panel).focus();
  }, [focusKey]);

  return {
    titleId,
    panelProps: { ref: panelRef, role: opts.role ?? "dialog", "aria-modal": true as const, "aria-labelledby": titleId, tabIndex: -1 },
  };
}
