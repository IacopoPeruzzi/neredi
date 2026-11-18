// Types relativi alla libreria wiki (articoli della libreria).

export interface LibraryItem {
  id: string;
  title: string;
  /** Assente finché l'articolo non viene aperto: la lista carica solo i metadati (egress, T3.3). */
  content?: string;
  category: string;
  sourcePath?: string;
}
