import { describe, it, expect, vi, beforeEach } from "vitest";
import { useState } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/components/documents/PdfPreview", () => ({
  PdfPreview: ({ fileName, initialPage }: { fileName: string; initialPage?: number }) => (
    <div data-testid="pdf-preview">{`${fileName}@${initialPage ?? 1}`}</div>
  ),
}));

import { SettingsModal } from "./settings/SettingsModal";
import { CitationPreviewModal, DocumentSidePanel } from "./citations/CitationPreview";
import { ToastContainer } from "./shared/ToastContainer";
import { useSettings } from "@/hooks/useSettings";
import { useProfile } from "@/hooks/useProfile";
import { useAuth } from "@/hooks/useAuth";
import { fake } from "@/test/fakeSupabase";
import type { User } from "@/types";

beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));

const appUser = { id: "user-1", email: "anna@test.it", role: "fisioterapista" } as User;

describe("SettingsModal", () => {
  function setup(onClose = vi.fn(), onSaved?: (u: unknown) => void) {
    const onLinkGoogle = vi.fn(async () => true);
    function Harness() {
      const settings = useSettings();
      const profile = useProfile(appUser, onSaved);
      return (
        <>
          <button onClick={() => settings.openSettings("Anna", "F")}>apri</button>
          {settings.showSettings && (
            <SettingsModal settings={settings} user={appUser} profile={profile} onClose={onClose} onLinkGoogle={onLinkGoogle} isLinkingGoogle={false} />
          )}
        </>
      );
    }
    render(<Harness />);
    return { user: userEvent.setup(), onClose, onLinkGoogle };
  }

  it("precompila nome e genere, salva il profilo e chiude", async () => {
    const { user, onClose } = setup();
    await user.click(screen.getByText("apri"));
    const name = screen.getByDisplayValue("Anna");
    await user.clear(name);
    await user.type(name, "Anna Verdi");
    await user.selectOptions(screen.getByRole("combobox"), "NB");
    await user.click(screen.getByRole("button", { name: /Salva/ }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(fake.queries[0]).toMatchObject({ table: "profiles", op: "update", payload: { display_name: "Anna Verdi", gender: "NB" } });
  });

  it("scheda Avanzate: collegamento Google e stato utente", async () => {
    const { user, onLinkGoogle } = setup();
    await user.click(screen.getByText("apri"));
    await user.click(screen.getByRole("button", { name: /Avanzate/ }));
    expect(screen.getByText("user-1")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Collega account Google/ }));
    expect(onLinkGoogle).toHaveBeenCalled();
  });

  it("Annulla chiude senza salvare", async () => {
    const { user, onClose } = setup();
    await user.click(screen.getByText("apri"));
    await user.click(screen.getByRole("button", { name: "Annulla" }));
    expect(onClose).toHaveBeenCalled();
    expect(fake.queries).toEqual([]);
  });

  // #39: se il salvataggio del profilo fallisce la finestra RESTA aperta, con i campi e un errore annunciabile; si chiude solo a salvataggio riuscito.
  describe("salvataggio del profilo (#39)", () => {
    const save = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: /Salva/ }));
    const MSG = "Non sono riuscito a salvare il profilo: riprova.";

    it("errore restituito: finestra aperta, campi conservati, messaggio annunciabile, Salva riattivato; il modello non cambia", async () => {
      fake.respond = () => ({ error: { message: "rls" } });
      const { user, onClose } = setup();
      await user.click(screen.getByText("apri"));
      const name = screen.getByDisplayValue("Anna");
      await user.clear(name);
      await user.type(name, "Anna Verdi");
      const before = localStorage.getItem("didi_selected_model");
      await save(user);
      expect(await screen.findByRole("alert")).toHaveTextContent(MSG);
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByDisplayValue("Anna Verdi")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Salva/ })).toBeEnabled();
      expect(localStorage.getItem("didi_selected_model")).toBe(before); // tutto o niente
    });

    it("eccezione di rete: stesso comportamento", async () => {
      fake.respond = () => Promise.reject(new Error("rete"));
      const { user, onClose } = setup();
      await user.click(screen.getByText("apri"));
      await save(user);
      expect(await screen.findByRole("alert")).toHaveTextContent(MSG);
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: /Salva/ })).toBeEnabled();
    });

    it("nuovo tentativo riuscito: l'errore sparisce e la finestra si chiude", async () => {
      let n = 0;
      fake.respond = () => (++n === 1 ? { error: { message: "rls" } } : {});
      const { user, onClose } = setup();
      await user.click(screen.getByText("apri"));
      await save(user);
      await screen.findByRole("alert");
      await save(user);
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("salvataggio in corso: Salva disattivato e il doppio clic scrive una volta sola", async () => {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      fake.respond = () => gate.then(() => ({}));
      const { user, onClose } = setup();
      await user.click(screen.getByText("apri"));
      await save(user);
      expect(screen.getByRole("button", { name: /Salva/ })).toBeDisabled();
      await user.click(screen.getByRole("button", { name: /Salva/ })).catch(() => {});
      release();
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
      expect(fake.queries.filter((q) => q.op === "update")).toHaveLength(1);
    });

    it("a salvataggio riuscito la finestra si chiude e, riaprendola, nome e genere sono quelli nuovi (utente aggiornato in memoria)", async () => {
      function Harness() {
        const [u, setU] = useState<User>({ ...appUser, display_name: "Anna", gender: "F" } as User);
        const settings = useSettings();
        const profile = useProfile(u, (id, upd) => setU((prev) => (prev.id === id ? { ...prev, ...upd } : prev)));
        return (
          <>
            <button onClick={() => settings.openSettings(u.display_name, u.gender)}>apri</button>
            {settings.showSettings && <SettingsModal settings={settings} user={u} profile={profile} onClose={settings.closeSettings} onLinkGoogle={async () => true} isLinkingGoogle={false} />}
          </>
        );
      }
      render(<Harness />);
      const user = userEvent.setup();
      await user.click(screen.getByText("apri"));
      const name = screen.getByDisplayValue("Anna");
      await user.clear(name);
      await user.type(name, "Anna Verdi");
      await save(user);
      await waitFor(() => expect(screen.queryByRole("button", { name: /Salva/ })).toBeNull()); // finestra chiusa davvero
      await user.click(screen.getByText("apri"));
      expect(screen.getByDisplayValue("Anna Verdi")).toBeInTheDocument();
    });

    it("dopo un nuovo tentativo riuscito la finestra si chiude davvero", async () => {
      let n = 0;
      fake.respond = () => (++n === 1 ? { error: { message: "rls" } } : {});
      function Harness() {
        const settings = useSettings();
        const profile = useProfile(appUser);
        return (
          <>
            <button onClick={() => settings.openSettings("Anna", "F")}>apri</button>
            {settings.showSettings && <SettingsModal settings={settings} user={appUser} profile={profile} onClose={settings.closeSettings} onLinkGoogle={async () => true} isLinkingGoogle={false} />}
          </>
        );
      }
      render(<Harness />);
      const user = userEvent.setup();
      await user.click(screen.getByText("apri"));
      await save(user);
      await screen.findByRole("alert");
      await save(user);
      await waitFor(() => expect(screen.queryByRole("button", { name: /Salva/ })).toBeNull());
    });
  });
});

