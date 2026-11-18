// Fase 6b: divisione degli articoli della wiki in chunk per il RAG. Logica pura (nessuna rete, nessun file): provata in chunk.test.ts.
// Un chunk = una o più sezioni consecutive dello stesso articolo, fino a ~MAX_CHARS; il titolo dell'articolo e il percorso delle intestazioni
// vengono anteposti al testo che si incorpora, così «Management» da solo non perde il contesto («Migraine › Management»).

export const MAX_CHARS = 1800;
export const MIN_CHARS = 300;

export interface WikiChunk {
  /** Identificatore stabile e distinto dai documenti del paziente: WIKI:<articolo>:<indice>. */
  source: string;
  articleId: string;
  articleTitle: string;
  chunkIndex: number;
  /** Testo mostrato al modello (senza intestazione di contesto). */
  content: string;
  /** Testo che si incorpora: titolo › sezione + content. */
  embedText: string;
}

interface Section { path: string[]; text: string }

// Spezza per intestazioni markdown (#..####), tenendo il percorso delle intestazioni. Il blocco prima della prima intestazione di
// livello 2+ (titolo, Summary, Sources, Last updated) è un'unica sezione con il titolo.
function sections(markdown: string): Section[] {
  const out: Section[] = [];
  const stack: string[] = [];
  let buf: string[] = [];
  const flush = () => {
    const text = buf.join("\n").trim();
    if (text) out.push({ path: stack.filter(Boolean), text }); // filter: livelli saltati (## senza #) lasciano buchi
    buf = [];
  };
  for (const line of markdown.replace(/\r\n/g, "\n").split("\n")) {
    const h = /^(#{1,4})\s+(.+?)\s*$/.exec(line);
    if (h) {
      flush();
      const level = h[1].length;
      stack.length = Math.min(stack.length, level - 1);
      stack[level - 1] = h[2];
      buf.push(line);
    } else if (/^---+\s*$/.test(line)) {
      continue; // separatori orizzontali: nessun contenuto
    } else {
      buf.push(line);
    }
  }
  flush();
  return out;
}

// Una sezione più lunga di MAX_CHARS si spezza per paragrafi (riga vuota), poi per righe, poi per caratteri.
function splitLong(text: string): string[] {
  if (text.length <= MAX_CHARS) return [text];
  const pieces: string[] = [];
  let cur = "";
  const push = (p: string) => {
    if (cur && cur.length + p.length + 1 > MAX_CHARS) {
      pieces.push(cur);
      cur = "";
    }
    cur = cur ? `${cur}\n${p}` : p;
  };
  for (const para of text.split(/\n{2,}/)) {
    if (para.length <= MAX_CHARS) {
      push(para);
      continue;
    }
    for (const line of para.split("\n")) {
      if (line.length <= MAX_CHARS) push(line);
      else for (let i = 0; i < line.length; i += MAX_CHARS) push(line.slice(i, i + MAX_CHARS));
    }
  }
  if (cur) pieces.push(cur);
  return pieces;
}

export function chunkArticle(article: { id: string; title: string; content: string }): WikiChunk[] {
  const parts: Array<{ path: string[]; text: string }> = [];
  for (const s of sections(article.content)) for (const t of splitLong(s.text)) parts.push({ path: s.path, text: t });

  // Unisce le sezioni piccole consecutive (sotto MIN_CHARS) alla successiva/precedente, restando sotto MAX_CHARS.
  const merged: Array<{ path: string[]; text: string }> = [];
  for (const p of parts) {
    const last = merged[merged.length - 1];
    if (last && (last.text.length < MIN_CHARS || p.text.length < MIN_CHARS) && last.text.length + p.text.length + 2 <= MAX_CHARS) {
      // Un'intestazione senza corpo non dà contesto da sola: il chunk prende il percorso della sezione che la segue.
      if (last.text.split("\n").every((l) => /^#{1,4}\s/.test(l) || !l.trim())) last.path = p.path;
      last.text = `${last.text}\n\n${p.text}`;
    } else {
      merged.push({ path: p.path, text: p.text });
    }
  }

  return merged.map((m, i) => {
    const ctx = [article.title, ...m.path.filter((h) => h.toLowerCase() !== article.title.toLowerCase())].join(" › ");
    return {
      source: `WIKI:${article.id}:${i}`,
      articleId: article.id,
      articleTitle: article.title,
      chunkIndex: i,
      content: m.text,
      embedText: `${ctx}\n\n${m.text}`,
    };
  });
}
