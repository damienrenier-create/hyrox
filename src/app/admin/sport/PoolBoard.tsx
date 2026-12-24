"use client";

import { useState } from "react";
import { cx, ui } from "@/lib/ui";

// Poules / terrains a composer a la main (Sartay 24/12 : « je dois pouvoir faire des poules, des drag n drop ») : glisser une
// equipe sur une autre (echange) ou sur une poule (deplacer) ; au doigt : toucher une equipe puis une autre, ou une poule.
export function PoolBoard({ groups, title, label, sub, onChange, bad = (_i, g) => g.length < 2 }: { groups: string[][]; title: (i: number) => string; label: (id: string) => string; sub?: (id: string) => string; onChange: (next: string[][]) => void; bad?: (i: number, g: string[]) => boolean }) {
  const [held, setHeld] = useState<string | null>(null);
  const swap = (x: string, y: string) => onChange(groups.map((g) => g.map((t) => (t === x ? y : t === y ? x : t))));
  const move = (x: string, i: number) => { if (!groups[i].includes(x)) onChange(groups.map((g, k) => (k === i ? [...g, x] : g.filter((t) => t !== x)))); };
  const dropOn = (e: React.DragEvent, f: (x: string) => void) => { e.preventDefault(); e.stopPropagation(); const x = e.dataTransfer.getData("text/plain"); if (x) f(x); setHeld(null); };
  const tapTeam = (id: string) => { if (!held) return setHeld(id); if (held !== id) swap(held, id); setHeld(null); };
  const tapGroup = (i: number) => { if (held) { move(held, i); setHeld(null); } };
  return (
    <div className="space-y-1.5">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {groups.map((g, i) => (
          <div key={i} onClick={() => tapGroup(i)} onDragOver={(e) => e.preventDefault()} onDrop={(e) => dropOn(e, (x) => move(x, i))} className={cx(ui.card, "p-2 space-y-1 min-h-16", held && !g.includes(held) && "ring-2 ring-brand/40 cursor-pointer", bad(i, g) && "border-danger")}>
            <p className="text-xs font-bold text-ink-2">{title(i)} · {g.length} équipe{g.length > 1 ? "s" : ""}</p>
            <div className="flex flex-wrap gap-1">
              {g.map((id) => (
                <button
                  key={id}
                  type="button"
                  draggable
                  onDragStart={(e) => { e.dataTransfer.setData("text/plain", id); setHeld(id); }}
                  onDragEnd={() => setHeld(null)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => dropOn(e, (x) => { if (x !== id) swap(x, id); })}
                  onClick={(e) => { e.stopPropagation(); tapTeam(id); }}
                  className={cx("rounded-lg border px-2 py-1 text-xs font-semibold cursor-grab", held === id ? "border-brand bg-brand text-white" : "border-line bg-card hover:border-brand")}
                >
                  {label(id)}{sub && <span className="opacity-70"> {sub(id)}</span>}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      <p className={ui.hint}>{held ? `Touchez une autre équipe pour les échanger, ou une poule pour y mettre ${label(held)}.` : "Glissez une équipe sur une autre (échange) ou sur une poule (déplacer) ; au doigt : touchez une équipe puis une autre, ou une poule."}</p>
    </div>
  );
}
