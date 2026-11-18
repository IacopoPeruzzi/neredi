import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReanalyzeDialog, MAX_PAGE_CHECKBOXES } from "./ReanalyzeDialog";

function setup(props: { pagesTotal?: number; validated?: boolean } = {}) {
  const onConfirm = vi.fn();
  const onClose = vi.fn();
  const user = userEvent.setup();
  render(<ReanalyzeDialog validated={false} {...props} onConfirm={onConfirm} onClose={onClose} />);
  return { user, onConfirm, onClose };
}
const confirm = () => screen.getByRole("button", { name: "Conferma" });
const WARNING = /I dati estratti attuali verranno sostituiti: le modifiche fatte a mano .* andranno perse e il documento tornerà da validare\./;

describe("ReanalyzeDialog (T5.14)", () => {
  it("la scelta predefinita è «dal testo» e conferma {images:none}", async () => {
    const { user, onConfirm } = setup({ pagesTotal: 5 });
    expect(screen.getByRole("radio", { name: /Ri-analizza dal testo/ })).toBeChecked();
    await user.click(confirm());
    expect(onConfirm).toHaveBeenCalledWith({ images: "none" });
  });

  it("l'avvertenza sulle modifiche a mano c'è in tutte e tre le scelte", async () => {
    const { user } = setup({ pagesTotal: 5 });
    expect(screen.getByText(WARNING)).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /tutte le pagine/ }));
    expect(screen.getByText(WARNING)).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /alcune pagine/ }));
    expect(screen.getByText(WARNING)).toBeInTheDocument();
  });

  it("riga in più se il documento è già validato, e nota conservata", () => {
    setup({ pagesTotal: 2, validated: true });
    expect(screen.getByText(/già validato: la validazione verrà annullata/)).toBeInTheDocument();
    expect(screen.getByText(/nota del professionista si conserva/)).toBeInTheDocument();
  });

  it("non mostra stime di chiamate o crediti", async () => {
    const { user } = setup({ pagesTotal: 25 });
    await user.click(screen.getByRole("radio", { name: /tutte le pagine/ }));
    expect(screen.queryByText(/chiamat|credit/i)).toBeNull();
  });

  it("«tutte le pagine» conferma {images:all}", async () => {
    const { user, onConfirm } = setup({ pagesTotal: 25 });
    await user.click(screen.getByRole("radio", { name: /tutte le pagine/ }));
    await user.click(confirm());
    expect(onConfirm).toHaveBeenCalledWith({ images: "all" });
  });

  it("senza rapporto di lettura (CSV/TXT/immagini) resta la sola scelta dal testo", () => {
    setup({});
    expect(screen.getAllByRole("radio")).toHaveLength(1);
  });

  it("«alcune pagine»: caselle e campo si tengono allineati; conferma l'elenco ordinato", async () => {
    const { user, onConfirm } = setup({ pagesTotal: 10 });
    await user.click(screen.getByRole("radio", { name: /alcune pagine/ }));
    expect(confirm()).toBeDisabled(); // nessuna pagina scelta
    await user.click(screen.getByRole("checkbox", { name: "Pagina 7" }));
    await user.click(screen.getByRole("checkbox", { name: "Pagina 2" }));
    expect(screen.getByLabelText(/Pagine \(ad esempio/)).toHaveValue("2, 7");
    await user.type(screen.getByLabelText(/Pagine \(ad esempio/), ", 9-10");
    expect(screen.getByRole("checkbox", { name: "Pagina 10" })).toBeChecked();
    await user.click(confirm());
    expect(onConfirm).toHaveBeenCalledWith({ images: "pages", pages: [2, 7, 9, 10] });
  });

  it("seleziona tutte / nessuna", async () => {
    const { user } = setup({ pagesTotal: 4 });
    await user.click(screen.getByRole("radio", { name: /alcune pagine/ }));
    await user.click(screen.getByRole("button", { name: "Seleziona tutte" }));
    expect(screen.getByLabelText(/Pagine \(ad esempio/)).toHaveValue("1-4");
    await user.click(screen.getByRole("button", { name: "Nessuna" }));
    expect(screen.getByLabelText(/Pagine \(ad esempio/)).toHaveValue("");
  });

  it("pagina inesistente o testo non valido: errore chiaro e Conferma disattivata", async () => {
    const { user, onConfirm } = setup({ pagesTotal: 5 });
    await user.click(screen.getByRole("radio", { name: /alcune pagine/ }));
    await user.type(screen.getByLabelText(/Pagine \(ad esempio/), "3, 9");
    expect(screen.getByRole("alert")).toHaveTextContent("La pagina 9 non esiste: il documento ha 5 pagine.");
    expect(confirm()).toBeDisabled();
    await user.click(confirm());
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("oltre 40 pagine niente caselle, resta il campo intervalli (nessun limite di pagine)", async () => {
    const { user, onConfirm } = setup({ pagesTotal: MAX_PAGE_CHECKBOXES + 60 });
    await user.click(screen.getByRole("radio", { name: /alcune pagine/ }));
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    await user.type(screen.getByLabelText(/Pagine \(ad esempio/), "1-100");
    await user.click(confirm());
    const arg = onConfirm.mock.calls[0][0];
    expect(arg.pages).toHaveLength(100);
  });

  it("Esc e Annulla chiudono senza confermare", async () => {
    const { user, onConfirm, onClose } = setup({ pagesTotal: 3 });
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Annulla" }));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
