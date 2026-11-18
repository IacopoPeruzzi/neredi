import { describe, it, expect, vi } from "vitest";
import { approvalStatus, denyIfNotApproved, type ApprovalClient } from "./access";

const client = (r: { data: unknown; error: unknown } | Error): ApprovalClient => ({
  rpc: async () => {
    if (r instanceof Error) throw r;
    return r;
  },
});
const respond = (body: unknown, status: number) => new Response(JSON.stringify(body), { status });

describe("approvalStatus: chiuso per difetto", () => {
  it("true → approvato", async () => expect(await approvalStatus(client({ data: true, error: null }))).toBe("approved"));
  it("false → negato", async () => expect(await approvalStatus(client({ data: false, error: null }))).toBe("denied"));
  it.each([[null], [undefined], ["true"], [1], [[]]])("risposta inattesa %j → errore (mai approvato)", async (data) => {
    expect(await approvalStatus(client({ data, error: null }))).toBe("error");
  });
  it("errore del database → errore, anche se data è true", async () => {
    expect(await approvalStatus(client({ data: true, error: { message: "boom" } }))).toBe("error");
  });
  it("eccezione di rete → errore", async () => expect(await approvalStatus(client(new Error("down")))).toBe("error"));
  it("chiama proprio is_approved, senza argomenti utente", async () => {
    const rpc = vi.fn(async () => ({ data: true, error: null }));
    await approvalStatus({ rpc });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("is_approved");
  });
});

describe("denyIfNotApproved", () => {
  it("approvato → null (la funzione prosegue)", async () => {
    expect(await denyIfNotApproved(client({ data: true, error: null }), respond, "x")).toBeNull();
  });
  it("non approvato → 403 con codice stabile", async () => {
    const r = await denyIfNotApproved(client({ data: false, error: null }), respond, "x");
    expect(r?.status).toBe(403);
    expect(await r?.json()).toMatchObject({ code: "access_not_approved" });
  });
  it("verifica fallita → 503 (non 200, non 403) e log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await denyIfNotApproved(client(new Error("down")), respond, "ai-proxy");
    expect(r?.status).toBe(503);
    expect(await r?.json()).toMatchObject({ code: "access_check_failed" });
    expect(log).toHaveBeenCalledWith(expect.stringContaining("[ai-proxy]"));
    log.mockRestore();
  });
});
