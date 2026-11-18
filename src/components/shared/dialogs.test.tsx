import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FileConflictDialog, type FileConflictDialogState } from "./FileConflictDialog";
import { ConfirmDialogComponent } from "./ConfirmDialog";

describe("FileConflictDialog", () => {
  const state = (extra: Partial<FileConflictDialogState> = {}): FileConflictDialogState => ({
    isOpen: true,
    fileName: "Nuovo.pdf",
    existingFileName: "Vecchio.pdf",
    contentHash: "abc123",
    onResolve: vi.fn(),
    ...extra,
  });

  it("chiuso: non renderizza nulla", () => {
    const { container } = render(<FileConflictDialog state={state({ isOpen: false })} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("mostra i due nomi e l'hash del contenuto", () => {
    render(<FileConflictDialog state={state()} />);
    expect(screen.getByText("Nuovo.pdf")).toBeInTheDocument();
    expect(screen.getByText("Vecchio.pdf")).toBeInTheDocument();
    expect(screen.getByText("SHA-256: abc123")).toBeInTheDocument();
  });

  it.each([
    [/Sovrascrivi/, "overwrite"],
    [/^Annulla/, "cancel"],
    [/Duplica/, "duplicate"],
  ])("%s → %s", async (name, choice) => {
    const s = state();
    render(<FileConflictDialog state={s} />);
    await userEvent.setup().click(screen.getByRole("button", { name }));
    expect(s.onResolve).toHaveBeenCalledWith(choice);
  });
});

describe("ConfirmDialogComponent", () => {
  const setup = () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    render(<ConfirmDialogComponent dialog={{ title: "Elimina paziente", message: "Operazione irreversibile", onConfirm }} onClose={onClose} />);
    return { user: userEvent.setup(), onConfirm, onClose };
  };

  it("Conferma esegue l'azione e chiude", async () => {
    const { user, onConfirm, onClose } = setup();
    await user.click(screen.getByRole("button", { name: "Conferma" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Annulla e click sullo sfondo chiudono senza eseguire; click sul riquadro no", async () => {
    const { user, onConfirm, onClose } = setup();
    await user.click(screen.getByText("Operazione irreversibile"));
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Annulla" }));
    await user.click(screen.getByText("Elimina paziente").closest(".fixed")!);
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe("ConfirmDialogComponent — decisione a due vie (documento lungo)", () => {
  const setup = (extra = {}) => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const onClose = vi.fn();
    render(
      <ConfirmDialogComponent
        dialog={{ title: "Documento lungo", message: "60 pagine", onConfirm, onCancel, confirmLabel: "Analizza tutto", cancelLabel: "Solo le prime 20 pagine", persistent: true, tone: "primary", ...extra }}
        onClose={onClose}
      />,
    );
    return { user: userEvent.setup(), onConfirm, onCancel, onClose };
  };

  it("etichette personalizzate; confermare non chiama onCancel", async () => {
    const { user, onConfirm, onCancel } = setup();
    await user.click(screen.getByRole("button", { name: "Analizza tutto" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("rinunciare (pulsante o Esc) chiama onCancel e chiude", async () => {
    const { user, onCancel, onClose, onConfirm } = setup();
    await user.click(screen.getByRole("button", { name: "Solo le prime 20 pagine" }));
    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("persistent: il clic fuori dalla finestra NON decide al posto dell'utente", async () => {
    const { user, onCancel, onClose } = setup();
    await user.click(screen.getByText("Documento lungo").closest(".fixed")!);
    expect(onCancel).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("tone primary: il pulsante di conferma non è rosso; di default sì", () => {
    setup();
    expect(screen.getByRole("button", { name: "Analizza tutto" }).className).not.toContain("bg-destructive");
  });
});

describe("ConfirmDialogComponent — terza scelta (extra)", () => {
  it("l'azione extra chiude la finestra senza chiamare né conferma né rinuncia", async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const onExtra = vi.fn();
    const onClose = vi.fn();
    render(<ConfirmDialogComponent dialog={{ title: "T", message: "M", onConfirm, onCancel, extra: { label: "Alternativa", onClick: onExtra } }} onClose={onClose} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Alternativa" }));
    expect(onExtra).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });
});
