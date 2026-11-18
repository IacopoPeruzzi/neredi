import { useState } from "react";
import { Plus, Trash2, Check, Loader2, AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { ddsSerif } from "@/lib/utils/fonts";
import type { RecordStatus } from "@/hooks/usePatientRecord";
import {
  SECTIONS, COURSE_OPTIONS, getField, getRows, filledCount, type ClinicalRecord, type FieldDef, type TableDef,
} from "@/lib/clinicalRecord/schema";

const inputCls =
  "w-full px-3 py-2 bg-card border border-border rounded-xl text-[13.5px] text-foreground placeholder:text-muted-foreground/40 outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:opacity-60";

function StatusBadge({ status }: { status: RecordStatus }) {
  return (
    <span role="status" aria-live="polite" className="text-[12px] flex items-center gap-1.5 text-muted-foreground">
      {status === "loading" && (<><Loader2 className="w-3.5 h-3.5 animate-spin" /> Carico la cartella…</>)}
      {status === "saving" && (<><Loader2 className="w-3.5 h-3.5 animate-spin" /> Salvataggio…</>)}
      {status === "saved" && (<><Check className="w-3.5 h-3.5 text-emerald-600" /> Salvato</>)}
      {status === "error" && (<><AlertCircle className="w-3.5 h-3.5 text-destructive" /> <span className="text-destructive">Non salvata: controlla la connessione</span></>)}
    </span>
  );
}

function Field({ sectionId, def, value, disabled, onChange }: { sectionId: string; def: FieldDef; value: string; disabled: boolean; onChange: (v: string) => void }) {
  const id = `cr-${sectionId}-${def.key}`;
  return (
    <div>
      <label htmlFor={id} className="block text-[12px] font-medium text-foreground mb-1.5">
        {def.label}
        {def.ai === false && <span className="ml-2 text-[10.5px] font-normal text-muted-foreground">non inviato all&apos;AI</span>}
      </label>
      {def.kind === "long" && (
        <textarea id={id} rows={3} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={cn(inputCls, "resize-y min-h-[76px]")} />
      )}
      {def.kind === "text" && <input id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={inputCls} />}
      {def.kind === "date" && <input id={id} type="date" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={cn(inputCls, "max-w-[200px]")} />}
      {def.kind === "intensity" && (
        <div id={id} role="group" aria-label={def.label} className="flex flex-wrap gap-1.5">
          {Array.from({ length: 11 }, (_, n) => String(n)).map((n) => (
            <button
              key={n}
              type="button"
              disabled={disabled}
              aria-pressed={value === n}
              onClick={() => onChange(value === n ? "" : n)}
              className={cn(
                "w-9 h-9 rounded-lg border text-[13px] font-medium transition-colors",
                value === n ? "bg-primary text-primary-foreground border-primary" : "bg-card border-border text-foreground hover:bg-secondary",
              )}
            >
              {n}
            </button>
          ))}
        </div>
      )}
      {def.kind === "course" && (
        <div id={id} role="group" aria-label={def.label} className="flex gap-1.5">
          {COURSE_OPTIONS.map((opt) => (
            <button
              key={opt}
              type="button"
              disabled={disabled}
              aria-pressed={value === opt}
              onClick={() => onChange(value === opt ? "" : opt)}
              className={cn(
                "px-4 h-9 rounded-lg border text-[13px] font-medium transition-colors",
                value === opt ? "bg-primary text-primary-foreground border-primary" : "bg-card border-border text-foreground hover:bg-secondary",
              )}
            >
              {opt}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Table({
  def, rows, disabled, onAdd, onUpdate, onRemove,
}: {
  def: TableDef; rows: Array<Record<string, string>>; disabled: boolean;
  onAdd: () => void; onUpdate: (index: number, key: string, value: string) => void; onRemove: (index: number) => void;
}) {
  return (
    <div>
      <p className="text-[12px] font-medium text-foreground mb-1.5">{def.label}</p>
      <div className="overflow-x-auto border border-border rounded-xl bg-card">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="bg-secondary/50 text-muted-foreground">
              {def.columns.map((c) => (
                <th key={c.key} className="text-left font-medium px-2.5 py-2 whitespace-nowrap">{c.label}</th>
              ))}
              <th className="w-9" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={def.columns.length + 1} className="px-3 py-3 text-muted-foreground text-[12px]">Nessuna riga: aggiungine una.</td></tr>
            )}
            {rows.map((row, i) => (
              <tr key={i} className="border-t border-border">
                {def.columns.map((c) => (
                  <td key={c.key} className="px-1.5 py-1">
                    <input
                      aria-label={`${def.label} – ${c.label} (riga ${i + 1})`}
                      value={row[c.key] ?? ""}
                      disabled={disabled}
                      onChange={(e) => onUpdate(i, c.key, e.target.value)}
                      className="w-full min-w-[84px] px-2 py-1.5 bg-transparent rounded-md outline-none focus:bg-background focus:ring-2 focus:ring-primary/20"
                    />
                  </td>
                ))}
                <td className="px-1">
                  <button type="button" disabled={disabled} onClick={() => onRemove(i)} aria-label={`Rimuovi riga ${i + 1}: ${def.label}`} className="p-1.5 text-muted-foreground/50 hover:text-destructive transition-colors">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button type="button" disabled={disabled} onClick={onAdd} className="mt-2 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-primary hover:underline disabled:opacity-50">
        <Plus className="w-3.5 h-3.5" /> Aggiungi riga
      </button>
    </div>
  );
}

export function ClinicalRecordPage({
  patientName, record, status, loaded, onField, onAddRow, onUpdateRow, onRemoveRow,
}: {
  patientName: string;
  record: ClinicalRecord;
  status: RecordStatus;
  loaded: boolean;
  onField: (section: string, key: string, value: string) => void;
  onAddRow: (table: string) => void;
  onUpdateRow: (table: string, index: number, key: string, value: string) => void;
  onRemoveRow: (table: string, index: number) => void;
}) {
  const [activeId, setActiveId] = useState(SECTIONS[0].id);
  const section = SECTIONS.find((s) => s.id === activeId) ?? SECTIONS[0];
  const disabled = !loaded;

  return (
    <div className="flex-1 flex flex-col min-h-0 w-full">
      <div className="px-8 pt-6 pb-4 border-b border-border bg-background flex items-end justify-between gap-4 shrink-0">
        <div className="min-w-0">
          <p className="text-[11px] text-muted-foreground mb-1">Cartella clinica · {patientName || "Paziente"}</p>
          <h1 className="text-[20px] font-semibold text-foreground" style={ddsSerif}>{section.title}</h1>
        </div>
        <StatusBadge status={status} />
      </div>

      <div className="flex-1 flex min-h-0">
        <nav aria-label="Sezioni della cartella clinica" className="w-[210px] shrink-0 border-r border-border bg-secondary/30 p-3 overflow-y-auto">
          {SECTIONS.map((s) => {
            const n = filledCount(record, s);
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setActiveId(s.id)}
                aria-current={s.id === section.id ? "page" : undefined}
                className={cn(
                  "w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-left text-[13px] transition-colors",
                  s.id === section.id ? "bg-card text-foreground font-semibold shadow-sm" : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                )}
              >
                <span>{s.title}</span>
                {n > 0 && <span className="text-[11px] text-primary bg-accent rounded-full px-2 py-0.5">{n}</span>}
              </button>
            );
          })}
          <p className="mt-4 px-3 text-[11px] leading-relaxed text-muted-foreground">
            Salvataggio automatico. Alla chat arrivano solo i dati clinici: nome, indirizzo, telefono e medico referente restano qui.
          </p>
        </nav>

        <div className="flex-1 overflow-y-auto px-8 py-6">
          <div className="max-w-[760px] space-y-5">
            {section.items.map((it, idx) => {
              if (it.type === "heading") {
                return <h2 key={`h${idx}`} className="pt-2 text-[12px] font-semibold uppercase tracking-wider text-muted-foreground">{it.label}</h2>;
              }
              if (it.type === "table") {
                return (
                  <Table
                    key={it.key}
                    def={it}
                    rows={getRows(record, it.key)}
                    disabled={disabled}
                    onAdd={() => onAddRow(it.key)}
                    onUpdate={(i, k, v) => onUpdateRow(it.key, i, k, v)}
                    onRemove={(i) => onRemoveRow(it.key, i)}
                  />
                );
              }
              return (
                <Field key={it.key} sectionId={section.id} def={it} value={getField(record, section.id, it.key)} disabled={disabled} onChange={(v) => onField(section.id, it.key, v)} />
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
