"use client";

import { TENUE_LEVELS, type TenueLevel } from "@/lib/student-notes";
import { cx } from "@/lib/ui";

// Les 4 niveaux de tenue (Sartay 30/11), sous la categorie « 👕 Tenue » des deux formulaires de notes.
export function TenuePicker({ value, onChange }: { value: TenueLevel | null; onChange: (v: TenueLevel) => void }) {
  return (
    <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Niveau de tenue">
      {TENUE_LEVELS.map((l) => (
        <button key={l.id} type="button" role="radio" aria-checked={value === l.id} onClick={() => onChange(l.id)} className={cx("rounded-xl border-2 px-2 py-2 text-sm font-bold text-left transition", value === l.id ? "border-brand bg-brand-soft text-brand-ink" : "border-line bg-paper")}>
          {l.icon} {l.name}
        </button>
      ))}
    </div>
  );
}
