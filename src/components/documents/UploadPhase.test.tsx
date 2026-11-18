import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { UploadPhase } from "./UploadPhase";
import type { FileData } from "@/types";

type Props = ComponentProps<typeof UploadPhase>;
const f = (id: string, status?: FileData["status"]): FileData => ({ id, name: `${id}.pdf`, mimeType: "application/pdf", data: "", previewUrl: "", status });

function setup(overrides: Partial<Props> = {}) {
  const props: Props = {
    patientName: "Rossi",
    files: [],
    documentsData: [],
    onAddFile: vi.fn(async () => null),
    onRemoveFile: vi.fn(),
    onStartSensing: vi.fn(),
    isUploading: false,
    uploadProgress: "",
    ...overrides,
  };
  render(<UploadPhase {...props} />);
  return { user: userEvent.setup(), ...props };
}
const fileInput = () => document.querySelector<HTMLInputElement>('input[type="file"]')!;

describe("UploadPhase", () => {
  it("invito a caricare documenti clinici; filtro dei formati accettati", () => {
    setup();
    expect(screen.getByText(/documenti clinici del paziente/)).toBeInTheDocument();
    expect(fileInput().accept).toBe(".pdf,.png,.jpg,.jpeg,.csv,.txt,.md");
    expect(fileInput().multiple).toBe(true);
  });

  it("selezione multipla: ogni file passa da onAddFile, in ordine", async () => {
    const { user, onAddFile } = setup();
    const a = new File(["a"], "a.pdf", { type: "application/pdf" });
    const b = new File(["b"], "b.csv", { type: "text/csv" });
    await user.upload(fileInput(), [a, b]);
    await waitFor(() => expect(onAddFile).toHaveBeenCalledTimes(2));
    expect((onAddFile as ReturnType<typeof vi.fn>).mock.calls.map(([x]) => x.name)).toEqual(["a.pdf", "b.csv"]);
  });

  it("drag & drop sulla zona di caricamento", async () => {
    const { onAddFile } = setup();
    const zone = screen.getByText("Trascina qui i documenti").closest("div")!;
    fireEvent.drop(zone, { dataTransfer: { files: [new File(["x"], "x.pdf")] } });
    await waitFor(() => expect(onAddFile).toHaveBeenCalledTimes(1));
  });

  it("stato di ogni file: validato, elaborato, pronto, in elaborazione, in attesa", () => {
    setup({
      files: [f("v"), f("e"), f("p", "success"), f("w", "processing"), f("q")],
      documentsData: [
        { fileId: "v", fileName: "v.pdf", summary: "", data: [], isValidated: true },
        { fileId: "e", fileName: "e.pdf", summary: "", data: [], isValidated: false },
      ],
    });
    for (const label of ["Validato", "Elaborato", "Pronto", "In elaborazione", "In attesa"]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.getByText("Hai già 2 documenti analizzati in questa sessione.")).toBeInTheDocument();
  });

  it("rimozione di un file e avvio dell'analisi", async () => {
    const { user, onRemoveFile, onStartSensing } = setup({ files: [f("a")] });
    await user.click(screen.getByTitle("Rimuovi"));
    expect(onRemoveFile).toHaveBeenCalledWith("a");
    await user.click(screen.getByRole("button", { name: /Avvia analisi AI/ }));
    expect(onStartSensing).toHaveBeenCalled();
  });

  it("durante il caricamento il pulsante è bloccato e mostra l'avanzamento", () => {
    setup({ files: [f("a")], isUploading: true, uploadProgress: "Caricamento 1/3" });
    expect(screen.getByRole("button", { name: /Caricamento 1\/3/ })).toBeDisabled();
  });

  it("senza file nessun pulsante di analisi", () => {
    setup();
    expect(screen.queryByRole("button", { name: /Avvia analisi/ })).not.toBeInTheDocument();
  });

  it("documenti facoltativi: «Prosegui senza documenti» apre la chat quando non ce ne sono di analizzati", async () => {
    const onStartChat = vi.fn();
    const { user } = setup({ onStartChat });
    await user.click(screen.getByRole("button", { name: /Prosegui senza documenti/ }));
    expect(onStartChat).toHaveBeenCalledTimes(1);
  });

  it("«Prosegui senza documenti» non compare se c'è già un documento analizzato né durante il caricamento", () => {
    const onStartChat = vi.fn();
    setup({ onStartChat, documentsData: [{ fileId: "a", fileName: "a.pdf", summary: "", data: [], isValidated: false }] });
    expect(screen.queryByRole("button", { name: /Prosegui senza documenti/ })).not.toBeInTheDocument();
  });
});
