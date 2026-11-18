import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useDocuments } from "./useDocuments";
import { fake, mockFetch, jsonResponse } from "../test/fakeSupabase";
import type { DocumentAnalysis, FileData } from "../types";

const HEAVY = ["document_data", "file_data", "chunks_data", "analysis_chunks"];

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:preview");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});

const setup = (userId: string | null = "user-1") => renderHook(() => useDocuments(userId));

const pdf = (extra: Partial<FileData> = {}): FileData => ({
  id: "f1",
  name: "Referto.pdf",
  mimeType: "application/pdf",
  data: btoa("%PDF-finto"),
  previewUrl: "blob:x",
  ...extra,
});

describe("lettura documenti", () => {
  it("loadPatientDocuments legge solo metadati (mai i jsonb pesanti) del paziente dell'utente", async () => {
    fake.respond = () => ({ data: [{ id: "d1", file_name: "a.pdf" }] });
    const { result } = setup();
    await act(() => result.current.loadPatientDocuments("p1"));
    expect(result.current.patientDocuments).toEqual([{ id: "d1", file_name: "a.pdf" }]);
    const q = fake.queries[0];
    expect(q.filters).toEqual([["eq", "patient_id", "p1"], ["eq", "user_id", "user-1"], ["order", "created_at", { ascending: false }]]);
    for (const h of HEAVY) expect(q.columns).not.toContain(h);
  });

  it("findDuplicateByHash: per paziente e hash; null senza hash o senza risultato", async () => {
    const { result } = setup();
    fake.respond = () => ({ data: { id: "d1", file_name: "a.pdf", drive_file_id: "g1" } });
    expect(await result.current.findDuplicateByHash("p1", "abc")).toEqual({ id: "d1", fileName: "a.pdf", driveFileId: "g1" });
    expect(fake.queries[0].filters).toEqual([["eq", "user_id", "user-1"], ["eq", "patient_id", "p1"], ["eq", "content_hash", "abc"]]);
    expect(await result.current.findDuplicateByHash("p1", "")).toBeNull();
    fake.respond = () => undefined;
    expect(await result.current.findDuplicateByHash("p1", "zzz")).toBeNull();
  });

  it("findPatientDocumentByName: escape dei wildcard LIKE e mapping dei campi", async () => {
    const { result } = setup();
    fake.respond = () => ({ data: [{ id: "d1", file_name: "Ref_100%.pdf", drive_file_id: "g", drive_web_view_link: "l", drive_mime_type: "application/pdf" }] });
    const r = await result.current.findPatientDocumentByName("p1", "Ref_100%.pdf");
    expect(fake.queries[0].filters).toContainEqual(["ilike", "file_name", "Ref\\_100\\%.pdf"]);
    expect(r).toEqual({ id: "d1", fileName: "Ref_100%.pdf", driveFileId: "g", driveWebViewLink: "l", driveMimeType: "application/pdf" });
  });

  it("T4.8: ordine deterministico e omonimi espliciti (2 righe con lo stesso nome → «ambiguous»)", async () => {
    const { result } = setup();
    fake.respond = () => ({ data: [{ id: "d1", file_name: "Referto.pdf" }, { id: "d2", file_name: "Referto.pdf" }] });
    expect(await result.current.findPatientDocumentByName("p1", "Referto.pdf")).toBe("ambiguous");
    expect(fake.queries[0].filters).toEqual(expect.arrayContaining([["order", "created_at", { ascending: true }], ["order", "id", { ascending: true }], ["limit", 2]]));
    fake.respond = () => ({ data: [] });
    expect(await result.current.findPatientDocumentByName("p1", "Nessuno.pdf")).toBeNull();
  });

  it("cache del testo estratto: lettura e upsert per document_id", async () => {
    const { result } = setup();
    fake.respond = (c) => (c.op === "select" ? { data: { extracted_text: "testo OCR" } } : undefined);
    expect(await result.current.getCachedDocumentText("d1")).toBe("testo OCR");
    await result.current.saveDocumentText("d1", "nuovo testo");
    await result.current.saveDocumentText("d1", "   ");
    const upserts = fake.queries.filter((q) => q.op === "upsert");
    expect(upserts).toHaveLength(1);
    expect(upserts[0].options).toEqual({ onConflict: "document_id" });
    expect(upserts[0].payload).toMatchObject({ document_id: "d1", user_id: "user-1", extracted_text: "nuovo testo" });
  });
});

