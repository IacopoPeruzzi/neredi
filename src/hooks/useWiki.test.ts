import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useWiki } from "./useWiki";
import { fake } from "../test/fakeSupabase";

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

const article = (id: string, content = "", category: string | null = "Wiki Medica") => ({ id, title: id, content, category, source_path: null });

describe("useWiki — libreria", () => {
  it("al mount carica gli articoli visibili al fisioterapista (fisioterapista + condivisi), ordinati per titolo", async () => {
    fake.respond = () => ({ data: [article("wiki-sepsi", "c", null)] });
    const { result } = renderHook(() => useWiki("fisioterapista"));
    await waitFor(() => expect(result.current.libraryItems).toHaveLength(1));
    // T3.3: la lista porta solo i metadati, il testo non viene scaricato.
    expect(result.current.libraryItems[0]).toEqual({ id: "wiki-sepsi", title: "wiki-sepsi", content: undefined, category: "", sourcePath: undefined });
    expect(fake.queries[0]).toMatchObject({ table: "wiki_articles", filters: [["in", "role", ["both", "fisioterapista"]], ["order", "title"]] });
  });

  it("T3.3: nessuna chiamata del caricamento iniziale chiede `content`", async () => {
    renderHook(() => useWiki("fisioterapista"));
    await waitFor(() => expect(fake.queries).toHaveLength(1));
    expect(fake.queries[0].columns).toBe("id, title, category, source_path");
  });

  it("T3.3: aprire un articolo = 1 richiesta mirata; riaprirlo = 0 (cache); richieste concorrenti si fondono", async () => {
    fake.respond = (c) => (c.single ? { data: { content: "Testo dell'articolo" } } : { data: [] });
    const { result } = renderHook(() => useWiki("fisioterapista"));
    await waitFor(() => expect(fake.queries).toHaveLength(1));
    let a: string | null = null;
    let b: string | null = null;
    await act(async () => {
      [a, b] = await Promise.all([result.current.getLibraryContent("wiki-x"), result.current.getLibraryContent("wiki-x")]);
    });
    expect([a, b]).toEqual(["Testo dell'articolo", "Testo dell'articolo"]);
    expect(fake.queries.filter((q) => q.columns === "content")).toHaveLength(1);
    expect(fake.queries.at(-1)).toMatchObject({ table: "wiki_articles", columns: "content", filters: [["eq", "id", "wiki-x"]] });
    await act(async () => void (await result.current.getLibraryContent("wiki-x")));
    expect(fake.queries.filter((q) => q.columns === "content")).toHaveLength(1);
  });

  it("T3.3: errore di lettura → null (e non resta in cache: si riprova)", async () => {
    fake.respond = (c) => (c.single ? { error: { message: "rete" } } : { data: [] });
    const { result } = renderHook(() => useWiki("fisioterapista"));
    await waitFor(() => expect(fake.queries).toHaveLength(1));
    let r: string | null = "x";
    await act(async () => void (r = await result.current.getLibraryContent("wiki-x")));
    expect(r).toBeNull();
    fake.respond = (c) => (c.single ? { data: { content: "ok" } } : { data: [] });
    await act(async () => void (r = await result.current.getLibraryContent("wiki-x")));
    expect(r).toBe("ok");
  });

  it("senza ruolo non carica nulla", async () => {
    renderHook(() => useWiki(null));
    await act(async () => {});
    expect(fake.queries).toEqual([]);
  });

  it("errore DB: la libreria resta com'era", async () => {
    fake.respond = () => ({ error: { message: "rls" } });
    const { result } = renderHook(() => useWiki("fisioterapista"));
    await waitFor(() => expect(fake.queries).toHaveLength(1));
    expect(result.current.libraryItems).toEqual([]);
  });

});

