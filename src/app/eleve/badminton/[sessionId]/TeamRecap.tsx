"use client";

import type { PairingStatus } from "@/lib/badminton-tournament";
import { cx, ui } from "@/lib/ui";

// Recap de mon equipe (Sartay 30/11 : « un onglet recap des matchs et enjeu de la poule, uniquement lors d'un tournoi par
// equipes » ; « ils ne savent pas qui, dans l'horaire, fait partie de leur equipe (en noir) et de leur adversaire (en
// rouge) »). Toutes les rencontres de mon equipe, dans l'ordre du tournoi, chaque duel nous (noir) – eux (rouge), puis ce
// qui se joue : la rencontre en cours (score, matchs restants) et ce qu'elle change au classement ou au tableau.
export type RecapDuel = { ours: string; theirs: string; wave: 1 | 2; status: PairingStatus; score: string | null; pts: [number, number]; me: boolean; guest?: boolean; money?: boolean; moneyX?: string };
export type RecapRencontre = { key: string; round: number; label: string; stage: string; opp: { letter: string; coach: string } | null; status: string; pts: [number, number]; wins: [number, number]; scaled?: { pts: [number, number]; text: string }; result: "WIN" | "LOSS" | "DRAW" | null; matches: RecapDuel[] };
type Row = { letter: string; coach: string; pts: number; rank: number | null; lo: number; hi: number; group: number; record: string; me: boolean };

export const OURS = "text-ink";
export const THEIRS = "text-danger-ink";

const nth = (n: number) => `${n}${n === 1 ? "re" : "e"}`;
const places = (lo: number, hi: number) => (lo === hi ? `la ${nth(lo)} place` : `les places ${lo} à ${hi}`);
const duelState = (d: RecapDuel) => (d.status === "played" ? `${d.score ?? ""}` : d.status === "wait" ? "⏳ fin de ronde" : d.status === "live" ? "🔴 en cours" : d.status === "disputed" ? "⚠️ contesté" : d.status === "gone" ? "🚪 parti" : d.status === "tie" ? "égalité" : "⏳ à jouer");

