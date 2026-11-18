# Regressione finale T9.5 — scaletta di prova a mano (~30 minuti)

**Chi**: la responsabile. **Dove**: l'app in locale o dopo il publish, **solo con dati sintetici** (mai pazienti reali). **Attenzione**: ogni analisi/chat/OCR/indicizzazione consuma crediti Lovable AI (l'app parla col backend di produzione). Per questo la scaletta usa **un solo PDF breve e 2–3 domande**.
Prima della scaletta: `scripts/verify.sh` verde e `scripts/test-local-stack.sh` verde (nessun costo).

Segna ✅/❌ e, se ❌, copia il messaggio d'errore.

## A. Accesso
1. Account NON approvato → «accesso in attesa»; dall'altro account (admin) scheda **Accessi** → **Approva** → «Ricontrolla» entra.
2. Login: c'è **solo** «Continua con Google» (nessuna password, nessuna registrazione, nessun codice invito).
3. Revoca dall'admin → l'utente torna «in attesa» al ricontrollo; dati intatti; riapprovato rivede tutto.
4. Logout e nuovo login con l'altro account: nessun dato dell'uno compare nell'altro.
4b. **Accesso aperto (T7.12)**: dalla scheda Accessi, «Apri per 24 ore» (conferma) → banner rosso e **· APERTO** sulla linguetta; l'account NON approvato clicca «Ricontrolla» ed entra; poi **«Chiudi ora»** → lo stesso account, ricontrollando, torna in attesa; un utente **rifiutato** resta fuori anche con l'accesso aperto. Riprova con «a tempo indeterminato» e chiudi.

## B. Pazienti e sessioni
5. Nuovo paziente «PROVA» (dati inventati) → upload.
6. Esci alla home e riapri «PROVA»: la sessione si ripristina (messaggi e documenti).
7. Due pazienti, due sessioni: cambia paziente durante un'analisi → l'analisi finisce nella sessione giusta.
8. Banner di conflitto (due schede aperte sulla stessa sessione): modifica in una, poi nell'altra → compare il banner con le tre scelte. «Salva come copia» → la sessione si chiama «Copia del GG/MM HH:MM»; dalla home apri la scheda del paziente (clic sul nome): c'è l'**Elenco sessioni** con «aperta ora» e «Apri» sull'altra versione.

## C. Documenti
9. Carica un **PDF sintetico breve** (testo inventato) → analisi → validazione dei dati → «Sigilla» (indicizza).
10. Documento > 20 pagine: chiede **una conferma** (D4); rifiuta → legge solo le prime 20.
10b. **Ri-analizza (T5.14)**: su un PDF già letto, «Ri-analizza» apre una finestra con tre scelte e l'avvertenza sulle modifiche a mano (nessuna stima di crediti). «Dal testo» = come sempre; «guardando alcune pagine» (es. 2, 5) rilegge l'intero documento allegando quelle pagine; per un CSV/TXT/immagine c'è la sola scelta dal testo. (Consuma crediti AI: da provare con la chiave propria o con documento breve.)
11. Documento non leggibile → «Prosegui senza questo documento» con nota.
12. Elimina un documento e poi il paziente: «Eliminato definitivamente.» (e il file non è più su Drive).

## D. Chat
13. Domanda sul documento validato: risposta con **citazione cliccabile** → apre l'anteprima alla pagina giusta.
14. La digitazione nel campo è fluida; dopo l'invio il campo si svuota; «Rigenera» mantiene la bozza che stai scrivendo.
15. Esporta la sessione (ZIP) e reimportala come nuova sessione.

## E. Area admin
16. Pannello Amministrazione: Panoramica, Utenti, **Accessi**, Conversazioni, Modelli si aprono senza errori.

## F. Accessibilità rapida
17. Apri Impostazioni e premi **Esc** (chiude); **Tab** resta nella finestra; il divisore del pannello documento si muove con ← → (Shift = passo grande).

## G. Dopo il passaggio
18. Provider Email disattivato; `c.saulle@student.unisi.it` ancora accessibile con Google (se ha l'identità).
19. Ricorda: cancellare `process-pdf-chunk`; D9; revisione clinica del prompt di consolidamento.