describe("useWiki — risposte tardive e cache (T3.3/T3.4, giro 2)", () => {
  it("uscita e nuovo accesso con la lettura del grafo in volo: la risposta vecchia non contamina né blocca la costruzione nuova", async () => {
    let releaseOld!: () => void;
    const gate = new Promise<void>((r) => (releaseOld = r));
    let first = true;
    fake.respond = (c) => {
      if (c.columns !== "id, title, content, category") return { data: [] };
      if (first) {
        first = false;
        return gate.then(() => ({ data: [article("wiki-vecchio", "x")] }));
      }
      return { data: [article("wiki-nuovo", "y")] };
    };
    const { result, rerender } = renderHook(({ role }) => useWiki(role), { initialProps: { role: "fisioterapista" as "fisioterapista" | null } });
    let old!: Promise<void>;
    act(() => void (old = result.current.buildWikiGraph()));
    rerender({ role: null });
    rerender({ role: "fisioterapista" });
    await act(async () => {
      releaseOld();
      await old;
    });
    expect(result.current.wikiGraphData.nodes).toEqual([]); // la lettura vecchia non ha pubblicato nulla
    await act(() => result.current.buildWikiGraph());
    expect(result.current.wikiGraphData.nodes.map((n) => n.id)).toEqual(["wiki-nuovo"]); // la costruzione nuova non è stata saltata
  });

  it("due costruzioni contemporanee del grafo = UNA sola richiesta (~750 KB)", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    fake.respond = (c) => (c.columns === "id, title, content, category" ? gate.then(() => ({ data: [article("wiki-a", "x")] })) : { data: [] });
    const { result } = renderHook(() => useWiki("fisioterapista"));
    const graphQueries = () => fake.queries.filter((q) => q.columns === "id, title, content, category").length;
    let a!: Promise<void>;
    let b!: Promise<void>;
    act(() => {
      a = result.current.buildWikiGraph();
      b = result.current.buildWikiGraph();
    });
    await act(async () => {
      release();
      await Promise.all([a, b]);
    });
    expect(graphQueries()).toBe(1);
  });

  it("«Ricostruisci» (force) ricarica anche se il grafo è già costruito; l'apertura normale no", async () => {
    fake.respond = (c) => (c.columns === "id, title, content, category" ? { data: [article("wiki-a", "x")] } : { data: [] });
    const { result } = renderHook(() => useWiki("fisioterapista"));
    const graphQueries = () => fake.queries.filter((q) => q.columns === "id, title, content, category").length;
    await act(() => result.current.buildWikiGraph());
    await act(() => result.current.buildWikiGraph());
    expect(graphQueries()).toBe(1);
    await act(() => result.current.buildWikiGraph(true));
    expect(graphQueries()).toBe(2);
  });
});

describe("useWiki — grafo della knowledge map", () => {
  it("nodi con la categoria del DB e link reali da [[wikilink]] (alias, barra in tabella, spazi) / [..](x.md), senza duplicati né self-link", async () => {
    fake.respond = (c) =>
      c.columns === "id, title, content, category"
        ? {
            data: [
              article("wiki-sindrome-del-piriforme", "vedi [[Red flags]] e [rf](Red%20flags.md), [[Red flags|segnali]] e [[Sindrome del piriforme]]", "Condizioni"),
              article("wiki-red-flags", "| [[Sindrome del piriforme\\|piriforme]] |", "Concetti"),
              article("wiki-orfano", "[[Pagina inesistente]]", null),
            ],
          }
        : undefined;
    const { result } = renderHook(() => useWiki("fisioterapista"));
    await act(() => result.current.buildWikiGraph());
    // T3.4: il grafo si costruisce una sola volta; la seconda apertura non fa richieste.
    const graphQueries = () => fake.queries.filter((q) => q.columns === "id, title, content, category").length;
    expect(graphQueries()).toBe(1);
    await act(() => result.current.buildWikiGraph());
    expect(graphQueries()).toBe(1);
    // ...e i testi scaricati dal grafo servono per aprire gli articoli senza altre richieste.
    const before = fake.queries.length;
    await act(async () => void (await result.current.getLibraryContent("wiki-sindrome-del-piriforme")));
    expect(fake.queries.length).toBe(before);
    const { nodes, links } = result.current.wikiGraphData;
    expect(nodes.map((n) => [n.id, n.group])).toEqual([
      ["wiki-sindrome-del-piriforme", "Condizioni"],
      ["wiki-red-flags", "Concetti"],
      ["wiki-orfano", "Generale"],
    ]);
    expect(links).toEqual([
      { source: "wiki-sindrome-del-piriforme", target: "wiki-red-flags", value: 1 },
      { source: "wiki-red-flags", target: "wiki-sindrome-del-piriforme", value: 1 },
    ]);
    expect(result.current.isWikiGraphLoading).toBe(false);
  });

  it("errore DB: il caricamento si chiude senza grafo", async () => {
    fake.respond = (c) => (c.columns === "id, title, content, category" ? { error: { message: "x" } } : undefined);
    const { result } = renderHook(() => useWiki("fisioterapista"));
    await act(() => result.current.buildWikiGraph());
    expect(result.current).toMatchObject({ isWikiGraphLoading: false, wikiGraphData: { nodes: [], links: [] } });
  });
});
