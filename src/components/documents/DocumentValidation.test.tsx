import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";

// react-pdf/pdf.js non girano in jsdom: l'anteprima PDF vera si verifica negli E2E.
vi.mock("./PdfPreview", () => ({
  PdfPreview: ({ fileName }: { fileName: string }) => <div data-testid="pdf-preview">{fileName}</div>,
}));

import { DocumentValidation } from "./DocumentValidation";
import { useDocuments } from "@/hooks/useDocuments";
import type { DocumentAnalysis, FileData } from "@/types";

const doc = (fileId: string, extra: Partial<DocumentAnalysis> = {}): DocumentAnalysis => ({
  fileId,
  fileName: `${fileId}.pdf`,
  summary: `Sintesi ${fileId}`,
  data: [
    { id: `${fileId}-1`, category: "Esami", value: "Hb 10", source: "pag. 1" },
    { id: `${fileId}-2`, category: "Diagnosi", value: "Anemia", source: "pag. 2" },
  ],
  isValidated: false,
  extractedText: `Testo estratto di ${fileId}`,
  ...extra,
});
const file = (id: string, extra: Partial<FileData> = {}): FileData => ({
  id,
  name: `${id}.pdf`,
  mimeType: "application/pdf",
  data: "QUJD",
  previewUrl: "",
  ...extra,
});

interface Opts {
  docs?: DocumentAnalysis[];
  files?: FileData[];
  isAnalyzing?: boolean;
  onEnsureFileData?: (f: FileData) => Promise<boolean>;
}

// Stato vero di useDocuments, come in App.tsx.
function setup({ docs = [doc("A")], files = [file("A")], isAnalyzing = false, onEnsureFileData = async () => true }: Opts = {}) {
  const exclusion = vi.fn();
  const spies = { onReanalyze: vi.fn(), onRereadPages: vi.fn(), onDownloadDrive: vi.fn(), onStartChat: vi.fn(), onEnsureFileData: vi.fn(onEnsureFileData) };
  let api!: ReturnType<typeof useDocuments>;
  function Harness({ analyzing }: { analyzing: boolean }) {
    api = useDocuments("user-1");
    useEffect(() => {
      api.setFiles(files);
      api.setDocumentsData(docs);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    if (api.files.length === 0 && files.length > 0) return null;
    return (
      <DocumentValidation
        documentsData={api.documentsData}
        files={api.files}
        patientName="Rossi"
        isAnalyzing={analyzing}
        progressText="Analisi 1/2"
        onUpdateItem={api.updateDocItem}
        onAddItem={api.addDocItem}
        onRemoveItem={api.removeDocItem}
        onUpdateSummary={api.updateDocSummary}
        onToggleValidation={api.toggleValidation}
        onSetExclusion={(id, excluded, note) => {
          exclusion(id, excluded, note);
          api.setDocumentsData((prev) => prev.map((d) => (d.fileId === id ? { ...d, excluded, professionalNote: excluded ? note?.trim() || undefined : d.professionalNote } : d)));
        }}
        {...spies}
      />
    );
  }
  const user = userEvent.setup();
  const view = render(<Harness analyzing={isAnalyzing} />);
  return { user, exclusion, ...spies, api: () => api, rerender: (analyzing: boolean) => view.rerender(<Harness analyzing={analyzing} />) };
}

beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));

// In jsdom ogni rettangolo è 0×0: react-resizable-panels scambia il click simulato di
// user.type per un trascinamento del separatore e ruba il focus. Si scrive quindi con
// focus + tastiera (niente click), sostituendo il contenuto selezionato.
async function retype(user: ReturnType<typeof userEvent.setup>, el: HTMLElement, text: string) {
  (el as HTMLInputElement).focus();
  (el as HTMLInputElement).select();
  await user.keyboard(text);
}

