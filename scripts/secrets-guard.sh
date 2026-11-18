#!/usr/bin/env bash
# Guardia per la CI: nessun segreto, credenziale o file sensibile nel repository, e nessun nome di
# progetto/fatturazione VIETATA (da .ai-safety.json e .ai-safety.local.json) nel codice. Non stampa mai
# le righe trovate (potrebbero contenere il segreto): solo i nomi dei file. Fallisce se non riesce a
# controllare (configurazione illeggibile, git grep in errore): mai verde per errore.
# Uso: secrets-guard.sh [revisione]   (senza argomento controlla l'albero di lavoro; con una revisione, quel commit)
set -uo pipefail
REV=${1:-}
fail=0
check() { # check <messaggio> <comando...>
  local msg=$1; shift
  "$@"; local rc=$?
  if [[ $rc -eq 0 ]]; then echo "::error::$msg"; fail=1
  elif [[ $rc -gt 1 ]]; then echo "::error::Controllo non riuscito (rc=$rc): $msg"; fail=1; fi
}
# Nomi di file separati da NUL (git li quota se contengono a-capo o caratteri speciali).
if [[ -n $REV ]]; then listing=(git ls-tree -r -z --name-only "$REV"); else listing=(git ls-files -z); fi
tmp=$(mktemp); trap 'rm -f "$tmp"' EXIT
"${listing[@]}" > "$tmp" || { echo "::error::Impossibile elencare i file (git in errore)"; exit 1; }
sensitive=$(python3 - "$tmp" <<'PY'
import re, sys
data = open(sys.argv[1], 'rb').read().split(b'\0')
pat = re.compile(r'(^|/)\.env($|\.[^/]*$)|(^|/)\.dev\.vars|service[-_]?account.*\.json$|credentials.*\.json$|\.(pem|p12|pfx)$', re.I)
ok = re.compile(r'\.env\.example$', re.I)
for raw in data:
    name = raw.decode('utf-8', 'replace')
    if raw and pat.search(name) and not ok.search(name):
        print(name.replace('\n', '\\n'))
PY
) || { echo "::error::Classificazione dei file non riuscita"; exit 1; }
if [[ -n $sensitive ]]; then echo "$sensitive"; echo "::error::File sensibili tracciati da git"; fail=1; fi
check "Possibile segreto committato" git grep -lIE -e 'sb_secret_[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{30,}|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9]{32,}|"type": *"service_account"|BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY' ${REV:+"$REV"} -- .

# Progetti/fatturazioni vietati: non devono comparire nel codice, nemmeno come valore predefinito.
names=$(REV="$REV" python3 - <<'PY'
import json, os, subprocess, sys
names = []
def collect(text, label):
    try:
        c = json.loads(text)
        return list(c.get('forbidden_projects', [])) + list(c.get('forbidden_billing_ids', []))
    except Exception as e:  # illeggibile = non si può controllare
        sys.exit(f'{label}: {type(e).__name__}')
for f in ('.ai-safety.json', '.ai-safety.local.json'):
    if os.path.exists(f):
        names += collect(open(f).read(), f)
rev = os.environ.get('REV')
if rev:  # anche i divieti che la revisione controllata dichiarava allora
    r = subprocess.run(['git', 'show', f'{rev}:.ai-safety.json'], capture_output=True, text=True)
    if r.returncode == 0:
        names += collect(r.stdout, f'{rev}:.ai-safety.json')
print('\n'.join(map(str, dict.fromkeys(map(str, names)))))
PY
) || { echo "::error::Configurazione dei nomi vietati illeggibile"; exit 1; }
[[ -f .ai-safety.json ]] || { echo "::error::.ai-safety.json mancante"; exit 1; }
while IFS= read -r bad; do
  [[ -n $bad ]] || continue
  check "Nome vietato presente nel codice (valore non stampato)" git grep -liIF -e "$bad" ${REV:+"$REV"} -- . ':!AI-SAFETY.md' ':!CLAUDE.local.md' ':!.ai-safety.json' ':!.ai-safety.local.json' ':!.claude' ':!.agents' ':!scripts/secrets-guard.sh'
done <<< "$names"
exit $fail