describe("Anteprima citazione", () => {
  it("PDF: apre alla pagina citata", () => {
    render(<CitationPreviewModal preview={{ title: "Esami.pdf", kind: "pdf", fileData: "AA", page: 3 }} onClose={vi.fn()} />);
    expect(screen.getByTestId("pdf-preview")).toHaveTextContent("Esami.pdf@3");
  });

  it("immagine come data URL; testo con fallback se vuoto", () => {
    const { rerender } = render(<DocumentSidePanel preview={{ title: "Foto.png", kind: "image", fileData: "QUJD", mimeType: "image/png" }} onClose={vi.fn()} />);
    expect(screen.getByAltText("Foto.png")).toHaveAttribute("src", "data:image/png;base64,QUJD");
    rerender(<DocumentSidePanel preview={{ title: "Wiki", kind: "text" }} onClose={vi.fn()} />);
    expect(screen.getByText("[Nessun contenuto disponibile]")).toBeInTheDocument();
  });

  it("pannello laterale: link Drive e chiusura", async () => {
    const onClose = vi.fn();
    render(<DocumentSidePanel preview={{ title: "A.pdf", kind: "text", text: "x", driveWebViewLink: "https://drive/a" }} onClose={onClose} />);
    expect(screen.getByTitle("Apri su Drive")).toHaveAttribute("href", "https://drive/a");
    await userEvent.setup().click(screen.getByTitle("Chiudi"));
    expect(onClose).toHaveBeenCalled();
  });
});

describe("ToastContainer", () => {
  it("nessun toast → niente; ogni toast si chiude col suo pulsante", async () => {
    const { container, rerender } = render(<ToastContainer toasts={[]} onRemove={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
    const onRemove = vi.fn();
    rerender(<ToastContainer toasts={[{ id: "a", message: "Salvato", type: "success" }, { id: "b", message: "Errore", type: "error" }]} onRemove={onRemove} />);
    await userEvent.setup().click(screen.getAllByRole("button", { name: "Chiudi notifica" })[1]);
    expect(onRemove).toHaveBeenCalledWith("b");
  });
});
