// Utilities per costruire i `contents` Gemini-native (input al modello).

// Estrae solo le parti testuali da un oggetto contents Gemini.
// Usato dal bridge Gemini CLI locale che accetta solo testo.
export function extractTextFromContents(contents: any): string {
  const arr = Array.isArray(contents) ? contents : [contents];
  return arr
    .flatMap((c: any) => {
      const parts = c?.parts ?? (c?.text !== undefined ? [c] : []);
      return parts.map((p: any) => p?.text ?? "").filter(Boolean);
    })
    .join("\n");
}
