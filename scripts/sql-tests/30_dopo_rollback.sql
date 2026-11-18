\i /sql-tests/helpers.sql
SELECT pg_temp.ok(pg_temp.n_as('00000000-0000-0000-0000-000000000003', 'public.patients') = 1, 'dopo il rollback: u3 (non approvato) rivede i propri dati come prima');
SELECT pg_temp.ok(pg_temp.n_as('00000000-0000-0000-0000-000000000004', 'public.wiki_articles') = 1, 'dopo il rollback: wiki di nuovo leggibile');
SELECT pg_temp.ok((SELECT count(*) FROM public.access_requests) >= 4, 'dopo il rollback: la tabella access_requests è intatta');
