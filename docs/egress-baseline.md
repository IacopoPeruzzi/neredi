# Misurare l'egress — guida passo passo (T3.2 e T3.7)

**Chi la fa**: la responsabile, a mano. Usa i dati e il backend di produzione, quindi non la eseguono gli agenti.
**Cosa serve**: il computer con il progetto, Google Chrome (o Edge), l'accesso al pannello di Supabase. **Non servono crediti Lovable** se non fai turni di chat, OCR o analisi di documenti nuovi: in questa guida non si fanno.
**Quanto tempo**: circa 45 minuti la prima volta (30 di percorso + preparazione). Si fa **due volte**: ora (`dev` com'è) e, per il confronto, su `main`/baseline (vedi in fondo, «Confronto prima/dopo»).

> Cos'è l'egress: i byte che escono da Supabase verso il browser. Sul piano gratuito c'è un tetto mensile, ed è per questo che lo misuriamo.

---

## A. Preparazione (una volta sola)

> ⚠️ **Misura SEMPRE dalla copia separata `didi-lovable-1-misura`, mai dalla cartella di lavoro `didi-lovable-1`.** Quando l'agente (o tu) modifica i file della cartella di lavoro, il server di sviluppo ricarica l'app a caldo: la pagina si ricarica da sola, ti riporta alla home e azzera il contatore (è successo nella prima misura, con l'errore «order of Hooks» in Console: è solo un effetto delle modifiche a caldo, non un difetto dell'app). La copia separata non viene toccata da nessuno.

1. Apri il **Terminale** (VS Code: menu *Terminale › Nuovo terminale*).
2. Vai nella copia da misurare (contiene il codice di `dev` al momento della copia):
   ```bash
   cd ~/Desktop/Projects/Progetti/Nexus/didi-lovable/didi-lovable-1-misura
   git log --oneline -1
   ```
   Annota il codice del commit che compare: ti serve per sapere *quale* versione hai misurato.
3. Avvia l'app in locale (porta 3001, così non si scontra con eventuali altri server):
   ```bash
   npm run dev -- --port 3001
   ```
   Lascia il terminale aperto. Vedrai una riga tipo `Local: http://localhost:3001/`.
   ⚠️ L'app in locale parla con i dati **veri** di produzione. Per la misura fai solo **aperture e letture**: non modificare, non caricare, non cancellare nulla, non scrivere in chat.
4. Apri Chrome e vai su `http://localhost:3001/`. Fai il **login** come fai di solito.
5. Apri gli **strumenti per sviluppatori**: tasto `F12` (oppure *Menu › Altri strumenti › Strumenti per sviluppatori*). Clicca la scheda **Console**.
6. Accendi il contatore: nella Console incolla questa riga e premi Invio:
   ```js
   localStorage.setItem("didi_egress_meter", "1")
   ```
7. **Ricarica la pagina** (tasto `F5`) e rifai il login se te lo chiede. Da ora il contatore conta.
8. Controlla che funzioni: nella Console incolla `window.__egress.print()` e premi Invio. Deve comparire una tabella con colonne *richiesta / chiamate / byte*. Se compare «undefined», il contatore non è acceso: ripeti dal punto 6 (funziona solo con `npm run dev`).

Due comandi che userai ogni volta:
- `window.__egress.reset()` → azzera il contatore;
- `window.__egress.print()` → mostra la tabella. **Fai uno screenshot o copia la tabella** (tasto destro sulla tabella › *Copia*), poi incollala nel file di appunti indicato sotto.

## B. Il percorso di 30 minuti

Prima di cominciare annota l'**ora di inizio** (serve per la pagina Usage di Supabase). Tieni la scheda dell'app **visibile** per tutto il percorso (se la nascondi il polling si ferma e la misura è falsata).

| Passo | Cosa fai | Poi |
|---|---|---|
| 1. Avvio | `window.__egress.reset()`, poi **ricarica** (`F5`) e rifai il login se serve. Aspetta che la home mostri l'elenco pazienti. | `print()` → salva come **«1 avvio»** |
| 2. Home inattiva | `window.__egress.reset()`. Poi **non toccare niente per 5 minuti** (guarda l'orologio), restando sull'elenco pazienti. | `print()` → salva come **«2 home inattiva 5 min»** |
| 3. Apri una sessione | `reset()`. Clicca su un paziente che ha già una conversazione e aspetta che la chat sia comparsa. | `print()` → **«3 apertura sessione»** |
| 4. PDF da Drive | `reset()`. Clicca su una citazione `[rif: ...]` di un PDF nella chat (o apri l'anteprima di un documento) e aspetta che si veda. | `print()` → **«4 PDF prima apertura»** |
| 5. Stesso PDF | `reset()`. Chiudi l'anteprima e **riaprila**. | `print()` → **«5 PDF seconda apertura»** (con l'ultima versione deve fare **0** richieste a `drive-download`) |
| 6. Libreria | `reset()`. Clicca l'icona **Libreria** (in alto), apri **un** articolo. | `print()` → **«6 libreria + articolo»** |
| 7. Mappa | `reset()`. Dalla Libreria clicca **Knowledge Map**, aspetta che si disegni. Chiudila e riaprila. | `print()` → **«7 mappa»** (la seconda apertura deve fare 0 richieste) |
| 8. Ritorno alla home | `reset()`. Clicca **Pazienti** per tornare all'elenco. | `print()` → **«8 ritorno home»** |

Finito, annota l'**ora di fine**.

**Da NON fare** durante la misura: scrivere in chat, caricare documenti, avviare analisi o OCR, modificare dati (consumano crediti Lovable o cambiano dati veri).

## C. Dove annotare i numeri

Copia questa tabella in un file (ad es. `docs/egress-misure.md`) e riempila con le righe delle tabelle `print()`. Per ogni passo basta sommare le colonne **chiamate** e **byte** di tutte le righe, e annotare le 2–3 righe più pesanti.

| Passo | Richieste (somma *chiamate*) | Byte (somma *byte*) | Righe più pesanti |
|---|---|---|---|
| 1 avvio | | | |
| 2 home inattiva 5 min | | | |
| 3 apertura sessione | | | |
| 4 PDF prima apertura | | | |
| 5 PDF seconda apertura | | | |
| 6 libreria + articolo | | | |
| 7 mappa | | | |
| 8 ritorno home | | | |
| **Totale** | | | |

I byte del contatore sono **decodificati** (non compressi): sono un limite superiore, ma il confronto fra prima e dopo vale comunque.

## D. Confronto con la pagina Usage di Supabase

1. Vai su <https://supabase.com/dashboard>, scegli il progetto `iydnkedpgsmsjlylvgjv`.
2. Menu *Settings › Usage* (o *Reports › API*): cerca il grafico **Egress** e scegli l'intervallo «ultima ora» o «ultimo giorno».
3. Annota l'egress nella finestra di tempo del percorso (ora di inizio–fine). Non sarà identico al contatore (il dashboard si aggiorna con ritardo e include anche altri utenti): serve a verificare l'ordine di grandezza.

## E. Spegnere il contatore e chiudere

1. Nella Console: `localStorage.removeItem("didi_egress_meter")`.
2. Nel terminale dove gira `npm run dev` premi `Ctrl + C`.

## F. Confronto prima/dopo (T3.7)

Per vedere **quanto** abbiamo risparmiato serve la stessa misura sul codice di prima:

1. Ferma l'app (`Ctrl + C`), poi nel terminale:
   ```bash
   git checkout didi-v1-pre-refactor-2026-10
   npm run dev
   ```
   (è la versione di produzione prima del refactoring; Git avviserà che sei in «detached HEAD»: è normale.)
2. Ripeti i punti A.4–A.8 e il percorso B. Nota: sulla versione vecchia **non esiste il contatore**. Per misurare lì usa invece la scheda **Rete (Network)** degli strumenti per sviluppatori: con il filtro «Fetch/XHR» somma la colonna *Dimensione* nei passi del percorso (meno preciso). In alternativa, chiedimi di aggiungere il contatore a una copia temporanea del vecchio codice.
3. Quando hai finito torna al lavoro normale:
   ```bash
   git checkout dev
   ```
4. Scrivimi i due set di numeri (anche solo incollandoli): io compilo il confronto in `docs/REFACTORING_PLAN.md` (T3.7) e verifico ogni riduzione.

## G. Stime dal codice (non misure), per sapere cosa aspettarsi

| Voce | Prima | Dopo | Come |
|---|---|---|---|
| Wiki a ogni caricamento del workspace | ~750 KB (`content` di tutti gli articoli) | metadati (decine di KB) | T3.3 |
| Home inattiva (polling) | 2 liste ogni 30 s | 2 liste ogni 5 min | T3.5 |
| Lista sessioni | 9 colonne × 50 righe ≈ 17 KB | 3 colonne × 100 righe ≈ 14 KB | T2.9 |
| Stesso PDF aperto più volte nella sessione di lavoro | 1 download per apertura | 1 | T3.6 |
| Riapertura di una sessione | 1 lista + 1 lettura piena | + 1 query da 1 riga (`id`) | T2.8 |
| Scritture di sessione | tre colonne ogni ~2 s a sessione inattiva (F09) | solo le colonne cambiate, solo se cambiate | T2.2–T2.5 |

## H. Una nota sul «doppio conteggio» in sviluppo

In `npm run dev` React monta ogni componente **due volte** di proposito (StrictMode), quindi molte richieste iniziali compaiono con *chiamate = 2*. In produzione sono la metà. Quando confronti, dividi per due le richieste «dell'avvio», oppure confronta sempre dev con dev.

## Se qualcosa non va

- *Il contatore dà «undefined»*: stai usando una build di produzione o non hai ricaricato dopo `setItem`. Serve `npm run dev` e un `F5`.
- *La tabella è vuota*: non hai ancora fatto richieste dopo il `reset()`; interagisci con l'app e rifai `print()`.
- *Errori in rosso nella Console*: normali se non bloccano l'app; se l'app non si apre, scrivimi cosa vedi.
- *Dubbi su un passo*: fermati e chiedimi; nessun passaggio di questa guida modifica dati.

---

## Prima misura (14/10/2026, dev, con modifiche a caldo in corso: da ripetere dalla copia separata)

Lettura delle tabelle incollate (byte decodificati; in dev ogni chiamata iniziale è doppia per StrictMode):

| Voce | Risultato | Commento |
|---|---|---|
| Lista wiki all'avvio | 2 chiamate × 21,8 KB (43,6 KB) | prima si scaricavano ~749 KB a chiamata: **−97%** (il valore «prima» è confermato dalla Knowledge Map, che scarica gli stessi testi: 2 chiamate = 1,50 MB, cioè ~749 KB ciascuna) |
| Un articolo della libreria | 1 chiamata, 5,5 KB | prima: 0 (già scaricato nei 749 KB iniziali) |
| Lista pazienti / sessioni all'avvio | 2 × 2,9 KB / 2 × 1,4 KB | |
| Apertura di una sessione | lettura piena 69,8 KB + query mirata `id` (36 B) + liste (4,3 KB) | la lettura piena è il costo dominante; l'unica query in più (T2.8) pesa 36 byte |
| PDF da Drive, prima apertura | 1 chiamata, 123 KB | |
| Knowledge Map | 2 chiamate × 749 KB in dev (1 in produzione) | il grafo resta il costo più alto: scarica tutti i testi. Corretto subito il caso di due costruzioni contemporanee |
| Home inattiva 5 min / PDF seconda apertura / seconda apertura mappa | **non valutabili** | la pagina si è ricaricata da sola durante le prove (modifiche a caldo): i conteggi ripartivano da zero |

Da rifare dalla copia `didi-lovable-1-misura` (punti 2, 5 e 7 del percorso).
