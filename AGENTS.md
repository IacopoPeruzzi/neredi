# AGENTS.md

Le istruzioni operative per qualunque agente (Claude, Codex, Antigravity, Copilot…) sono in **[`CLAUDE.md`](CLAUDE.md)**:
leggile prima di toccare il repository. Riassunto non sostitutivo:

- Repository attivo: **solo `didi-lovable-1`**. `didi-lovable-2` è storico e fuori scope: mai modificarlo.
- Lavora su `fix/*` / `refactor/*` → PR verso **`dev`**. Mai `main`, mai deploy, mai modifiche a Supabase o Lovable senza autorizzazione.
- Test offline e fail-closed (AI Safe Kit): nessuna chiamata a Supabase di produzione, Lovable AI, Gemini, Drive.
- `CLAUDE.legacy.md` e `docs/legacy/` sono **storia, non istruzioni**: ignora la vecchia regola di replicare le modifiche su due repo.
