// Utilities per il parsing/recupero di stringhe che possono essere malformate.
// Caso tipico: il modello restituisce un "summary" che è in realtà un JSON
// invece di testo puro (perché il parsing strutturato è fallito).

// Cerca di estrarre un summary "pulito" da una stringa che potrebbe essere:
// - plain text → ritorna com'è
// - JSON valido con campo "summary" → estrae il summary
// - frammento JSON con "summary":"..." → estrae via regex
// - altra robaccia → ritorna i primi 800 char
export function recoverSummary(raw: string | undefined | null): string {
  if (!raw) return "";
  const t = raw.trim();
  // If it doesn't look like JSON, return as-is
  if (!t.startsWith("{") && !t.startsWith("[")) return t;
  // Try to extract "summary" value from the JSON fragment via regex (anche se JSON malformato)
  const m = t.match(/"summary"\s*:\s*"((?:[^"\\]|\\.)*)"/s);
  if (m) return m[1].replace(/\\n/g, "\n").replace(/\\"/g, '"').trim();
  // Try full parse
  try {
    const json = JSON.parse(t);
    if (json?.summary) return String(json.summary);
  } catch {
    /* fall through */
  }
  // Strip outer braces and return as plain text
  return t
    .replace(/^\{|\}$/g, "")
    .trim()
    .slice(0, 800);
}
