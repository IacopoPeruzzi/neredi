# Piano — «Ri-analizza» con lettura delle immagini delle pagine (T5.14)

**Stato**: piano approvato dalla responsabile il 16/10/2026. **Motivo**: un documento di un'altra struttura (es. Tor Vergata) può avere tabelle o moduli che le regole di riconoscimento (caselle di spunta, antibiogrammi) non individuano: all'AI arriverebbe solo il testo appiattito. Serve una leva manuale per mandarle anche l'immagine delle pagine.

## Comportamento (decisioni già prese)
1. Cliccando **«Ri-analizza»** si apre una finestra con **tre scelte**:
   - **Ri-analizza dal testo** — identico a oggi (stesso percorso, stesse conferme sull'OCR);
   - **Rileggi guardando tutte le pagine** — l'AI riceve il testo **e** l'immagine di ogni pagina;
   - **Rileggi guardando alcune pagine** — idem, solo per le pagine scelte (caselle «Pagina N» e/o campo «1-3, 7», **senza limite di pagine**).
2. **Immagine e testo insieme**, non al posto del testo (il testo digitale è esatto per le cifre; l'immagine serve per la struttura: colonne, righe, caselle).
3. La semantica resta quella di «Ri-analizza» di oggi: **si rifà l'estrazione dell'INTERO documento** e i dati attuali vengono **sostituiti** (nessuna fusione per pagina: le voci non hanno un numero di pagina affidabile). Si conserva solo la nota del professionista; la validazione si annulla.
4. **Avvertenza esplicita** in tutte e tre le scelte: *«I dati estratti attuali verranno sostituiti: le modifiche fatte a mano (correzioni, voci aggiunte o eliminate) andranno perse e il documento tornerà da validare.»* (con una riga in più se il documento è già validato; la nota del professionista si conserva).
5. Le immagini vanno **a gruppi** (al massimo 6 per chiamata, come il tetto attuale `MAX_PAGE_IMAGES`): «tutte» su 25 pagine ≈ 5 chiamate. **La finestra NON mostra stime di chiamate o crediti** (scelta della responsabile, 16/10/2026).
6. Le due scelte con immagini **riusano il testo già letto** (niente nuovo OCR). Se il testo non c'è più, la finestra «va riletto da capo» esistente.
7. Disponibile **solo per i PDF con rapporto di lettura** (`pagesTotal`); per CSV/TXT e immagini resta la sola scelta dal testo (un'immagine è già letta come immagine).

## Disegno tecnico
- **Pipeline** (`src/lib/pdf/index.ts`, il motore è unico per «tutte» e «alcune»): `AnalyzeOptions.getImagePages(fileId) → "all" | number[] | undefined`. Dopo `splitIntoGroups` i gruppi si **ri-spezzano a confine di pagina** perché ciascuno abbia al massimo 6 pagine da allegare (una pagina lunga, ripetuta in due gruppi, si allega solo nel primo). `extractFromText(file, testo, cancelled, pagineForzate)` rende le pagine forzate (prima, con priorità) e poi le automatiche (antibiogrammi/moduli) fino al tetto; aggiunge un'**istruzione generale** («immagini = pagine da leggere insieme al testo: struttura dall'immagine, caratteri esatti dal testo; cifra non certa → "non leggibile"»). Con immagini, `reasoning: low` come per i moduli. **Nessun cambiamento** a regole, soglie, prompt o percorso predefinito.
- **Flusso** (`useDocumentWorkflow`): `reanalyzeDocument(fileId, richiesta)`; con le due scelte a immagini si usa il testo in cache (modo «reuse») e `getImagePages`; i byte del PDF si riscaricano da Drive se servono (già così). Sessione di origine catturata al clic, risultato consegnato nella sessione giusta, annullamento e doppio clic come oggi.
- **Interfaccia**: `ReanalyzeDialog` (accessibile, `useDialogA11y`): tre scelte a pulsante radio, selettore pagine (caselle fino a 40 pagine + campo intervalli sempre; «tutte/nessuna»), avvertenza, Conferma/Annulla (nessuna stima di costi). Funzioni pure in `src/lib/utils/pageRanges.ts` (analisi e formattazione degli intervalli, con errori chiari: pagina fuori documento, intervallo rovesciato, caratteri non validi).

## Test
Funzioni pure (intervalli); pipeline con AI finta: immagini attaccate per le sole pagine scelte, mai più di 6 per chiamata, testo sempre presente, istruzione presente, nessuna immagine nel percorso predefinito, pagina lunga allegata una volta, annullamento; flusso: sessione di origine, testo in cache riusato, finestra «testo non più disponibile»; interfaccia: scelte, selettore, avvertenza, stima, tastiera/Esc, validazione degli intervalli; mutazioni (togliere il tetto per chiamata, togliere l'avvertenza, rimandare immagini nel percorso predefinito). Verifica con la chiave Gemini della responsabile sui documenti del CCT (`scripts/local-gemini-test`, variabile `DIDI_IMAGES=all`): da lanciare da lei.

## Rischi e limiti
Più chiamate e più tempo sui documenti lunghi (mostrati prima); l'AI può leggere meglio o diversamente: per questo il default non cambia e le correzioni a mano si perdono solo dopo conferma esplicita. Non è una fusione per pagina (rimandata: servirebbe un numero di pagina affidabile per voce). Rollback: ripristino del frontend precedente (nessun dato, migrazione o funzione coinvolti).