describe("DocumentValidation — revisione dei parametri", () => {
  it("mostra i parametri raggruppati per categoria e la sintesi", () => {
    setup();
    expect(screen.getByText("Esami")).toBeInTheDocument();
    expect(screen.getByText("Diagnosi")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Hb 10")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Sintesi A")).toBeInTheDocument();
  });

  it("modifica valore e fonte, aggiunge e rimuove un parametro", async () => {
    const { user, api } = setup();
    await retype(user, screen.getByDisplayValue("Hb 10"), "Hb 12");
    await retype(user, screen.getByDisplayValue("pag. 1"), "pag. 3");
    expect(api().documentsData[0].data[0]).toMatchObject({ value: "Hb 12", source: "pag. 3" });

    await user.click(screen.getAllByTitle("Rimuovi parametro")[1]);
    expect(api().documentsData[0].data.map((i) => i.value)).toEqual(["Hb 12"]);

    await user.click(screen.getByRole("button", { name: /Aggiungi/ }));
    expect(api().documentsData[0].data).toHaveLength(2);
  });

  it("modifica della sintesi", async () => {
    const { user, api } = setup();
    await retype(user, screen.getByDisplayValue("Sintesi A"), "Nuova sintesi");
    expect(api().documentsData[0].summary).toBe("Nuova sintesi");
  });

  it("nessun parametro: messaggio che invita ad aggiungerne", () => {
    setup({ docs: [doc("A", { data: [] })] });
    expect(screen.getByText(/Nessun parametro estratto/)).toBeInTheDocument();
  });

  it("ri-analizza il documento attivo", async () => {
    const { user, onReanalyze } = setup();
    await user.click(screen.getByTitle("Ri-analizza documento"));
    await user.click(screen.getByRole("button", { name: "Conferma" }));
    expect(onReanalyze).toHaveBeenCalledWith("A", { images: "none" });
  });
});

describe("DocumentValidation — conferma e avvio chat", () => {
  it("un documento: conferma → validato → 'Avvia chat' si abilita", async () => {
    const { user, onStartChat } = setup();
    const start = screen.getByRole("button", { name: /Avvia chat/ });
    expect(start).toBeDisabled();
    expect(screen.getByText("0 / 1 validati")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Conferma e valida/ }));
    expect(screen.getByText("Documento validato")).toBeInTheDocument();
    expect(screen.getByText("1 / 1 validati")).toBeInTheDocument();
    expect(start).toBeEnabled();
    await user.click(start);
    expect(onStartChat).toHaveBeenCalled();
  });

  it("annulla validazione: la chat torna bloccata", async () => {
    const { user } = setup({ docs: [doc("A", { isValidated: true })] });
    await user.click(screen.getByRole("button", { name: /Annulla validazione/ }));
    expect(screen.getByRole("button", { name: /Avvia chat/ })).toBeDisabled();
  });

  it("più documenti: la conferma NON salta da sola al successivo; 'Prossimo documento' sì", async () => {
    const { user } = setup({ docs: [doc("A"), doc("B")], files: [file("A"), file("B")] });
    await user.click(screen.getByRole("button", { name: /Conferma e valida/ }));
    expect(screen.getByText("Documento validato")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Sintesi A")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Avvia chat/ })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: /Prossimo documento/ }));
    expect(screen.getByDisplayValue("Sintesi B")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Conferma e valida/ }));
    expect(screen.getByRole("button", { name: /Avvia chat/ })).toBeEnabled();
  });

  it("i tab permettono di passare da un documento all'altro; si parte dal primo non validato", async () => {
    const { user } = setup({ docs: [doc("A", { isValidated: true }), doc("B")], files: [file("A"), file("B")] });
    expect(screen.getByDisplayValue("Sintesi B")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /A\.pdf/ }));
    expect(screen.getByDisplayValue("Sintesi A")).toBeInTheDocument();
  });
});

describe("DocumentValidation — analisi in streaming", () => {
  it("analisi in corso: banner, tab segnaposto del nuovo file e chat bloccata anche se tutto è validato", () => {
    setup({ docs: [doc("A", { isValidated: true })], files: [file("A"), file("Nuovo")], isAnalyzing: true });
    expect(screen.getByText(/Analisi 1\/2 · 1 documento in attesa di risultato — puoi già rivedere/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Nuovo\.pdf/ })).toBeInTheDocument();
    const start = screen.getByRole("button", { name: /Avvia chat/ });
    expect(start).toBeDisabled();
    expect(start).toHaveAttribute("title", "Attendi la fine dell'analisi");
  });

  it("nessun documento ancora pronto: stato di attesa, nessun crash", () => {
    setup({ docs: [], files: [file("A")], isAnalyzing: true });
    expect(screen.queryByRole("button", { name: /Conferma e valida/ })).not.toBeInTheDocument();
  });
});

