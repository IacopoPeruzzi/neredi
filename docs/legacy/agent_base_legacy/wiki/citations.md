# Citazioni cliccabili — end-to-end

> ⚠️ **Area più fragile del progetto.** Molti fix storici (§22, §24, §37, §47 + 07/07/2026).
> Leggi tutto prima di toccare.

## I due lati del sistema

1. **Generazione** (`src/lib/chat/citations.ts`, `preprocessCitations`): trasforma le
   citazioni del modello in link markdown `[testo](citation:NomeFile.pdf#pagina)`.
2. **Risoluzione al click** (`App.tsx`, `openCitation`): dal target risale al documento
   e apre il pannello laterale (`DocumentSidePanel` → `CitationBody`).

## Generazione: gli 8+ formati del modello

Il modello cita in modi inconsistenti; `preprocessCitations` li normalizza IN ORDINE
(nomi più lunghi prima, per evitare collisioni):

- `[rif:file.pdf#descrizione]` (formato moderno) → `[📎 descrizione](citation:file.pdf)`
- Unwrap di link già formati dentro backticks
- `[Fonte: File1, File2]` → link multipli (match esatto > prefix match SOLO se unico)
- `` `file.pdf` ``, `[file.pdf]`, `(file.pdf)`, testo semplice, `file.pdf#desc` non delimitato
- Stem senza estensione/suffisso (`RefertoLaboratorio_4698961` → file giusto; se lo stem è
  condiviso da più file, NIENTE fallback al primo: risoluzione dal testo o niente link)
- Titoli wiki/KB e `[TAG DIAGNOSTICI]` maiuscoli

`citeLink(name)` centralizza il formato e aggiunge `#pagina` quando `citationPages`
(dal retrieval RAG, dato strutturato) conosce la pagina più rilevante.

⚠️ **Pulizia del target alla generazione**: il regex generico dei file `[...pdf]` deve
strippare prefissi `📎 `/`DOCUMENTO:`/`FILE:`/… — il modello IMITA le citazioni già
linkate nei messaggi precedenti e infila l'emoji nel nome.

⚠️ **Chip imitati senza nome file** (fix 10/07/2026): l'imitazione arriva a sostituire il
nome file con una DESCRIZIONE — `[📎 Lettera Dimissioni 10/06/2026]`. Niente estensione,
niente maiuscole: nessuna regola matchava, e a video restavano parentesi ed emoji in
chiaro. La **regola 5** di `citations.ts` matcha SOLO le quadre che contengono l'emoji
(marcatore affidabile: la prosa clinica non ne contiene) e risolve confrontando le sole
LETTERE, così date e underscore cadono. Più candidati con lo stesso prefisso (due
`AttoOperatorio`) → disambiguazione con la data citata contro `documentDate`. Ambiguo o
irrisolto → nessun link, ma la decorazione viene comunque rimossa.
I system prompt (`prompts.ts` e appendice arena in `arms.ts`) vietano esplicitamente
l'imitazione: è la cura alla radice, la regola 5 è la rete.

## Risoluzione al click (`openCitation`) — la catena di fallback

```
target "📎 Anamnesi_X.pdf#3"
  → stacca #pagina
  → strippa 📎 / DOCUMENTO: / FILE: / ALLEGATO: / FONTE: (i messaggi VECCHI nel DB
    hanno target sporchi per sempre)
  → 1. documents.files        (file della sessione corrente)
  → 2. documents.documentsData (analisi in sessione)
  → 3. wiki.libraryItems       (articoli KB per titolo)
  → 4. FALLBACK DB: findPatientDocumentByName(patientId, nome)
       su patient_documents (ilike con ESCAPE di % e _) → byte da Drive on-demand
       (fetchDriveFileBase64) → preview PDF/immagine; altrimenti testo cache
       (document_texts) + link "Apri su Drive"
  → 5. non risolto: console.warn + "Riferimento non trovato…"
```

Perché serve il fallback 4: il RAG cerca per **patientId** su tutti i documenti del
paziente → il modello cita legittimamente file caricati in sessioni precedenti, assenti
dallo stato locale. Senza fallback si vedeva "Riferimento non trovato" **senza alcuna
traccia in console** (nessuna chiamata partiva).

## Preview

- `CitationPreview` (interface in App.tsx): kind `pdf`/`image`/`text`, `fileData` base64,
  `page` iniziale, `driveWebViewLink`.
- PDF → `PdfPreview` con `initialPage`; il pannello laterale è resizable e resta aperto
  durante la chat; si chiude uscendo dalla sessione.
- Lazy: se `file.data` manca ma c'è `driveFileId` → messaggio "Caricamento documento da
  Drive…", fetch, e reidrata `files` così i click successivi sono istantanei.

## Regole per chi modifica

1. Ogni nuovo formato di citazione va gestito in `preprocessCitations` E testato contro
   i formati esistenti (le regex interagiscono).
2. Mai risolvere ambiguità "al primo che matcha" — meglio nessun link che il documento
   sbagliato (referti seriali!).
3. Il target `citation:` deve contenere SOLO nome file (+`#pagina`) — niente decorazioni.
4. Lo strip al click NON si può rimuovere: i messaggi salvati prima del 07/07/2026
   contengono target sporchi.
5. Ogni caso irrisolto deve loggare (`console.warn`) — il silenzio è costato una sessione
   di debug.
