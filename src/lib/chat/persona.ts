// Estrazione della "persona" dichiarata dal modello.
//
// Il system prompt (PERSONA_DECLARATION_INSTRUCTION) chiede al modello di iniziare ogni
// risposta con una riga isolata `[[PERSONA: NOME_DEL_RUOLO]]` (uno dei ruoli dell'EPISTEMIC
// ROUTER — es. SOCRATIC GUIDE, RED TEAM PARTNER, CASE COACH, …). Qui la separiamo dal corpo
// del messaggio così l'UI può mostrarla come badge senza esporre il marcatore grezzo.

export type PersonaTone = "green" | "yellow" | "red" | "neutral";

// Marcatore in testa al testo: `[[PERSONA: ...]]` seguito da eventuali a-capo/spazi.
const PERSONA_RE = /^\s*\[\[\s*PERSONA:\s*([^\]]+?)\s*\]\]\s*/i;

export interface ExtractedPersona {
  /** Nome del ruolo dichiarato (normalizzato in MAIUSCOLO), o null se assente. */
  persona: string | null;
  /** Testo del messaggio senza il marcatore iniziale. */
  body: string;
}

/** Separa l'eventuale marcatore `[[PERSONA: ...]]` dal corpo del messaggio. */
export function extractPersona(text: string): ExtractedPersona {
  if (!text) return { persona: null, body: text ?? "" };
  const m = text.match(PERSONA_RE);
  if (!m) return { persona: null, body: text };
  const persona = m[1].trim().toUpperCase();
  const body = text.slice(m[0].length);
  return { persona: persona || null, body };
}

// Colore "stile pulsante" per archetipo, come richiesto:
//   COACH → verde · SOCRATIC → giallo · RED TEAM → rosso · altro → neutro.
export function personaTone(persona: string | null): PersonaTone {
  if (!persona) return "neutral";
  const p = persona.toUpperCase();
  if (p.includes("RED TEAM")) return "red";
  if (p.includes("SOCRATIC")) return "yellow";
  if (p.includes("COACH")) return "green";
  return "neutral";
}
