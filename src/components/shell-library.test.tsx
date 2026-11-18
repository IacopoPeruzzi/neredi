import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";

// Il grafo force-directed usa canvas: qui interessa solo cosa gli viene passato.
vi.mock("@/components/wiki/WikiForceGraph", () => ({
  default: ({ nodes, onNodeClick }: { nodes: Array<{ id: string; name: string }>; onNodeClick?: (id: string) => void }) => (
    <ul aria-label="grafo">
      {nodes.map((n) => (
        <li key={n.id}>
          <button onClick={() => onNodeClick?.(n.id)}>{n.name}</button>
        </li>
      ))}
    </ul>
  ),
}));

import { Sidebar } from "./shell/Sidebar";
import { Header } from "./shell/Header";
import { LibraryModal } from "./library/LibraryModal";
import { KnowledgeMapModal } from "./library/KnowledgeMapModal";
import type { useUI } from "@/hooks/useUI";
import type { User } from "@/types";

const fisio = { id: "u", email: "anna@test.it", display_name: "Anna Verdi", role: "fisioterapista" } as User;

describe("Sidebar", () => {
  function setup(overrides: Partial<ComponentProps<typeof Sidebar>> = {}, sidebarOpen = true) {
    const ui = { isLeftSidebarOpen: sidebarOpen, toggleLeftSidebar: vi.fn() } as unknown as ReturnType<typeof useUI>;
    const props = {
      user: fisio,
      currentPatientDbId: "p1",
      patientLabel: "Mario Rossi",
      phase: "validation" as const,
      onPhaseChange: vi.fn(),
      canGoToPhase: vi.fn((p: string) => p !== "reasoning"),
      onNewPatient: vi.fn(),
      onShowLibrary: vi.fn(),
      onShowWikiGraph: vi.fn(),
      onShowSettings: vi.fn(),
      ui,
      ...overrides,
    };
    render(<Sidebar {...props} />);
    return { ...props, user: userEvent.setup() }; // `user` qui è user-event, non la prop

  }

  it("tracker delle fasi: fatte e attiva cliccabili, future non raggiungibili bloccate", async () => {
    const { user, onPhaseChange } = setup();
    expect(screen.getByText("Mario Rossi")).toBeInTheDocument();
    const [upload, validation, reasoning] = (["upload", "validation", "reasoning"] as const).map(
      (p) => screen.getAllByRole("button").find((b) => b.textContent?.includes(PHASE[p]))!,
    );
    expect(reasoning).toBeDisabled();
    await user.click(upload);
    await user.click(validation);
    expect(vi.mocked(onPhaseChange).mock.calls.map(([p]) => p)).toEqual(["upload", "validation"]);
  });

  it("senza sessione aperta nessun tracker; «Nuovo paziente»", async () => {
    const { user, onNewPatient } = setup({ currentPatientDbId: null });
    expect(screen.queryByText("Sessione aperta")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Nuovo paziente/ }));
    expect(onNewPatient).toHaveBeenCalled();
  });

  it("libreria, knowledge map e menu account con impostazioni", async () => {
    const { user, onShowLibrary, onShowWikiGraph, onShowSettings } = setup();
    await user.click(screen.getByRole("button", { name: /Libreria/ }));
    await user.click(screen.getByRole("button", { name: /Knowledge Map/ }));
    const account = screen.getByRole("button", { name: /Anna Verdi/ });
    expect(account).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("AV")).toBeInTheDocument();
    await user.click(account);
    await user.click(screen.getByRole("button", { name: /Impostazioni/ }));
    expect([onShowLibrary, onShowWikiGraph, onShowSettings].every((f) => vi.mocked(f).mock.calls.length === 1)).toBe(true);
  });

  it("sidebar chiusa: solo il pulsante per riaprirla", async () => {
    const { user, ui } = setup({}, false);
    expect(screen.queryByText(/Nuovo paziente/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Apri sidebar" }));
    expect(ui.toggleLeftSidebar).toHaveBeenCalled();
  });
});
// Etichette delle fasi come le mostra la UI.
import { PHASE_LABELS as PHASE } from "@/config/constants";

describe("Header", () => {
  function setup(isAdmin: boolean) {
    const props = {
      user: fisio,
      patientName: "Mario Rossi",
      isAdmin,
      onLogout: vi.fn(),
      onSettings: vi.fn(),
      onGoHome: vi.fn(),
      onShowAdminDashboard: vi.fn(),
      onShowLibrary: vi.fn(),
    };
    render(<Header {...props} />);
    return { ...props, user: userEvent.setup() }; // `user` qui è user-event, non la prop

  }

  it("il pulsante Admin compare solo agli admin", () => {
    setup(false);
    expect(screen.queryByTitle("Dashboard Admin")).not.toBeInTheDocument();
  });

  it("breadcrumb col paziente; home, admin, libreria, impostazioni, logout", async () => {
    const { user, ...p } = setup(true);
    expect(screen.getByText("Mario Rossi")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Pazienti/ }));
    await user.click(screen.getByTitle("Dashboard Admin"));
    await user.click(screen.getByTitle("Libreria"));
    await user.click(screen.getByTitle("Impostazioni"));
    await user.click(screen.getByTitle("Esci"));
    for (const f of [p.onGoHome, p.onShowAdminDashboard, p.onShowLibrary, p.onSettings, p.onLogout]) expect(f).toHaveBeenCalledTimes(1);
  });
});

