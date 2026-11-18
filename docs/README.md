# Indice della documentazione

| Documento | A cosa serve |
|---|---|
| [`ARCHITETTURA.md`](ARCHITETTURA.md) | Com'è fatto il sistema oggi (ereditato da DiDi) |
| [`KB_OBSIDIAN.md`](KB_OBSIDIAN.md) | Knowledge Base su Obsidian: regole del vault e modello di articolo |
| [`REFACTORING_PLAN.md`](REFACTORING_PLAN.md) | Piano a fasi e decisioni del refactoring di DiDi (ereditato) |
| [`CHECKLIST_PASSAGGIO_PROD.md`](CHECKLIST_PASSAGGIO_PROD.md) | Azioni manuali per il passaggio in produzione (ereditato) |
| [`SECURITY_BACKLOG.md`](SECURITY_BACKLOG.md) | Problemi di sicurezza del backend e loro stato (ereditato: le Edge Function sono le stesse) |
| [`ACCESSO_APERTO.md`](ACCESSO_APERTO.md), [`PIANO_ACCESSO_APERTO.md`](PIANO_ACCESSO_APERTO.md) | Interruttore «accesso aperto»: guida d'uso con il SQL e piano (un test confronta il SQL della guida con la migrazione) |
| [`deploy-fase-7-accesso.md`](deploy-fase-7-accesso.md) | Passaggio in produzione dell'accesso solo-Google con approvazione: ordine, comandi, verifiche, rollback |
| `deploy-delete-patient-data.md`, `deploy-wiki-sola-lettura.md` | Guide di singoli deploy/migrazioni |
| [`legacy/`](legacy/) | Storia di DiDi (istruzioni, lezioni, wiki per sottosistema): non normativa. `LESSONS.md` e `wiki/citations.md` vanno letti prima di toccare citazioni, layout chat o lockfile |

I documenti ereditati hanno in testa un avviso: nome adattato a NeReDi, ma ID, date e misure sono quelli di DiDi. I documenti di DiDi non più necessari (piani, registri del refactoring, impatto su DiDi 2) sono stati rimossi: restano nella storia Git, commit `857af35`.
