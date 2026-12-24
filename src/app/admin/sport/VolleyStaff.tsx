"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { launchVolleyAction, launchVolleyRoundAction, setTeamsConfigAction, setVolleyConfigAction, volleyResultAction, volleyWhistleAction, type SportResult } from "../../eleve/sport-actions";
import { MAX_TEAMS } from "@/lib/sport";
import { PoolBoard } from "./PoolBoard";
import { checkLayout, FORMATS, MODES, POOL_NAMES, VOLLEY_LAYERS, type HandicapMode, type VolleyConfig, type VolleyFormat } from "@/lib/sport-volley";
import type { VMatchView, VolleyView } from "@/lib/sport-volley-server";
import { btn, cx, ui } from "@/lib/ui";

const STATUS: Record<VMatchView["status"], { text: string; chip: string }> = {
  LIVE: { text: "en cours", chip: ui.chipSea },
  ENDED: { text: "fini · résultat attendu", chip: ui.chipWarn },
  PENDING: { text: "à confirmer par l'autre équipe", chip: ui.chipWarn },
  DISPUTED: { text: "désaccord", chip: ui.chipErr },
  VALIDATED: { text: "validé", chip: ui.chipOk },
};

// Volley, console du prof (Sartay 24/12) : terrains, format, couches ; lancer une ronde, siffler, trancher un resultat,
// voir les MVP et l'ELO des joueurs.
export function VolleyStaff({ sessionId, view, teamCount }: { sessionId: string; view: VolleyView; teamCount: number }) {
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
        setMsg({ ok: false, text: "Pas de réseau ? Réessayez." });
      } finally {
        setBusy(false);
        router.refresh();
      }
    })();
  };
  const cfg = view.cfg;
  const set = (patch: Partial<VolleyConfig>) => run(() => setVolleyConfigAction(sessionId, patch));
  const live = view.matches.filter((m) => m.status === "LIVE");
  return (
    <section className="space-y-3">
      <div className={cx(ui.card, "p-3 space-y-3")}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-display font-extrabold text-lg mr-auto">🏐 Matchs {view.round ? `· ronde ${view.round}` : ""}</h2>
          {view.round > 0 && <button type="button" disabled={busy || (!!view.champ && view.champ.round >= view.champ.total)} onClick={() => { if (!live.length || confirm("Lancer la ronde suivante ? Les matchs en cours s'arrêtent.")) run(() => launchVolleyRoundAction(sessionId)); }} className={live.length ? btn.ghost : btn.primary}>{cfg.mode === "LADDER" ? "▶️ Ronde suivante (on monte, on descend)" : view.champ ? (view.champ.round >= view.champ.total ? "🏆 Championnat terminé" : `▶️ Ronde ${view.champ.round + 1}/${view.champ.total}`) : "▶️ Ronde suivante"}</button>}
          {live.length > 0 && <button type="button" disabled={busy} onClick={() => run(() => volleyWhistleAction(sessionId, null))} className={btn.accent}>📣 Fin des matchs</button>}
        </div>
        {msg && <p className={msg.ok ? ui.alertOk : ui.alertErr}>{msg.text}</p>}
        {view.round ? (
          <details>
            <summary className="cursor-pointer text-sm font-bold text-ink-2">🔄 Changer l&apos;organisation (équipes, terrains, poules) et recommencer</summary>
            <div className="mt-2"><Organizer sessionId={sessionId} view={view} teamCount={teamCount} busy={busy} run={run} set={set} /></div>
          </details>
        ) : <Organizer sessionId={sessionId} view={view} teamCount={teamCount} busy={busy} run={run} set={set} />}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" className={ui.check} checked={cfg.referees} disabled={busy} onChange={(e) => set({ referees: e.target.checked })} /> Les équipes au repos arbitrent</label>
          </div>
          <div>
            <p className={ui.label}>Format des matchs (pour les prochaines rondes)</p>
            <div className="flex flex-wrap gap-1.5">
              {FORMATS.map((f) => <button key={f.id} type="button" disabled={busy} title={f.hint} onClick={() => set({ format: f.id as VolleyFormat })} className={cx(ui.pill, cfg.format === f.id ? ui.pillOn : ui.pillOff)}>{f.name}</button>)}
              {(cfg.format === "POINTS" || cfg.format === "FIRST") && <NumberField label="points" value={cfg.points} min={3} max={50} onSet={(n) => set({ points: n })} busy={busy} />}
              {cfg.format === "TIME" && <NumberField label="minutes" value={cfg.minutes} min={1} max={60} onSet={(n) => set({ minutes: n })} busy={busy} />}
            </div>
          </div>
          <div>
            <p className={ui.label}>Handicap selon l&apos;écart d&apos;ELO des deux équipes (pour les prochaines rondes)</p>
            <div className="flex flex-wrap items-center gap-1.5">
              {([["NONE", "Sans handicap"], ["POINTS", "⚖️ Points d'avance"], ["RULES", "⚖️ Règles"]] as [HandicapMode, string][]).map(([id, name]) => <button key={id} type="button" disabled={busy} onClick={() => set({ handicap: id })} className={cx(ui.pill, cfg.handicap === id ? ui.pillOn : ui.pillOff)}>{name}</button>)}
              {cfg.handicap === "POINTS" && <NumberField label="ELO d'écart par point d'avance (6 max.)" value={cfg.perPoint} min={5} max={200} onSet={(n) => set({ perPoint: n })} busy={busy} />}
              {cfg.handicap === "RULES" && <NumberField label="ELO d'écart par marche" value={cfg.step} min={10} max={300} onSet={(n) => set({ step: n })} busy={busy} />}
            </div>
            {cfg.handicap === "RULES" && <p className={ui.hint}>1 marche : la moins forte peut arrêter la balle sur le service adverse · 2 : une fois par échange, et la plus forte perd 1 point par service raté · 3 : deux fois par échange · 4 : la plus forte joue avec un joueur de moins (deux à 6 marches, jamais sous 2).</p>}
          </div>
          <div>
            <p className={ui.label}>Couches</p>
            <div className="flex flex-wrap gap-1.5">{VOLLEY_LAYERS.map((l) => { const on = cfg.layers.includes(l.id); return <button key={l.id} type="button" disabled={busy} title={l.hint} onClick={() => set({ layers: on ? cfg.layers.filter((x) => x !== l.id) : [...cfg.layers, l.id] })} className={cx(ui.pill, on ? ui.pillOn : ui.pillOff)}>{l.name}</button>; })}</div>
          </div>
        </div>
      </div>

      {view.matches.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {view.matches.map((m) => <MatchCard key={`${m.id}|${m.status}|${m.result?.a}-${m.result?.b}`} sessionId={sessionId} m={m} busy={busy} run={run} />)}
        </div>
      )}
      {view.rest.length > 0 && <p className={ui.hint}>Au repos cette ronde : {view.rest.map((t) => t.label).join(", ")}.</p>}

      {view.champ && (
        <div className={cx(ui.card, "p-3 space-y-2")}>
          <p className="font-bold">🏆 Championnat · ronde {view.champ.round}/{view.champ.total}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {view.champ.pools.map((p) => (
              <div key={p.name}>
                <p className="text-sm font-bold">{p.name}</p>
                {p.standings.length ? <table className="w-full text-sm"><tbody>{p.standings.map((x, i) => <tr key={x.label} className={ui.tr}><td className="p-1">{i + 1}</td><td className="p-1 font-semibold">{x.label}</td><td className="p-1 font-bold">{x.pts} pts</td><td className="p-1 text-ink-3">{x.won}V {x.draws}N {x.lost}D · {x.diff >= 0 ? "+" : ""}{x.diff}</td></tr>)}</tbody></table> : <p className={ui.hint}>Pas encore de résultat validé.</p>}
              </div>
            ))}
          </div>
        </div>
      )}
      {!view.champ && view.standings.length > 0 && (
        <details className={cx(ui.card, "p-3")} open>
          <summary className="cursor-pointer font-bold">Classement des équipes du cours</summary>
          <table className="w-full text-sm mt-2">
            <thead><tr><th className={ui.th}>#</th><th className={ui.th}>Équipe</th><th className={ui.th}>Pts</th><th className={ui.th}>J</th><th className={ui.th}>V</th><th className={ui.th}>N</th><th className={ui.th}>D</th><th className={ui.th}>Diff.</th></tr></thead>
            <tbody>{view.standings.map((x, i) => <tr key={x.label} className={ui.tr}><td className="p-2">{i + 1}</td><td className="p-2 font-semibold">{x.label}</td><td className="p-2 font-bold">{x.pts}</td><td className="p-2">{x.played}</td><td className="p-2">{x.won}</td><td className="p-2">{x.draws}</td><td className="p-2">{x.lost}</td><td className="p-2">{x.diff >= 0 ? "+" : ""}{x.diff}</td></tr>)}</tbody>
          </table>
          <p className={ui.hint}>Victoire 3 points, égalité 1. Matchs au résultat validé.</p>
        </details>
      )}
      {view.table.length > 0 && (
        <details className={cx(ui.card, "p-3")}>
          <summary className="cursor-pointer font-bold">Classement ELO volley des élèves du cours · {view.table.length}</summary>
          <p className={ui.hint}>Départ : les garçons selon leur tier de badminton (1 = 1100, 2 = 1050, 3 = 1000, 4 = 950, 5 = 900), les filles et les garçons sans badminton à 1000.</p>
          <table className="w-full text-sm mt-2">
            <thead><tr><th className={ui.th}>#</th><th className={ui.th}>Joueur</th><th className={ui.th}>ELO</th><th className={ui.th}>Matchs</th><th className={ui.th}>V</th><th className={ui.th}>N</th><th className={ui.th}>D</th><th className={ui.th}>Départ</th></tr></thead>
            <tbody>{view.table.map((r, i) => <tr key={r.id} className={ui.tr}><td className="p-2">{i + 1}</td><td className="p-2 font-semibold">{r.name}</td><td className="p-2 font-bold">{r.rating}</td><td className="p-2">{r.games}</td><td className="p-2">{r.won}</td><td className="p-2">{r.draws}</td><td className="p-2">{r.lost}</td><td className="p-2 text-ink-3">{r.start}{r.tier ? ` (tier ${r.tier})` : ""}</td></tr>)}</tbody>
          </table>
        </details>
      )}
    </section>
  );
}

