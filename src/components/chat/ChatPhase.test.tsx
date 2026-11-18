import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, within, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { ChatPhase } from "./ChatPhase";

type Props = ComponentProps<typeof ChatPhase>;
type Msg = Props["messages"][number] & { ragInfo?: unknown; retryable?: boolean };

function setup(messages: Msg[] = [], overrides: Partial<Props> = {}) {
  const handlers = {
    onSend: vi.fn(async () => {}),
    onCitationClick: vi.fn(),
    onFeedback: vi.fn(),
    onExportSession: vi.fn(),
    onImportSession: vi.fn(),
    onRegenerate: vi.fn(),
    onAddFiles: vi.fn(),
    onToggleWebSearch: vi.fn(),
  };
  function Harness() {
    return (
      <ChatPhase
        messages={messages}
        isProcessing={false}
        thinking={false}
        webSearch={false}
        patientName="Rossi"
        {...handlers}
        {...overrides}
      />
    );
  }
  // Con i timer finti user-event va collegato all'orologio di Vitest (raccomandazione ufficiale).
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  render(<Harness />);
  return { user, ...handlers };
}

const model = (text: string, extra: Partial<Msg> = {}): Msg => ({ role: "model", text, ...extra });
const composer = () => screen.getByPlaceholderText(/Scrivi un messaggio/);
// Il pulsante di invio è solo un'icona senza nome accessibile: è l'ultimo della barra.
const sendButton = () => screen.getAllByRole("button").at(-1)!;

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => vi.useRealTimers());

