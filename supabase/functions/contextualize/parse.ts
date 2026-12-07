// Lettura della risposta di contextualize (logica pura, provata in parse.test.ts). Un modello locale non sempre rispetta il formato alla
// lettera: si accettano l'oggetto {"contexts": [...]} chiesto dal prompt, un array nudo (formato di DiDi) e il JSON dentro un blocco ```json.

export type ParsedContexts = { ok: true; contexts: string[] } | { ok: false; reason: string };

function unfence(text: string): string {
  const m = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  return (m ? m[1] : text).trim();
}

export function parseContexts(raw: string): ParsedContexts {
  let parsed: unknown;
  try {
    parsed = JSON.parse(unfence(raw));
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
  const list = Array.isArray(parsed) ? parsed : Array.isArray((parsed as { contexts?: unknown })?.contexts) ? (parsed as { contexts: unknown[] }).contexts : null;
  if (!list) return { ok: false, reason: "atteso {\"contexts\": [...]} o un array di stringhe" };
  return { ok: true, contexts: list.map((c) => String(c ?? "")) };
}