export function TeamRecap({ letter, coach, recap, table, groups, bracket }: { letter: string; coach: string; recap: RecapRencontre[]; table: Row[]; groups: number; bracket: boolean }) {
  const me = table.find((r) => r.me);
  const cur = recap.find((r) => r.status === "live" || r.status === "todo") ?? null;
  const waiting = !cur && recap.some((r) => r.status === "wait");
  const finished = !cur && !waiting && recap.length > 0 && recap.every((r) => r.status === "done" || r.status === "bye");
  const group = me ? table.filter((r) => r.group === me.group) : table;
  const pos = me ? group.findIndex((r) => r.letter === me.letter) : -1;
  const above = pos > 0 ? group[pos - 1] : null;
  const below = pos >= 0 && pos < group.length - 1 ? group[pos + 1] : null;
  const left = cur ? cur.matches.filter((d) => d.status === "todo" || d.status === "live" || d.status === "wait") : [];
  const gap = cur ? cur.pts[0] - cur.pts[1] : 0;
  // Tableau : la rencontre en cours decide de la moitie des places encore possibles.
  const half = me && me.hi > me.lo ? me.lo + Math.floor((me.hi - me.lo + 1) / 2) - 1 : null;
  return (
    <section className={cx(ui.card, "p-3 space-y-3 border-accent bg-accent-soft/30")} aria-label="Récap de mon équipe">
      <div>
        <p className="font-display font-extrabold text-ink">📋 Équipe {letter} · 👑 {coach}</p>
        <p className="text-sm">{me ? <>{me.rank ? <><b>{nth(me.rank)}</b>{groups > 1 ? " de sa poule d'équipes" : ""}</> : bracket ? <>en course pour {places(me.lo, me.hi)}</> : null} · <b>{me.pts} pts</b>{bracket ? "" : ` · rencontres ${me.record} (V-N-D)`}</> : null}</p>
        <p className={ui.hint}>En <b className={OURS}>noir</b> : ton équipe · en <b className={THEIRS}>rouge</b> : l&apos;équipe adverse.</p>
      </div>

      <div className="rounded-xl bg-card px-3 py-2 text-sm space-y-1">
        <p className="font-bold">🎯 Ce qui se joue</p>
        {cur ? (
          <>
            <p>
              {cur.label || `Ronde ${cur.round}`}{cur.stage ? ` · ${cur.stage}` : ""} contre <b className={THEIRS}>l&apos;équipe {cur.opp?.letter}</b> (👑 {cur.opp?.coach}) :{" "}
              <b className={OURS}>{cur.pts[0]}</b> – <b className={THEIRS}>{cur.pts[1]}</b>
              {cur.matches.some((d) => d.status === "played") ? (gap > 0 ? `, ton équipe mène de ${gap} point${gap > 1 ? "s" : ""}.` : gap < 0 ? `, ton équipe est menée de ${-gap} point${-gap > 1 ? "s" : ""}.` : ", égalité.") : ", rien n'est encore joué."}
            </p>
            {left.length > 0 && <p>Il reste {left.length} match{left.length > 1 ? "s" : ""} : {left.map((d, i) => <span key={i}>{i > 0 && ", "}<span className={cx(OURS, d.me && "font-bold")}>{d.me ? "toi" : d.ours}</span> – <span className={THEIRS}>{d.theirs}</span></span>)}.</p>}
            {bracket && me && half !== null && <p>Gagnée : ton équipe jouera pour <b>{places(me.lo, half)}</b>. Perdue : pour <b>{places(half + 1, me.hi)}</b>.</p>}
            {!bracket && me && <p>Au classement, chaque point de la rencontre compte{cur.scaled ? <> ({cur.scaled.text}, pour les deux équipes)</> : null} : {above ? <>l&apos;équipe {above.letter}, juste devant, a <b>{above.pts} pts</b> ({above.pts - me.pts >= 0 ? `${above.pts - me.pts} de plus` : "autant"})</> : <>ton équipe est en tête</>}{below ? <> ; l&apos;équipe {below.letter}, juste derrière, a <b>{below.pts} pts</b></> : null}.</p>}
          </>
        ) : waiting ? (
          <p>En attente de la prochaine équipe adverse : une rencontre du tour précédent n&apos;est pas finie.</p>
        ) : finished && me ? (
          <p>Tournoi terminé pour ton équipe{me.rank ? <> : <b>{nth(me.rank)}</b>{groups > 1 ? " de sa poule d'équipes" : ""}</> : ""}, avec {me.pts} pts.</p>
        ) : (
          <p>Le tournoi n&apos;a pas encore commencé.</p>
        )}
      </div>

      <div className="space-y-2">
        <p className="text-sm font-bold">Les rencontres de ton équipe</p>
        {recap.map((r) => (
          <details key={r.key} open={r === cur} className="rounded-xl border border-line bg-card px-2 py-1.5">
            <summary className="cursor-pointer text-sm">
              <b>{r.label || `Ronde ${r.round}`}</b>{r.stage ? ` · ${r.stage}` : ""} ·{" "}
              {r.status === "bye" ? "repos" : r.opp ? <>contre <span className={THEIRS}>équipe {r.opp.letter}</span> · <b className={OURS}>{r.pts[0]}</b> – <b className={THEIRS}>{r.pts[1]}</b>{r.scaled && <span className="text-xs text-ink-3"> (au classement {r.scaled.pts[0]} – {r.scaled.pts[1]}, {r.scaled.text})</span>}</> : "adversaire pas encore connu"}
              {" "}{r.result === "WIN" ? "✅ gagnée" : r.result === "LOSS" ? "❌ perdue" : r.result === "DRAW" ? "🤝 égalité" : r.status === "live" ? "🔴 en cours" : r.status === "todo" ? "⏳ à jouer" : r.status === "wait" ? "⏳ en attente" : ""}
            </summary>
            {r.matches.length > 0 && (
              <ol className="mt-1 text-sm space-y-0.5">
                {r.matches.map((d, i) => (
                  <li key={i} className={cx("flex justify-between gap-2 px-1 rounded", d.me && "bg-brand-soft")}>
                    <span className="min-w-0 truncate">{d.money && <span className="text-xs font-black text-accent-ink">💰 {d.moneyX ?? "×2"} · </span>}{d.wave === 2 && <span className="text-xs text-accent-ink">{d.guest ? "fin de ronde · " : "en plus · "}</span>}<span className={cx(OURS, d.me && "font-bold")}>{d.ours}</span> – <span className={THEIRS}>{d.theirs}</span></span>
                    <span className="whitespace-nowrap text-xs tabular-nums">{duelState(d)}{d.status === "played" ? (d.pts[0] ? <span className={OURS}> · +{d.pts[0]} nous</span> : d.pts[1] ? <span className={THEIRS}> · +{d.pts[1]} eux</span> : " · 0") : null}</span>
                  </li>
                ))}
              </ol>
            )}
          </details>
        ))}
      </div>
    </section>
  );
}
