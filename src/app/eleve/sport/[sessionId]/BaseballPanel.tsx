"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { baseballStatAction, checkRotateAction, pickTeamAction, undoStatAction, type SportResult } from "../../sport-actions";
import { ROLE_TEXT, type StatType } from "@/lib/sport-baseball";
import type { BaseballView, BbField } from "@/lib/sport-baseball-server";
import { btn, cx, ui } from "@/lib/ui";

const mmss = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

// Baseball, cote eleve (Sartay 24/12) : mon terrain (roles, score, manche) ; en defense ou au repos, j'encode les stats.
export function BaseballPanel({ sessionId, view, writable, serverNow }: { sessionId: string; view: BaseballView; writable: boolean; serverNow: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = (f: () => Promise<SportResult>) => {
    setMsg(null);
    setBusy(true);
    void (async () => {
      try {
        const r = await f();
        if ("error" in r) setMsg({ ok: false, text: r.error });
        else if (r.info) setMsg({ ok: true, text: r.info });
      } catch {
        setMsg({ ok: false, text: "Pas de réseau ? Réessaie." });
      } finally {
        setBusy(false);
        router.refresh();
      }
    })();
  };

  if (view.round === 0) return <p className={cx(ui.cardPad, ui.muted)}>⚾ Le prof n&apos;a pas encore lancé les terrains : forme ton équipe en attendant.</p>;
  const field = view.fields.find((f) => f.id === view.myField) ?? null;
  return (
    <section className="space-y-3">
      {view.pick && (
        <div className={cx(ui.card, "p-4 space-y-2 border-2 border-accent")}>
          <p className="font-bold">Tu es dans deux équipes : pour laquelle joues-tu ce tour-ci ?</p>
          <div className="flex flex-wrap gap-2">{view.pick.map((t) => <button key={t.id} type="button" disabled={busy || !writable} onClick={() => run(() => pickTeamAction(sessionId, t.id))} className={btn.primary}>{t.label}</button>)}</div>
        </div>
      )}
      {msg && <p className={msg.ok ? ui.alertOk : ui.alertErr}>{msg.text}</p>}
      {field ? <MyField sessionId={sessionId} view={view} field={field} writable={writable} busy={busy} run={run} serverNow={serverNow} /> : !view.pick && <p className={cx(ui.cardPad, ui.muted)}>Ton équipe ne joue pas sur ce tour-ci (ou tu n&apos;as pas encore d&apos;équipe).</p>}
      {view.mine && view.mine.points + view.mine.bats + view.mine.outs + view.mine.catches > 0 && (
        <p className={cx(ui.card, "p-3 text-sm")}>
          <b>Mes stats du cours</b> : {view.mine.points} point{view.mine.points > 1 ? "s" : ""}{view.mine.hr ? ` (dont ${view.mine.hr} home run${view.mine.hr > 1 ? "s" : ""})` : ""} · frappes : {view.mine.bat1} au 1er essai, {view.mine.bat2} au 2e, {view.mine.batMiss} ratée{view.mine.batMiss > 1 ? "s" : ""} · {view.mine.outs} fois éliminé · {view.mine.catches} rattrapé{view.mine.catches > 1 ? "s" : ""} au vol
        </p>
      )}
      <details className={ui.hint}>
        <summary className="cursor-pointer">Tous les terrains (tour {view.round})</summary>
        <ul className="mt-1 space-y-0.5">{view.fields.map((f) => <li key={f.id}>Terrain {f.court} : {f.teams.map((t) => `${ROLE_TEXT[t.role].icon} ${t.label} ${t.score}`).join(" · ")}</li>)}</ul>
      </details>
    </section>
  );
}

function MyField({ sessionId, view, field, writable, busy, run, serverNow }: { sessionId: string; view: BaseballView; field: BbField; writable: boolean; busy: boolean; run: (f: () => Promise<SportResult>) => void; serverNow: number }) {
  const me = field.teams.find((t) => t.id === view.myTeam)!;
  const attack = field.teams.find((t) => t.role === "ATTACK")!;
  const defense = field.teams.find((t) => t.role === "DEFENSE")!;
  const cfg = view.cfg;
  const encode = writable && me.role !== "ATTACK" && !field.ended;
  const stat = (type: StatType, playerId: string, t?: number) => run(() => baseballStatAction(sessionId, field.id, { type, playerId, ...(t !== undefined ? { try: t } : {}) }));
  const on = (t: StatType) => cfg.layers.includes(t);
  return (
    <div className={cx(ui.card, "p-4 space-y-3 border-2", me.role === "ATTACK" ? "border-brand" : "border-sea")}>
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-display font-extrabold text-lg">Terrain {field.court}</h2>
        <span className={cx(ui.chip, ui.chipMuted)}>manche {field.phase + 1}</span>
      </div>
      <div className="grid gap-1.5">
        {field.teams.map((t) => (
          <div key={t.id} className={cx("flex items-center justify-between rounded-xl px-3 py-2", t.id === me.id ? "bg-brand-soft" : "bg-paper")}>
            <span className="font-bold">{ROLE_TEXT[t.role].icon} {t.label}{t.id === me.id ? " (nous)" : ""} <span className="font-normal text-ink-2 text-sm">· {ROLE_TEXT[t.role].name}</span></span>
            <span className="font-display font-extrabold text-xl">{t.score}</span>
          </div>
        ))}
      </div>
      <p className={ui.hint}>Changement {view.triggers}. Cette manche : {field.now.outs} éliminé{field.now.outs > 1 ? "s" : ""}, {field.now.points} point{field.now.points > 1 ? "s" : ""}, {field.now.batters} frappeur{field.now.batters > 1 ? "s" : ""}.</p>
      {cfg.time > 0 && !field.ended && <Countdown key={`${field.id}|${field.phase}`} sessionId={sessionId} matchId={field.id} endsAt={field.since + cfg.time * 60_000} serverNow={serverNow} />}
      {field.ended ? <p className={ui.alertInfo}>Ce terrain est terminé : le prof a refait les groupes.</p> : me.role === "ATTACK" ? (
        <div className="space-y-1">
          <p className="font-bold">🏏 À l&apos;attaque ! Ordre des frappeurs :</p>
          <ol className="text-sm list-decimal pl-5">{attack.players.map((p) => <li key={p.id} className={p.batted ? "text-ink-3 line-through" : ""}>{p.name}</li>)}</ol>
          <p className={ui.hint}>{cfg.tries} essais à la batte : si le dernier est raté, tu lances quand même ton attaque. La défense et l&apos;équipe au repos encodent.</p>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="font-bold">{me.role === "DEFENSE" ? "🧤 En défense" : "📋 Au repos"} : encode ce que fait l&apos;attaque</p>
          {!encode ? <p className={ui.muted}>Le cours est terminé.</p> : (
            <>
              <ul className="space-y-1.5">
                {attack.players.map((p) => (
                  <li key={p.id} className="rounded-xl bg-paper p-2">
                    <p className={cx("text-sm font-bold", p.batted && "text-ink-3")}>{p.name}{p.batted ? " ✓" : ""}</p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {on("BAT") && Array.from({ length: cfg.tries }, (_, i) => i + 1).map((t) => <button key={t} type="button" disabled={busy} onClick={() => stat("BAT", p.id, t)} className={btn.smGhost}>🏏 {t === 1 ? "1er" : `${t}e`} essai</button>)}
                      {on("BAT") && <button type="button" disabled={busy} onClick={() => stat("BAT", p.id, 0)} className={btn.smGhost}>🙈 raté</button>}
                      {on("RUN") && <button type="button" disabled={busy} onClick={() => stat("RUN", p.id)} className={btn.smSuccess}>🏃 Point</button>}
                      {on("HR") && <button type="button" disabled={busy} onClick={() => stat("HR", p.id)} className={btn.smSuccess}>💥 Home run</button>}
                      {on("OUT") && <button type="button" disabled={busy} onClick={() => stat("OUT", p.id)} className={btn.smDanger}>❌ Éliminé</button>}
                    </div>
                  </li>
                ))}
                {attack.players.length === 0 && <li className={ui.muted}>Personne à l&apos;attaque.</li>}
              </ul>
              {on("CATCH") && (
                <div>
                  <p className="text-sm font-bold">🧤 Rattrapé au vol par :</p>
                  <div className="mt-1 flex flex-wrap gap-1">{defense.players.map((p) => <button key={p.id} type="button" disabled={busy} onClick={() => stat("CATCH", p.id)} className={btn.smGhost}>{p.name.split(" ")[0]}</button>)}</div>
                </div>
              )}
              {view.canUndo && <button type="button" disabled={busy} onClick={() => run(() => undoStatAction(sessionId, field.id))} className={btn.smGhost}>↶ Annuler ma dernière saisie</button>}
            </>
          )}
        </div>
      )}
      {field.teams.some((t) => t.undecided.length > 0) && <p className={ui.hint}>Pas encore choisi leur équipe : {field.teams.flatMap((t) => t.undecided).join(", ")}.</p>}
      {field.feed.length > 0 && (
        <details className={ui.hint} open>
          <summary className="cursor-pointer">Dernières actions</summary>
          <ul className="mt-1 space-y-0.5">{field.feed.map((f) => <li key={f.id} className={f.mine ? "font-semibold text-ink-2" : ""}>{f.text}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

// Compte a rebours de la manche (declencheur « au temps ») : a zero, le telephone demande le changement (le serveur verifie).
function Countdown({ sessionId, matchId, endsAt, serverNow }: { sessionId: string; matchId: string; endsAt: number; serverNow: number }) {
  const router = useRouter();
  const skew = useRef(0);
  const [left, setLeft] = useState(endsAt - serverNow);
  const asked = useRef(false);
  useEffect(() => {
    skew.current = serverNow - Date.now();
    const t = setInterval(() => {
      const l = endsAt - (Date.now() + skew.current);
      setLeft(l);
      if (l <= 0 && !asked.current) {
        asked.current = true;
        void checkRotateAction(sessionId, matchId).then(() => router.refresh());
      }
    }, 1000);
    return () => clearInterval(t);
  }, [endsAt, serverNow, sessionId, matchId, router]);
  return <p className={cx("text-center font-display font-extrabold text-2xl", left <= 30_000 ? "text-danger-ink" : "text-ink")}>⏱ {mmss(left)}</p>;
}
