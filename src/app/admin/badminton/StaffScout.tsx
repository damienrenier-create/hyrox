"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { BmPersonRef, BmSet } from "@/lib/badminton";
import type { CourtKind } from "@/lib/badminton-scout";
import { startScoutingAction, startStrokeScoutAction } from "@/app/eleve/badminton-actions";
import { LiveBoard, PersonPicker } from "../../_components/BadmintonParts";
import { StrokeScoutBoard, type StrokeResume } from "../../_components/StrokeScoutBoard";
import { btn, cx, ui } from "@/lib/ui";

// Scouter moi-meme (Sartay 30/11 : « que les profs puissent scouter s'ils le veulent, a tout moment, et choisir le mode 1
// (impacts) ou le mode 2 (les coups du joueur) ; je voudrais scouter de mon telephone pendant que je gere le tournoi de mon
// ordi »). Le prof n'a pas besoin du deverrouillage ; ses observations en cours se reprennent ici (autre appareil compris).
export type StaffImpactObs = { id: string; aName: string; bName: string; sets: BmSet[]; focus: 0 | 1 | null };
export type MyScouts = { impacts: StaffImpactObs[]; strokes: StrokeResume[] };
type Live = StaffImpactObs;

export function StaffScout({ sessionId, roster, court, mine }: { sessionId: string; roster: BmPersonRef[]; court: { court: CourtKind; level: number } | null; mine: MyScouts }) {
  const router = useRouter();
  const [a, setA] = useState<string | null>(null);
  const [b, setB] = useState<string | null>(null);
  const [who, setWho] = useState<string | null>(null); // joueur suivi ; null = les deux (mode 1)
  const [live, setLive] = useState<Live | null>(null);
  const [strokes, setStrokes] = useState<StrokeResume | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const name = (id: string | null) => roster.find((p) => p.id === id)?.name ?? "";
  const first = (id: string | null) => name(id).split(" ")[0];
  const ready = !!a && !!b;

  function impacts() {
    setError("");
    start(async () => {
      const res = await startScoutingAction(sessionId, { playerAId: a ?? "", playerBId: b ?? "", ...(who ? { playerId: who } : {}) });
      if ("error" in res) { setError(res.error); return; }
      if ("matchId" in res && res.matchId) setLive({ id: res.matchId, aName: name(a), bName: name(b), sets: res.sets ?? [[0, 0]], focus: who === a ? 0 : who === b ? 1 : null });
    });
  }
  function strokeMode() {
    setError("");
    if (!who) { setError("Mode 2 : choisis le joueur dont tu notes les coups."); return; }
    start(async () => {
      const res = await startStrokeScoutAction(sessionId, { playerAId: a ?? "", playerBId: b ?? "", playerId: who });
      if ("error" in res) { setError(res.error); return; }
      if ("matchId" in res && res.matchId) setStrokes({ id: res.matchId, playerId: who, playerName: name(who), oppName: name(who === a ? b : a), taps: [] });
    });
  }
  const close = () => { setLive(null); setStrokes(null); setA(null); setB(null); setWho(null); router.refresh(); };

  return (
    <section className={cx(ui.card, "p-3 space-y-3 border-2 border-accent max-w-xl")} aria-label="Scouter moi-même">
      {live && <LiveBoard key={live.id} matchId={live.id} aName={live.aName} bName={live.bName} initialSets={live.sets} scout={court} scouting focus={live.focus} onClose={close} />}
      {strokes && <StrokeScoutBoard key={strokes.id} obs={strokes} onClose={close} />}
      <p className="font-display font-extrabold">📱 Scouter moi-même</p>
      <p className={ui.hint}>À tout moment, sans déverrouillage (pratique depuis votre téléphone pendant que l&apos;ordinateur gère le tournoi). Une observation : ni ELO, ni tournoi.</p>
      {(mine.impacts.length > 0 || mine.strokes.length > 0) && (
        <div className="space-y-1">
          <p className="text-sm font-bold">Mes scoutings en cours</p>
          <div className="flex flex-wrap gap-1.5">
            {mine.impacts.map((o) => <button key={o.id} type="button" onClick={() => setLive(o)} className={btn.smGhost}>↩ 📍 {o.focus === 0 ? o.aName.split(" ")[0] : o.focus === 1 ? o.bName.split(" ")[0] : `${o.aName.split(" ")[0]} – ${o.bName.split(" ")[0]}`} · reprendre</button>)}
            {mine.strokes.map((o) => <button key={o.id} type="button" onClick={() => setStrokes(o)} className={btn.smGhost}>↩ 🏸 coups de {o.playerName.split(" ")[0]} · reprendre</button>)}
          </div>
        </div>
      )}
      <div className="grid sm:grid-cols-2 gap-2">
        <PersonPicker people={roster} value={a} onChange={(v) => { setA(v); setWho(null); }} exclude={b ? [b] : []} label="Joueur 1" placeholder="Tape un nom" />
        <PersonPicker people={roster} value={b} onChange={(v) => { setB(v); setWho(null); }} exclude={a ? [a] : []} label="Joueur 2" placeholder="Tape un nom" />
      </div>
      {ready && (
        <>
          <div>
            <span className={ui.label}>Qui suivre ?</span>
            <div className="grid grid-cols-3 gap-1.5">
              {[{ id: a, label: first(a) }, { id: b, label: first(b) }, { id: null, label: "Les deux" }].map((x) => (
                <button key={x.id ?? "both"} type="button" onClick={() => setWho(x.id)} aria-pressed={who === x.id} className={cx("rounded-xl border-2 px-2 py-2 text-sm font-bold", who === x.id ? "border-brand bg-brand-soft text-brand-ink" : "border-line bg-paper")}>{x.label}</button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button type="button" disabled={pending} onClick={impacts} className={cx(btn.lgPrimary, "w-full")}>📍 Mode 1 : impacts</button>
            <button type="button" disabled={pending || !who} onClick={strokeMode} className={cx(btn.ghost, "w-full border-2 border-accent font-extrabold")}>🏸 Mode 2 : coups{who ? ` de ${first(who)}` : ""}</button>
          </div>
          <p className={ui.hint}>Mode 1 : où tombe le volant et comment le point finit. Mode 2 : chaque coup du joueur suivi et ce qu&apos;il donne (un seul joueur).</p>
        </>
      )}
      {error && <p className={ui.alertErr}>{error}</p>}
    </section>
  );
}
