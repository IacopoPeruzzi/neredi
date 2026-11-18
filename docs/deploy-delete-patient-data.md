# Attivare la funzione `delete-patient-data` su Supabase (guida passo passo)

> **Documento ereditato da DiDi** (copiato il 18/11/2026) e adattato nel nome. ID di progetto, date, misure e stato dei task si riferiscono a DiDi e vanno riverificati per NeReDi. I documenti che cita e che non esistono più in questo repository (ad es. `DIDI2_IMPACT.md`, `REGRESSIONE_T9_5.md`, `PONYTAIL_*`) si trovano nella storia Git, nel commit `857af35`.

**Chi lo fa**: la responsabile, a mano. Gli agenti non toccano Supabase.
**Cosa fa la funzione**: quando elimini un paziente dall'app, cancella davvero anche i suoi file su Google Drive, l'indice di ricerca (RAG) e i testi estratti; poi l'app elimina il paziente. Se qualcosa non riesce, il paziente resta e si può riprovare.
**Impatto su altri servizi**: aggiunge **un solo endpoint nuovo** al Supabase esterno (`iydnkedpgsmsjlylvgjv`). Non modifica nessuna funzione esistente, non tocca Lovable, il bridge `llm-gateway` né DiDi 2 (che non la usa). Non consuma crediti Lovable (non chiama l'AI). Usa gli stessi segreti Drive già presenti (`GOOGLE_DRIVE_CLIENT_ID`, `GOOGLE_DRIVE_CLIENT_SECRET`, `GOOGLE_DRIVE_REFRESH_TOKEN`): non devi aggiungerne.

## Ordine obbligatorio

1. **Prima** attiva la funzione (questa guida).
2. **Poi** pubblica il nuovo frontend (publish da Lovable). Il nuovo frontend, per eliminare un paziente, chiama la funzione: se non c'è, l'eliminazione **si blocca** (non cancella nulla e mostra «Eliminazione non riuscita»). Il frontend vecchio in produzione non la chiama e continua a funzionare come oggi (cancella solo dal database, i file su Drive restano).

## Prima di cominciare (controlli)

- Hai il codice aggiornato: la funzione deve essere nel ramo `dev` (o `main`) in `supabase/functions/delete-patient-data/`.
- Hai la Supabase CLI e sei autenticata: nel terminale `supabase --version` e `supabase projects list` (deve comparire `iydnkedpgsmsjlylvgjv`). Se chiede il login: `supabase login`.
- **Controlla il progetto**: stai attivando la funzione sul Supabase *esterno* `iydnkedpgsmsjlylvgjv`, non su Lovable Cloud (`xmouzkcekfehvhwgiotz`).

## Attivazione

Nel terminale, dalla cartella del progetto:

```bash
cd ~/Desktop/Projects/Progetti/Nexus/didi-lovable/didi-lovable-1
git checkout dev            # oppure il ramo che contiene la funzione
supabase functions deploy delete-patient-data --project-ref iydnkedpgsmsjlylvgjv
```

Se il comando si lamenta di Docker, riprova con `--use-api`:

```bash
supabase functions deploy delete-patient-data --project-ref iydnkedpgsmsjlylvgjv --use-api
```

**Importante**: nomina **solo** `delete-patient-data`. Non lanciare mai `supabase functions deploy` senza nome (ridistribuirebbe tutte le funzioni, anche quelle usate da DiDi 2).

## Verifiche dopo l'attivazione

1. **È comparsa?** Dashboard Supabase › progetto `iydnkedpgsmsjlylvgjv` › *Edge Functions*: deve esserci `delete-patient-data` (stato attivo).
2. **Rifiuta chi non è autenticato** (nessun dato in gioco): nel terminale
   ```bash
   curl -i -X POST https://iydnkedpgsmsjlylvgjv.supabase.co/functions/v1/delete-patient-data -H "Content-Type: application/json" -d '{}'
   ```
   Deve rispondere `401` («Autenticazione richiesta»). Se risponde `404` la funzione non è stata attivata.
3. **Prova vera con dati finti** (consigliata prima di usarla su pazienti veri):
   1. Nell'app crea un paziente **«PROVA ELIMINAZIONE»** e carica un file **non clinico** (un PDF qualunque, senza dati personali).
   2. Controlla su Google Drive (account amministratore) che in `DiDi_Next/<id utente>/<id paziente>/` ci sia il file.
   3. Dall'elenco pazienti elimina «PROVA ELIMINAZIONE». Deve comparire «Eliminato definitivamente.».
   4. Ricontrolla Drive: il file e la cartella del paziente non devono più avere il file (la cartella vuota può restare).
   Se compare «Eliminazione non completata…», il paziente è ancora lì: scrivimi il messaggio; la funzione riporta quali file non ha cancellato e perché.

## Cosa può andare storto (e cosa succede)

| Situazione | Effetto |
|---|---|
| Funzione non attiva o non raggiungibile | Il nuovo frontend non elimina nulla e lo dice. Nessun dato perso. |
| Drive non risponde per un file | Quel documento resta, il paziente resta, avviso «Eliminazione non completata»; si riprova più tardi (la funzione è ripetibile senza danni). |
| File su Drive fuori dalla cartella prevista del paziente (storico) | **Non viene cancellato** per sicurezza e il paziente non si può eliminare finché non lo sistemi a mano su Drive. È il comportamento voluto (fail-closed). |
| Un secondo tab carica un documento proprio mentre elimini quel paziente | Finestra molto stretta: il file potrebbe restare su Drive come orfano. Limite noto (serve uno stato «in cancellazione» nel database). |
| Tempo massimo | Oltre ~100 secondi la funzione si ferma e risponde «Tempo esaurito: riprova»; riprovando continua da dove era. |

## Rollback

La **cancellazione dei dati è irreversibile per natura**: nessun rollback recupera file già cancellati. Per disattivare la funzione:

```bash
supabase functions delete delete-patient-data --project-ref iydnkedpgsmsjlylvgjv
```

Dopo averla disattivata, il nuovo frontend non potrebbe più eliminare pazienti (si bloccherebbe, senza cancellare nulla) finché non la riattivi o non torni al frontend precedente.

## Cartella del paziente su Drive (T4.9b)

A cancellazione riuscita la funzione mette **nel cestino** la cartella del paziente, solo se è vuota e risale a `DiDi_Next/{utente}/{paziente}`. Cestino e non cancellazione permanente: se un upload arriva proprio in quell'istante resta recuperabile per 30 giorni. Se la cartella non si può togliere, l'eliminazione del paziente riesce lo stesso (nel resoconto: `folderDeleted: false`).

Limiti noti (da conoscere, non bloccanti):
- Un upload concorrente nello stesso istante può finire nel cestino con la cartella (recuperabile dal Cestino di Drive).
- Il controllo di appartenenza usa i **nomi** delle cartelle antenate (come per i file): una gerarchia omonima `.../DiDi_Next/{utente}/{paziente}` altrove su Drive verrebbe riconosciuta.
- `drive-upload` conserva in memoria l'id della cartella: se il paziente sopravvive a un'eliminazione fallita dopo che la cartella è stata tolta, il primo upload successivo può fallire finché quell'istanza non si ricicla. Succede solo se la cancellazione del paziente fallisce proprio dopo la funzione. `drive-upload` non viene toccata (backend condiviso con DiDi 2).