function NumberField({ label, value, min, max, onSet, busy }: { label: string; value: number; min: number; max: number; onSet: (n: number) => void; busy: boolean }) {
  return (
    <label className="flex items-center gap-1 text-sm">
      <input type="number" min={min} max={max} defaultValue={value} key={value} disabled={busy} onBlur={(e) => { const n = Math.round(Number(e.target.value)); if (n >= min && n <= max && n !== value) onSet(n); }} className="w-16 rounded-lg border border-line-2 bg-card px-2 py-1 text-sm" />
      <span className="text-ink-3">{label}</span>
    </label>
  );
}

function MatchCard({ sessionId, m, busy, run }: { sessionId: string; m: VMatchView; busy: boolean; run: (f: () => Promise<SportResult>) => void }) {
  const [a, setA] = useState(String(m.result?.a ?? m.live[0]));
  const [b, setB] = useState(String(m.result?.b ?? m.live[1]));
  const st = STATUS[m.status];
  return (
    <div className={cx(ui.card, "p-3 space-y-2")}>
      <div className="flex items-baseline justify-between gap-2">
        <b className="font-display">Terrain {m.court}{m.title ? <span className="font-normal text-ink-2"> · {m.title}</span> : null}</b>
        <span className={cx(ui.chip, st.chip)}>{st.text}</span>
      </div>
      {[m.a, m.b].map((t, i) => (
        <div key={t.id} className="flex items-center justify-between rounded-lg bg-paper px-2 py-1 text-sm">
          <span><b>{t.label}</b> <span className="text-ink-3">· {t.players.length} j. · force {t.force}</span></span>
          <b className="text-lg">{m.result ? (i === 0 ? m.result.a : m.result.b) : m.live[i]}</b>
        </div>
      ))}
      <p className={ui.hint}>{m.ref ? `Arbitre : ${m.ref.label}. ` : ""}{m.result ? `Résultat encodé par ${m.result.byName}. ` : ""}{m.mvp ? `⭐ MVP : ${m.mvp.names.join(", ")} (${m.mvp.votes} voix, ${m.voters} votant${m.voters > 1 ? "s" : ""}).` : m.voters ? `${m.voters} vote${m.voters > 1 ? "s" : ""} MVP.` : ""}</p>
      {m.handicap.length > 0 && <p className="text-xs text-brand-ink">⚖️ {m.handicap.join(" ")}</p>}
      {m.status === "LIVE" && <button type="button" disabled={busy} onClick={() => run(() => volleyWhistleAction(sessionId, m.id))} className={btn.smGhost}>📣 Fin de ce match</button>}
      <form className="flex flex-wrap items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); run(() => volleyResultAction(sessionId, m.id, Number(a), Number(b))); }}>
        <input inputMode="numeric" value={a} onChange={(e) => setA(e.target.value.replace(/\D/g, ""))} className="w-12 rounded-lg border border-line-2 bg-card px-2 py-1 text-center" aria-label={m.a.label} />
        <span>–</span>
        <input inputMode="numeric" value={b} onChange={(e) => setB(e.target.value.replace(/\D/g, ""))} className="w-12 rounded-lg border border-line-2 bg-card px-2 py-1 text-center" aria-label={m.b.label} />
        <button type="submit" disabled={busy || a === "" || b === ""} className={btn.smPrimary}>{m.status === "VALIDATED" ? "Corriger" : "Valider ce résultat"}</button>
      </form>
    </div>
  );
}