describe("DocumentValidation — anteprima", () => {
  it("PDF: anteprima grafica, con passaggio al testo estratto e ritorno", async () => {
    const { user } = setup();
    expect(screen.getByTestId("pdf-preview")).toHaveTextContent("A.pdf");
    await user.click(screen.getByTitle("Vedi testo"));
    expect(screen.getByText("Testo estratto di A")).toBeInTheDocument();
    await user.click(screen.getByTitle("Vedi grafica"));
    expect(screen.getByTestId("pdf-preview")).toBeInTheDocument();
  });

  it("CSV: solo testo estratto, nessun interruttore grafica/testo", () => {
    setup({ docs: [doc("A")], files: [file("A", { mimeType: "text/csv", name: "A.csv" })] });
    expect(screen.getByText("Testo estratto di A")).toBeInTheDocument();
    expect(screen.queryByTitle("Vedi testo")).not.toBeInTheDocument();
  });

  it("file su Drive senza byte (sessione ripristinata): li ri-scarica e poi mostra l'anteprima", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    // Come useDocuments.hydrateFileData: a download riuscito i byte entrano nello stato.
    const { onEnsureFileData, api } = setup({
      files: [file("A", { data: "", driveFileId: "g1" })],
      onEnsureFileData: async (f) => {
        await gate;
        api().setFiles((prev) => prev.map((x) => (x.id === f.id ? { ...x, data: "QUJD" } : x)));
        return true;
      },
    });
    expect(screen.getByText(/Recupero del documento da Drive/)).toBeInTheDocument();
    expect(screen.queryByTestId("pdf-preview")).not.toBeInTheDocument();
    expect(onEnsureFileData).toHaveBeenCalledWith(expect.objectContaining({ id: "A", driveFileId: "g1" }));
    await act(async () => release());
    expect(screen.queryByText(/Recupero del documento da Drive/)).not.toBeInTheDocument();
    expect(screen.getByTestId("pdf-preview")).toHaveTextContent("A.pdf");
  });

  it("file su Drive non recuperabile: niente attesa infinita", async () => {
    let release!: (ok: boolean) => void;
    const pending = new Promise<boolean>((r) => (release = r));
    setup({ files: [file("A", { data: "", driveFileId: "g1" })], onEnsureFileData: () => pending });
    await act(async () => release(false));
    expect(screen.queryByText(/Recupero del documento da Drive/)).not.toBeInTheDocument();
  });

  it("azioni Drive: scarica e link 'Apri su Drive'", async () => {
    const { user, onDownloadDrive } = setup({ files: [file("A", { driveFileId: "g1", driveWebViewLink: "https://drive/g1" })] });
    await user.click(screen.getByTitle("Scarica da Drive"));
    expect(onDownloadDrive).toHaveBeenCalledWith("g1", "A.pdf");
    const open = screen.getByTitle("Apri su Drive");
    expect(open).toHaveAttribute("href", "https://drive/g1");
    expect(within(document.body).getByTitle("Apri su Drive")).toHaveAttribute("target", "_blank");
  });
});

describe("DocumentValidation — documento non letto (T5.3)", () => {
  const broken = () => doc("A", { hasError: true, summary: "[Analisi non riuscita: PDF corrotto]", data: [] });

  it("mostra l'avviso con il motivo e non permette di validare", async () => {
    const { user, api } = setup({ docs: [broken()] });
    expect(screen.getByRole("alert")).toHaveTextContent("Documento non letto");
    expect(screen.getByRole("alert")).toHaveTextContent("PDF corrotto");
    const validate = screen.getByRole("button", { name: /Conferma e valida/ });
    expect(validate).toBeDisabled();
    await user.click(validate);
    expect(api().documentsData[0].isValidated).toBe(false);
  });

  it("«Ri-analizza» resta disponibile; un documento normale non ha avviso e si valida", async () => {
    const { user, onReanalyze } = setup({ docs: [broken()] });
    await user.click(screen.getByRole("button", { name: /Ri-analizza/ }));
    await user.click(screen.getByRole("button", { name: "Conferma" }));
    expect(onReanalyze).toHaveBeenCalledWith("A", { images: "none" });
  });

  it("documento senza errore: nessun avviso, validazione abilitata", async () => {
    const { user, api } = setup();
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(screen.getByRole("button", { name: /Conferma e valida/ }));
    expect(api().documentsData[0].isValidated).toBe(true);
  });

  it("sessione vecchia: un documento in errore già validato si può ancora de-validare", async () => {
    const { user, api } = setup({ docs: [{ ...broken(), isValidated: true }] });
    await user.click(screen.getByRole("button", { name: /Annulla validazione/ }));
    expect(api().documentsData[0].isValidated).toBe(false);
  });
});

