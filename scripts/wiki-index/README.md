# RAG sulla wiki di NeReDi — come si prepara l'indice

Tutto parte dal tuo terminale, sul PC con il modello locale; **nessuno di questi passi lo lancia un agente**. Nessuna chiave in nessun file.

## Come funziona (come in DiDi)
La stessa wiki finisce nel database due volte, con due script che leggono i file con **le stesse regole** (`source.ts` + `src/lib/wiki/kb.ts`):
- `scripts/seed-wiki.ts` → `wiki_articles`: articoli interi per la libreria, il grafo e l'apertura degli articoli citati in chat;
- `build.ts` + `publish.ts` → `wiki_chunks`: chunk con embedding, a versioni, per il RAG. In chat `rag-search` incorpora la domanda una volta,
  prende i chunk della wiki sopra soglia (al massimo 3) e la chat li passa al modello come «[RIFERIMENTI DALLA WIKI DI LIBRERIA]»; il modello
  cita `[Titolo]`, che le citazioni rendono cliccabile perché coincide con il titolo dell'articolo in libreria.

**Sorgenti** (`paths.ts`): la cartella `wiki/` del repository, copia del vault `wiki_neredi/wiki` (`NEREDI_WIKI_DIR` per leggerne un altro; sottocartelle comprese, solo le
pagine con il tag `fisioterapia`) e la cartella `wiki-metodologia/` del repository (4 articoli su bias cognitivi e ragionamento diagnostico ereditati da DiDi, fuori da `wiki/` perché il sync la sovrascrive). Id = `wiki-` + nome del file
normalizzato; titolo = nome della pagina (regola di DiDi per i nomi `in-minuscolo-con-trattini`); categoria = cartella del vault. Due pagine con
lo stesso id fermano tutto. Frontmatter tolto; nel testo per il RAG i `[[link]]` diventano testo e i callout etichette.

**Embedding** (`embed.ts`, stesso client dell'Edge Function `embed`): modello locale con API compatibile OpenAI (`/v1/embeddings`).
Predefiniti: `NEREDI_EMBED_URL=http://localhost:11434/v1` (Ollama), `NEREDI_EMBED_MODEL=bge-m3` (1024 valori, come le colonne pgvector).
Domande della chat, documenti del paziente e wiki devono usare **lo stesso modello**: sull'Edge Function sono i secret `LOCAL_EMBED_URL`,
`LOCAL_EMBED_MODEL`. Un modello con un'altra dimensione viene rifiutato.

## Passi
0. Modello acceso sul PC, es. `ollama pull bge-m3` (Ollama espone l'API compatibile OpenAI su `http://localhost:11434/v1`).
1. `npx tsx scripts/wiki-index/build.ts --dry` — solo conteggi per categoria (nessuna rete).
2. `npx tsx scripts/wiki-index/build.ts` — calcola gli embedding e salva `neredi-msk-external-material/wiki-index/index.json` (cartella accanto al
   repository, fuori da Git; spostabile con `NEREDI_MATERIAL_DIR`). Checkpoint ogni 50 chunk: se si interrompe, rilanciarlo riprende da lì.
   Gli embedding si riusano solo se testo **e modello** sono gli stessi.
3. `npx tsx scripts/wiki-index/calibra.ts "domanda generica 1" "domanda 2" …` — mostra i chunk più vicini con la somiglianza coseno, per
   scegliere la soglia (secret `RAG_WIKI_MIN_SIMILARITY`). **Da rifare**: il valore predefinito 0,70 era tarato su Gemini e sulla wiki
   medica in inglese di DiDi; con bge-m3 e testi italiani la scala cambia. Solo domande generiche, mai dati di pazienti.
4. Dopo aver applicato la migrazione `20261016000050_wiki_chunks.sql`: `export SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=...` poi
   `npx tsx scripts/wiki-index/publish.ts` (prova a secco) e `... --apply`. I chunk nuovi restano invisibili finché il puntatore
   non si sposta; se qualcosa fallisce prima, la ricerca continua a usare l'indice precedente.
5. Libreria: `npx tsx scripts/seed-wiki.ts` (prova a secco) e `... --apply`.
6. Deploy di `embed` e `rag-search` (secret sopra) e publish del frontend.

Per cambiare la wiki: modificare i file, rifare i passi 2, 4 e 5 (cambia la versione). Le versioni vecchie si ripuliscono con
`npx tsx scripts/wiki-index/publish.ts --prune`, da sola, senza altre pubblicazioni in corso. `seed-wiki.ts` aggiorna e aggiunge ma non
cancella: un articolo rinominato o tolto resta in `wiki_articles` finché non lo si elimina a mano.

> Le prove sotto (`prova-chat.ts`, `valuta-chat.ts`) usano il modello locale per gli embedding ma **ancora Gemini per generare le risposte**
> e casi clinici di medicina generale: vanno riviste quando sarà collegato il modello locale della chat.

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
