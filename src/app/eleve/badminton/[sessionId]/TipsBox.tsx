"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { BmPersonRef } from "@/lib/badminton";
import { TIPS, type TipId } from "@/lib/badminton-tips";
import { giveTipsAction } from "../../badminton-actions";
import { btn, cx, ui } from "@/lib/ui";

// Arbitre-coach (Sartay 30/11 : « a la fin de l'arbitrage, l'eleve doit donner une ou plusieurs pistes d'amelioration a
// chaque joueur parmi une liste de propositions »). Des que le match arbitre est termine (en direct ou score final), une
// fenetre s'ouvre : au moins une piste pour chacun des deux joueurs, puis « Envoyer ». « Plus tard » la replie en carte en
// haut de la page (il doit peut-etre aller jouer) : elle reste tant que les pistes ne sont pas donnees.
export type TipsDueData = { matchId: string; a: BmPersonRef; b: BmPersonRef; score: string };

export function TipsBox({ due, hidden }: { due: TipsDueData[]; hidden: boolean }) {
  const [later, setLater] = useState(false);
  const cur = due[0];
  if (!cur || hidden) return null;
  return later ? (
    <section className={cx(ui.card, "p-3 space-y-2 border-2 border-accent")} aria-label="Pistes à donner">
      <p className="text-sm">💡 <b>Pistes d&apos;amélioration à donner</b> : tu as arbitré <b>{cur.a.name}</b> – <b>{cur.b.name}</b> ({cur.score}){due.length > 1 ? ` et ${due.length - 1} autre${due.length > 2 ? "s" : ""} match${due.length > 2 ? "s" : ""}` : ""}.</p>
      <button type="button" onClick={() => setLater(false)} className={cx(btn.primary, "w-full")}>Donner mes pistes</button>
    </section>
  ) : (
    <div className="fixed inset-0 z-[85] bg-black/50 flex items-end sm:items-center justify-center p-2 sm:p-4" role="dialog" aria-label="Pistes d'amélioration">
      <div className="max-w-md w-full max-h-[92dvh] overflow-y-auto rounded-3xl bg-card border-4 border-accent shadow-2xl p-4 space-y-3">
        <TipsForm key={cur.matchId} item={cur} onLater={() => setLater(true)} />
      </div>
    </div>
  );
}

function TipsForm({ item, onLater }: { item: TipsDueData; onLater: () => void }) {
  const router = useRouter();
  const [picks, setPicks] = useState<Record<string, TipId[]>>({ [item.a.id]: [], [item.b.id]: [] });
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const toggle = (pid: string, id: TipId) => setPicks((x) => ({ ...x, [pid]: x[pid].includes(id) ? x[pid].filter((y) => y !== id) : [...x[pid], id] }));
  const ready = picks[item.a.id].length > 0 && picks[item.b.id].length > 0;
  const send = () => {
    setError("");
    start(async () => {
      const r = await giveTipsAction(item.matchId, [{ playerId: item.a.id, ids: picks[item.a.id] }, { playerId: item.b.id, ids: picks[item.b.id] }]);
      if ("error" in r) { setError(r.error); return; }
      router.refresh();
    });
  };
  return (
    <>
      <div className="text-center space-y-1">
        <p className="text-4xl">🧑‍🏫</p>
        <p className="font-display text-lg font-extrabold">Arbitre-coach : tes pistes d&apos;amélioration</p>
        <p className="text-sm">Tu as arbitré <b>{item.a.name}</b> – <b>{item.b.name}</b> ({item.score}). Pour <b>chaque joueur</b>, coche au moins une chose à améliorer.</p>
      </div>
      {[item.a, item.b].map((p) => (
        <div key={p.id} className="space-y-1.5" role="group" aria-label={`Pistes pour ${p.name}`}>
          <p className="font-bold">Pour {p.name} <span className={cx(ui.chip, picks[p.id].length ? ui.chipOk : ui.chipWarn)}>{picks[p.id].length ? `${picks[p.id].length} choisie${picks[p.id].length > 1 ? "s" : ""}` : "à choisir"}</span></p>
          <div className="grid gap-1">
            {TIPS.map((t) => {
              const on = picks[p.id].includes(t.id);
              return (
                <button key={t.id} type="button" disabled={pending} onClick={() => toggle(p.id, t.id)} aria-pressed={on} className={cx("rounded-xl border-2 px-2 py-1.5 text-sm text-left leading-tight transition active:scale-[0.99]", on ? "border-brand bg-brand-soft text-brand-ink font-bold" : "border-line bg-paper")}>
                  {on ? "✅ " : ""}{t.text}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {error && <p className={ui.alertErr}>{error}</p>}
      <button type="button" disabled={pending || !ready} onClick={send} className={cx(btn.lgPrimary, "w-full")}>{pending ? "Envoi…" : ready ? "💡 Envoyer mes pistes" : "Au moins une piste pour chacun"}</button>
      <button type="button" onClick={onLater} className="block mx-auto text-sm text-ink-2 underline">Plus tard (je dois aller jouer)</button>
    </>
  );
}
