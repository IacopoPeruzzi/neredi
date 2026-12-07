// Conversione contents Gemini-native → messages OpenAI-chat.
// Modulo PURO: nessuna chiave, nessun endpoint. Lo usa ai-proxy per passare dal formato del frontend (Gemini)
// a quello dell'API compatibile OpenAI del modello locale.

export type OpenAIContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface OpenAIMessage {
  role: "system" | "user" | "assistant";
  content: string | OpenAIContentPart[];
}

// Estrae il testo di sistema da una systemInstruction Gemini
// (stringa oppure { parts: [{ text }] } / { role, parts }).
export function extractSystemText(systemInstruction: unknown): string {
  if (!systemInstruction) return "";
  if (typeof systemInstruction === "string") return systemInstruction;
  const si = systemInstruction as any;
  if (Array.isArray(si?.parts)) {
    return si.parts.map((p: any) => p?.text ?? "").join("").trim();
  }
  if (typeof si?.text === "string") return si.text;
  return "";
}

// Converte un `contents` Gemini-native (oggetto singolo o array) in messages OpenAI.
// - role "model" → "assistant"; qualsiasi altro → "user".
// - part.text → { type:"text" }.
// - part.inlineData con mime image/* → { type:"image_url", data URL base64 }.
// - part.inlineData non-immagine (es. application/pdf) → NON supportato dall'API
//   compatibile OpenAI: viene degradato a un segnaposto testuale (il frontend manda
//   già testo estratto o pagine renderizzate come immagini, non PDF binari).
export function geminiContentsToMessages(
  contents: unknown,
  systemInstruction?: unknown,
): OpenAIMessage[] {
  const messages: OpenAIMessage[] = [];

  const sysText = extractSystemText(systemInstruction);
  if (sysText) messages.push({ role: "system", content: sysText });

  const items = Array.isArray(contents) ? contents : [contents];
  for (const item of items) {
    if (item == null) continue;

    if (typeof item === "string") {
      messages.push({ role: "user", content: item });
      continue;
    }

    const anyItem = item as any;
    const role: OpenAIMessage["role"] = anyItem.role === "model" ? "assistant" : "user";
    const parts: any[] = Array.isArray(anyItem.parts) ? anyItem.parts : [];

    const content: OpenAIContentPart[] = [];
    for (const p of parts) {
      if (p == null) continue;
      if (typeof p.text === "string" && p.text.length > 0) {
        content.push({ type: "text", text: p.text });
        continue;
      }
      const inline = p.inlineData ?? p.inline_data;
      if (inline?.data) {
        const mime: string = inline.mimeType ?? inline.mime_type ?? "image/jpeg";
        if (mime.startsWith("image/")) {
          content.push({ type: "image_url", image_url: { url: `data:${mime};base64,${inline.data}` } });
        } else {
          content.push({
            type: "text",
            text: `[Allegato ${mime} non inoltrabile al modello: fornire il testo estratto lato client]`,
          });
        }
      }
    }

    if (content.length === 0) continue;
    if (content.length === 1 && content[0].type === "text") {
      messages.push({ role, content: content[0].text });
    } else {
      messages.push({ role, content });
    }
  }

  return messages;
}
