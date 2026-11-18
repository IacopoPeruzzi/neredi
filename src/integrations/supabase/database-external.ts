// Shim di tipi per il Supabase ESTERNO. Il file `./types` è rigenerato da
// Lovable Cloud e non riflette lo schema del progetto esterno: qui esponiamo
// `Database` come `any` così i .from("tabella") passano il type-check.
export type Database = any;
export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];
