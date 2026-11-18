import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useDialogA11y } from "./useDialogA11y";
import { FileConflictDialog } from "@/components/shared/FileConflictDialog";

function Dlg({ title, onClose, children }: { title: string; onClose: () => void; children?: React.ReactNode }) {
  const d = useDialogA11y(onClose);
  return (
    <div {...d.panelProps}>
      <h2 id={d.titleId}>{title}</h2>
      <button>{title}-a</button>
      <button>{title}-b</button>
      {children}
    </div>
  );
}

function App({ onCloseOuter, onCloseInner }: { onCloseOuter: () => void; onCloseInner: () => void }) {
  const [open, setOpen] = useState(false);
  const [inner, setInner] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>apri</button>
      {open && (
        <Dlg title="uno" onClose={() => { onCloseOuter(); setOpen(false); }}>
          <button onClick={() => setInner(true)}>apri-due</button>
          {inner && <Dlg title="due" onClose={() => { onCloseInner(); setInner(false); }} />}
        </Dlg>
      )}
    </>
  );
}

describe("useDialogA11y (T9.1)", () => {
  it("espone ruolo, aria-modal ed etichetta dal titolo", () => {
    render(<Dlg title="uno" onClose={() => {}} />);
    const d = screen.getByRole("dialog", { name: "uno" });
    expect(d.getAttribute("aria-modal")).toBe("true");
  });

  it("porta il focus dentro, tiene Tab dentro in entrambe le direzioni e Esc chiude", () => {
    const onClose = vi.fn();
    render(<Dlg title="uno" onClose={onClose} />);
    const a = screen.getByText("uno-a");
    const b = screen.getByText("uno-b");
    expect(document.activeElement).toBe(a);
    b.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(a); // dall'ultimo al primo
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(b); // dal primo all'ultimo
    const out = document.createElement("button");
    document.body.appendChild(out);
    out.focus();
    expect(document.activeElement).toBe(out);
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(a); // focus finito fuori: rientra
    out.remove();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("con due finestre impilate Esc chiude solo quella in alto; il focus torna a chi l'aveva", () => {
    const outer = vi.fn();
    const inner = vi.fn();
    render(<App onCloseOuter={outer} onCloseInner={inner} />);
    const opener = screen.getByText("apri");
    opener.focus();
    fireEvent.click(opener);
    const openTwo = screen.getByText("apri-due");
    openTwo.focus();
    fireEvent.click(openTwo);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(openTwo); // restituito alla prima finestra
    fireEvent.keyDown(document, { key: "Escape" });
    expect(outer).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(opener);
  });

  it("FileConflictDialog: ha il ruolo dialog e Esc equivale ad «Annulla»", () => {
    const onResolve = vi.fn();
    render(<FileConflictDialog state={{ isOpen: true, fileName: "a.pdf", existingFileName: "b.pdf", contentHash: "h", onResolve }} />);
    expect(screen.getByRole("dialog", { name: /File già presente/ })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onResolve).toHaveBeenCalledWith("cancel");
  });

  it("un controllo interno che gestisce Esc (preventDefault) non chiude la finestra", () => {
    const onClose = vi.fn();
    render(
      <Dlg title="uno" onClose={onClose}>
        <input aria-label="campo" onKeyDown={(e) => e.key === "Escape" && e.preventDefault()} />
      </Dlg>,
    );
    fireEvent.keyDown(screen.getByLabelText("campo"), { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("finestra dentro un'altra montata nello stesso render: Esc chiude quella interna e il focus va a lei", () => {
    const outer = vi.fn();
    const inner = vi.fn();
    render(
      <Dlg title="uno" onClose={outer}>
        <Dlg title="due" onClose={inner} />
      </Dlg>,
    );
    expect(document.activeElement).toBe(screen.getByText("due-a"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
  });

  it("cambio di contenuto nella stessa finestra (focusKey): il focus rimasto fuori rientra", () => {
    function Switch() {
      const [view, setView] = useState<"list" | "detail">("list");
      const d = useDialogA11y(() => {}, { focusKey: view });
      return (
        <div {...d.panelProps}>
          <h2 id={d.titleId}>x</h2>
          {view === "list" ? <button onClick={() => setView("detail")}>apri-articolo</button> : <button onClick={() => setView("list")}>indietro</button>}
        </div>
      );
    }
    render(<Switch />);
    fireEvent.click(screen.getByText("apri-articolo"));
    expect(document.activeElement).toBe(screen.getByText("indietro"));
    fireEvent.click(screen.getByText("indietro"));
    expect(document.activeElement).toBe(screen.getByText("apri-articolo"));
  });
});
