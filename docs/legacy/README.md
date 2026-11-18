# Documentazione storica (non operativa)

Contenuto archiviato il 13/10/2026, quando `didi-lovable-1` è diventato l'unico repository attivo e
`didi-lovable-2` un progetto storico indipendente.

| File | Origine | Note |
|---|---|---|
| `../../CLAUDE.legacy.md` | `CLAUDE.md` (e `AGENTS.md`, identico) della cartella superiore `didi-lovable/` | Copia **byte per byte**. Descrive il workflow "due repo gemelli, replica ogni modifica", ora **abolito**. |
| `superpowers-design-2026-07/` | `docs/superpowers/` | Spec e piani di implementazione del nuovo design system (luglio 2026), spostati qui il 16/10/2026: lavoro concluso. |
| `agent_base_legacy/` | cartella `agent_base/` della cartella superiore | Copia **identica** (verificata con `diff -r`). Contiene OVERVIEW, ARCHITECTURE, WORKFLOW, LESSONS, WORKLOG, arena e wiki per sottosistema. |

## Come leggerla

- **Non seguire** le regole di workflow (replica su due repo, remote `lab` come unico remote, ecc.).
- **Usa** `agent_base_legacy/LESSONS.md` e `agent_base_legacy/wiki/*` per capire il perché delle scelte e le trappole note
  (citazioni, lockfile `npm ci`, parser multipart di `drive-upload`, retry solo in `ai-proxy`, egress).
- Dove diverge dal codice o da `CLAUDE.md`, vincono il codice e `CLAUDE.md`. Divergenze note: `App.tsx` non è più ~3450 righe
  (≈2000), la wiki `agent_base/` non esiste più nel repo (è ignorata da git). Il README del repo è stato riscritto (T0.7); l'architettura attuale è in `../ARCHITETTURA.md`.
- Le cartelle `agent_base/` della cartella superiore e del repo (`HISTORY.md`, locale e ignorata da git) non sono state toccate.