describe("DocumentValidation — pagine non lette (T5.4)", () => {
  const partial = () => doc("A", { extraction: { pagesTotal: 12, textPages: 8, ocrPages: 2, failedPages: [12, 7], skippedPages: [] } });

  it("avvisa quali pagine non sono state lette e richiede una presa d'atto esplicita per validare", async () => {
    const { user, api } = setup({ docs: [partial()] });
    expect(screen.getByRole("alert")).toHaveTextContent("Pagine non lette: 7, 12");
    const validate = screen.getByRole("button", { name: /Conferma e valida/ });
    expect(validate).toBeDisabled();
    await user.click(validate);
    expect(api().documentsData[0].isValidated).toBe(false);
    await user.click(screen.getByRole("checkbox"));
    expect(validate).toBeEnabled();
    await user.click(validate);
    expect(api().documentsData[0].isValidated).toBe(true);
  });

  it("documento lungo letto in parte: intervalli compatti e «Analizzate le pagine 1–20 di 60»", () => {
    const tail = Array.from({ length: 40 }, (_, i) => 21 + i);
    setup({ docs: [doc("A", { extraction: { pagesTotal: 60, textPages: 20, ocrPages: 0, failedPages: [], skippedPages: tail } })] });
    expect(screen.getByRole("alert")).toHaveTextContent("Pagine non lette: 21–60");
    expect(screen.getByRole("alert")).toHaveTextContent("Analizzate le pagine 1–20 di 60");
  });

  it("testo troncato (oltre il massimo di gruppi): l'avviso lo dichiara anche senza pagine non lette", () => {
    setup({ docs: [doc("A", { extraction: { pagesTotal: 900, textPages: 900, ocrPages: 0, failedPages: [], skippedPages: [], truncatedAtChar: 1000000 } })] });
    expect(screen.getByRole("alert")).toHaveTextContent(/oltre i primi 1\.000\.000 caratteri/);
  });

  it("«Rileggi pagine mancanti» chiama la rilettura del documento (solo se ci sono pagine non lette)", async () => {
    const { user, onRereadPages } = setup({ docs: [partial()] });
    await user.click(screen.getByRole("button", { name: /Rileggi pagine mancanti/ }));
    expect(onRereadPages).toHaveBeenCalledWith("A");
  });

  it("documento letto per intero o senza rapporto (sessioni vecchie): nessun avviso né presa d'atto", async () => {
    const full = doc("B", { extraction: { pagesTotal: 3, textPages: 3, ocrPages: 0, failedPages: [], skippedPages: [] } });
    setup({ docs: [full], files: [file("B")] });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /Rileggi pagine mancanti/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Conferma e valida/ })).toBeEnabled();
  });

  it("la presa d'atto vale solo per il documento in cui è stata data", async () => {
    const two = [partial(), doc("B", { extraction: { pagesTotal: 2, textPages: 1, ocrPages: 0, failedPages: [2], skippedPages: [] } })];
    const { user } = setup({ docs: two, files: [file("A"), file("B")] });
    await user.click(screen.getByRole("checkbox"));
    expect(screen.getByRole("button", { name: /Conferma e valida/ })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: /B\.pdf/ }));
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(screen.getByRole("button", { name: /Conferma e valida/ })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: /A\.pdf/ })); // tornando su A la presa d'atto NON ricompare
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(screen.getByRole("button", { name: /Conferma e valida/ })).toBeDisabled();
  });

  it("una ri-analisi con altre pagine mancanti azzera la presa d'atto", async () => {
    const { user, api } = setup({ docs: [partial()] });
    await user.click(screen.getByRole("checkbox"));
    expect(screen.getByRole("button", { name: /Conferma e valida/ })).toBeEnabled();
    act(() => api().setDocumentsData([doc("A", { extraction: { pagesTotal: 12, textPages: 9, ocrPages: 2, failedPages: [5], skippedPages: [] } })]));
    expect(screen.getByRole("alert")).toHaveTextContent("Pagine non lette: 5");
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(screen.getByRole("button", { name: /Conferma e valida/ })).toBeDisabled();
  });
});

