# AGENTS.md

Le istruzioni operative per qualunque agente sono in **[`CLAUDE.md`](CLAUDE.md)**: leggile prima di toccare il repository. Riassunto non sostitutivo:

- NeReDi MSK è una copia indipendente di DiDi. Il remote GitHub esiste, ma i push li fa solo la responsabile: gli agenti non pushano, non aprono PR e non fanno deploy.
- Niente Supabase, Lovable, Gemini o Drive (il database non è ancora stato creato); test offline e fail-closed.
- Lavora su `feat/*` / `fix/*` / `chore/*` da `dev`; mai su `main`.
- `docs/legacy/` e `CLAUDE.legacy.md` sono storia di DiDi, non istruzioni.
