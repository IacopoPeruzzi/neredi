// Verifica che il blocco di rete dell'AI Safe Kit sia ATTIVO nella suite e che i tentativi
// vengano registrati anche quando il codice li cattura. Se questo file fallisce, i test
// NON sono protetti: non proseguire e non aggirare (vedi AI-SAFETY.md, CLAUDE.md).
// Solo indirizzi che non possono rispondere (TEST-NET-1, dominio .invalid): nessuna rete vera.
import dns from "node:dns";
import net from "node:net";
import { describe, expect, it, vi } from "vitest";
import { attempts } from "./net-guard";

/** Svuota `attempts` DOPO aver verificato: il tentativo è voluto, non deve far fallire il test. */
function consumeAttempts(): string[] {
  const seen = [...attempts];
  attempts.length = 0;
  return seen;
}

describe("blocco di rete (AI Safe Kit)", () => {
  it("fetch non previsto (stub di setup.ts): rifiutato e registrato", async () => {
    await expect(fetch("https://blocked.invalid/x")).rejects.toThrow(/fetch non previsto/);
    expect(consumeAttempts()).toEqual(["https://blocked.invalid/x"]);
  });

  it("host di produzione (Supabase, gateway Lovable AI, Drive, unpkg): rifiutati e registrati", async () => {
    const urls = [
      "https://iydnkedpgsmsjlylvgjv.supabase.co/functions/v1/ai-proxy",
      "https://xmouzkcekfehvhwgiotz.supabase.co/functions/v1/llm-gateway",
      "https://ai.gateway.lovable.dev/v1/chat/completions",
      "https://www.googleapis.com/drive/v3/files",
      "https://unpkg.com/pdfjs-dist/build/pdf.worker.min.mjs",
    ];
    for (const url of urls) await expect(fetch(url)).rejects.toThrow();
    expect(consumeAttempts()).toEqual(urls);
  });

  it("errore di rete catturato dal codice: il tentativo resta registrato", async () => {
    // Il codice applicativo spesso ingoia gli errori ("RAG non disponibile"): la guardia li vede lo stesso.
    const swallowed = await fetch("https://blocked.invalid/y").catch(() => "ingoiato");
    expect(swallowed).toBe("ingoiato");
    expect(consumeAttempts()).toEqual(["https://blocked.invalid/y"]);
  });

  it("senza stub, il fetch globale è quello bloccato dal kit (per host)", async () => {
    vi.unstubAllGlobals(); // torna al fetch installato da setup.safety.ts
    await expect(fetch("https://blocked.invalid/z")).rejects.toThrow(/Rete bloccata/);
    expect(consumeAttempts()).toEqual(["blocked.invalid"]);
  });

  it("socket TCP e DNS verso host esterni: bloccati e registrati", async () => {
    expect(() => net.connect({ host: "192.0.2.1", port: 80 }).destroy()).toThrow(/Rete bloccata/);
    expect(() => dns.lookup("blocked.invalid", () => {})).toThrow(/Rete bloccata/);
    expect(() => dns.promises.resolve4("blocked.invalid")).toThrow(/Rete bloccata/);
    expect(consumeAttempts()).toEqual(["192.0.2.1", "blocked.invalid", "blocked.invalid"]);
  });

  it("le credenziali dell'elenco in .ai-safety.json sono rimosse dall'ambiente", () => {
    for (const name of ["SUPABASE_SERVICE_ROLE_KEY", "LLM_BRIDGE_SECRET", "GOOGLE_DRIVE_REFRESH_TOKEN", "LOVABLE_API_KEY"]) {
      expect(process.env[name]).toBeUndefined();
    }
  });
});