describe("DocumentValidation — «prosegui senza questo documento» (D2/T6.1)", () => {
  const failed = (id: string, attempts?: number) => doc(id, { hasError: true, summary: "[Analisi non riuscita: x]", data: [], failedAttempts: attempts });

  it("compare solo per un documento non letto, mai per uno letto", () => {
    setup({ docs: [doc("A")] });
    expect(screen.queryByRole("button", { name: /Prosegui senza questo documento/ })).not.toBeInTheDocument();
  });

  it("dopo il primo errore è disponibile ma discreto; dalla terza analisi fallita è in evidenza", () => {
    setup({ docs: [failed("A", 1)] });
    const first = screen.getByRole("button", { name: /Prosegui senza questo documento/ });
    expect(first.className).not.toContain("bg-primary");
  });

  it("alla terza analisi fallita il pulsante diventa l'azione principale", () => {
    setup({ docs: [failed("A", 3)] });
    expect(screen.getByRole("button", { name: /Prosegui senza questo documento/ }).className).toContain("bg-primary");
  });

  it("nota facoltativa: conferma → escluso con la nota; annullando non cambia nulla", async () => {
    const { user, exclusion, api } = setup({ docs: [failed("A", 1)] });
    await user.click(screen.getByRole("button", { name: /Prosegui senza questo documento/ }));
    await user.click(screen.getByRole("button", { name: "Annulla" }));
    expect(exclusion).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /Prosegui senza questo documento/ }));
    screen.getByLabelText(/Nota del professionista/).focus();
    await user.keyboard("Letto sull'originale: Hb nella norma");
    await user.click(screen.getByRole("button", { name: "Escludi e prosegui" }));
    expect(exclusion).toHaveBeenCalledWith("A", true, "Letto sull'originale: Hb nella norma");
    expect(api().documentsData[0]).toMatchObject({ excluded: true, professionalNote: "Letto sull'originale: Hb nella norma" });
    expect(screen.getByText("Documento escluso dalla conversazione")).toBeInTheDocument();
    expect(screen.getByText(/Nota: Letto sull'originale/)).toBeInTheDocument();
  });

  it("senza nota si può escludere comunque; «Reinserisci» annulla l'esclusione", async () => {
    const { user, exclusion } = setup({ docs: [failed("A", 1)] });
    await user.click(screen.getByRole("button", { name: /Prosegui senza questo documento/ }));
    await user.click(screen.getByRole("button", { name: "Escludi e prosegui" }));
    expect(exclusion).toHaveBeenCalledWith("A", true, "");
    await user.click(screen.getByRole("button", { name: "Reinserisci il documento" }));
    expect(exclusion).toHaveBeenLastCalledWith("A", false, undefined);
    expect(screen.getByRole("button", { name: /Prosegui senza questo documento/ })).toBeInTheDocument();
  });

  it("«Avvia chat»: un documento validato + uno escluso → abilitato; solo esclusi → resta disabilitato", async () => {
    const both = setup({ docs: [doc("A", { isValidated: true }), failed("B", 1) as DocumentAnalysis & { excluded: boolean }] });
    expect(screen.getByRole("button", { name: /Avvia chat/ })).toBeDisabled(); // B non ancora deciso
    await both.user.click(screen.getByRole("button", { name: /^B\.pdf/ }));
    await both.user.click(screen.getByRole("button", { name: /Prosegui senza questo documento/ }));
    await both.user.click(screen.getByRole("button", { name: "Escludi e prosegui" }));
    expect(screen.getByRole("button", { name: /Avvia chat/ })).toBeEnabled();
  });

  it("un solo documento escluso e nessuno validato: nessuna chat senza documenti", async () => {
    const { user } = setup({ docs: [failed("A", 1)] });
    await user.click(screen.getByRole("button", { name: /Prosegui senza questo documento/ }));
    await user.click(screen.getByRole("button", { name: "Escludi e prosegui" }));
    expect(screen.getByRole("button", { name: /Avvia chat/ })).toBeDisabled();
  });
});

