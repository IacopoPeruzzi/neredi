// Pre-processing del testo prima di passarlo a react-markdown.
// Fa un sacco di pulizia + riparazione tabelle markdown perché il modello
// Gemini spesso restituisce tabelle malformate (colonne mancanti, separatori
// assenti, header mescolati, ecc.).

export function formatMD(text: string): string {
  if (!text) return "";
  let formatted = text;

  // Unescape literal \n if they were stringified
  formatted = formatted.replace(/\\n/g, "\n");

  // Strip common artifacts
  formatted = formatted.replace(/<!--.*?-->/g, "");
  formatted = formatted.replace(/<!doctype html>.*?<\/html>/gis, "");

  // Extract flattened Key-Value pairs: Look for capitalized labels followed by a colon
  formatted = formatted.replace(/(?:^|\s)([A-Z][A-Za-z0-9/&]*(?:\s+[A-Za-z0-9/&]+){0,4})\s*:\s+/g, "\n**$1**: ");

  // Extract flattened checkboxes into lists
  formatted = formatted.replace(/(?:^|\s)(?:-\s)?(\[[ xX]\])\s/g, "\n* $1 ");

  // Ensure headers have newlines before them
  formatted = formatted.replace(/([^\n])\s*(##+)/g, "$1\n\n$2");

  // Clean up table separators and layout
  // 1. Ensure the start of the separator row is on a new line
  formatted = formatted.replace(/([^\n])\s*(\|\s*--+(?:[-| \t]*)\|)/g, "$1\n$2");

  // 2. Ensure the end of the separator row breaks to a new line
  formatted = formatted.replace(/(\|\s*[ -]*--+\s*\|)\s*(?=[^-\s])/g, "$1\n");

  // 3. Attempt to correctly split data rows that are glued together by starting a new line at dates
  formatted = formatted.replace(/([^\n])[ \t]*(\|\s*)(\d{2}\/\d{2}\/\d{4})/g, "$1\n$2$3");

  // Clean empty columns to prevent them disappearing
  formatted = formatted.replace(/\|\|/g, "| |");
  formatted = formatted.replace(/\|\|/g, "| |");

  // Ensure list items have newlines before them
  formatted = formatted.replace(/([^\n])\s*(\n[*-]\s)/g, "$1\n$2");

  // Advanced Table Repair
  const lines = formatted.split(/\r?\n/);

  // Clean up lines that might be tables
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].trim();
    if (line.includes("|")) {
      const pipeCount = (line.match(/\|/g) || []).length;
      if (pipeCount >= 2) {
        if (!line.startsWith("|")) line = "| " + line;
        if (!line.endsWith("|")) line = line + " |";

        // Strip markdown headers from table cells
        line = line.replace(/#{1,6}\s+/g, "");

        lines[i] = line;
      }
    }
  }

  // Inject separator if missing and fix column counts so that tables render correctly
  const finalResult: string[] = [];
  let inTable = false;
  let targetColCount = 0;
  let hasSeparator = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const isTableRow = line.includes("|") && (line.match(/\|/g) || []).length >= 2;

    // Ignore floating empty lines or broken dashed lines inside a table block
    if (inTable && !isTableRow) {
      if (line === "") continue;
    }

    if (isTableRow) {
      // Are we looking at a dashes-only separator row?
      const isSeparator = /^[|\- \t]+$/.test(line) && line.includes("-");

      if (!inTable) {
        inTable = true;
        hasSeparator = false;
        targetColCount = (line.match(/\|/g) || []).length - 1;

        // Skip it if the very first row is just dashes (bad extraction)
        if (!isSeparator) {
          finalResult.push(line);

          // Look ahead to see if next parsed row is a separator
          let nextLineIdx = i + 1;
          while (nextLineIdx < lines.length && lines[nextLineIdx].trim() === "") nextLineIdx++;
          const nextLine = nextLineIdx < lines.length ? lines[nextLineIdx].trim() : "";
          const nextLineIsTableRow = nextLine.includes("|") && (nextLine.match(/\|/g) || []).length >= 2;
          const isNextSeparator = nextLineIsTableRow && /^[|\- \t]+$/.test(nextLine) && nextLine.includes("-");

          if (!isNextSeparator) {
            // Auto-inject our own separator
            finalResult.push("|" + Array(targetColCount).fill("---|").join(""));
            hasSeparator = true;
          }
        }
      } else {
        if (isSeparator) {
          if (!hasSeparator) {
            finalResult.push("|" + Array(targetColCount).fill("---|").join(""));
            hasSeparator = true;
          }
        } else {
          // Data row: force column count to match header exactly otherwise markdown table breaks!
          let cells = line.split("|");
          if (cells.length > 0 && cells[0].trim() === "") cells.shift();
          if (cells.length > 0 && cells[cells.length - 1].trim() === "") cells.pop();

          while (cells.length < targetColCount) cells.push(" ");
          if (cells.length > targetColCount) cells = cells.slice(0, targetColCount);

          finalResult.push("| " + cells.join(" | ") + " |");
        }
      }
    } else {
      inTable = false;
      finalResult.push(lines[i]);
    }
  }

  formatted = finalResult.join("\n");

  // Normalize whitespace
  formatted = formatted.replace(/\n[ \t]*\n[ \t]*\n/g, "\n\n");

  return formatted.trim();
}

// Fix di sola presentazione: il modello a volte apre un elenco sulla stessa
// riga dell'introduzione ("Ecco i pilastri: * **Primo** ..."), e markdown
// legge l'asterisco come testo. Se un marcatore di lista (* o -) segue i due
// punti (anche chiusi da **grassetto**) sulla stessa riga, lo manda a capo.
// Applicato al render, così sistema anche i messaggi già salvati.
export function breakInlineListStarts(text: string): string {
  if (!text) return "";
  return text.replace(/(:\*{0,2})[ \t]+([*-])[ \t]+(?=\S)/g, "$1\n\n$2 ");
}
