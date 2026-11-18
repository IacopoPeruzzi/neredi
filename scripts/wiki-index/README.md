# RAG sulla wiki (Fase 6b) — come si prepara l'indice

Tutto parte dal tuo terminale; **nessuno di questi passi lo lancia un agente**. La chiave non va in nessun file.

0. **Prova di compatibilità (PRIMA di indicizzare tutto)**: `npx tsx scripts/wiki-index/compat.ts --dry` poi, con `export GEMINI_API_KEY=…` e `export DIDI_ACCESS_TOKEN=…` (istruzioni in testa al file), `npx tsx scripts/wiki-index/compat.ts`. Fa UNA sola richiesta a Lovable (3 testi, ~330 token) e una a Gemini; se i vettori non risultano compatibili (✘) NON si indicizza la wiki. Una seconda chiamata a Lovable è bloccata salvo `--again`.
1. `npx tsx scripts/wiki-index/build.ts --dry` — solo conteggi (nessuna rete).
2. `export GEMINI_API_KEY="..."` poi `npx tsx scripts/wiki-index/build.ts` — calcola gli embedding con la tua chiave
   (gemini-embedding-001, nessun task_type, 3072 valori tagliati ai primi 1024: stessa ricetta del gateway Lovable).
   Salva `didi-lovable-1-external-material/didi-wiki-index/index.json` (cartella accanto al repository, fuori da Git; spostabile con `DIDI_MATERIAL_DIR`). Salva un checkpoint dopo ogni gruppo da 50 chunk: se si interrompe, rilanciarlo riprende da lì.
3. `npx tsx scripts/wiki-index/calibra.ts "domanda generica 1" "domanda 2" …` — mostra i chunk più vicini con la somiglianza coseno,
   per scegliere la soglia (secret `RAG_WIKI_MIN_SIMILARITY`; default 0,70, calibrato il 15/10/2026). **Solo domande generiche, mai dati di pazienti.**
4. Dopo aver applicato la migrazione `20261016000050_wiki_chunks.sql`: `export SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=...` poi
   `npx tsx scripts/wiki-index/publish.ts` (prova a secco) e `... --apply`. I chunk nuovi restano invisibili finché il puntatore
   non si sposta; se qualcosa fallisce prima, la ricerca continua a usare l'indice precedente.
5. Rideploy di `rag-search` e publish del frontend.

Per cambiare la wiki: modificare i file in `wiki/`, rifare i passi 2 e 4 (cambia la versione, la vecchia viene ripulita).

Le versioni vecchie non si cancellano da sole (due pubblicazioni insieme potrebbero togliersi l'indice a vicenda). Per ripulirle: `npx tsx scripts/wiki-index/publish.ts --prune`, da sola, senza altre pubblicazioni in corso (se non c'è una versione attiva non cancella nulla).

## Prova della chat con la wiki (locale, chiave Gemini, casi sintetici)
`npx tsx scripts/wiki-index/prova-chat.ts` — solo ricerca (4 casi inventati, quali chunk entrerebbero con la soglia di produzione).
`npx tsx scripts/wiki-index/prova-chat.ts --genera` — in più le risposte della chat senza e con la wiki (8 generazioni), salvate in `didi-lovable-1-external-material/didi-wiki-index/prova-chat/`.

## Prova approfondita della chat con e senza wiki (`valuta-chat.ts`)
Per decidere se attivare il RAG sulla wiki: più pazienti, conversazioni di 3 messaggi, risposte con e senza wiki, valutazione **cieca**. Costruisce il contesto come `useChat` (`valuta-lib.ts`, provato in `valuta-lib.test.ts`) e usa la **query reale** dell'app (solo il messaggio dell'utente). Tutto locale, con la tua chiave; **dati clinici reali di test solo su questo computer, mai nel repository**.
1. Prepara i pazienti (analisi dei documenti con la pipeline vera): `export GEMINI_API_KEY=…` poi per ciascuno
   `DIDI_SAVE=<etichetta> DIDI_ONLY_NEW=1 DIDI_MAX_PER_TYPE=2 DIDI_BUDGET_USD=0.3 DIDI_PACE_MS=300 scripts/local-gemini-test/run.sh "<cartella paziente>"`
   (salva in `<materiali>/didi-test-output/pazienti/<etichetta>.json`; `DIDI_MAX_PER_TYPE` limita i file per tipo, `DIDI_BUDGET_USD` è il tetto di spesa).
2. Piano e stima, **senza spendere**: `npx tsx scripts/wiki-index/valuta-chat.ts --pazienti a,b,c`
   (opzioni: `--script quadro-anemia,infezione,…`, `--ripetizioni 2`, `--budget-usd 1.2`, `--con-query-arricchita`; prezzi di riferimento prudenti, correggili con `DIDI_PRICE_IN`/`DIDI_PRICE_OUT` in USD per milione di token).
3. Esecuzione: stesso comando con `--vai`. Tetto di spesa: l'input di ogni risposta è contato ESATTAMENTE (endpoint `countTokens`, gratuito), l'output è prenotato al massimo consentito (8192 token + margine per il thinking) e gli embedding al limite superiore garantito (byte UTF-8, tetto 2048 token): si ferma PRIMA di una chiamata il cui caso peggiore supererebbe il tetto. Unica eccezione teorica: un thinking oltre il margine può sforare con UNA chiamata, e subito dopo l'esecuzione si ferma. La cartella dei materiali deve stare fuori dal repository (altrimenti rifiuta di partire).
4. Leggi le schede in `valutazione-<data>/schede/` (ordine casuale: non sai quale risposta è con la wiki), segna preferenza ed errori; **solo dopo** apri `chiave.json`. `metriche.json` ha i numeri (token, chunk della wiki entrati, numeri non presenti nel contesto, attribuzioni alla wiki).
