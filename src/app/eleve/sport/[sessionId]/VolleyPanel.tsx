"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { pickTeamAction, volleyConfirmAction, volleyMvpAction, volleyResultAction, volleyScoreAction, volleyTimeAction, type SportResult } from "../../sport-actions";
import type { VMatchView, VolleyView } from "@/lib/sport-volley-server";
import { btn, cx, ui } from "@/lib/ui";

const mmss = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const STATUS: Record<VMatchView["status"], string> = { LIVE: "en cours", ENDED: "fini : résultat à encoder", PENDING: "résultat à confirmer", DISPUTED: "désaccord : le prof tranche", VALIDATED: "résultat validé" };

// Volley, cote eleve (Sartay 24/12) : mon match (ou celui que j'arbitre), le score en direct, le resultat a encoder ou a
// confirmer, les votes MVP, mon ELO.
export function VolleyPanel({ sessionId, meId, view, writable, serverNow }: { sessionId: string; meId: string; view: VolleyView; writable: boolean; serverNow: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = (f: () => Promise<SportResult>, after?: () => void) => {
    setMsg(null);
    setBusy(true);
    void (async () => {
      try {
        const r = await f();
        if ("error" in r) setMsg({ ok: false, text: r.error });
        else { if (r.info) setMsg({ ok: true, text: r.info }); after?.(); }
      } catch {
        setMsg({ ok: false, text: "Pas de réseau ? Réessaie." });
      } finally {
        setBusy(false);
        router.refresh();
      }
    })();
  };
  const elo = view.elo;
  if (view.round === 0) return (
    <section className="space-y-2">
      <p className={cx(ui.cardPad, ui.muted)}>🏐 Le prof n&apos;a pas encore lancé les matchs : forme ton équipe en attendant.</p>
      {elo && elo.games > 0 && <p className={ui.hint}>Mon ELO volley : <b>{elo.rating}</b> ({elo.games} match{elo.games > 1 ? "s" : ""}).</p>}
    </section>
  );
  const m = view.matches.find((x) => x.id === view.mine?.match) ?? null;
  return (
    <section className="space-y-3">
      {view.pick && (
        <div className={cx(ui.card, "p-4 space-y-2 border-2 border-accent")}>
          <p className="font-bold">Tes deux équipes jouent l&apos;une contre l&apos;autre : pour laquelle joues-tu ?</p>
          <div className="flex flex-wrap gap-2">{view.pick.map((t) => <button key={t.id} type="button" disabled={busy || !writable} onClick={() => run(() => pickTeamAction(sessionId, t.id))} className={btn.primary}>{t.label}</button>)}</div>
        </div>
      )}
      {msg && <p className={msg.ok ? ui.alertOk : ui.alertErr}>{msg.text}</p>}
      {m && view.mine ? <MyMatch key={`${m.id}|${m.status}|${m.live.join("-")}|${m.result ? `${m.result.a}-${m.result.b}` : ""}`} sessionId={sessionId} meId={meId} view={view} m={m} team={view.mine.team} referee={view.mine.referee} myVote={view.mine.myVote} writable={writable} busy={busy} run={run} serverNow={serverNow} /> : (
        <p className={cx(ui.cardPad, ui.muted)}>{view.rest.length ? "Ton équipe est au repos cette ronde (ou tu n'as pas encore d'équipe)." : "Tu n'as pas encore d'équipe."}</p>
      )}
      {elo && <p className={cx(ui.card, "p-3 text-sm")}>Mon ELO volley : <b className="text-lg">{elo.rating}</b>{elo.last !== null && <span className={elo.last >= 0 ? "text-success-ink" : "text-danger-ink"}> ({elo.last >= 0 ? "+" : ""}{Math.round(elo.last)} au dernier match)</span>} · {elo.games} match{elo.games > 1 ? "s" : ""}</p>}
      <details className={ui.hint}>
        <summary className="cursor-pointer">Tous les matchs (ronde {view.round})</summary>
        <ul className="mt-1 space-y-0.5">
          {view.matches.map((x) => <li key={x.id}>Terrain {x.court}{x.title ? ` (${x.title})` : ""} : {x.a.label} {x.result ? `${x.result.a}-${x.result.b}` : x.status === "LIVE" ? `${x.live[0]}-${x.live[1]}` : "–"} {x.b.label}{x.ref ? ` · arbitre ${x.ref.label}` : ""} · {STATUS[x.status]}</li>)}
          {view.rest.length > 0 && <li>Au repos : {view.rest.map((t) => t.label).join(", ")}</li>}
        </ul>
      </details>
      {view.champ && (
        <details className={ui.hint} open>
          <summary className="cursor-pointer">Classement des poules</summary>
          {view.champ.pools.map((p) => <div key={p.name} className="mt-1"><b>{p.name}</b>{p.standings.length ? <ol className="list-decimal pl-5">{p.standings.map((x) => <li key={x.label}>{x.label} : {x.pts} pt{x.pts > 1 ? "s" : ""} ({x.won} V, {x.draws} N, {x.lost} D, {x.diff >= 0 ? "+" : ""}{x.diff})</li>)}</ol> : <span> : pas encore de résultat.</span>}</div>)}
        </details>
      )}
      {!view.champ && view.standings.length > 0 && (
        <details className={ui.hint}>
          <summary className="cursor-pointer">Classement des équipes du cours</summary>
          <ol className="mt-1 list-decimal pl-5">{view.standings.map((x) => <li key={x.label}>{x.label} : {x.pts} pt{x.pts > 1 ? "s" : ""} ({x.won} V, {x.draws} N, {x.lost} D, {x.diff >= 0 ? "+" : ""}{x.diff})</li>)}</ol>
        </details>
      )}
    </section>
  );
}

function MyMatch({ sessionId, meId, view, m, team, referee, myVote, writable, busy, run, serverNow }: { sessionId: string; meId: string; view: VolleyView; m: VMatchView; team: string | null; referee: boolean; myVote: { own: string | null; opp: string | null } | null; writable: boolean; busy: boolean; run: (f: () => Promise<SportResult>, after?: () => void) => void; serverNow: number }) {
  const cfg = view.cfg;
  const live = m.status === "LIVE";
  const canScore = writable && live && cfg.layers.includes("LIVE") && (referee || (!m.ref && !!team));
  const score = (side: 0 | 1, delta: 1 | -1) => run(() => volleyScoreAction(sessionId, m.id, side, delta));
  const mineSide = team === m.a.id ? m.a : team === m.b.id ? m.b : null;
  const otherSide = mineSide ? (mineSide.id === m.a.id ? m.b : m.a) : null;
  const [sa, setSa] = useState(String(m.result?.a ?? m.live[0]));
  const [sb, setSb] = useState(String(m.result?.b ?? m.live[1]));
  const [fix, setFix] = useState(false);
  const resultForm = (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); run(() => volleyResultAction(sessionId, m.id, Number(sa), Number(sb)), () => setFix(false)); }}>
      <label className="text-xs">{m.a.label}<input inputMode="numeric" value={sa} onChange={(e) => setSa(e.target.value.replace(/\D/g, ""))} className="block w-16 rounded-lg border border-line-2 bg-card px-2 py-2 text-lg font-bold text-center" /></label>
      <span className="pb-2 font-bold">–</span>
      <label className="text-xs">{m.b.label}<input inputMode="numeric" value={sb} onChange={(e) => setSb(e.target.value.replace(/\D/g, ""))} className="block w-16 rounded-lg border border-line-2 bg-card px-2 py-2 text-lg font-bold text-center" /></label>
      <button type="submit" disabled={busy || sa === "" || sb === ""} className={btn.primary}>Envoyer le résultat</button>
    </form>
  );
  return (
    <div className={cx(ui.card, "p-4 space-y-3 border-2", referee ? "border-sea" : "border-brand")}>
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-display font-extrabold text-lg">Terrain {m.court}{m.title ? ` · ${m.title}` : ""}{referee ? " · 🧑‍⚖️ tu arbitres" : ""}</h2>
        <span className={cx(ui.chip, m.status === "VALIDATED" ? ui.chipOk : m.status === "DISPUTED" ? ui.chipErr : ui.chipMuted)}>{STATUS[m.status]}</span>
      </div>
      <p className={ui.hint}>{view.champ ? `Championnat · ronde ${view.champ.round}/${view.champ.total}` : view.cfg.mode === "LADDER" ? `Enfer-Paradis · ronde ${view.round} : le gagnant monte d'un terrain, le perdant descend` : `Ronde ${view.round}`} · {view.formatText}{m.ref && !referee ? ` · arbitre : ${m.ref.label}` : ""}</p>
      {m.handicap.length > 0 && <div className={cx(ui.alertInfo, "space-y-0.5")}><p className="font-bold">⚖️ Handicap</p>{m.handicap.map((h) => <p key={h}>{h}</p>)}</div>}
      {cfg.format === "TIME" && live && <Countdown key={m.id} sessionId={sessionId} endsAt={m.createdAt + cfg.minutes * 60_000} serverNow={serverNow} />}
      {[m.a, m.b].map((t, i) => (
        <div key={t.id} className={cx("rounded-xl px-3 py-2", t.id === team ? "bg-brand-soft" : "bg-paper")}>
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold">{t.label}{t.id === team ? " (nous)" : ""} <span className="font-normal text-ink-3 text-xs">· force {t.force}</span></span>
            <span className="flex items-center gap-1.5">
              {canScore && <button type="button" disabled={busy} onClick={() => score(i as 0 | 1, -1)} className={btn.smGhost} aria-label="moins un">−1</button>}
              <span className="font-display font-extrabold text-2xl w-10 text-center">{m.result ? (i === 0 ? m.result.a : m.result.b) : m.live[i]}</span>
              {canScore && <button type="button" disabled={busy} onClick={() => score(i as 0 | 1, 1)} className={btn.smSuccess} aria-label="plus un">+1</button>}
            </span>
          </div>
          <p className="text-xs text-ink-2 mt-0.5">{t.players.map((p) => p.name).join(", ") || "—"}</p>
        </div>
      ))}
      {live && !canScore && <p className={ui.hint}>{m.ref ? "L'arbitre compte les points." : "Le prof siffle la fin du match."} Ensuite, on encode le résultat.</p>}
      {writable && (team || referee) && (
        m.status === "ENDED" ? (<div className="space-y-1"><p className="font-bold">Résultat du match</p>{resultForm}</div>)
        : m.status === "PENDING" && m.result ? (
          m.result.byTeam === team ? <p className={ui.alertInfo}>Résultat envoyé ({m.result.a}-{m.result.b}) : l&apos;autre équipe doit le confirmer.</p> : (
            <div className="space-y-2">
              <p className={ui.alertWarn}>{m.result.byName} a encodé <b>{m.result.a}-{m.result.b}</b>. C&apos;est juste ?</p>
              <div className="flex gap-2">
                <button type="button" disabled={busy} onClick={() => run(() => volleyConfirmAction(sessionId, m.id))} className={btn.success}>✅ C&apos;est juste</button>
                <button type="button" disabled={busy} onClick={() => setFix(!fix)} className={btn.ghost}>✏️ Corriger</button>
              </div>
              {fix && resultForm}
            </div>
          )
        ) : m.status === "DISPUTED" ? (<div className="space-y-1"><p className={ui.alertErr}>Les deux équipes ne sont pas d&apos;accord : le prof tranche (ou corrigez ensemble).</p>{resultForm}</div>) : null
      )}
      {mineSide && otherSide && !live && cfg.layers.includes("MVP") && writable && <MvpVote sessionId={sessionId} meId={meId} m={m} mine={mineSide} other={otherSide} myVote={myVote} busy={busy} run={run} />}
    </div>
  );
}