describe("LibraryModal", () => {
  const items = [
    { id: "1", title: "Sepsi", content: "Contenuto sepsi", category: "Infettivologia" },
    { id: "2", title: "Scale di rischio", content: "", category: "Metodologia" },
  ];
  function setup(loadContent = vi.fn(async (id: string) => items.find((i) => i.id === id)?.content ?? "")) {
    const props = { libraryItems: items, onClose: vi.fn(), onShowWikiGraph: vi.fn(), loadContent };
    render(<LibraryModal {...props} />);
    return { user: userEvent.setup(), ...props };
  }

  async function setupAndOpen() {
    const ctx = setup();
    await ctx.user.click(screen.getByRole("button", { name: /Sepsi/ }));
    return ctx;
  }

  it("ricerca per titolo o categoria", async () => {
    const { user } = setup();
    expect(screen.getByText("2")).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText("Cerca articoli..."), "metodologia");
    expect(screen.queryByText("Sepsi")).not.toBeInTheDocument();
    expect(screen.getByText("Scale di rischio")).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText("Cerca articoli..."), "zzz");
    expect(screen.getByText("Nessun articolo corrisponde alla ricerca.")).toBeInTheDocument();
  });

  it("apre un articolo in sola lettura: nessun comando di modifica", async () => {
    await setupAndOpen();
    expect(screen.getByText("Contenuto sepsi")).toBeInTheDocument();
    expect(screen.queryByTitle("Modifica")).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Titolo")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("T3.3: un articolo senza testo scaricato mostra «Caricamento…», poi il testo; mai comandi di modifica", async () => {
    let resolve!: (v: string | null) => void;
    const loadContent = vi.fn(() => new Promise<string | null>((r) => (resolve = r)));
    const props = { libraryItems: [{ id: "9", title: "Lazy", category: "Cat" }], onClose: vi.fn(), onShowWikiGraph: vi.fn(), loadContent };
    render(<LibraryModal {...props} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Lazy/ }));
    expect(screen.getByText("Caricamento…")).toBeInTheDocument();
    expect(screen.queryByTitle("Modifica")).not.toBeInTheDocument();
    expect(loadContent).toHaveBeenCalledWith("9");
    await act(async () => resolve("Testo scaricato"));
    expect(screen.getByText("Testo scaricato")).toBeInTheDocument();
    expect(screen.queryByTitle("Modifica")).not.toBeInTheDocument();
  });

  it("T3.3: articolo già con testo → nessuna richiesta; errore di caricamento → messaggio", async () => {
    const { user, loadContent } = setup();
    await user.click(screen.getByRole("button", { name: /Sepsi/ }));
    expect(loadContent).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Chiudi" }));
    const failing = vi.fn(async () => null);
    const props = { libraryItems: [{ id: "9", title: "Rotto", category: "" }], onClose: vi.fn(), onShowWikiGraph: vi.fn(), loadContent: failing };
    render(<LibraryModal {...props} />);
    await user.click(screen.getAllByRole("button", { name: /Rotto/ })[0]);
    expect(await screen.findByText(/Impossibile caricare l'articolo/)).toBeInTheDocument();
  });

  it("T3.3: l'errore tardivo di un articolo chiuso non copre il testo di quello aperto dopo", async () => {
    let failA!: (v: string | null) => void;
    const loadContent = vi.fn((id: string) => (id === "a" ? new Promise<string | null>((r) => (failA = r)) : Promise.resolve("Testo di B")));
    const props = { libraryItems: [{ id: "a", title: "Alfa", category: "" }, { id: "b", title: "Beta", category: "" }], onClose: vi.fn(), onShowWikiGraph: vi.fn(), loadContent };
    render(<LibraryModal {...props} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Alfa/ }));
    await user.click(screen.getByRole("button", { name: "Chiudi" }));
    await user.click(screen.getByRole("button", { name: /Beta/ }));
    expect(await screen.findByText("Testo di B")).toBeInTheDocument();
    await act(async () => failA(null)); // arriva in ritardo l'errore di A
    expect(screen.getByText("Testo di B")).toBeInTheDocument();
    expect(screen.queryByText(/Impossibile caricare/)).not.toBeInTheDocument();
  });

  it("Knowledge Map dalla libreria", async () => {
    const { user, onShowWikiGraph } = setup();
    await user.click(screen.getByRole("button", { name: /Knowledge Map/ }));
    expect(onShowWikiGraph).toHaveBeenCalled();
  });
});

describe("KnowledgeMapModal", () => {
  it("grafo vuoto: lo costruisce all'apertura; nodi cliccabili; ricostruisci", async () => {
    const onBuild = vi.fn();
    const onNodeClick = vi.fn();
    const { rerender } = render(<KnowledgeMapModal onClose={vi.fn()} wikiGraphData={{ nodes: [], links: [] }} isLoading={false} onBuild={onBuild} onNodeClick={onNodeClick} />);
    expect(onBuild).toHaveBeenCalledTimes(1);
    rerender(<KnowledgeMapModal onClose={vi.fn()} wikiGraphData={{ nodes: [{ id: "wiki-sepsi", name: "Sepsi" }], links: [] }} isLoading={false} onBuild={onBuild} onNodeClick={onNodeClick} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Sepsi" }));
    expect(onNodeClick).toHaveBeenCalledWith("wiki-sepsi");
    await user.click(screen.getByRole("button", { name: /Ricostruisci/ }));
    expect(onBuild).toHaveBeenCalledTimes(2);
  });

  it("grafo già pronto: nessuna ricostruzione all'apertura", () => {
    const onBuild = vi.fn();
    render(<KnowledgeMapModal onClose={vi.fn()} wikiGraphData={{ nodes: [{ id: "a", name: "A" }], links: [] }} isLoading={false} onBuild={onBuild} />);
    expect(onBuild).not.toHaveBeenCalled();
  });
});