describe("file locali", () => {
  it("addFile: base64, hash SHA-256 del contenuto, stato pending", async () => {
    const { result } = setup();
    let fd: FileData | null = null;
    await act(async () => void (fd = await result.current.addFile(new File(["abc"], "a.txt", { type: "text/plain" }))));
    expect(fd).toMatchObject({
      name: "a.txt",
      mimeType: "text/plain",
      data: btoa("abc"),
      status: "pending",
      contentHash: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    });
    expect(result.current.files).toHaveLength(1);
  });

  it("removeFile: revoca la preview, toglie il file e annulla l'analisi in corso", async () => {
    const { result } = setup();
    const doc: DocumentAnalysis = { fileId: "f1", fileName: "Referto.pdf", summary: "", data: [], isValidated: false };
    act(() => {
      result.current.setFiles([pdf()]);
      result.current.setDocumentsData([doc]);
    });
    act(() => result.current.removeFile("f1"));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:x");
    expect(result.current.files).toEqual([]);
    expect(result.current.documentsData).toEqual([]);
    expect(result.current.isAnalysisCancelled("f1")).toBe(true);
    expect(result.current.isAnalysisCancelled("f2")).toBe(false);
  });

  it("clearFiles svuota file e analisi", () => {
    const { result } = setup();
    act(() => {
      result.current.setFiles([pdf(), pdf({ id: "f2", previewUrl: "blob:y" })]);
      result.current.setDocumentsData([{ fileId: "f1", fileName: "a.pdf", summary: "s", data: [], isValidated: false }]);
    });
    act(() => result.current.clearFiles());
    expect(result.current.files).toEqual([]);
    expect(result.current.documentsData).toEqual([]);
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  });
});

