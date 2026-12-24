"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { checkRotateAction, launchBaseballAction, setBaseballConfigAction, setTeamsConfigAction, whistleAction, type SportResult } from "../../eleve/sport-actions";
import { MAX_TEAMS } from "@/lib/sport";
import { PoolBoard } from "./PoolBoard";
import { ROLE_TEXT, STAT_LAYERS, type BaseballConfig, type StatType } from "@/lib/sport-baseball";
import type { BaseballView } from "@/lib/sport-baseball-server";
import { btn, cx, ui } from "@/lib/ui";

const hm = (ms: number) => new Date(ms).toLocaleTimeString("fr-BE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Brussels" });

// Baseball, console du prof (Sartay 24/12) : terrains, declencheurs du changement, couches de stats ; lancer les terrains,
// siffler le changement, suivre les scores et les stats.
export function BaseballStaff({ sessionId, view, teamCount }: { sessionId: string; view: BaseballView; teamCount: number }) {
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
  const set = (patch: Partial<BaseballConfig>) => run(() => setBaseballConfigAction(sessionId, patch));
  const live = view.fields.filter((f) => !f.ended);
  // Un changement du (au temps) que personne n'a encore declenche : la console le fait (une fois par manche).
  const asked = useRef(new Set<string>());
  const dueKey = live.filter((f) => f.due).map((f) => `${f.id}|${f.phase}`).join(",");
  useEffect(() => {
    for (const k of dueKey ? dueKey.split(",") : []) {
      if (asked.current.has(k)) continue;
      asked.current.add(k);
      void checkRotateAction(sessionId, k.split("|")[0]).then(() => router.refresh());
    }
  }, [dueKey, sessionId, router]);
  return (
    <section className="space-y-3">
      <div className={cx(ui.card, "p-3 space-y-3")}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-display font-extrabold text-lg mr-auto">⚾ Terrains {view.round ? `· tour ${view.round}` : ""}</h2>
          {live.length > 0 && <button type="button" disabled={busy} onClick={() => run(() => whistleAction(sessionId, null))} className={btn.accent}>📣 Changement partout</button>}
        </div>
        {msg && <p className={msg.ok ? ui.alertOk : ui.alertErr}>{msg.text}</p>}
        {view.round ? (
          <details>
            <summary className="cursor-pointer text-sm font-bold text-ink-2">🔀 Préparer le tour suivant (équipes, terrains, poules)</summary>
            <div className="mt-2"><PoolsEditor sessionId={sessionId} view={view} teamCount={teamCount} busy={busy} run={run} /></div>
          </details>
        ) : <PoolsEditor sessionId={sessionId} view={view} teamCount={teamCount} busy={busy} run={run} />}
        <Settings cfg={cfg} set={set} busy={busy} />
      </div>

      {view.fields.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {view.fields.map((f) => (
            <div key={f.id} className={cx(ui.card, "p-3 space-y-2", f.ended && "opacity-60")}>
              <div className="flex items-baseline justify-between gap-2">
                <b className="font-display">Terrain {f.court}</b>
                <span className={ui.hint}>manche {f.phase + 1} · depuis {hm(f.since)}</span>
              </div>
              {f.teams.map((t) => (
                <div key={t.id} className="flex items-center justify-between rounded-lg bg-paper px-2 py-1 text-sm">
                  <span>{ROLE_TEXT[t.role].icon} <b>{t.label}</b> <span className="text-ink-3">· {ROLE_TEXT[t.role].name} · {t.players.length} j.</span></span>
                  <b className="text-lg">{t.score}</b>
                </div>
              ))}
              <p className={ui.hint}>Manche : {f.now.outs} élim. · {f.now.points} pt · {f.now.batters} frappeurs{f.due ? <b className="text-warn-ink"> · changement dû ({f.due})</b> : null}</p>
              {f.teams.some((t) => t.undecided.length) && <p className={ui.hint}>À choisir leur équipe : {f.teams.flatMap((t) => t.undecided).join(", ")}</p>}
              {!f.ended && <button type="button" disabled={busy} onClick={() => run(() => whistleAction(sessionId, f.id))} className={btn.smGhost}>📣 Changement</button>}
              {f.feed.length > 0 && <details className={ui.hint}><summary className="cursor-pointer">Dernières actions</summary><ul>{f.feed.map((x) => <li key={x.id}>{hm(x.at)} {x.text}</li>)}</ul></details>}
            </div>
          ))}
        </div>
      )}

      {view.table.length > 0 && (
        <div className={cx(ui.card, "p-3 overflow-x-auto")}>
          <p className="font-bold mb-1">Stats des joueurs (tout le cours)</p>
          <table className="w-full text-sm">
            <thead><tr><th className={ui.th}>Joueur</th><th className={ui.th}>Points</th><th className={ui.th}>Home runs</th><th className={ui.th}>1er essai</th><th className={ui.th}>2e essai</th><th className={ui.th}>Ratées</th><th className={ui.th}>Éliminé</th><th className={ui.th}>Rattrapés</th></tr></thead>
            <tbody>{view.table.map((r) => <tr key={r.id} className={ui.tr}><td className="p-2 font-semibold">{r.name}</td><td className="p-2">{r.s.points}</td><td className="p-2">{r.s.hr}</td><td className="p-2">{r.s.bat1}</td><td className="p-2">{r.s.bat2}</td><td className="p-2">{r.s.batMiss}</td><td className="p-2">{r.s.outs}</td><td className="p-2">{r.s.catches}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Settings({ cfg, set, busy }: { cfg: BaseballConfig; set: (p: Partial<BaseballConfig>) => void; busy: boolean }) {
  const num = (label: string, key: "time" | "outs" | "points" | "batters", unit: string, dflt: number) => {
    const v = cfg[key];
    return (
      <label className="flex items-center gap-1.5 text-sm">
        <input type="checkbox" className={ui.check} checked={v > 0} disabled={busy} onChange={(e) => set({ [key]: e.target.checked ? dflt : 0 })} />
        <span>{label}</span>
        {v > 0 && <input type="number" min={1} max={key === "time" ? 60 : 50} defaultValue={v} key={v} disabled={busy} onBlur={(e) => { const n = Math.round(Number(e.target.value)); if (n > 0 && n !== v) set({ [key]: n }); }} className="w-16 rounded-lg border border-line-2 bg-card px-2 py-1 text-sm" />}
        {v > 0 && <span className="text-ink-3">{unit}</span>}
      </label>
    );
  };
  const step = (label: string, key: "courts" | "tries", lo: number, hi: number) => (
    <label className="flex items-center gap-1.5 text-sm">
      <span className="text-ink-2">{label}</span>
      <button type="button" disabled={busy || cfg[key] <= lo} onClick={() => set({ [key]: cfg[key] - 1 })} className={btn.smGhost}>−</button>
      <b className="w-5 text-center">{cfg[key]}</b>
      <button type="button" disabled={busy || cfg[key] >= hi} onClick={() => set({ [key]: cfg[key] + 1 })} className={btn.smGhost}>＋</button>
    </label>
  );
  const layer = (id: StatType) => cfg.layers.includes(id);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-x-5 gap-y-2">{step("Essais à la batte", "tries", 1, 5)}</div>
      <div>
        <p className={ui.label}>Changement de rôles (attaque → défense → repos) : le premier atteint ; le sifflet marche toujours</p>
        <div className="flex flex-wrap gap-x-5 gap-y-1.5">
          {num("Au temps", "time", "min", 5)}
          {num("Au nombre d'éliminés", "outs", "éliminés", 3)}
          {num("Au nombre de points", "points", "points", 5)}
          {num("Au nombre de frappeurs", "batters", "frappeurs", 6)}
          <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" className={ui.check} checked={cfg.allBat} disabled={busy} onChange={(e) => set({ allBat: e.target.checked })} /> Quand tous les joueurs de l&apos;attaque ont frappé</label>
        </div>
      </div>
      <div>
        <p className={ui.label}>Stats encodées par la défense et l&apos;équipe au repos (couches)</p>
        <div className="flex flex-wrap gap-1.5">
          {STAT_LAYERS.map((l) => <button key={l.id} type="button" disabled={busy} title={l.hint} onClick={() => set({ layers: layer(l.id) ? cfg.layers.filter((x) => x !== l.id) : [...cfg.layers, l.id] })} className={cx(ui.pill, layer(l.id) ? ui.pillOn : ui.pillOff)}>{l.icon} {l.name}</button>)}
        </div>
      </div>
    </div>
  );
}

// Les terrains (poules) du prochain tour (Sartay 24/12 : « je dois choisir moi-meme le nombre d'equipes et le nombre de terrains
// (pools) ») : nombre d'equipes et de terrains cote a cote, apercu de la repartition, modifiable a la main (toucher une equipe
// puis une autre pour les echanger, ou un terrain pour l'y mettre) avant de lancer.
function PoolsEditor({ sessionId, view, teamCount, busy, run }: { sessionId: string; view: BaseballView; teamCount: number; busy: boolean; run: (f: () => Promise<SportResult>) => void }) {
  const sig = `${view.round}|${view.cfg.courts}|${view.ready.map((t) => t.id).join(",")}`;
  const [state, setState] = useState<{ sig: string; layout: string[][] | null }>({ sig, layout: null });
  // Les equipes ou le nombre de terrains ont change : on repart de la repartition automatique.
  if (state.sig !== sig) setState({ sig, layout: null });
  const layout = state.sig === sig && state.layout ? state.layout : view.preview;
  const label = (id: string) => view.ready.find((t) => t.id === id)?.label ?? "?";
  const size = (id: string) => view.ready.find((t) => t.id === id)?.players ?? 0;
  const put = (next: string[][]) => setState({ sig, layout: next });
  const short = layout.some((g) => g.length < 2);
  const setTeams = (n: number) => run(() => setTeamsConfigAction(sessionId, { teams: n }));
  const setCourts = (n: number) => run(() => setBaseballConfigAction(sessionId, { courts: n }));
  const stepper = (label: string, v: number, lo: number, hi: number, on: (n: number) => void) => (
    <label className="flex items-center gap-1.5 text-sm">
      <span className="text-ink-2">{label}</span>
      <button type="button" disabled={busy || v <= lo} onClick={() => on(v - 1)} className={btn.smGhost}>−</button>
      <b className="w-5 text-center">{v}</b>
      <button type="button" disabled={busy || v >= hi} onClick={() => on(v + 1)} className={btn.smGhost}>＋</button>
    </label>
  );
  const fewer = layout.length < view.cfg.courts;
  return (
    <div className={cx(ui.inset, "p-3 space-y-2")}>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <b className="text-sm">{view.round ? `Tour ${view.round + 1}` : "Les terrains"}</b>
        {stepper("Équipes", teamCount, 2, MAX_TEAMS, setTeams)}
        {stepper("Terrains (poules)", view.cfg.courts, 1, 8, setCourts)}
        {state.layout && <button type="button" onClick={() => put(view.preview)} className={btn.smGhost}>↺ Répartition automatique</button>}
      </div>
      {view.ready.length < 2 ? <p className={ui.muted}>Il faut au moins deux équipes avec des joueurs.</p> : (
        <>
          <PoolBoard groups={layout} title={(i) => `Terrain ${i + 1}`} label={label} sub={(id) => `(${size(id)})`} onChange={(g) => put(g)} />
          {(fewer || layout.some((g) => g.length > 3)) && <p className={ui.hint}>{fewer ? `Seulement ${layout.length} terrain${layout.length > 1 ? "s" : ""} : il faut au moins deux équipes par terrain.` : ""}{layout.some((g) => g.length > 3) ? " À 4 équipes ou plus sur un terrain : une en attaque, une en défense, les autres au repos." : ""}</p>}
          {short && <p className={ui.alertErr}>Un terrain a moins de deux équipes.</p>}
          <button type="button" disabled={busy || short} onClick={() => { if (!view.round || confirm("Lancer ce nouveau tour ? Les terrains en cours s'arrêtent (leurs stats restent).")) run(() => launchBaseballAction(sessionId, layout)); }} className={view.round ? btn.ghost : btn.primary}>{view.round ? "🔀 Lancer ce nouveau tour" : "▶️ Lancer ces terrains"}</button>
        </>
      )}
    </div>
  );
}
