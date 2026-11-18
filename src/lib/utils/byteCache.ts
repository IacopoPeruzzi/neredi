// Cache in memoria con tetto di dimensione, svuotata dalle più vecchie (LRU). Serve a non riscaricare da Drive lo stesso
// documento più volte nella stessa sessione di lavoro (T3.6). Solo RAM: nessun dato clinico viene scritto nel browser, e la
// cache vive quanto l'istanza che la crea (il workspace: sparisce al logout).

export interface ByteCache {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
  delete(key: string): void;
  /** Caratteri complessivamente trattenuti. */
  size(): number;
}

export function createByteCache(maxChars: number): ByteCache {
  const map = new Map<string, string>(); // l'ordine di inserimento è l'ordine d'uso (il più vecchio per primo)
  let total = 0;
  const drop = (key: string) => {
    const old = map.get(key);
    if (old === undefined) return;
    total -= old.length;
    map.delete(key);
  };
  return {
    get(key) {
      const value = map.get(key);
      if (value === undefined) return undefined;
      map.delete(key); // lo riporta in coda: usato di recente
      map.set(key, value);
      return value;
    },
    set(key, value) {
      drop(key);
      if (value.length > maxChars) return; // un solo elemento più grande del tetto non si trattiene
      map.set(key, value);
      total += value.length;
      while (total > maxChars) {
        const oldest = map.keys().next().value as string;
        drop(oldest);
      }
    },
    delete: drop,
    size: () => total,
  };
}
