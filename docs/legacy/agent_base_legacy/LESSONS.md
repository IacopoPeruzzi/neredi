# Lessons learned — bug noti e trappole

> Distillato delle lezioni costate tempo. Fonte estesa:
> `../didi-lovable-1/agent_base/HISTORY.md` (§ citate). Aggiungi qui ogni lezione nuova
> che valga più del suo fix.

## Layout & CSS

- **Il CSS vive in `index.html`** (tag `<style>`, classi `.didi-*`), non in file .css
  bundlati. Se cerchi una classe e `grep src/` non la trova, guarda lì.
- **Composer chat (07/07/2026)**: `position: sticky; bottom: 0` dentro uno scroll
  container con `padding-bottom` si ferma al **bordo interno del padding** → le bolle
  sbucavano sotto l'input. Due fix "a strati" (z-index+sfondo §51, margin negativo)
  NON hanno risolto; la soluzione vera è **strutturale**: l'input sta FUORI dal
  contenitore che scrolla (`.didi-chat-scroll` scrolla, `.didi-chat-composer` è un
  fratello statico). Morale: (1) riproduci il bug in una pagina isolata con Chromium
  headless prima di fixare; (2) diffida dei fix cosmetici su problemi di stacking/flusso.
- **Scroll che salta** nella revisione parametri: HISTORY §33.

## Citazioni (area più fragile del progetto)

- I dettagli in [`wiki/citations.md`](wiki/citations.md). Le trappole principali:
  - Il modello cita in ~8 formati diversi; `preprocessCitations` li normalizza con
    regex ordinate per lunghezza nome. Toccare una regex può rompere le altre.
  - **Il target può essere "sporco"**: `📎 file.pdf`, `DOCUMENTO: file.pdf` — va
    ripulito sia alla generazione sia al click (i messaggi vecchi restano sporchi per
    sempre nel DB).
  - **Il RAG cita documenti di TUTTO il paziente**, anche di sessioni precedenti assenti
    dallo stato locale: la risoluzione al click deve avere il fallback su
    `patient_documents` + Drive. Se manca, si vede "Riferimento non trovato" senza
    alcuna traccia in console.
  - Stem ambigui (`Referto_001`/`Referto_002`): mai risolvere "al primo che matcha".

## npm / CI

- **`npm ci` è strict**: se `package-lock.json` non è perfettamente in sync con
  `package.json`, la CI muore su `npm ci` prima ancora del typecheck (che locale passa!).
  Caso reale (07/07): lockfile generato su piattaforma diversa referenziava
  `@emnapi/*` (bundleDeps di `@tailwindcss/oxide-wasm32-wasi`) senza nodi risolti.
  Fix: `rm package-lock.json && npm install` su Linux x64 e test con
  `docker run --rm -v $PWD:/app -w /app node:24 npm ci`.
- CI rossa ≠ test rotto: spesso è l'install. Leggi il log del run, non indovinare.

## Git

- **Apostrofi nei commit message** rompono `-m '...'` con single quote: usare heredoc
  quoting (`-m "$(cat <<'EOF' ... EOF)"`). (HISTORY §11.1)
- Il remote si chiama **`lab`**, non `origin`.

## Supabase / dati

- **Due progetti Supabase**: i dati veri stanno sull'ESTERNO; `types.ts` generato da
  Lovable Cloud è uno schema vuoto → per questo `external.ts` usa `Database = any` al
  boundary (eccezione documentata alla regola no-any).
- I **tipi TS dei record non sempre rispecchiano il runtime**: `loadPatientDocuments`
  storicamente castava righe snake_case a interfacce camelCase. Quando consumi un
  record, verifica come è stato costruito, non solo il tipo dichiarato.
- `ilike` Postgres: `%` e `_` sono wildcard — i nomi file sono PIENI di underscore,
  escapali (`replace(/([\\%_])/g, "\\$1")`) o il match è più largo del voluto.
- Migration con forward-reference: HISTORY §11.7. `SELECT *` vietato: §11.8.

## AI / costi

- Token di **thinking costano come output**: `disableThinking: true` per task meccanici;
  thinking ON solo dove è dimostrato che serve (checkbox: §52, §55 — prima di cambiare
  modello E thinking insieme, isola la variabile con un esperimento).
- Il contesto documenti completo è ridondante col RAG: non reintrodurlo (§20).
- Retry: SOLO in `ai-proxy`. Un secondo layer client moltiplica i costi.

## PDF / documenti

- pdf.js **appiattisce il layout dei form**: etichette e "X" delle checkbox arrivano
  scollegati → l'estrazione testuale sbaglia l'attribuzione. Per i moduli serve la
  lettura **vision/multimodale** (§49, §52).
- L'`extractedText` in sessione è una versione leggera: il full-text è in
  `document_texts` (non troncare l'indicizzazione RAG: §44 #8).
- Parser multipart di `drive-upload`: corruzione nomi file/cartelle fixata (commit
  `0c77013`) — attenzione a rimetterci mano.

## Metodo

- **Riprodurre prima di fixare**: il fix del composer sbagliato è stato scartato perché
  il test isolato l'ha smentito. Screenshot headless: `chromium --headless
  --screenshot=out.png file://...` (scrivere in `~/`, lo snap non può scrivere in /tmp).
- I fix "risolti" vanno verificati contro il sintomo reale (schermate utente), non
  contro la propria teoria del bug: il primo fix citazioni era giusto ma il target
  sporco (`📎 `) lo rendeva inefficace nei casi reali.
