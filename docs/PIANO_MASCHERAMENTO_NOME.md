# Mascheramento del nome del paziente nel testo inviato all'AI

**Stato**: scritto in locale il 26/10/2026, non pubblicato. **È una riduzione del rischio, non un'anonimizzazione.** Decisione della responsabile: farlo solo se non rovina le risposte («globuli rossi» non deve sparire).

## Cosa fa
Il nome scritto dal medico alla creazione del paziente (`patient_name`; `first_name`/`last_name` non si usano: sono derivati o segnaposto) viene sostituito con `[PAZIENTE_<ID paziente>]` (es. `[PAZIENTE_PZ-001]`, l'ID che il medico vede nella scheda) in **tutto il testo** che parte verso Gemini. Nella risposta del modello il segnaposto torna il nome vero: il medico non lo vede mai. Quello che si salva in locale (dati estratti, chat) resta com'era.

| Punto di uscita | Come |
|---|---|
| Classificazione, estrazione, sintesi finale dei documenti (`callGeminiOnce`, opzione `nameMask`) | testo e istruzioni mascherati; risposta (anche JSON) ripristinata |
| Chat (`useChat`): domanda, cronologia, documenti, passaggi RAG, wiki, prompt di sistema | mascherati; la risposta si ripristina **prima** delle citazioni |
| Ricerca web | stesso invio della chat, quindi mascherata |
| Query di `rag-search` (embedding) | maschera come sopra |
| Indicizzazione alla validazione (`index-document`: embedding e contestualizzazione) | testo **e nome del file** mascherati; il confronto di copertura usa lo stesso testo mascherato. In chat il nome del file dei passaggi RAG torna quello vero |

## Regole di corrispondenza (`src/lib/privacy/patientName.ts`)
- Parola intera, senza maiuscole/accenti/apostrofi tipografici.
- Due o più parti del nome di seguito, in qualunque ordine («Mario Rossi», «ROSSI, Mario», «Rossi_Mario») → un solo segnaposto.
- Una parte da sola si maschera **solo se non è una parola comune** (elenco fisso: rossi, bianchi, grassi, costa, moro, rosa, …). Quelle comuni si mascherano solo dopo un titolo o un'etichetta anagrafica (sig., paziente, dott., nome, cognome…) o dentro il nome completo. Tra etichetta e valore si accettano fino a 24 caratteri che NON siano lettere o cifre (punteggiatura, parentesi, enfasi Markdown, `;` `"` di CSV/JSON, a capo, escape JSON come `\n`) e le chiavi `value`/`valore`: «Cognome;Rossi», `{"category":"Cognome","value":"Rossi"}`, «Cognome: **Rossi**», «Cognome (paziente): Rossi». Una parola vera in mezzo interrompe il legame. Così «globuli rossi», «acidi grassi», «riflesso di Moro» restano intatti.
- Nome di comodo («Paziente 1», «Nuova Sessione») → nessun filtro; parole generiche e particelle non si mascherano mai.
- Le particelle scritte nel nome («De Rossi», «Di Lorenzo») fanno parte del nome completo, anche quando compare solo «De Rossi»; quelle non scritte nel nome («di», «la») non si toccano. Al massimo due particelle di seguito (tempo di calcolo lineare, provato su centinaia di migliaia di caratteri).
- Il nome scritto dal medico si normalizza (accenti composti/decomposti) prima di cercarlo.
- **Nomi di file** («Rossi_Mario_emocromo.pdf», «Rossi Mario referto.pdf»): il modello vede `[PAZIENTE_PZ-001]_emocromo.pdf` e, dopo la risposta, ogni nome di file noto del paziente (documenti e file della sessione) torna **identico** al nome vero, PRIMA di sostituire il segnaposto con il nome del paziente e prima delle citazioni. Due file che dopo la maschera diventerebbero uguali (es. «Rossi_Mario_a.pdf» e «Mario Rossi_a.pdf») restano distinguibili: dal secondo in poi l'alias porta «-2», «-3»… prima dell'estensione. Nelle risposte JSON il nome del file si ritrova anche con le virgolette protette; il nome torna **identico all'originale** (anche con accenti decomposti). Anche i **link delle citazioni** nella cronologia (`citation:Rossi%20Mario…`) si mascherano nel target codificato. I nomi in archivio (indice RAG) non portano alias, e in chat si ripristinano per **id del documento** (non per nome): se il documento è di un'altra sessione si legge UNA volta il nome vero dall'archivio (`patient_documents`: id e nome, solo per i documenti nuovi di quel paziente; +1 piccola lettura al primo uso, poi in memoria).

## Limiti da dichiarare
- **Le immagini non si possono filtrare**: scansioni, foto e pagine inviate come immagine (OCR, «guardando le pagine») portano il nome come pixel.
- Non copre codice fiscale, data di nascita, indirizzo, numeri di cartella, nomi di parenti o di altri medici, né il nome scritto in modo molto diverso o storpiato dall'OCR.
- Documenti indicizzati **prima** di questa modifica hanno il nome del file vero nell'indice (e i chunk il nome nel testo): si ripuliscono solo rivalidando il documento.
- Due file i cui nomi differiscono **solo** per la forma Unicode degli accenti (composta/decomposta) non si distinguono: il testo inviato viene normalizzato. Non risolvibile senza rinunciare alla normalizzazione; caso patologico.
- Il modello può scrivere l'ID («PZ-001») fuori dal segnaposto: in quel caso nella risposta resta l'ID, non il nome.
- Funziona solo se il medico scrive il nome del paziente. Un documento analizzato prima di aver salvato il nome non è coperto fino a una nuova analisi.
- L'elenco delle parole comuni è **finito** (cognomi che sono anche parole italiane o aggettivi clinici: rossi, bianchi, grassi, vitali, sottili, chiari…). Un cognome-parola non in elenco, da solo e senza etichetta, viene mascherato anche quando compare come parola clinica («parametri vitali» per un paziente Vitali): il referto inviato all'AI ne risulta alterato in quel punto, non quello che vede il medico. Se capita, si aggiunge la parola all'elenco.
- Una riga che finisce con una parola comune uguale al cognome («globuli rossi») seguita, a capo, dal nome («DE ROSSI, Anna») viene letta come un nome su due righe: nel testo inviato all'AI sparisce anche «rossi». Solo estetico (la privacy non ne risente); è il prezzo di riconoscere i nomi spezzati su più righe. Trovato dalla prova di fuga (`provaFuga.test.ts`).
- Una parola comune usata da sola come cognome (es. «Rossi») e scritta senza titolo, fuori dal nome completo, **non** viene mascherata: è il prezzo per non rovinare il testo clinico.

## Egress, rollback
**Impatto egress**: nessuna richiesta in più per messaggio; UNA piccola lettura `patient_documents` (colonne `id, file_name`, filtri `patient_id` e `in(id)`, poche righe) solo quando un passaggio RAG viene da un documento non presente nei file della sessione, una volta per documento (poi in memoria) e solo con la maschera attiva; non misurata, di ordine di poche centinaia di byte. Nessun backend o funzione toccati (solo frontend): rollback = `git revert` del merge e Publish. Nessuna nota in `DIDI2_IMPACT.md` (nulla di condiviso cambia).