// #31 — valore precedente a una correzione: indicatore «modificato» consultabile da tastiera
describe("DocumentValidation — valore precedente alla modifica (#31)", () => {
  it("una voce mai modificata non ha l'indicatore", () => {
    setup();
    expect(screen.queryByRole("button", { name: "modificato" })).toBeNull();
  });

  it("dopo una correzione compare «modificato»; da tastiera si apre e si chiude il valore di prima", async () => {
    const { user, api } = setup();
    await retype(user, screen.getByDisplayValue("Hb 10"), "Hb 12");
    expect(api().documentsData[0].data[0].original).toMatchObject({ value: "Hb 10" });
    const btn = screen.getByRole("button", { name: "modificato" });
    expect(btn).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/Prima della modifica/)).toBeNull();
    btn.focus();
    await user.keyboard("{Enter}");
    expect(btn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Prima della modifica: Valore: Hb 10")).toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(screen.queryByText(/Prima della modifica/)).toBeNull();
  });

  it("ritornare al valore originale fa sparire l'indicatore", async () => {
    const { user } = setup();
    await retype(user, screen.getByDisplayValue("Hb 10"), "Hb 12");
    expect(screen.getByRole("button", { name: "modificato" })).toBeInTheDocument();
    await retype(user, screen.getByDisplayValue("Hb 12"), "Hb 10");
    expect(screen.queryByRole("button", { name: "modificato" })).toBeNull();
  });

  it("una voce scritta a mano non ha mai l'indicatore", async () => {
    const { user } = setup({ docs: [doc("A", { data: [] })] });
    await user.click(screen.getByRole("button", { name: /Aggiungi/ }));
    await retype(user, screen.getByPlaceholderText("Valore"), "K 4.1");
    expect(screen.queryByRole("button", { name: "modificato" })).toBeNull();
  });
});