function MvpVote({ sessionId, meId, m, mine, other, myVote, busy, run }: { sessionId: string; meId: string; m: VMatchView; mine: VMatchView["a"]; other: VMatchView["a"]; myVote: { own: string | null; opp: string | null } | null; busy: boolean; run: (f: () => Promise<SportResult>, after?: () => void) => void }) {
  const [own, setOwn] = useState(myVote?.own ?? "");
  const [opp, setOpp] = useState(myVote?.opp ?? "");
  const mates = mine.players.filter((p) => p.id !== meId);
  return (
    <div className={cx(ui.inset, "p-3 space-y-2")}>
      <p className="font-bold">⭐ Les MVP du match {myVote ? <span className="font-normal text-success-ink text-sm">· vote envoyé (tu peux le changer)</span> : null}</p>
      <label className="block text-sm">MVP de mon équipe
        <select value={own} onChange={(e) => setOwn(e.target.value)} className={cx(ui.input, "mt-1")}><option value="">— choisis —</option>{mates.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      </label>
      <label className="block text-sm">MVP de {other.label}
        <select value={opp} onChange={(e) => setOpp(e.target.value)} className={cx(ui.input, "mt-1")}><option value="">— choisis —</option>{other.players.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      </label>
      <button type="button" disabled={busy || !own || !opp} onClick={() => run(() => volleyMvpAction(sessionId, m.id, own, opp))} className={btn.primary}>Voter</button>
      {m.mvp && <p className={ui.hint}>En tête des votes : {m.mvp.names.join(", ")} ({m.mvp.votes} voix).</p>}
    </div>
  );
}

function Countdown({ sessionId, endsAt, serverNow }: { sessionId: string; endsAt: number; serverNow: number }) {
  const router = useRouter();
  const skew = useRef(0);
  const asked = useRef(false);
  const [left, setLeft] = useState(endsAt - serverNow);
  useEffect(() => {
    skew.current = serverNow - Date.now();
    const t = setInterval(() => {
      const l = endsAt - (Date.now() + skew.current);
      setLeft(l);
      if (l <= 0 && !asked.current) { asked.current = true; void volleyTimeAction(sessionId).then(() => router.refresh()); }
    }, 1000);
    return () => clearInterval(t);
  }, [endsAt, serverNow, sessionId, router]);
  return <p className={cx("text-center font-display font-extrabold text-2xl", left <= 30_000 ? "text-danger-ink" : "text-ink")}>⏱ {mmss(left)}</p>;
}
