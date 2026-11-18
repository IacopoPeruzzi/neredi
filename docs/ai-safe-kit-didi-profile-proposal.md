# Profilo `didi` di AI Safe Kit — stato: APPLICATO (13/10/2026)

La proposta è stata autorizzata ed eseguita. Il profilo vive nel repository del kit (`~/Desktop/Projects/Side Quests/ai-safe-kit`,
branch locale `feat/profilo-didi`, commit `35fb0fb`, **non pubblicato**) in `profiles/didi/` ed è installato in questo repository con:

```bash
~/Desktop/Projects/"Side Quests"/ai-safe-kit/install.sh . --profile didi --stack ts --local --force
```

Cosa contiene:
- **Regole** (`AI-SAFETY.md`, solo locale): crediti Lovable condivisi (mai senza un «sì» esplicito, anche con l'app in locale), Gemini solo con la
  chiave della responsabile e fuori da Lovable, Supabase/Drive/Lovable di produzione fuori portata, test solo locali, review Codex, migrazioni riviste da
  agente e Codex prima dell'applicazione manuale.
- **`.ai-safety.json`** (nel repo, neutro): elenco delle credenziali rimosse dai test e configurazione della review Codex
  (`review_codex_model: gpt-6.1-sol`, `review_codex_effort: low`, `review_base_branch: dev`).
- **Permessi** (`.claude/settings.local.json`, solo locale): `ask` per dev server, `supabase` CLI, script con service role, push su `main`, tag, `gh release/pr merge/api`,
  `curl` verso Supabase/Lovable/Google, e per tutti i tool MCP Lovable e Supabase; `deny` per le scritture MCP (invio messaggi, deploy, SQL, migrazioni, secret, branch…).
- **Kit**: `localreview.sh` legge modello, ragionamento e branch base dalla configurazione; il README documenta il pattern per gli stub di `fetch` nei test Vitest.

Da fare quando vuoi: pubblicare/mergiare il branch del kit (non l'ho pubblicato), e, in un clone nuovo di DiDi, reinstallare con il comando sopra.