// Attesa dell'analisi: cosa viene MOSTRATO mentre i documenti nuovi sono in elaborazione (segnalazione del 18/10/2026: si leggevano i dati
// del documento preesistente con il tab del nuovo evidenziato).
describe("DocumentValidation — attesa dell'analisi di documenti nuovi", () => {
  const withValue = (id: string, value: string, extra: Partial<DocumentAnalysis> = {}) => doc(id, { data: [{ id: `${id}-1`, category: "Esami", value, source: "" }], ...extra });
  const tab = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });
  const add = (api: () => ReturnType<typeof useDocuments>, d: DocumentAnalysis) => act(() => api().setDocumentsData((prev) => [...prev, d]));

  it("documento preesistente + due nuovi in elaborazione: si vede il segnaposto del primo nuovo, MAI i dati del vecchio", () => {
    setup({ docs: [withValue("A", "VALORE-DI-A")], files: [file("A"), file("B"), file("C")], isAnalyzing: true });
    expect(tab("B\\.pdf")).toHaveAttribute("aria-current", "true");
    expect(screen.getByText(/Elaborazione di “B\.pdf” in corso/)).toBeInTheDocument();
    expect(screen.getByText("I dati saranno disponibili al termine.")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("VALORE-DI-A")).toBeNull();
    expect(screen.queryByTestId("pdf-preview")).toBeNull();
  });

  it("quando il primo nuovo termina resta SELEZIONATO lui, con i suoi dati; poi quando termina il secondo non cambia nulla", () => {
    const { api } = setup({ docs: [withValue("A", "VALORE-DI-A")], files: [file("A"), file("B"), file("C")], isAnalyzing: true });
    add(api, withValue("B", "VALORE-DI-B"));
    expect(screen.getByDisplayValue("VALORE-DI-B")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("VALORE-DI-A")).toBeNull();
    expect(tab("B\\.pdf")).toHaveAttribute("aria-current", "true");
    expect(screen.getByText(/Stai rivedendo “B\.pdf”\. Un altro documento è in elaborazione\./)).toBeInTheDocument();
    add(api, withValue("C", "VALORE-DI-C"));
    expect(screen.getByDisplayValue("VALORE-DI-B")).toBeInTheDocument(); // niente salto al terzo
    expect(screen.queryByDisplayValue("VALORE-DI-C")).toBeNull();
    expect(tab("B\\.pdf")).toHaveAttribute("aria-current", "true");
  });

  it("scelta manuale del documento preesistente: resta, con la riga che dice chi si sta guardando; le modifiche non si perdono", async () => {
    const { user, api } = setup({ docs: [withValue("A", "VALORE-DI-A")], files: [file("A"), file("B"), file("C")], isAnalyzing: true });
    await user.click(tab("A\\.pdf"));
    expect(screen.getByDisplayValue("VALORE-DI-A")).toBeInTheDocument();
    expect(screen.getByText(/Stai rivedendo “A\.pdf”\. Altri 2 documenti sono in elaborazione\./)).toBeInTheDocument();
    await retype(user, screen.getByDisplayValue("VALORE-DI-A"), "A CORRETTO");
    add(api, withValue("B", "VALORE-DI-B"));
    expect(screen.getByDisplayValue("A CORRETTO")).toBeInTheDocument(); // l'arrivo di B non cambia ciò che si sta leggendo né perde la modifica
    expect(screen.queryByDisplayValue("VALORE-DI-B")).toBeNull();
  });

  it("nome e stato del documento mostrato stanno nell'intestazione del pannello di destra", () => {
    setup({ docs: [withValue("A", "x", { isValidated: true })], files: [file("A")] });
    expect(screen.getByText("Validato", { selector: "span" })).toBeInTheDocument();
    expect(screen.getAllByText("A.pdf").length).toBeGreaterThan(0);
  });

  it("stato anche a parole: il tab del segnaposto dice «in elaborazione»", () => {
    setup({ docs: [withValue("A", "x")], files: [file("A"), file("B")], isAnalyzing: true });
    expect(tab("B\\.pdf")).toHaveAccessibleName(/in elaborazione/i);
  });

  it("annuncio per la lettura vocale: quanti documenti restano in elaborazione", () => {
    setup({ docs: [withValue("A", "x")], files: [file("A"), file("B"), file("C")], isAnalyzing: true });
    expect(screen.getAllByRole("status").map((e) => e.textContent).join(" ")).toContain("2 documenti in elaborazione");
  });

  it("l'ID selezionato non esiste più (documento eliminato): si passa a un altro documento E il tab attivo si aggiorna", () => {
    const { api } = setup({ docs: [withValue("A", "VALORE-DI-A"), withValue("B", "VALORE-DI-B"), withValue("C", "VALORE-DI-C")], files: [file("A"), file("B"), file("C")] });
    expect(screen.getByDisplayValue("VALORE-DI-A")).toBeInTheDocument();
    act(() => api().setDocumentsData((prev) => prev.filter((d) => d.fileId !== "A")));
    expect(screen.getByDisplayValue("VALORE-DI-B")).toBeInTheDocument();
    expect(tab("B\\.pdf")).toHaveAttribute("aria-current", "true");
  });

  it("il documento in elaborazione selezionato scompare (duplicato annullato) e non ci sono risultati: si passa all'altro in elaborazione, con segnaposto e tab attivo", () => {
    const { api } = setup({ docs: [], files: [file("B"), file("C")], isAnalyzing: true });
    expect(screen.getByText(/Elaborazione di “B\.pdf” in corso/)).toBeInTheDocument();
    act(() => api().setFiles((prev) => prev.filter((f) => f.id !== "B")));
    expect(screen.getByText(/Elaborazione di “C\.pdf” in corso/)).toBeInTheDocument();
  });

  it("validato l'ultimo documento pronto mentre altri sono in elaborazione: lo dice, e la chat resta chiusa", async () => {
    const { user } = setup({ docs: [withValue("A", "x")], files: [file("A"), file("B")], isAnalyzing: true });
    await user.click(tab("A\\.pdf"));
    await user.click(screen.getByRole("button", { name: /Conferma e valida/ }));
    expect(screen.getByText("Gli altri documenti sono ancora in elaborazione.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Avvia chat/ })).toBeDisabled();
  });

  it("senza documenti precedenti: segnaposto del primo nuovo, che al risultato mostra i suoi dati", () => {
    const { api } = setup({ docs: [], files: [file("B"), file("C")], isAnalyzing: true });
    expect(screen.getByText(/Elaborazione di “B\.pdf” in corso/)).toBeInTheDocument();
    add(api, withValue("B", "VALORE-DI-B"));
    expect(screen.getByDisplayValue("VALORE-DI-B")).toBeInTheDocument();
  });

  it("un secondo giro parte con la schermata già aperta (0 → N): si porta in primo piano il primo nuovo documento", () => {
    const { api, rerender } = setup({ docs: [withValue("A", "VALORE-DI-A")], files: [file("A")] });
    expect(screen.getByDisplayValue("VALORE-DI-A")).toBeInTheDocument();
    act(() => api().setFiles((prev) => [...prev, file("B")]));
    rerender(true);
    expect(screen.getByText(/Elaborazione di “B\.pdf” in corso/)).toBeInTheDocument();
    expect(screen.queryByDisplayValue("VALORE-DI-A")).toBeNull();
  });
});
