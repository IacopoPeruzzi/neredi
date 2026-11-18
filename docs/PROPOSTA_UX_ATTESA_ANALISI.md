# Proposta — attesa dell'analisi dei documenti più chiara (bozza 18/10/2026)

**Segnalazione della responsabile**: il paziente aveva già un documento; ne ha caricati due nuovi. Durante l'analisi dei due nuovi, nel pannello di destra si leggevano i dati del documento preesistente, e non si capiva se fossero già i dati dei nuovi.

## Stato attuale (`src/components/documents/DocumentValidation.tsx`)
- `pendingFiles` = file in `files` senza analisi mentre `isAnalyzing`. Tab segnaposto con spinner per ognuno; il pannello mostra «Analisi in corso del nuovo documento» solo se il tab ATTIVO è un pending.
- Il tab attivo iniziale è il primo pending, MA `userPickedRef` (scelta manuale di un tab) disattiva l'auto-selezione; l'effetto di auto-focus dipende solo da `pendingFiles.length`: quando il primo dei due termina, il primo pending diventa il secondo e la selezione salta a quel segnaposto (il risultato del primo non si vede).
- Banner generico «<progressText> — puoi già rivedere e validare i documenti pronti.» (una sola riga, testo globale).
- Il pannello di destra («REVISIONE PARAMETRI») non riporta il nome del documento mostrato; il nome sta solo nell'intestazione dell'anteprima a sinistra e nei tab.

## Causa reale (verificata da Codex sul codice, 18/10/2026): è un difetto, non solo una confusione
Da Upload, `DocumentValidation` si monta con `files=[A,B,C]`, `documentsData=[A]`, `isAnalyzing` già vero: `activeFileId = B` (primo pending), ma `activeDoc` ripiega su A (`?? firstUnvalidated`) e il ramo `activeDoc ?` ha PRECEDENZA sul segnaposto: si vedono anteprima e parametri di A con il tab di B evidenziato. Lo stesso succede aggiungendo dalla chat. Con una sessione senza documenti precedenti il segnaposto funziona (per questo una prova su una sessione vuota non lo mostra). In più, quando B termina l'auto-selezione passa a C e il fallback può mostrare B mentre il tab attivo è C. I test attuali verificano banner, tab e chat disabilitata, non il contenuto mostrato.

## Disegno concordato (minimo e robusto)
1. **Selezione univoca**: `activeFileId` è l'unica fonte; risultato, pending e file se ne derivano. Se l'ID attivo è un pending → si mostra il segnaposto di quel documento; il fallback su un altro documento vale SOLO se l'ID non esiste più (eliminato, sostituito, duplicato annullato), e in quel caso si aggiorna anche il tab attivo.
2. **Stabilità**: all'ingresso si seleziona il primo nuovo pending e, quando arriva il suo risultato, resta lo stesso tab (ora con i dati). Nessun salto automatico all'arrivo di altri risultati; la scelta manuale dell'utente e le sue modifiche non si perdono. «Conferma e valida» e «Prossimo documento» invariati (non esiste auto-avanzamento in `ParametersPane`: commenti da aggiornare).
3. **Identità sempre visibile**: nome del documento e stato (in elaborazione · da validare · validato · escluso · analisi non riuscita/parziale) nell'intestazione del pannello di destra, coerente con tab e anteprima. Segnaposto: «Elaborazione di “B” in corso. I dati saranno disponibili al termine.»
4. **Riga di contesto** quando si guarda un documento diverso da quelli in elaborazione: «Stai rivedendo “Y”. Altri N documenti sono in elaborazione.» (non «già presente»).
5. **Avanzamento con i dati che ci sono**: «N documenti in attesa di risultato» (derivato); il passo corrente («Lettura pagina 3/12») solo se la callback lo dà davvero; nessuna percentuale né ETA inventate. Regione `role="status"` con annunci moderati (avvio, risultato, errore; non per pagina). Stato a parole oltre che con icone.
6. **Se restano solo pending** dopo «Conferma e valida»: «Gli altri documenti sono ancora in elaborazione», senza abilitare la chat. Un file senza risultato a fine attività → «Analisi non completata», non sparisce. Al ripristino non si deduce «in analisi» da `status` salvato.
7. Nessun cambio a cosa entra nel contesto della chat, nessuna chiamata AI in più; il fallback errato oggi monta l'anteprima di A e può idratarla da Drive: correggerlo evita quel download.

**Rinviati** (non servono a giovedì): badge «Nuovo» (richiede memoria degli ID del giro e dei visti), notifiche «X è pronto» multiple, progresso strutturato per giri concorrenti.

## Test (mirati al contenuto mostrato, non solo ai banner)
A con valore riconoscibile + B/C pending: tab B attivo, segnaposto B, valore di A assente · B termina: stesso tab, ora dati di B · C termina: nessun cambio · scelta manuale di A e modifica mentre arrivano B/C: conservate · conferma e permanenza, poi «Prossimo» · errore, esclusione, duplicato annullato, scomparsa del file attivo · due analisi concorrenti · ripristino senza attività · nessuna nuova chiamata AI/indicizzazione.

## Decisione della responsabile (18/10/2026) sull'avviso di completezza (#47)
Tolto: con il prompt a valori completi (8 estrazioni su 8 senza perdite) non serve; il controllo dei numeri mancanti resta in `REFACTORING_PLAN.md` (T5.15) per dopo.
