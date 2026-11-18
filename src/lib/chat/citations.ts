// Pre-processing del testo del modello per trasformare le citazioni in
// link markdown cliccabili (formato [name](citation:encoded)).
//
// Il modello Gemini cita i documenti in vari formati inconsistenti:
// - [rif:file.pdf#descrizione]    (formato inline moderno)
// - [DOCUMENTO: file.pdf]         (prefisso italiano)
// - `file.pdf`                      (backticks)
// - [file.pdf]                      (parentesi quadre senza link)
// - (file.pdf)                      (parentesi tonde)
// - file.pdf                        (testo semplice)
// - [TERMINI MAIUSCOLI]             (tag diagnostici generici)
// - "RefertoLaboratorio_4698961"    (stem con suffisso numerico)
//
// Questo modulo converte tutto in un formato uniforme [name](citation:name)
// che react-markdown renderizza come link cliccabile. La gestione del click
// (apertura del file, preview, fallback libreria) è in un hook separato.

import type { FileData, DocumentAnalysis, LibraryItem } from "../../types";
import { toSortableDate } from "../utils/format";

export interface CitationContext {
  files: FileData[];
  documentsData: DocumentAnalysis[];
  libraryItems: LibraryItem[];
  // Mappa (nome file, lowercase) -> pagina del chunk RAG più rilevante per quel
  // documento in questa risposta. Dato strutturato dal retrieval, non testo
  // libero del modello: per questo è affidabile per la navigazione automatica.
  citationPages?: Record<string, number>;
  // Mappa (nome file, lowercase) -> gli intervalli di pagine [da, a] dei chunk RAG di questa risposta. Serve a fidarsi della pagina che il modello
  // scrive nella citazione («[file.pdf, pag. 2]») solo se è davvero una pagina che gli è stata data; altrimenti vale citationPages.
  chunkPages?: Record<string, Array<[number, number]>>;
}

