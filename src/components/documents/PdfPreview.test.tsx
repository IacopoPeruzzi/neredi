import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";

// react-pdf/pdf.js non girano in jsdom: si simulano <Document>/<Page> e si mostra l'URL ricevuto.
vi.mock("react-pdf", () => ({
  pdfjs: { GlobalWorkerOptions: {}, version: "test" },
  Document: ({ file, children }: { file: string; children?: React.ReactNode }) => (
    <div data-testid="doc" data-file={typeof file === "string" ? file : "?"}>
      {children}
    </div>
  ),
  Page: () => <div />,
}));
vi.mock("react-pdf/dist/Page/AnnotationLayer.css", () => ({}));
vi.mock("react-pdf/dist/Page/TextLayer.css", () => ({}));

import { PdfPreview } from "./PdfPreview";

describe("PdfPreview — decodifica base64 e URL (T6.4)", () => {
  const created: string[] = [];
  const revoked: string[] = [];
  let gates: Array<() => void> = [];

  beforeEach(() => {
    created.length = 0;
    revoked.length = 0;
    gates = [];
    let n = 0;
    URL.createObjectURL = vi.fn(() => {
      const u = `blob:test/${++n}`;
      created.push(u);
      return u;
    }) as never;
    URL.revokeObjectURL = vi.fn((u: string) => void revoked.push(u)) as never;
    // fetch(data:URL) controllato: ogni decodifica resta in sospeso finché non la si rilascia.
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise((resolve) => gates.push(() => resolve({ blob: async () => new Blob(["x"]), body: null })))),
    );
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  });
  afterEach(() => vi.unstubAllGlobals());

  const shown = () => screen.queryByTestId("doc")?.getAttribute("data-file");

  it("due decodifiche sovrapposte (cambio documento): vince l'ULTIMA e l'URL della vecchia viene revocato", async () => {
    const { rerender } = render(<PdfPreview fileData="AAAA" mimeType="application/pdf" fileName="a.pdf" />);
    rerender(<PdfPreview fileData="BBBB" mimeType="application/pdf" fileName="b.pdf" />);
    expect(gates).toHaveLength(2);
    await act(async () => gates[1]()); // finisce prima la nuova
    await act(async () => gates[0]()); // la vecchia arriva dopo: non deve sovrascrivere né restare viva
    expect(shown()).toBe("blob:test/1");
    expect(created).toEqual(["blob:test/1"]); // la vecchia non ha nemmeno creato un URL
    expect(revoked).toEqual([]);
  });

  it("smontando, l'URL creato viene revocato (nessun URL orfano)", async () => {
    const { unmount } = render(<PdfPreview fileData="AAAA" mimeType="application/pdf" fileName="a.pdf" />);
    await act(async () => gates[0]());
    expect(created).toEqual(["blob:test/1"]);
    unmount();
    expect(revoked).toEqual(["blob:test/1"]);
  });

  it("cambiando documento dopo una decodifica riuscita, l'URL precedente viene revocato", async () => {
    const { rerender } = render(<PdfPreview fileData="AAAA" mimeType="application/pdf" fileName="a.pdf" />);
    await act(async () => gates[0]());
    rerender(<PdfPreview fileData="BBBB" mimeType="application/pdf" fileName="b.pdf" />);
    expect(revoked).toEqual(["blob:test/1"]);
    await act(async () => gates[1]());
    expect(shown()).toBe("blob:test/2");
  });

  it("smontato prima che la decodifica finisca: nessun URL creato e nessun aggiornamento di stato", async () => {
    const { unmount } = render(<PdfPreview fileData="AAAA" mimeType="application/pdf" fileName="a.pdf" />);
    unmount();
    await act(async () => gates[0]());
    expect(created).toEqual([]);
  });
});
