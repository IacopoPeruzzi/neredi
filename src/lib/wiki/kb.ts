// Regole UNICHE della Knowledge Base (wiki): id, titolo, categoria, collegamenti e testo per il RAG.
// Le usano tutti quelli che leggono la wiki: la libreria (scripts/seed-wiki.ts → wiki_articles), l'indice RAG
// (scripts/wiki-index/build.ts → wiki_chunks) e il grafo dell'app (src/hooks/useWiki.ts). In DiDi la stessa regola era
// ricopiata in più file; qui una sola definizione garantisce che le citazioni [TITOLO] della chat trovino sempre l'articolo
// della libreria e che i [[link]] del grafo puntino agli id giusti.
// Logica pura: nessun file, nessuna rete, utilizzabile nel browser e in Node. Provata in kb.test.ts.

export const ID_PREFIX = "wiki-";

/** «Disfunzione dell'articolazione sacroiliaca» → «disfunzione-dell-articolazione-sacroiliaca» (accenti tolti, minuscolo, trattini). */
export function slugify(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Id dell'articolo dal nome della pagina (nome file senza estensione o bersaglio di un [[link]]): stessa regola per entrambi. */
export function articleIdFromName(name: string): string {
  return ID_PREFIX + slugify(name);
}

/**
 * Titolo mostrato in libreria e citato dalla chat come [TITOLO]. Nomi in stile DiDi (`shoulder-impingement`) seguono la regola di
 * DiDi (trattini → spazi, maiuscolo); i nomi di pagina Obsidian (`Sindrome del piriforme`) restano come sono, cioè come li vede chi
 * scrive la wiki. Le citazioni si confrontano senza distinguere maiuscole e minuscole.
 */
export function articleTitleFromName(name: string): string {
  return /^[a-z0-9_-]+$/.test(name) ? name.replace(/-/g, " ").toUpperCase() : name;
}

// ── Frontmatter YAML ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface Frontmatter {
  tipo?: string;
  tags: string[];
}

const unquote = (s: string) => s.trim().replace(/^["']|["']$/g, "").trim();

/**
 * Separa il frontmatter YAML (tra due righe `---` in testa al file) dal corpo. Legge solo i campi che servono (`tipo`, `tags`,
 * in forma `[a, b]` o a elenco `- a`): nessuna dipendenza da un parser YAML. Senza frontmatter → `frontmatter: null`.
 */
export function splitFrontmatter(markdown: string): { frontmatter: Frontmatter | null; body: string } {
  const text = markdown.replace(/^﻿/, "").replace(/\r\n/g, "\n");
  const m = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
  if (!m) return { frontmatter: null, body: text };
  const fm: Frontmatter = { tags: [] };
  const lines = m[1].split("\n");
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(lines[i]);
    if (!kv) continue;
    const [, key, value] = kv;
    if (key === "tipo") fm.tipo = unquote(value);
    if (key === "tags") {
      if (value.trim().startsWith("[")) {
        fm.tags = value.trim().replace(/^\[|\]$/g, "").split(",").map(unquote).filter(Boolean);
      } else if (value.trim()) {
        fm.tags = [unquote(value)];
      } else {
        while (i + 1 < lines.length && /^\s*-\s+/.test(lines[i + 1])) fm.tags.push(unquote(lines[++i].replace(/^\s*-\s+/, "")));
      }
    }
  }
  return { frontmatter: fm, body: text.slice(m[0].length) };
}

// ── Collegamenti ─────────────────────────────────────────────────────────────────────────────────────────────────────

// [[...]] ma non ![[...]] (immagini e allegati incorporati).
const WIKILINK = /(!?)\[\[([^\]\n]+)\]\]/g;
const MD_LINK = /\[[^\]\n]*\]\(([^)\s]+?\.md)\)/g;

interface ParsedLink { page: string; section: string; alias: string | null }

// Dentro una tabella markdown la barra dell'alias si scrive `\|`: vale come `|`.
function parseWikilink(inner: string): ParsedLink {
  const [target, ...aliasParts] = inner.split(/\\?\|/);
  const alias = aliasParts.length ? aliasParts.join("|").trim() : null;
  const [pagePart, ...sectionParts] = target.replace(/\\$/, "").split("#");
  const page = (pagePart.split("/").pop() ?? "").replace(/\.md$/i, "").trim();
  const section = sectionParts.join("#").replace(/^\^.*$/, "").trim(); // #^blocco: nessun testo utile
  return { page, section, alias };
}

/** Nomi delle pagine collegate da `[[Pagina]]`, `[[Pagina|testo]]`, `[[cartella/Pagina#Sezione]]` e `[testo](pagina.md)`. */
export function extractLinkNames(markdown: string): string[] {
  const out: string[] = [];
  for (const m of markdown.matchAll(WIKILINK)) {
    if (m[1]) continue;
    const { page } = parseWikilink(m[2]);
    if (page) out.push(page);
  }
  for (const m of markdown.matchAll(MD_LINK)) {
    let target = m[1];
    try { target = decodeURIComponent(target); } catch { /* lasciato com'è */ }
    const page = (target.split("/").pop() ?? "").replace(/\.md$/i, "").trim();
    if (page) out.push(page);
  }
  return out;
}

/** Id degli articoli collegati (vedi extractLinkNames), senza duplicati. */
export function extractLinkTargetIds(markdown: string): string[] {
  return [...new Set(extractLinkNames(markdown).map(articleIdFromName))];
}

// ── Testo per il RAG ─────────────────────────────────────────────────────────────────────────────────────────────────

/** `[[Pagina|testo]]` → testo, `[[Pagina#Sezione]]` → Pagina, `[[#Sezione]]` → Sezione; gli incorporati `![[...]]` spariscono. */
export function wikilinksToText(markdown: string): string {
  return markdown.replace(WIKILINK, (_all, bang: string, inner: string) => {
    if (bang) return "";
    const { page, section, alias } = parseWikilink(inner);
    return alias || page || section;
  });
}

const CALLOUT_LABELS: Record<string, string> = {
  warning: "Attenzione",
  question: "Domanda aperta",
  note: "Nota",
  todo: "Da verificare",
  info: "Informazioni",
  tip: "Suggerimento",
  abstract: "Sintesi",
};

/** `> [!warning] Contraddizione` → `> **Contraddizione:**` (senza titolo: l'etichetta del tipo). Il modello legge un testo, non la sintassi di Obsidian. */
export function calloutsToText(markdown: string): string {
  return markdown.replace(/^(\s*(?:>\s*)+)\[!(\w+)\][+-]?[ \t]*(.*)$/gm, (_all, prefix: string, type: string, title: string) => {
    const label = title.trim() || CALLOUT_LABELS[type.toLowerCase()] || type;
    return `${prefix}**${label}:**`;
  });
}

/** Testo di un articolo come lo legge il modello nei chunk del RAG (il corpo, già senza frontmatter). */
export function toRagText(body: string): string {
  return calloutsToText(wikilinksToText(body));
}

// ── Categorie ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Categoria dalla prima cartella del percorso nella wiki (schema del vault: CLAUDE.md di wiki_neredi). */
export const FOLDER_CATEGORIES: Record<string, string> = {
  condizioni: "Condizioni",
  regioni: "Regioni",
  concetti: "Concetti",
  entita: "Entità",
  fonti: "Fonti",
  sintesi: "Sintesi",
};
export const INDEX_CATEGORY = "Indice";
export const DEFAULT_CATEGORY = "Generale";