export function preprocessCitations(text: string, ctx: CitationContext): string {
  if (!text) return "";
  const { files, documentsData, libraryItems, citationPages, chunkPages } = ctx;
  let processed = text;

  // Costruisce il target `citation:` per un nome file, aggiungendo `#pagina`
  // quando nota (vedi citationPages). Centralizza il formato in un solo posto
  // così tutti gli 8 punti di match sotto restano coerenti.
  const citeLink = (name: string, stated?: number): string => {
    const key = name.toLowerCase();
    const page = stated && chunkPages?.[key]?.some(([from, to]) => stated >= from && stated <= to) ? stated : citationPages?.[key];
    return `citation:${encodeURIComponent(name)}${page ? `#${page}` : ""}`;
  };

  // 0a. NUOVO FORMATO INLINE: [rif:NomeFile.pdf#descrizione breve]
  // Il modello cita le fonti in modo esplicito. Convertiamo in link cliccabili
  // markdown: [📎 descrizione](citation:NomeFile.pdf)
  processed = processed.replace(
    /\[rif:([^\]\n#]+)(?:#([^\]\n]+))?\]/g,
    (_match, rawName, desc) => {
      const fileName = String(rawName).trim();
      const description = desc ? String(desc).trim() : fileName;
      return `[📎 ${description}](${citeLink(fileName)})`;
    },
  );

  // 0. Unwrap backticks attorno a markdown link già formati: l'AI a volte emette
  // `[file.pdf](citation:file.pdf)` dentro backticks e react-markdown lo
  // renderizza come <code> letterale, non come link cliccabile.
  processed = processed.replace(
    /```(\[[^\]\n]+\]\(citation:[^)\n]+\))```/g,
    "$1",
  );
  processed = processed.replace(
    /`(\[[^\]\n`]+\]\(citation:[^)`\n]+\))`/g,
    "$1",
  );

  // Converti [Fonte: File1..., File2...] → Fonte: [File1...](citation:...) [File2...](citation:...)
  const allKnownNamesEarly = [
    ...files.map((f) => f.name),
    ...(documentsData || []).map((d) => d.fileName),
  ].filter(Boolean);
  processed = processed.replace(/\[Fonte:\s*([^\]]+)\]/gi, (_match, inner) => {
    const parts = inner.split(/,\s*/);
    const links = parts.map((part: string) => {
      const rawPart = part.trim().replace(/\.{2,}$/, "");
      const lowerPart = rawPart.toLowerCase();
      // Match esatto (con o senza estensione) — il più affidabile
      let resolved = allKnownNamesEarly.find((name) => {
        const ln = name.toLowerCase();
        return ln === lowerPart || ln.replace(/\.[^.]+$/, "") === lowerPart;
      });
      // Prefix match SOLO se unico: con più candidati (es. Referto_001 / Referto_002)
      // scegliere "il primo" apriva sistematicamente il documento sbagliato.
      if (!resolved) {
        const prefMatches = allKnownNamesEarly.filter((name) => name.toLowerCase().startsWith(lowerPart));
        if (prefMatches.length === 1) resolved = prefMatches[0];
      }
      // Ambiguo o non risolto: passa il testo grezzo, handleCitationClick farà
      // il matching sicuro (e rifiuta i casi ambigui invece di sbagliare documento).
      return `[${part.trim()}](${citeLink(resolved || rawPart)})`;
    });
    return `Fonte: ${links.join(" ")}`;
  });

  // Combined list of files from files state + documentsData
  const allKnownFiles: FileData[] = [
    ...files,
    ...(documentsData || [])
      .map((d) => ({
        id: d.fileId,
        name: d.fileName,
        mimeType: d.fileName.toLowerCase().endsWith(".pdf") ? "application/pdf" : "text/plain",
        previewUrl: `/raw/${d.fileId}_${d.fileName}`,
        extractedText: d.extractedText || d.summary || "",
        status: "success" as const,
        data: "",
      }))
      .filter((df) => !files.some((f) => f.id === df.id)),
  ];

  // Ordinamento decrescente per lunghezza per gestire prima i nomi più lunghi ed evitare collisioni
  const sortedFiles = [...allKnownFiles].sort((a, b) => (b.name || "").length - (a.name || "").length);

  // Conta quanti file condividono lo stesso stem (nome senza estensione e senza _numero finale).
  // Con più file tipo "RefertoLaboratorio_4698960.pdf" / "RefertoLaboratorio_4698961.pdf"
  // lo stem "RefertoLaboratorio" è ambiguo: la vecchia logica sostituiva TUTTE le occorrenze
  // con il nome del primo file processato, facendo aprire sempre lo stesso documento.
  const stemCount = new Map<string, number>();
  allKnownFiles.forEach((f) => {
    if (!f.name) return;
    const sb = f.name
      .replace(/\.[^.]+$/, "")
      .replace(/_\d+$/, "")
      .toLowerCase();
    stemCount.set(sb, (stemCount.get(sb) || 0) + 1);
  });

  // Risolve il testo effettivamente citato (es. "RefertoLaboratorio_4698961") al file giusto.
  // Ritorna null se non è risolvibile in modo univoco.
  const resolveCitationTarget = (innerText: string, fallback: string | null): string | null => {
    const cleaned = innerText
      .split(",")[0]
      .trim()
      .replace(/\.{2,}$/, "");
    const lower = cleaned.toLowerCase();
    const exact = allKnownFiles.find((kf) => {
      const n = (kf.name || "").toLowerCase();
      return n === lower || n.replace(/\.[^.]+$/, "") === lower;
    });
    if (exact) return exact.name;
    const pref = allKnownFiles.filter((kf) => (kf.name || "").toLowerCase().startsWith(lower));
    if (pref.length === 1) return pref[0].name;
    return fallback;
  };

  // «, pag. 3» / «, pagina 2» / «, pp. 3-4»: il modello lo scrive dentro la parentesi del nome file.
  // La prima pagina scritta in «, pag. 3» / «, pp. 3-4» (undefined se non c'è).
  const statedPage = (ref: string): number | undefined => {
    const m = /(\d+)\s*(?:[-–]\s*\d+)?\s*$/.exec(ref);
    return m ? Number(m[1]) : undefined;
  };
  const PAGE_REF = "\\s*,\\s*(?:pagg?|pp?|pagin[ae])\\.?\\s*\\d+(?:\\s*[-–]\\s*\\d+)?";
  sortedFiles.forEach((f) => {
    if (!f.name) return;
    const escapedName = f.name.replace(/[-\/\\^$*+?.()|[\]{}]/g, "\\$&");
    const cite = `[${f.name}](${citeLink(f.name)})`;

    // 1. Backtick: `nomefile`
    processed = processed.replace(new RegExp(`\`${escapedName}\``, "gi"), cite);

    // 2. Parentesi quadre: [nomefile] non seguito da (
    processed = processed.replace(new RegExp(`\\[${escapedName}\\](?!\\s*\\()`, "gi"), cite);

    // 2a. [nomefile.ext, pag. 3] / [nomefile.ext, pagina 3] / [nomefile.ext, pp. 3-4]: il modello a volte aggiunge la pagina nella
    //     stessa parentesi (le etichette dei passaggi RAG hanno «(pag. N)»). Senza questa regola il testo restava non cliccabile.
    processed = processed.replace(
      new RegExp(`\\[(${escapedName}${PAGE_REF})\\](?!\\s*\\()`, "gi"),
      (_m: string, inner: string) => `[${inner}](${citeLink(f.name, statedPage(inner))})`,
    );

    // 2b. Parentesi tonde: (nomefile.ext) → ([nomefile.ext](citation:...))
    processed = processed.replace(new RegExp(`\\(${escapedName}\\)`, "gi"), `(${cite})`);

    // 2c. Citazione NON delimitata con descrizione: nomefile.ext#descrizione
    //     (es. "RefertoLaboratorio_4698961.PDF#Elettroforesi delle Proteine", senza
    //     parentesi quadre). La #3 sotto linkerebbe solo il nome lasciando "#desc"
    //     penzolante: intercettiamo qui il pattern completo e produciamo un link con
    //     la descrizione come testo. La classe di caratteri si ferma a punto/newline/
    //     parentesi, così non ingoia la frase successiva. Solo su nomi file NOTI.
    processed = processed.replace(
      new RegExp(`(?<!\\[|citation:|/|\\w)${escapedName}#([A-Za-zÀ-ÿ0-9 ,'\\/\\-]{2,60})`, "gi"),
      (_m: string, desc: string) => `[📎 ${desc.trim()}](${citeLink(f.name)})`,
    );

    // 3. Testo semplice nome completo
    processed = processed.replace(
      new RegExp(`(?<!\\[|citation:|/|\\w)${escapedName}(?!\\w|\\)|\\s*\\(|\\s*\\]|${PAGE_REF}\\])`, "gi"),
      cite,
    );

    // 4. Stem del file (senza estensione e senza suffisso numerico) tra parentesi tonde o quadre
    const stemFull = f.name.replace(/\.[^.]+$/, ""); // rimuovi estensione
    const stemBase = stemFull.replace(/_\d+$/, ""); // rimuovi _numerici finali
    if (stemBase.length >= 4 && stemBase !== f.name) {
      const escapedStem = stemBase.replace(/[-\/\\^$*+?.()|[\]{}]/g, "\\$&");
      const stemAmbiguous = (stemCount.get(stemBase.toLowerCase()) || 0) > 1;
      // Se lo stem è condiviso da più file, il fallback su f.name è vietato:
      // ogni occorrenza viene risolta dal SUO testo, altrimenti resta non linkata.
      const fallback = stemAmbiguous ? null : f.name;
      // match (StemBase…) o (StemBase_…) con eventuale contenuto extra
      processed = processed.replace(
        new RegExp(`\\((${escapedStem}(?:[_\\s][^)]*)?)\\)(?!\\s*\\()`, "gi"),
        (m: string, innerTxt: string) => {
          const target = resolveCitationTarget(innerTxt, fallback);
          return target ? `([${innerTxt}](${citeLink(target)}))` : m;
        },
      );
      // [StemBase], [StemBase_...], [StemBase_..., 04/09/2023], etc.
      processed = processed.replace(
        new RegExp(`\\[(${escapedStem}(?:[_\\s][^\\]]*)?)\\](?!\\s*\\()`, "gi"),
        (m: string, innerTxt: string) => {
          const target = resolveCitationTarget(innerTxt, fallback);
          return target ? `[${innerTxt}](${citeLink(target)})` : m;
        },
      );
    }
  });

  // Anche per i file non in sessione (passaggi RAG di sessioni precedenti): «[nome.pdf]» e «[nome.pdf, pag. 3]» (la pagina resta nell'etichetta).
  const generalFileRegex = new RegExp(`\\[([^\\]]+?\\.(?:pdf|csv|txt|md|docx|xlsx|png|jpg|jpeg))(${PAGE_REF})?\\](?!\\s*\\()`, "gi");
  processed = processed.replace(generalFileRegex, (match, fileName, pageRef) => {
    // Rimuovi prefissi tipo "📎", "DOCUMENTO:", "FILE:", "ALLEGATO:" che l'AI a volte mette
    // davanti al nome (l'emoji quando imita le citazioni già linkate nei messaggi precedenti):
    // nel target deve andare SOLO il nome file, altrimenti il lookup al click fallisce.
    const cleaned = String(fileName)
      .replace(/^\s*📎\s*/u, "")
      .replace(/^\s*(DOCUMENTO|FILE|ALLEGATO|FONTE|SOURCE)\s*:\s*/i, "")
      .trim();
    return `[${cleaned}${pageRef ?? ""}](${citeLink(cleaned, pageRef ? statedPage(pageRef) : undefined)})`;
  });

  // 5. CHIP IMITATI: [📎 Lettera Dimissioni 10/06/2026]
  //
  // Il modello imita i chip già renderizzati nei turni precedenti e riscrive la
  // citazione come emoji + DESCRIZIONE (non il nome file). Nessuna regola sopra
  // matcha — non c'è estensione, non è maiuscolo — e il testo restava a video con
  // parentesi ed emoji in chiaro. L'emoji è un marcatore affidabile: la prosa
  // clinica non contiene `[📎 ...]`.
  //
  // Risoluzione: si confrontano le sole LETTERE (via/date/underscore cadono), così
  // "Lettera Dimissioni" trova "..._LetteraDimissioni_260604..._2026_2_002283.pdf".
  // Se più file condividono il prefisso (due AttoOperatorio), si disambigua con la
  // data citata contro `documentDate`. Ambiguo o irrisolto → niente link, ma almeno
  // si toglie la decorazione invece di mostrare `[📎 ...]` grezzo.
  const lettersOnly = (s: string): string =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z]/g, "");

  const docDateByFileName = new Map<string, string>();
  (documentsData || []).forEach((d) => {
    if (d.fileName && d.documentDate) docDateByFileName.set(d.fileName.toLowerCase(), d.documentDate);
  });

  processed = processed.replace(
    /\[\s*(?:📎|📄|🔗)\s*([^\]\n]+?)\s*\](?!\s*\()/gu,
    (_match, rawInner: string) => {
      const inner = String(rawInner).trim();
      const key = lettersOnly(inner);
      // Chiave troppo corta: qualunque match sarebbe casuale.
      if (key.length < 5) return inner;

      let candidates = allKnownFiles.filter((kf) => lettersOnly(kf.name || "").includes(key));

      // Più candidati: la data citata nella descrizione è l'unico discriminante affidabile.
      if (candidates.length > 1) {
        const dateMatch = inner.match(/\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/);
        if (dateMatch) {
          const cited = toSortableDate(dateMatch[0]);
          const byDate = candidates.filter(
            (kf) => docDateByFileName.get((kf.name || "").toLowerCase()) === cited,
          );
          if (byDate.length === 1) candidates = byDate;
        }
      }

      if (candidates.length !== 1) return inner;
      return `[${inner}](${citeLink(candidates[0].name)})`;
    },
  );

  // Match wiki/KB titles as clickable citations
  const sortedLibItems = [...libraryItems].sort((a, b) => (b.title || "").length - (a.title || "").length);
  sortedLibItems.forEach((item) => {
    if (!item.title || item.title.length < 3) return;
    const escapedTitle = item.title.replace(/[-\/\\^$*+?.()|[\]{}]/g, "\\$&");
    const bracketRegex = new RegExp(`\\[${escapedTitle}\\](?!\\s*\\()`, "gi");
    processed = processed.replace(bracketRegex, `[${item.title}](${citeLink(item.title)})`);
  });

  // Generic: any remaining [TERM] in uppercase (Gemini diagnostic tags) → clickable citation
  const diagnosticTagRegex = /\[([A-Z][A-Z0-9 \-\/]{2,})\](?!\s*\()/g;
  processed = processed.replace(diagnosticTagRegex, (match, term) => {
    return `[${term}](${citeLink(term)})`;
  });

  return processed;
}

