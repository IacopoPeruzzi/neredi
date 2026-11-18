// Chiamata a Gemini NATIVO (generativelanguage.googleapis.com). LATO ESTERNO.
//
// Serve UN SOLO caso d'uso rimasto su Gemini nativo: la ricerca web (grounding
// Google Search), che il Lovable AI Gateway non espone. Usa una chiave free
// dedicata tenuta come secret SOLO sul Supabase esterno, usata SOLO quando la
// richiesta contiene il tool googleSearch. Gratis entro la quota free tier.
//
// Secret (Supabase esterno):
//   GEMINI_API_KEY_FREE      → chiave AI Studio free (nessun billing)
//   GEMINI_API_KEY_BILLING   → opzionale, fallback se la free è rate-limited

const FREE_KEY = Deno.env.get("GEMINI_API_KEY_FREE") ?? Deno.env.get("GEMINI_API_KEY") ?? "";
const BILLING_KEY = Deno.env.get("GEMINI_API_KEY_BILLING") ?? "";
const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";

export function hasGeminiKey(): boolean {
  return FREE_KEY.length > 0 || BILLING_KEY.length > 0;
}

export interface GeminiNativeResult {
  ok: boolean;
  status: number;
  data: any;
  text: string;
}

async function callOnce(apiKey: string, model: string, payload: Record<string, unknown>): Promise<GeminiNativeResult> {
  const url = `${GEMINI_BASE}/models/${encodeURIComponent(model)}:generateContent?key=${apiKey}`;
  let resp: Response;
  try {
    resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (e) {
    return { ok: false, status: 0, data: null, text: `fetch failed: ${(e as Error).message}` };
  }
  const text = await resp.text();
  let data: any = null;
  try { data = JSON.parse(text); } catch { /* non-JSON: resta null */ }
  return { ok: resp.ok, status: resp.status, data, text };
}

// Chiama Gemini nativo con il payload Gemini-native già pronto
// ({ contents, systemInstruction?, generationConfig?, tools? }).
// Prova la chiave free; se rate-limited/non ok e c'è la billing, riprova.
export async function callGeminiNative(
  model: string,
  payload: Record<string, unknown>,
): Promise<GeminiNativeResult> {
  const keys = [FREE_KEY, BILLING_KEY].filter((k) => k.length > 0);
  let last: GeminiNativeResult = { ok: false, status: 500, data: null, text: "Nessuna chiave Gemini configurata." };
  for (const key of keys) {
    const r = await callOnce(key, model, payload);
    if (r.ok) return r;
    last = r;
    // Passa alla chiave successiva su qualsiasi errore (rate-limit free → billing).
  }
  return last;
}