describe("ChatPhase — citazioni e link", () => {
  it("un link citation: diventa un pulsante che apre il documento (decodificato, con pagina)", async () => {
    const { user, onCitationClick } = setup([model("Vedi [📎 Emoglobina](citation:Esami%20sangue.pdf#3).")]);
    await user.click(screen.getByRole("button", { name: /Emoglobina/ }));
    expect(onCitationClick).toHaveBeenCalledWith("Esami sangue.pdf#3");
  });

  it("T6.6: un'immagine remota nel markdown NON viene caricata (nessun <img>, nessun URL nel DOM)", () => {
    setup([model("Ecco ![grafico](https://evil.example/t.png?dati=paziente) fine ![](https://evil.example/pixel.gif)")]);
    expect(document.querySelector("img")).toBeNull();
    expect(document.body.innerHTML).not.toContain("evil.example");
    expect(screen.getByText(/\[immagine non caricata: grafico\]/)).toBeInTheDocument();
    expect(screen.getByText("[immagine non caricata]")).toBeInTheDocument();
  });

  it("i link http(s) si aprono in una nuova scheda", () => {
    setup([model("[PubMed](https://pubmed.gov/1)")]);
    const a = screen.getByRole("link", { name: "PubMed" });
    expect(a).toHaveAttribute("href", "https://pubmed.gov/1");
    expect(a).toHaveAttribute("target", "_blank");
    expect(a).toHaveAttribute("rel", "noreferrer");
  });

  // Invariante di sicurezza: urlTransform è l'identità (serve a preservare `citation:`),
  // quindi la sanificazione di react-markdown è spenta. Ogni schema diverso da http(s) e
  // citation: deve restare testo inerte.
  it.each(["javascript:alert(1)", " javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "vbscript:x", "/relativo", "//evil.example"])(
    "link con schema %s dal modello: testo inerte, nessun <a>",
    (href) => {
      setup([model(`[clicca](${href})`)]);
      expect(screen.getByText("clicca").tagName).toBe("SPAN");
      expect(screen.queryByRole("link")).not.toBeInTheDocument();
    },
  );

  // BUG noto: i chip delle fonti web mettono `uri` direttamente in href, senza l'allowlist
  // applicata ai link markdown. React 19 neutralizza javascript:, non data:. `it.fails`
  // diventa rosso quando si applica lo stesso filtro http(s) anche ai chip.
  it.fails("SICUREZZA: chip di una fonte web con URI non http(s) → nessun link attivo", () => {
    setup([model("ok", { sources: [{ title: "Fonte", uri: "data:text/html,<script>alert(1)</script>" }] })]);
    const chip = screen.getByText(/📎 Fonte/).closest("a");
    expect(chip?.getAttribute("href") ?? "").not.toMatch(/^(data|javascript|vbscript):/i);
  });

  it("schema http(s) in maiuscolo: resta un link esterno", () => {
    setup([model("[Linee guida](HTTPS://www.salute.gov.it/x)")]);
    expect(screen.getByRole("link", { name: "Linee guida" })).toHaveAttribute("target", "_blank");
  });

  it("fonti web del grounding: al massimo 6 chip", () => {
    const sources = Array.from({ length: 8 }, (_, i) => ({ title: `Fonte ${i}`, uri: `https://x.it/${i}` }));
    setup([model("ok", { sources })]);
    expect(screen.getAllByRole("link", { name: /📎 Fonte/ })).toHaveLength(6);
  });
});

describe("ChatPhase — persona, RAG, note", () => {
  it("il marcatore di persona diventa un badge e sparisce dal testo", () => {
    setup([model("[[PERSONA: red team partner]]\n\nNon sono d'accordo.")]);
    expect(screen.getByText("RED TEAM PARTNER")).toBeInTheDocument();
    expect(screen.queryByText(/\[\[PERSONA/)).not.toBeInTheDocument();
  });

  it("riga RAG con fonti: si srotola e ogni documento apre la citazione", async () => {
    const { user, onCitationClick } = setup([model("ok", { ragInfo: { status: "hit", count: 5, sources: ["A.pdf", "B.pdf"] } })]);
    const toggle = screen.getByRole("button", { name: /Basato su 2 documenti del paziente/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    await user.click(screen.getByRole("button", { name: "B.pdf" }));
    expect(onCitationClick).toHaveBeenCalledWith("B.pdf");
  });

  it.each([
    [{ status: "empty", count: 0 }, "Nessun documento del paziente pertinente"],
    [{ status: "unavailable", count: 0 }, "non ancora consultabili"],
  ])("riga RAG %j", (ragInfo, text) => {
    setup([model("ok", { ragInfo })]);
    expect(screen.getByText(new RegExp(text))).toBeInTheDocument();
  });

  it("RAG spento: nessuna riga", () => {
    setup([model("ok", { ragInfo: { status: "off", count: 0 } })]);
    expect(screen.queryByTitle(/Esito della ricerca/)).not.toBeInTheDocument();
  });

  it("nota di sistema: riga separata coi file, non il testo inviato al modello", () => {
    setup([{ role: "user", text: "[SISTEMA] testo per il modello", kind: "system-note", noteFiles: ["A.pdf", "B.pdf"], noteAt: "2026-07-02T12:32:00Z" }]);
    expect(screen.getByText("A.pdf, B.pdf")).toBeInTheDocument();
    expect(screen.getByText(/2 documenti aggiunti/)).toBeInTheDocument();
    expect(screen.queryByText(/\[SISTEMA\]/)).not.toBeInTheDocument();
  });

  it("chat vuota: invito al ragionamento clinico", () => {
    setup([]);
    expect(screen.getByText("Pronto per il ragionamento clinico")).toBeInTheDocument();
  });
});

describe("ChatPhase — azioni sui messaggi", () => {
  it("feedback e rigenera solo sull'ultima risposta; copia senza marcatori citation", async () => {
    const { user, onFeedback, onRegenerate } = setup([
      model("Prima"),
      { role: "user", text: "domanda" },
      model("[[PERSONA: CASE COACH]]\nVedi [Rx.pdf](citation:Rx.pdf)"),
    ]);
    expect(screen.getAllByTitle("Rigenera risposta")).toHaveLength(1);
    await user.click(screen.getAllByTitle("Risposta utile")[1]);
    expect(onFeedback).toHaveBeenCalledWith(2, "positive");
    await user.click(screen.getByTitle("Rigenera risposta"));
    expect(onRegenerate).toHaveBeenCalled();
    await user.click(screen.getAllByTitle("Copia messaggio")[1]);
    // user-event installa i suoi appunti finti su navigator.clipboard.
    expect(await navigator.clipboard.readText()).toBe("Vedi Rx.pdf");
  });

  it("errore ritentabile: pulsante Riprova al posto delle azioni", async () => {
    const { user, onRegenerate } = setup([model("L'AI non è disponibile", { retryable: true })]);
    expect(screen.queryByTitle("Copia messaggio")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Riprova/ }));
    expect(onRegenerate).toHaveBeenCalled();
  });

  it("le bolle dell'utente non hanno azioni", () => {
    setup([{ role: "user", text: "solo io" }]);
    expect(screen.queryByTitle("Copia messaggio")).not.toBeInTheDocument();
  });
});

describe("ChatPhase — composer", () => {
  it("Invio manda il messaggio; Shift+Invio no; testo vuoto no", async () => {
    const { user, onSend } = setup();
    await user.type(composer(), "   ");
    await user.keyboard("{Enter}");
    expect(onSend).not.toHaveBeenCalled();
    await user.clear(composer());
    await user.type(composer(), "Ciao{Shift>}{Enter}{/Shift}");
    expect(onSend).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledWith("Ciao");
  });

  it("all'invio il campo si svuota; anti doppio invio: un secondo invio entro 1,5 s viene ignorato", async () => {
    const { user, onSend } = setup();
    await user.type(composer(), "uno{Enter}");
    expect(composer()).toHaveValue(""); // il testo vive in ChatPhase e si svuota all'invio (T8.3)
    // Testo NUOVO e non vuoto: l'unica cosa che può bloccare questo Invio è l'anti doppio invio.
    await user.type(composer(), "due{Enter}");
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(composer()).toHaveValue("due");

    vi.advanceTimersByTime(1600);
    await user.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledTimes(2);
    expect(onSend).toHaveBeenLastCalledWith("due");
  });

  it("in elaborazione: composer e allegati disabilitati, indicatore 'Sto pensando'", () => {
    setup([model("x")], { isProcessing: true, thinking: true });
    expect(composer()).toBeDisabled();
    expect(sendButton()).toBeDisabled();
    expect(screen.getByTitle(/Allega documenti/)).toBeDisabled();
    expect(screen.getByText("Sto pensando...")).toBeInTheDocument();
    expect(screen.queryByTitle("Rigenera risposta")).not.toBeInTheDocument();
  });

  it("allegati da input e da drag & drop; import di una sessione zip", async () => {
    const { user, onAddFiles, onImportSession } = setup();
    const doc = new File(["x"], "Referto.pdf", { type: "application/pdf" });
    const inputs = document.querySelectorAll<HTMLInputElement>('input[type="file"]');
    const [zipInput, docInput] = [...inputs];
    expect(docInput.accept).toBe(".pdf,.png,.jpg,.jpeg,.csv,.txt,.md");
    await user.upload(docInput, doc);
    expect(onAddFiles).toHaveBeenCalledTimes(1);

    const bar = composer().parentElement!;
    fireEvent.drop(bar, { dataTransfer: { files: [doc] } });
    expect(onAddFiles).toHaveBeenCalledTimes(2);

    const zip = new File(["z"], "sessione.zip", { type: "application/zip" });
    await user.upload(zipInput, zip);
    expect(onImportSession).toHaveBeenCalledWith(zip);
  });

  it("ricerca web: toggle e segnaposto dedicato", async () => {
    const { user, onToggleWebSearch } = setup([], { webSearch: true });
    expect(screen.getByPlaceholderText("Cerca sul web e nei documenti...")).toBeInTheDocument();
    await user.click(screen.getByTitle("Ricerca web attiva (Google Search)"));
    expect(onToggleWebSearch).toHaveBeenCalled();
  });

  it("header: esporta sessione e nome paziente", async () => {
    const { user, onExportSession } = setup();
    expect(within(screen.getByText(/Fase 4/)).getByText(/Rossi/, { exact: false })).toBeInTheDocument();
    await user.click(screen.getByTitle("Esporta sessione (ZIP)"));
    expect(onExportSession).toHaveBeenCalled();
  });
});

// #32 — avviso non bloccante sui documenti che ancora non contribuiscono alle risposte
describe("ChatPhase — documenti non ancora validati (#32)", () => {
  it("la regione annunciabile c'è sempre, anche vuota; nessun avviso se non c'è nulla in sospeso", () => {
    setup([model("ok")], { pending: { analyzing: 0, toValidate: 0 } });
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(screen.queryByText(/non ancora validat/)).toBeNull();
  });

  it("un documento da validare: testo al singolare e scorciatoia alla validazione", async () => {
    const onGoToValidation = vi.fn();
    const { user } = setup([model("ok")], { pending: { analyzing: 0, toValidate: 1 }, onGoToValidation });
    expect(screen.getByRole("status")).toHaveTextContent("1 documento non ancora validato: per ora non viene usato nelle risposte.");
    await user.click(screen.getByRole("button", { name: "Vai alla validazione" }));
    expect(onGoToValidation).toHaveBeenCalledTimes(1);
  });

  it("più documenti: plurale; in analisi e da validare insieme", () => {
    setup([model("ok")], { pending: { analyzing: 2, toValidate: 3 }, onGoToValidation: vi.fn() });
    expect(screen.getByRole("status")).toHaveTextContent("2 documenti in analisi; 3 documenti non ancora validati: per ora non vengono usati nelle risposte.");
  });

  it("solo in analisi (prima della consegna del risultato): l'avviso c'è già", () => {
    setup([model("ok")], { pending: { analyzing: 1, toValidate: 0 }, onGoToValidation: vi.fn() });
    expect(screen.getByRole("status")).toHaveTextContent("1 documento in analisi.");
  });

  it("non blocca la scrittura: il campo e l'invio restano usabili", async () => {
    const { user, onSend } = setup([model("ok")], { pending: { analyzing: 0, toValidate: 2 }, onGoToValidation: vi.fn() });
    await user.type(composer(), "domanda");
    await user.click(sendButton());
    expect(onSend).toHaveBeenCalledWith("domanda");
  });
});
