#!/usr/bin/env bash
# Aggiorna la copia della wiki nel repository dal vault Obsidian `wiki_neredi/wiki` (accanto al repository).
# Sostituisce le pagine .md (la cartella .obsidian del repository resta). Poi: git diff wiki/, rifare build/publish/seed-wiki.
set -euo pipefail
cd "$(dirname "$0")/.."
SRC="${NEREDI_VAULT_WIKI:-../wiki_neredi/wiki}"
[ -d "$SRC" ] || { echo "Vault non trovato: $SRC" >&2; exit 1; }
rsync -a --delete --exclude='.obsidian' --exclude='.DS_Store' "$SRC"/ wiki/
echo "Wiki sincronizzata da $SRC: $(find wiki -name '*.md' | wc -l | tr -d ' ') pagine."
