// T8.3: identità stabile per l'oggetto restituito da un hook. L'oggetto cambia SOLO se cambia almeno uno dei suoi valori
// (confronto con Object.is, come useMemo): le dipendenze sono i valori stessi, quindi non si può "dimenticare" una dipendenza e
// restare con uno stato stantio. Vale solo per oggetti con le STESSE chiavi nello stesso ordine a ogni render (il `return` di un hook).
import { useMemo } from "react";

export function useStable<T extends object>(obj: T): T {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => obj, Object.values(obj));
}
