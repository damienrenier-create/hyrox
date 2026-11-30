"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { voteCoachAction } from "../../badminton-actions";
import type { BmPersonRef } from "@/lib/badminton";
import { VOTE_KINDS, type VoteKind } from "@/lib/badminton-vote";
import { btn, cx, ui } from "@/lib/ui";

// Les votes de fin de cours (Sartay 27/11) : 👑 le meilleur coach de sa poule (son equipe), 💪 l'adversaire du jour le plus
// difficile a jouer, 🤝 le plus agreable a jouer. Secrets ; ouverts 3 jours apres le cours, on peut changer d'avis pendant
// 24 h, ensuite le vote donne est definitif (locked, 30/11).
// 30/11 (Sartay : « il faut aussi pouvoir cliquer sur Enregistrer mon vote ») : toucher un nom le CHOISIT seulement ; le
// bouton « Enregistrer mes votes » envoie les choix. 👑 : « 🙋 Moi » et « 🚫 Personne » sont permis.
export type VoteData = { kind: VoteKind; where?: string; candidates: BmPersonRef[]; mine: string | null; locked?: boolean };
export function VoteBox({ sessionId, votes }: { sessionId: string; votes: VoteData[] }) {
  const router = useRouter();
  const init = () => Object.fromEntries(votes.map((v) => [v.kind, v.mine])) as Record<string, string | null>;
  const [picks, setPicks] = useState<Record<string, string | null>>(init);
  const [saved, setSaved] = useState<Record<string, string | null>>(init);
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const dirty = votes.filter((v) => !v.locked && picks[v.kind] && picks[v.kind] !== saved[v.kind]);
  const missing = votes.filter((v) => !picks[v.kind]).length;
  const save = () => {
    setError("");
    setDone(false);
    start(async () => {
      const next = { ...saved };
      for (const v of dirty) {
        const r = await voteCoachAction(sessionId, picks[v.kind]!, v.kind);
        if ("error" in r) { setSaved(next); setError(`${VOTE_KINDS.find((k) => k.id === v.kind)?.emoji ?? ""} ${r.error}`); return; }
        next[v.kind] = picks[v.kind];
      }
      setSaved(next);
      setDone(true);
      router.refresh();
    });
  };
  return (
    <section className={cx(ui.card, "p-3 space-y-3 border-2 border-brand")} aria-label="Votes de fin de cours">
      <p className="text-sm"><b>🗳️ Les votes de fin de cours</b> <span className="text-ink-2">· secrets, un vote par question. Choisis, puis touche « Enregistrer mes votes ». Tu peux changer d&apos;avis pendant 24 h après le cours.</span></p>
      {votes.map((v) => {
        const meta = VOTE_KINDS.find((k) => k.id === v.kind)!;
        const pick = picks[v.kind];
        return (
          <div key={v.kind} className="space-y-1.5" aria-label={meta.title}>
            <p className="text-sm">
              <b>{meta.emoji} {meta.title}{v.where ? ` de ${v.where}` : ""}</b> <span className="text-ink-2">{meta.hint}</span>
              {saved[v.kind] && saved[v.kind] === pick && <span className={cx(ui.chip, ui.chipOk, "ml-1")}>✓ enregistré</span>}
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {v.candidates.map((p) => (
                <button key={p.id} type="button" disabled={pending || v.locked} onClick={() => { setDone(false); setPicks((x) => ({ ...x, [v.kind]: p.id })); }} aria-pressed={pick === p.id} className={cx("rounded-xl border-2 px-2 py-2 text-sm font-bold text-left leading-tight transition active:scale-[0.98]", pick === p.id ? "border-brand bg-brand-soft text-brand-ink" : "border-line bg-paper")}>
                  {pick === p.id ? "✅ " : ""}{p.name}
                </button>
              ))}
            </div>
            {v.locked && <p className="text-xs text-ink-2">🔒 Ton vote est définitif (plus de 24 h après le cours).</p>}
          </div>
        );
      })}
      {error && <p className={ui.alertErr}>{error}</p>}
      {done && !dirty.length && <p className={ui.alertOk}>✅ Tes votes sont enregistrés, merci !</p>}
      {votes.some((v) => !v.locked) && (
        <button type="button" onClick={save} disabled={pending || !dirty.length} className={cx(btn.lgPrimary, "w-full")}>
          {pending ? "Enregistrement…" : dirty.length ? `🗳️ Enregistrer mes votes${missing ? ` (${votes.length - missing}/${votes.length} choisis)` : ""}` : votes.every((v) => saved[v.kind]) ? "✓ Votes enregistrés" : "Choisis tes votes, puis enregistre"}
        </button>
      )}
    </section>
  );
}