describe("edge function Drive e indicizzazione", () => {
  it("uploadToDrive: multipart col token, restituisce id e link", async () => {
    const upload = vi.fn((body: FormData) => ({ fileId: "g1", webViewLink: "https://drive/g1", _patient: body.get("patientId") }));
    const spy = mockFetch({ "drive-upload": upload });
    const { result } = setup();
    expect(await result.current.uploadToDrive(pdf(), "p1", "d1")).toEqual({ fileId: "g1", webViewLink: "https://drive/g1" });
    const form = upload.mock.calls[0][0];
    expect(form.get("patientId")).toBe("p1");
    expect(form.get("documentId")).toBe("d1");
    expect((form.get("file") as File).name).toBe("Referto.pdf");
    expect((spy.mock.calls[0][1]!.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
  });

  it("uploadToDrive: errore HTTP o sessione assente → null", async () => {
    mockFetch({ "drive-upload": () => jsonResponse({ error: "quota" }, 500) });
    const { result } = setup();
    expect(await result.current.uploadToDrive(pdf(), "p1", "d1")).toBeNull();
    fake.session = null;
    expect(await result.current.uploadToDrive(pdf(), "p1", "d1")).toBeNull();
  });

  it("fetchDriveFileBase64 e hydrateFileData: un solo download anche con richieste doppie", async () => {
    const download = vi.fn(() => new Response("contenuto"));
    mockFetch({ "drive-download": download });
    const { result } = setup();
    const file = pdf({ data: "", driveFileId: "g1" });
    act(() => result.current.setFiles([file]));

    let a = false;
    let b = false;
    await act(async () => {
      [a, b] = await Promise.all([result.current.hydrateFileData(file), result.current.hydrateFileData(file)]);
    });
    expect([a, b]).toEqual([true, true]);
    expect(download).toHaveBeenCalledTimes(1);
    expect(result.current.files[0].data).toBe(btoa("contenuto"));
  });

  it("T4.2: inserimento già riuscito con risposta persa (chiave duplicata) → successo solo se il record esistente è questo", async () => {
    const record = { id: "d1", patientId: "p1", fileName: "a.pdf", driveFileId: "g1" };
    fake.respond = (c) => (c.op === "insert" ? { error: { code: "23505", message: "duplicate key" } } : { data: { id: "d1", patient_id: "p1", drive_file_id: "g1" } });
    const { result } = setup();
    expect(await result.current.saveDocumentRecord(record)).toBe(true);
    fake.respond = (c) => (c.op === "insert" ? { error: { code: "23505", message: "duplicate key" } } : { data: { id: "d1", patient_id: "ALTRO", drive_file_id: "g1" } });
    expect(await result.current.saveDocumentRecord(record)).toBe(false); // lo stesso id ma un altro paziente: non è il nostro record
    fake.respond = (c) => (c.op === "insert" ? { error: { code: "23505", message: "duplicate key" } } : { data: null });
    expect(await result.current.saveDocumentRecord(record)).toBe(false); // violazione d'altro tipo (es. hash duplicato): fallimento vero
  });

  it("T3.6: aprire due volte lo stesso documento nella sessione di lavoro = 1 solo download (cache in memoria)", async () => {
    const download = vi.fn(() => new Response("contenuto"));
    mockFetch({ "drive-download": download });
    const { result } = setup();
    let a: string | null = null;
    let b: string | null = null;
    await act(async () => {
      a = await result.current.fetchDriveFileBase64("g1");
      b = await result.current.fetchDriveFileBase64("g1");
    });
    expect([a, b]).toEqual([btoa("contenuto"), btoa("contenuto")]);
    expect(download).toHaveBeenCalledTimes(1);
    await act(async () => void (await result.current.fetchDriveFileBase64("altro")));
    expect(download).toHaveBeenCalledTimes(2); // un altro documento si scarica
  });

  it("T3.6: un download fallito non resta in cache (si riprova)", async () => {
    let ok = false;
    const download = vi.fn(() => (ok ? new Response("contenuto") : new Response("", { status: 500 })));
    mockFetch({ "drive-download": download });
    const { result } = setup();
    await act(async () => void (await result.current.fetchDriveFileBase64("g1")));
    ok = true;
    let b: string | null = null;
    await act(async () => void (b = await result.current.fetchDriveFileBase64("g1")));
    expect(b).toBe(btoa("contenuto"));
    expect(download).toHaveBeenCalledTimes(2);
  });

  it("T3.6: dopo un nuovo upload o la cancellazione la copia in cache viene scartata", async () => {
    let body = "vecchio";
    mockFetch({
      "drive-download": () => new Response(body),
      "drive-upload": () => jsonResponse({ fileId: "g1", webViewLink: "l" }),
      "drive-delete": () => ({ ok: true }),
    });
    const { result } = setup();
    await act(async () => void (await result.current.fetchDriveFileBase64("g1")));
    body = "nuovo";
    await act(async () => void (await result.current.uploadToDrive(pdf(), "p1", "d1"))); // stesso fileId, contenuto cambiato
    let b: string | null = null;
    await act(async () => void (b = await result.current.fetchDriveFileBase64("g1")));
    expect(b).toBe(btoa("nuovo"));
    await act(async () => void (await result.current.deleteFromDrive("g1")));
    body = "ancora";
    await act(async () => void (b = await result.current.fetchDriveFileBase64("g1")));
    expect(b).toBe(btoa("ancora"));
  });

  it("T3.6: un download ancora in corso mentre il file viene ricaricato o cancellato NON rimette in cache i byte vecchi", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let body = "vecchio";
    mockFetch({
      "drive-download": async () => {
        const mine = body;
        if (mine === "vecchio") await gate;
        return new Response(mine);
      },
      "drive-upload": () => jsonResponse({ fileId: "g1", webViewLink: "l" }),
    });
    const { result } = setup();
    let stale: string | null = "x";
    let pending!: Promise<string | null>;
    act(() => void (pending = result.current.fetchDriveFileBase64("g1")));
    await act(async () => void (await result.current.uploadToDrive(pdf(), "p1", "d1"))); // il file cambia mentre si scarica
    body = "nuovo";
    await act(async () => {
      release();
      stale = await pending;
    });
    expect(stale).toBeNull(); // byte superati: non consegnati
    let fresh: string | null = null;
    await act(async () => void (fresh = await result.current.fetchDriveFileBase64("g1")));
    expect(fresh).toBe(btoa("nuovo")); // né finiti in cache: il download nuovo vince
  });

  it("T3.6: il salvataggio su disco (downloadFromDrive) riusa la copia in memoria senza nuove richieste", async () => {
    const download = vi.fn(() => new Response("contenuto"));
    mockFetch({ "drive-download": download });
    const { result } = setup();
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    await act(async () => void (await result.current.fetchDriveFileBase64("g1")));
    let ok = false;
    await act(async () => void (ok = await result.current.downloadFromDrive("g1", "doc.pdf")));
    expect(ok).toBe(true);
    expect(download).toHaveBeenCalledTimes(1);
  });

  // Corretto da T3.6: la seconda chiamata rispondeva subito true mentre il primo download era in corso; se falliva, un
  // chiamante credeva di avere byte che non c'erano. Ora le richieste in volo si fondono e l'esito è condiviso.
  it("richieste doppie concorrenti con download fallito → entrambe false", async () => {
    mockFetch({ "drive-download": () => new Response("", { status: 500 }) });
    const { result } = setup();
    const file = pdf({ data: "", driveFileId: "g1" });
    let outcome: boolean[] = [];
    await act(async () => {
      outcome = await Promise.all([result.current.hydrateFileData(file), result.current.hydrateFileData(file)]);
    });
    expect(outcome).toEqual([false, false]);
  });

  it("hydrateFileData: già idratato → nessun download; senza driveFileId → false", async () => {
    const spy = mockFetch({});
    const { result } = setup();
    expect(await result.current.hydrateFileData(pdf())).toBe(true);
    expect(await result.current.hydrateFileData(pdf({ data: "" }))).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });

  it("deleteFromDrive rimuove anche il record DB e lo stato locale", async () => {
    const del = vi.fn((_body?: any) => ({ ok: true }));
    mockFetch({ "drive-delete": del });
    const { result } = setup();
    fake.respond = () => ({ data: [{ id: "d1" }, { id: "d2" }] });
    await act(() => result.current.loadPatientDocuments("p1"));
    let ok = false;
    await act(async () => void (ok = await result.current.deleteFromDrive("g1", "p1", "d1")));
    expect(ok).toBe(true);
    expect(del.mock.calls[0][0]).toEqual({ fileId: "g1", patientId: "p1" });
    expect(fake.queries.at(-1)).toMatchObject({ table: "patient_documents", op: "delete", filters: [["eq", "id", "d1"]] });
    expect(result.current.patientDocuments).toEqual([{ id: "d2" }]);
  });

  it("indexDocument: testo vuoto non parte; ok solo se il server risponde ok:true", async () => {
    const idx = vi.fn((_body?: any) => ({ ok: true, chunks: 3 }));
    mockFetch({ "index-document": idx });
    const { result } = setup();
    const params = { documentId: "d1", patientId: "p1", documentName: "a.pdf", text: "Hb 10" };
    expect((await result.current.indexDocument({ ...params, text: "  " })).ok).toBe(false);
    expect(idx).not.toHaveBeenCalled();
    expect((await result.current.indexDocument(params)).ok).toBe(true);
    expect(idx.mock.calls[0][0]).toEqual(params);

    mockFetch({ "index-document": () => ({ ok: true, chunks: 200, indexedUntil: 150000, totalChars: 400000 }) });
    expect(await result.current.indexDocument(params)).toEqual({ ok: true, indexedUntil: 150000 }); // T6.3: fin dove arriva l'indice

    mockFetch({ "index-document": () => ({ ok: false }) });
    expect((await result.current.indexDocument(params)).ok).toBe(false);
  });
});

describe("record patient_documents", () => {
  it("saveDocumentRecord inserisce con user_id e hash", async () => {
    const { result } = setup();
    expect(await result.current.saveDocumentRecord({ id: "d1", patientId: "p1", fileName: "a.pdf", contentHash: "h" })).toBe(true);
    expect(fake.queries[0]).toMatchObject({
      table: "patient_documents",
      op: "insert",
      payload: { id: "d1", user_id: "user-1", patient_id: "p1", file_name: "a.pdf", content_hash: "h", document_data: null, file_data: null },
    });
  });

  it("deleteDocumentRecord pulisce chunk RAG, testo in cache e record", async () => {
    const { result } = setup();
    await result.current.deleteDocumentRecord("d1");
    expect(fake.queries.map((q) => [q.table, q.op])).toEqual([
      ["document_chunks", "delete"],
      ["document_texts", "delete"],
      ["patient_documents", "delete"],
    ]);
    expect(fake.queries[2].filters).toContainEqual(["eq", "user_id", "user-1"]);
  });
});

describe("validazione dei parametri estratti", () => {
  it("modifica, aggiunge e rimuove parametri; aggiorna la sintesi", () => {
    const { result } = setup();
    const doc: DocumentAnalysis = {
      fileId: "f1",
      fileName: "a.pdf",
      summary: "vecchia",
      data: [{ id: "i1", category: "Hb", value: "10", source: "p1" }],
      isValidated: false,
    };
    act(() => result.current.setDocumentsData([doc, { ...doc, fileId: "f2" }]));
    act(() => result.current.updateDocItem("f1", "i1", "value", "12"));
    act(() => result.current.addDocItem("f1"));
    act(() => result.current.updateDocSummary("f1", "nuova"));
    let [d1, d2] = result.current.documentsData;
    expect(d1.data[0].value).toBe("12");
    expect(d1.data).toHaveLength(2);
    expect(d1.summary).toBe("nuova");
    expect(d2).toEqual({ ...doc, fileId: "f2" }); // l'altro documento è intatto

    act(() => result.current.removeDocItem("f1", "i1"));
    [d1] = result.current.documentsData;
    expect(d1.data.map((i) => i.id)).not.toContain("i1");
  });

  // #31: la prima correzione conserva i valori di prima; le voci scritte a mano non hanno un «originale».
  it("la prima correzione salva l'originale, la seconda non lo cambia, il ritorno al valore iniziale lo toglie", () => {
    const { result } = setup();
    act(() => result.current.setDocumentsData([{ fileId: "f1", fileName: "a.pdf", summary: "", data: [{ id: "i1", category: "Esami", value: "Hb 10", source: "p1" }], isValidated: false }]));
    act(() => result.current.updateDocItem("f1", "i1", "value", "Hb 1"));
    act(() => result.current.updateDocItem("f1", "i1", "value", "Hb 12"));
    expect(result.current.documentsData[0].data[0]).toMatchObject({ value: "Hb 12", original: { category: "Esami", value: "Hb 10", source: "p1" } });
    act(() => result.current.updateDocItem("f1", "i1", "value", "Hb 10"));
    expect(result.current.documentsData[0].data[0]).not.toHaveProperty("original");
  });

  it("una voce aggiunta a mano è marcata e correggerla non crea un «originale»", () => {
    const { result } = setup();
    act(() => result.current.setDocumentsData([{ fileId: "f1", fileName: "a.pdf", summary: "", data: [], isValidated: false }]));
    act(() => result.current.addDocItem("f1"));
    const id = result.current.documentsData[0].data[0].id;
    act(() => result.current.updateDocItem("f1", id, "value", "K 4.1"));
    act(() => result.current.updateDocItem("f1", id, "value", "K 4.2"));
    expect(result.current.documentsData[0].data[0]).toMatchObject({ manual: true, value: "K 4.2" });
    expect(result.current.documentsData[0].data[0]).not.toHaveProperty("original");
  });

  it("toggleValidation sigilla col timestamp e riapre conservandolo", async () => {
    const { result } = setup();
    act(() => result.current.setDocumentsData([{ fileId: "f1", fileName: "a.pdf", summary: "", data: [], isValidated: false }]));
    act(() => result.current.toggleValidation("f1"));
    const sealed = result.current.documentsData[0];
    expect(sealed.isValidated).toBe(true);
    expect(sealed.lastValidatedAt).toMatch(/^\d{4}-/);
    act(() => result.current.toggleValidation("f1"));
    await waitFor(() => expect(result.current.documentsData[0]).toMatchObject({ isValidated: false, lastValidatedAt: sealed.lastValidatedAt }));
  });
});