// Organisation (Sartay 24/12 : « choisir le nombre de terrains ou le nombre d'equipes ; des poules, des drag n drop, des championnats ») :
// nombre d'equipes et de terrains, Enfer-Paradis / rondes de niveau / championnat par poules, et la disposition de depart a la main.
function Organizer({ sessionId, view, teamCount, busy, run, set }: { sessionId: string; view: VolleyView; teamCount: number; busy: boolean; run: (f: () => Promise<SportResult>) => void; set: (p: Partial<VolleyConfig>) => void }) {
  const cfg = view.cfg;
  const sig = `${cfg.mode}|${cfg.courts}|${cfg.pools}|${cfg.poolKind}|${view.ready.map((t) => t.id).join(",")}`;
  const [state, setState] = useState<{ sig: string; layout: string[][] | null }>({ sig, layout: null });
  if (state.sig !== sig) setState({ sig, layout: null });
  const layout = state.sig === sig && state.layout ? state.layout : view.auto;
  const champ = cfg.mode === "CHAMP";
  const fields = champ ? layout.length : layout.length - 1;
  const label = (id: string) => view.ready.find((t) => t.id === id)?.label ?? "?";
  const sub = (id: string) => { const t = view.ready.find((x) => x.id === id); return t ? `${t.players} j. · ${t.force}` : ""; };
  const title = (i: number) => champ ? `Poule ${POOL_NAMES[i] ?? i + 1}` : i === fields ? (cfg.mode === "LADDER" ? "En attente (entrent à l'Enfer)" : "Au repos") : `Terrain ${i + 1}${cfg.mode === "LADDER" && fields > 1 && i === 0 ? " · 😇 Paradis" : cfg.mode === "LADDER" && fields > 1 && i === fields - 1 ? " · 🔥 Enfer" : ""}`;
  const bad = checkLayout(cfg.mode, layout, view.ready.map((t) => t.id), cfg.courts);
  const stepper = (lab: string, v: number, lo: number, hi: number, on: (n: number) => void) => (
    <label className="flex items-center gap-1.5 text-sm">
      <span className="text-ink-2">{lab}</span>
      <button type="button" disabled={busy || v <= lo} onClick={() => on(v - 1)} className={btn.smGhost}>−</button>
      <b className="w-5 text-center">{v}</b>
      <button type="button" disabled={busy || v >= hi} onClick={() => on(v + 1)} className={btn.smGhost}>＋</button>
    </label>
  );
  return (
    <div className={cx(ui.inset, "p-3 space-y-2")}>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        {stepper("Équipes", teamCount, 2, MAX_TEAMS, (n) => run(() => setTeamsConfigAction(sessionId, { teams: n })))}
        {stepper("Terrains", cfg.courts, 1, 8, (n) => set({ courts: n }))}
        {champ && stepper("Poules", Math.min(cfg.pools, cfg.courts), 1, cfg.courts, (n) => set({ pools: n }))}
        {state.layout && <button type="button" onClick={() => setState({ sig, layout: null })} className={btn.smGhost}>↺ Disposition automatique</button>}
      </div>
      <div className="flex flex-wrap gap-1.5">{MODES.map((m) => <button key={m.id} type="button" disabled={busy} title={m.hint} onClick={() => set({ mode: m.id })} className={cx(ui.pill, cfg.mode === m.id ? ui.pillOn : ui.pillOff)}>{m.name}</button>)}</div>
      <p className={ui.hint}>{MODES.find((m) => m.id === cfg.mode)?.hint} Équipes prêtes : {view.ready.length} (au moins {view.minPlayers} joueur{view.minPlayers > 1 ? "s" : ""}).</p>
      {champ && (
        <div className="flex flex-wrap gap-1.5">
          {([["LEVEL", "Poules de niveau"], ["MIXED", "Poules équilibrées"]] as const).map(([id, n]) => <button key={id} type="button" disabled={busy} onClick={() => set({ poolKind: id })} className={cx(ui.pill, cfg.poolKind === id ? ui.pillOn : ui.pillOff)}>{n}</button>)}
          {([[1, "Aller"], [2, "Aller-retour"]] as const).map(([id, n]) => <button key={id} type="button" disabled={busy} onClick={() => set({ legs: id })} className={cx(ui.pill, cfg.legs === id ? ui.pillOn : ui.pillOff)}>{n}</button>)}
        </div>
      )}
      {view.ready.length < 2 ? <p className={ui.muted}>Il faut au moins deux équipes prêtes.</p> : (
        <>
          <PoolBoard groups={layout} title={title} label={label} sub={sub} onChange={(g) => setState({ sig, layout: g })} bad={(i, g) => (champ ? g.length < 2 : i < fields && g.length !== 2)} />
          {bad && <p className={ui.alertErr}>{bad}</p>}
          <button type="button" disabled={busy || !!bad} onClick={() => { if (!view.round || confirm("Recommencer avec cette organisation ? Les matchs en cours s'arrêtent (leurs résultats restent).")) run(() => launchVolleyAction(sessionId, layout)); }} className={view.round ? btn.ghost : btn.primary}>{view.round ? "🔄 Lancer cette organisation" : champ ? "▶️ Lancer le championnat" : cfg.mode === "LADDER" ? "▶️ Lancer l'Enfer-Paradis" : "▶️ Lancer la 1re ronde"}</button>
        </>
      )}
    </div>
  );
}
