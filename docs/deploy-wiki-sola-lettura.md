# Wiki in sola lettura (S6) — guida all'applicazione

> **Documento ereditato da DiDi** (copiato il 18/11/2026) e adattato nel nome. ID di progetto, date, misure e stato dei task si riferiscono a DiDi e vanno riverificati per NeReDi. I documenti che cita e che non esistono più in questo repository (ad es. `DIDI2_IMPACT.md`, `REGRESSIONE_T9_5.md`, `PONYTAIL_*`) si trovano nella storia Git, nel commit `857af35`.

**Cosa fa**: chiude la scrittura sulla tabella `wiki_articles` per tutti gli utenti (anche se hanno fatto login). La lettura resta com'è. La wiki si modifica solo da codice: `scripts/seed-wiki.ts` con la service role (che non è toccata dalla RLS) — lo lanci tu, non l'agente.
**Perché**: oggi la policy «auth write wiki» e il permesso `INSERT/UPDATE/DELETE` ad `authenticated` permettono a qualunque utente loggato di cambiare o cancellare articoli, anche senza interfaccia. I titoli della wiki finiscono nel prompt di sistema di ogni utente.
**Impatto su altri servizi**: nessun utente dell'app perde funzioni (l'interfaccia di modifica è stata tolta dall'app). **DiDi 2** usa lo stesso database: se lì c'è una modifica della wiki, smetterà di funzionare (errore di permesso); le letture no. Non tocca Lovable, le Edge Function né i crediti.
**Rollback**: vedi in fondo. Attenzione: ripristinare i permessi **riapre il buco**; un revert Git non annulla la modifica al database.

## 1. Prima di applicare (SQL Editor di Supabase, progetto `iydnkedpgsmsjlylvgjv`)
Copia il risultato di queste due query (ti serve se qualcosa va storto):
```sql
select policyname, cmd, roles from pg_policies where schemaname='public' and tablename='wiki_articles';
select grantee, privilege_type from information_schema.role_table_grants
 where table_schema='public' and table_name='wiki_articles' order by grantee, privilege_type;
```
Controlla anche che la wiki sia quella giusta: `select count(*) from public.wiki_articles;` (deve essere ~159).

## 2. Applica
Incolla il contenuto di `supabase/migrations/20261014000010_wiki_sola_lettura.sql` nell'SQL Editor ed eseguilo.

## 3. Controlli dopo
```sql
select policyname, cmd from pg_policies where schemaname='public' and tablename='wiki_articles';
-- deve restare SOLO "read wiki" (SELECT)
select grantee, privilege_type from information_schema.role_table_grants
 where table_schema='public' and table_name='wiki_articles' and grantee in ('anon','authenticated','PUBLIC');
-- deve restare SOLO SELECT per anon e authenticated
```
Controllo dei privilegi **effettivi** (compresi quelli ereditati): tutte le colonne `ins/upd/del/trunc` devono essere `false` e `sel` deve essere `true`:
```sql
select r as ruolo,
       has_table_privilege(r,'public.wiki_articles','SELECT')   as sel,
       has_table_privilege(r,'public.wiki_articles','INSERT')   as ins,
       has_table_privilege(r,'public.wiki_articles','UPDATE')   as upd,
       has_table_privilege(r,'public.wiki_articles','DELETE')   as del,
       has_table_privilege(r,'public.wiki_articles','TRUNCATE') as trunc
  from (values ('anon'),('authenticated')) t(r);
```
Prova di scrittura negata (in transazione, non lascia nulla):
```sql
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000000', true);
update public.wiki_articles set title = title where id = (select id from public.wiki_articles limit 1);
-- atteso: "permission denied for table wiki_articles"
rollback;
```
Poi apri l'app (con l'ultima versione): la Libreria Wiki si apre e si legge, senza il pulsante «Modifica».

## 4. Rollback (solo se serve davvero; riapre la scrittura a tutti gli utenti loggati)
```sql
grant insert, update, delete on public.wiki_articles to authenticated;
create policy "auth write wiki" on public.wiki_articles for all using (auth.uid() is not null) with check (auth.uid() is not null);
```
