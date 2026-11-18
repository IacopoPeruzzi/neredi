/**
 * Salva lo stato corrente e, se nel frattempo è cambiato (es. una risposta AI arrivata durante il salvataggio), lo risalva,
 * fino a stabilità. `true` solo se l'ultimo salvataggio ha visto lo stato definitivo; scrittura fallita o stato che continua
 * a cambiare oltre `maxRounds` → `false` (chi chiama passa dalla conferma di uscita).
 */
export async function flushUntilStable<S>(
  getState: () => S,
  save: (state: S) => Promise<boolean>,
  same: (a: S, b: S) => boolean,
  maxRounds = 5,
): Promise<boolean> {
  for (let i = 0; i < maxRounds; i++) {
    const snap = getState();
    if (!(await save(snap))) return false;
    if (same(snap, getState())) return true;
  }
  return false;
}
