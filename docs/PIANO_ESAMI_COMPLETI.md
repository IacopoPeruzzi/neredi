# Piano — valori dei pannelli di laboratorio completi e rete di sicurezza sui valori mancanti (T5.15/T5.16, bozza 18/10/2026)

**Stato**: decisione della responsabile (18/10/2026): **tutti i valori devono essere presenti** (normali compresi). Passo 1 (prompt) implementato in `fix/esami-valori-completi`; passo 2 (rete di sicurezza, **non bloccante**) dopo la prova del passo 1.

## Osservazione (prove del 18/10/2026 su referti di emocromo scansionati)
- Valori esatti e nessun numero inventato, ma in alcune estrazioni mancavano valori **normali** del pannello (indici eritrocitari, conte assolute e percentuali dei leucociti), che il referto riportava.
- Causa principale: il prompt di estrazione (`buildExtractionPrompt`, `src/lib/pdf/index.ts`) chiedeva «parametri SIGNIFICATIVI, non ogni singolo numero», «Ometti … valori normali ridondanti», «una voce per pannello, evidenziando solo i valori alterati o clinicamente rilevanti». L'eccezione per ESAMI/TERAPIE/PARAMETRI VITALI riguardava il numero di voci, non la completezza dei valori. Il modello a volte li includeva e a volte no (temperatura 0.1, gemini-2.5-flash-lite).
- Clinicamente un valore normale conta (es. un volume corpuscolare medio normale in un quadro di anemia). Con il prompt corretto, 8 estrazioni su 8 (2 referti × 4 prove) riportavano tutti i valori.
- Resta, da OCR di font a punti, qualche sigla letta male (V↔U, %↔X): problema a parte, solo scansioni (T5.16).
- Impaginazione: ogni esame è un paragrafo di valori separati da virgole e il formato varia da una prova all'altra (T5.16, scelta di prodotto).

## Proposta in due passi
1. **Prompt** (causa): per ESAMI e PARAMETRI VITALI, riportare TUTTI i valori del pannello/rilevazione, normali compresi, con unità e segnalazione H/L; le regole di sintesi per le altre categorie restano. Nessuna chiamata in più; l'output è un po' più lungo sui pannelli (costo da misurare, non stimato). Prova con la chiave Gemini della responsabile (`scripts/local-gemini-test`) sui due emocromi e su un referto lungo, più fixture sintetiche.
2. **Rete di sicurezza** (solo se dopo il passo 1 restano omissioni): dopo l'estrazione, confronto senza AI fra i numeri del testo letto e quelli estratti (esclusi date/orari/identificativi/numeri di pagina/range «v.n.»); se mancano pochi valori (1–12) si fa UNA sola seconda chiamata AI con le sole righe interessate («ricontrolla e aggiungi se li avevi mancati»); si accettano SOLO aggiunte i cui numeri compaiono nel testo; mai modifica o cancellazione di voci esistenti; un errore della seconda passata non fa fallire il documento. In interfaccia, messaggio di avanzamento non tecnico («Rifinendo la lettura…»); al medico il risultato arriva come sempre.

## Vincoli del progetto
Nessun nuovo layer di retry sul client; non alterare prompt clinici/euristiche senza fixture; una modifica estrattiva per PR; egress/crediti: la seconda passata è una chiamata in più solo quando serve (da misurare); rollback = ripristino del frontend precedente (nessun dato/funzione coinvolti).