/**
 * Risoluzione al click (T4.7): dal nome citato ai documenti della sessione. Mai "il primo che combacia": se più documenti
 * distinti hanno lo stesso nome il riferimento è ambiguo e non si apre nessuno (meglio nessun link che il documento sbagliato).
 */
export type CitationMatch =
  | { kind: "file"; file: FileData; doc?: DocumentAnalysis }
  | { kind: "doc"; doc: DocumentAnalysis }
  | { kind: "ambiguous" }
  | { kind: "none" };

export function matchCitationInSession(lowerName: string, files: FileData[], documentsData: DocumentAnalysis[]): CitationMatch {
  const fileMatches = files.filter((f) => f.name.toLowerCase() === lowerName);
  const docMatches = documentsData.filter((d) => d.fileName.toLowerCase() === lowerName);
  // Un documento è identificato dall'id (file e analisi condividono `fileId`): più id distinti con lo stesso nome = ambiguo.
  const ids = new Set([...fileMatches.map((f) => f.id), ...docMatches.map((d) => d.fileId)]);
  if (ids.size > 1) return { kind: "ambiguous" };
  const file = fileMatches[0];
  const doc = docMatches[0];
  if (file) return { kind: "file", file, doc };
  if (doc) return { kind: "doc", doc };
  return { kind: "none" };
}
