// ── Date helpers (ragionamento temporale chat) ──────────────────────────────

// Interpreta una data grezza in formati eterogenei e ritorna un Date valido, o null.
// Accetta ISO `YYYY-MM-DD` (con o senza orario) e i formati italiani comuni
// `dd/mm/yyyy`, `dd-mm-yyyy`, `dd.mm.yyyy`. Anni a 2 cifre → 2000+.
export function parseFlexibleDate(raw?: string | null): Date | null {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s) return null;

  // ISO YYYY-MM-DD (eventuale orario dopo T/spazio).
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    const [, y, m, d] = iso;
    const dt = new Date(Number(y), Number(m) - 1, Number(d));
    return Number.isNaN(dt.getTime()) ? null : dt;
  }

  // dd/mm/yyyy, dd-mm-yyyy, dd.mm.yyyy (anno 2 o 4 cifre).
  const ita = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (ita) {
    const [, d, m, y] = ita;
    const year = y.length === 2 ? 2000 + Number(y) : Number(y);
    const dt = new Date(year, Number(m) - 1, Number(d));
    return Number.isNaN(dt.getTime()) ? null : dt;
  }

  return null;
}

// Chiave ordinabile (YYYY-MM-DD) per l'ordinamento cronologico. Le date non
// parsabili/assenti finiscono in coda (ordine crescente) tramite un sentinel alto.
export function toSortableDate(raw?: string | null): string {
  const dt = parseFlexibleDate(raw);
  if (!dt) return "9999-99-99";
  const y = dt.getFullYear().toString().padStart(4, "0");
  const m = (dt.getMonth() + 1).toString().padStart(2, "0");
  const d = dt.getDate().toString().padStart(2, "0");
  return `${y}-${m}-${d}`;
}

// Data + ora in italiano, fuso Europe/Rome (es. "giovedì 3 luglio 2026, 14:32").
// Usata per dare al modello consapevolezza dell'istante corrente.
export function formatItalianDateTime(d: Date): string {
  try {
    return new Intl.DateTimeFormat("it-IT", {
      timeZone: "Europe/Rome",
      dateStyle: "full",
      timeStyle: "short",
    }).format(d);
  } catch {
    return d.toISOString();
  }
}

/** «15/10 11:42» (fuso Europe/Rome): serve a distinguere sessioni dello stesso paziente («Copia del 15/10 11:42»). */
export function formatSessionStamp(d: Date): string {
  try {
    const f = new Intl.DateTimeFormat("it-IT", { timeZone: "Europe/Rome", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    const part = (t: string) => f.formatToParts(d).find((x) => x.type === t)?.value ?? "";
    return `${part("day")}/${part("month")} ${part("hour")}:${part("minute")}`;
  } catch {
    return d.toISOString().slice(0, 16).replace("T", " ");
  }
}

/** Singolare con 1, plurale altrimenti (anche con 0): «1 sessione», «2 sessioni», «0 sessioni». */
export function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}
