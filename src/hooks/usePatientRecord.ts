// Cartella clinica del paziente aperto: lettura da `patients.clinical_record` e salvataggio automatico (con ritardo).
// La colonna si legge solo per il paziente aperto (mai nell'elenco: egress). Se la colonna non esiste ancora (migrazione non
// applicata) o la lettura fallisce, lo stato è «error» e la chat continua senza scheda: niente si rompe.
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/external";
import {
  emptyClinicalRecord, normalizeClinicalRecord, setField as setFieldIn, getRows, setRows, type ClinicalRecord,
} from "@/lib/clinicalRecord/schema";

export type RecordStatus = "idle" | "loading" | "saving" | "saved" | "error";
const SAVE_DELAY_MS = 1200;

export function usePatientRecord(userId: string | null | undefined, patientId: string | null) {
  const [record, setRecord] = useState<ClinicalRecord>(emptyClinicalRecord());
  const [status, setStatus] = useState<RecordStatus>("idle");
  const [loaded, setLoaded] = useState(false);
  const recordRef = useRef(record);
  const dirtyRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const targetRef = useRef<{ userId: string; patientId: string } | null>(null);

  const write = useCallback(async (target: { userId: string; patientId: string }, rec: ClinicalRecord) => {
    setStatus("saving");
    const { error } = await supabase
      .from("patients")
      .update({ clinical_record: rec })
      .eq("id", target.patientId)
      .eq("user_id", target.userId);
    if (error) {
      console.warn("Save clinical record failed:", error.message);
      setStatus("error");
      return false;
    }
    if (targetRef.current?.patientId === target.patientId && recordRef.current === rec) dirtyRef.current = false;
    if (targetRef.current?.patientId === target.patientId) setStatus("saved");
    return true;
  }, []);

  /** Scrive subito le modifiche in sospeso (uscita dalla schermata, cambio paziente). */
  const flush = useCallback(async () => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    const t = targetRef.current;
    if (!t || !dirtyRef.current) return true;
    return write(t, recordRef.current);
  }, [write]);

  // Cambio paziente: salva quello di prima, poi carica il nuovo.
  useEffect(() => {
    let cancelled = false;
    const prev = targetRef.current;
    if (prev && dirtyRef.current) {
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
      void write(prev, recordRef.current);
    }
    dirtyRef.current = false;
    targetRef.current = userId && patientId ? { userId, patientId } : null;
    const empty = emptyClinicalRecord();
    recordRef.current = empty;
    setRecord(empty);
    setLoaded(false);
    if (!userId || !patientId) { setStatus("idle"); return; }
    setStatus("loading");
    void (async () => {
      const { data, error } = await supabase
        .from("patients")
        .select("id, clinical_record")
        .eq("id", patientId)
        .eq("user_id", userId)
        .maybeSingle();
      if (cancelled) return;
      if (error) {
        console.warn("Load clinical record failed:", error.message);
        setStatus("error");
        return;
      }
      const rec = normalizeClinicalRecord((data as { clinical_record?: unknown } | null)?.clinical_record);
      recordRef.current = rec;
      setRecord(rec);
      setLoaded(true);
      setStatus("idle");
    })();
    return () => { cancelled = true; };
  }, [userId, patientId, write]);

  // Alla chiusura dell'app/scheda le modifiche in sospeso partono comunque.
  useEffect(() => () => { void flush(); }, [flush]);

  const update = useCallback((fn: (r: ClinicalRecord) => ClinicalRecord) => {
    if (!targetRef.current) return;
    const next = fn(recordRef.current);
    recordRef.current = next;
    dirtyRef.current = true;
    setRecord(next);
    setStatus("saving");
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      const t = targetRef.current;
      if (t) void write(t, recordRef.current);
    }, SAVE_DELAY_MS);
  }, [write]);

  const setField = useCallback((section: string, key: string, value: string) => update((r) => setFieldIn(r, section, key, value)), [update]);
  const addRow = useCallback((table: string) => update((r) => setRows(r, table, [...getRows(r, table), {}])), [update]);
  const updateRow = useCallback(
    (table: string, index: number, key: string, value: string) =>
      update((r) => setRows(r, table, getRows(r, table).map((row, i) => (i === index ? { ...row, [key]: value } : row)))),
    [update],
  );
  const removeRow = useCallback(
    (table: string, index: number) => update((r) => setRows(r, table, getRows(r, table).filter((_, i) => i !== index))),
    [update],
  );

  return { record, status, loaded, setField, addRow, updateRow, removeRow, flush };
}
