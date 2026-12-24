// VOLLEY des 3e-6e, mixte (Sartay 24/12). Module PUR.
//
// « Les eleves rejoignent une equipe et peuvent y enregistrer les equipiers. A la fin de chaque match, les equipes ou les
// arbitres encodent le resultat du match et elisent les MVP de leur equipe et de l'equipe adverse. Chaque joueur a un
// classement ELO qui bouge selon les victoires / defaites de son equipe (delta etc.). »
// « Format : le plus souvent au sifflet du prof, mais pourquoi pas au point, ou la premiere equipe qui arrive a un score siffle
// pour tout le monde, ou au temps. »
// Journal (SportEvent du match) : SCORE { a, b } (score en direct, le dernier compte), END { why } (fin du match),
// RESULT { a, b } (resultat encode : par un arbitre ou un prof = valide ; par un joueur = a confirmer par l'autre equipe),
// CONFIRM (l'autre equipe confirme le dernier resultat), MVP { own, opp } (vote d'un joueur : le MVP de son equipe et celui
// de l'equipe adverse ; le dernier vote compte), PICK (eleve dans les deux equipes du match : pour laquelle il joue).

import { sportSettings } from "@/lib/sport";

// ===== Reglages (Session.settings.sport.volley) =====
export type VolleyFormat = "WHISTLE" | "POINTS" | "FIRST" | "TIME";
export const FORMATS: { id: VolleyFormat; name: string; hint: string }[] = [
  { id: "WHISTLE", name: "📣 Au sifflet du prof", hint: "Les matchs s'arrêtent quand vous sifflez la fin (bouton de la console)." },
  { id: "POINTS", name: "🎯 Aux points", hint: "Chaque match s'arrête quand une équipe atteint le score (score en direct)." },
  { id: "FIRST", name: "🏁 Première à X points : fin pour tous", hint: "La première équipe qui atteint le score arrête tous les matchs de la ronde." },
  { id: "TIME", name: "⏱ Au temps", hint: "Compte à rebours sur les téléphones ; à zéro, les matchs s'arrêtent." },
];
export type VolleyLayer = "LIVE" | "MVP";
export const VOLLEY_LAYERS: { id: VolleyLayer; name: string; hint: string }[] = [
  { id: "LIVE", name: "🧮 Score en direct", hint: "L'arbitre (ou les joueurs) compte les points pendant le match." },
  { id: "MVP", name: "⭐ Votes MVP", hint: "Après le match, chaque joueur vote pour le MVP de son équipe et celui de l'équipe adverse." },
];
// handicap (Sartay 24/12 : « en fonction des ELO : des points de handicap OU des regles de handicap ») : voir handicapFor.
export type HandicapMode = "NONE" | "POINTS" | "RULES";
export type VolleyConfig = { courts: number; format: VolleyFormat; points: number; minutes: number; layers: VolleyLayer[]; referees: boolean; handicap: HandicapMode; perPoint: number; step: number };
export const VOLLEY_DEFAULTS: VolleyConfig = { courts: 3, format: "WHISTLE", points: 15, minutes: 8, layers: ["LIVE", "MVP"], referees: true, handicap: "NONE", perPoint: 25, step: 50 };
const nat = (v: unknown, lo: number, hi: number, d: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : d; };
export function readVolleyConfig(settings: unknown): VolleyConfig {
  const o = (sportSettings(settings).volley ?? {}) as Record<string, unknown>;
  const d = VOLLEY_DEFAULTS;
  return {
    courts: nat(o.courts, 1, 8, d.courts),
    format: FORMATS.some((f) => f.id === o.format) ? (o.format as VolleyFormat) : d.format,
    points: nat(o.points, 3, 50, d.points),
    minutes: nat(o.minutes, 1, 60, d.minutes),
    layers: Array.isArray(o.layers) ? VOLLEY_LAYERS.map((l) => l.id).filter((id) => (o.layers as unknown[]).includes(id)) : d.layers,
    referees: typeof o.referees === "boolean" ? o.referees : d.referees,
    handicap: o.handicap === "POINTS" || o.handicap === "RULES" ? o.handicap : "NONE",
    perPoint: nat(o.perPoint, 5, 200, d.perPoint),
    step: nat(o.step, 10, 300, d.step),
  };
}
export function formatText(c: { format: VolleyFormat; points: number; minutes: number }): string {
  return c.format === "POINTS" ? `en ${c.points} points` : c.format === "FIRST" ? `la première équipe à ${c.points} points arrête tous les matchs` : c.format === "TIME" ? `${c.minutes} minutes` : "au sifflet du prof";
}

// ===== Une ronde : les equipes deux par deux sur les terrains =====
// Les equipes (avec leur force = moyenne des ELO de leurs joueurs) sont triees ; on apparie des equipes voisines en evitant les
// adversaires deja rencontres ce cours-ci quand c'est possible. Faute de terrains, les equipes en trop sont au repos : elles
// arbitrent (une par terrain, si le prof l'a coche).
export type RoundPlan = { courts: { a: string; b: string; ref: string | null }[]; rest: string[] };
export function planRound(teams: { id: string; force: number }[], courts: number, played: Set<string>, round: number, referees: boolean): RoundPlan {
  const key = (x: string, y: string) => [x, y].sort().join("|");
  // Qui se repose : ceux qui se sont le moins reposes (on tourne selon la ronde), dans l'ordre de force.
  const sorted = [...teams].sort((x, y) => y.force - x.force || x.id.localeCompare(y.id));
  const slots = Math.min(courts, Math.floor(sorted.length / 2));
  const playingN = slots * 2;
  const offset = sorted.length > playingN ? ((round - 1) * (sorted.length - playingN)) % sorted.length : 0;
  const rot = [...sorted.slice(offset), ...sorted.slice(0, offset)];
  const restIds = new Set(rot.slice(playingN).map((t) => t.id));
  const pool = sorted.filter((t) => !restIds.has(t.id));
  const out: { a: string; b: string; ref: string | null }[] = [];
  while (pool.length >= 2) {
    const a = pool.shift()!;
    let j = pool.findIndex((t) => !played.has(key(a.id, t.id)));
    if (j < 0) j = 0;
    const [b] = pool.splice(j, 1);
    out.push({ a: a.id, b: b.id, ref: null });
  }
  const rest = sorted.filter((t) => restIds.has(t.id)).map((t) => t.id);
  if (referees) rest.slice(0, out.length).forEach((r, i) => (out[i].ref = r));
  return { courts: out, rest };
}

// ===== Handicap (fige dans le match au lancement de la ronde) =====
// POINTS : l'equipe la moins forte commence avec 1 point d'avance par tranche de perPoint ELO d'ecart (6 au plus).
// RULES : une marche par tranche de step ELO d'ecart (exemples de Sartay : « service rate = -1 ; l'equipe peut arreter la balle
// 2x, ou 1x, ou seulement sur service, ou zero fois ; le classement ELO et la difference peuvent changer le nombre de joueurs
// sur le terrain ») :
//   1 marche : la moins forte peut arreter la balle (la bloquer) seulement sur service ;
//   2 marches : une fois par echange, et la plus forte perd un point a chaque service rate (-1) ;
//   3 marches : deux fois par echange ;
//   4 marches et plus : la plus forte joue avec un joueur de moins (deux a partir de 6 marches), sans descendre sous 2.
export type Handicap = { mode: HandicapMode; weak: 0 | 1 | null; head: [number, number]; catches: "NONE" | "SERVE" | "ONE" | "TWO"; serveMiss: boolean; fewer: number; gap: number };
export const NO_HANDICAP: Handicap = { mode: "NONE", weak: null, head: [0, 0], catches: "NONE", serveMiss: false, fewer: 0, gap: 0 };
export function handicapFor(cfg: Pick<VolleyConfig, "handicap" | "perPoint" | "step">, forceA: number, forceB: number, sizeStrong: number): Handicap {
  const gap = Math.abs(forceA - forceB);
  const weak: 0 | 1 | null = forceA === forceB ? null : forceA < forceB ? 0 : 1;
  if (cfg.handicap === "NONE" || weak === null) return { ...NO_HANDICAP, gap };
  if (cfg.handicap === "POINTS") {
    const k = Math.min(6, Math.round(gap / cfg.perPoint));
    return { ...NO_HANDICAP, mode: "POINTS", weak: k ? weak : null, head: weak === 0 ? [k, 0] : [0, k], gap };
  }
  const n = Math.floor(gap / cfg.step);
  if (n < 1) return { ...NO_HANDICAP, mode: "RULES", gap };
  const fewer = n >= 6 ? 2 : n >= 4 ? 1 : 0;
  return { mode: "RULES", weak, head: [0, 0], catches: n >= 3 ? "TWO" : n >= 2 ? "ONE" : "SERVE", serveMiss: n >= 2, fewer: Math.max(0, Math.min(fewer, sizeStrong - 2)), gap };
}
export function readHandicap(settings: Record<string, unknown>): Handicap {
  const h = (settings.handicap ?? null) as Partial<Handicap> | null;
  if (!h || (h.mode !== "POINTS" && h.mode !== "RULES")) return NO_HANDICAP;
  const head = Array.isArray(h.head) && h.head.length === 2 ? ([Number(h.head[0]) || 0, Number(h.head[1]) || 0] as [number, number]) : ([0, 0] as [number, number]);
  return { mode: h.mode, weak: h.weak === 0 || h.weak === 1 ? h.weak : null, head, catches: h.catches === "SERVE" || h.catches === "ONE" || h.catches === "TWO" ? h.catches : "NONE", serveMiss: !!h.serveMiss, fewer: Math.max(0, Math.round(Number(h.fewer) || 0)), gap: Number(h.gap) || 0 };
}
export const headOf = (settings: Record<string, unknown>): [number, number] => readHandicap(settings).head;
// Les regles en clair, pour chaque equipe (weakLabel / strongLabel : noms des equipes).
export function handicapText(h: Handicap, weakLabel: string, strongLabel: string): string[] {
  if (h.weak === null) return [];
  const out: string[] = [];
  if (h.mode === "POINTS") out.push(`${weakLabel} commence avec ${Math.max(...h.head)} point${Math.max(...h.head) > 1 ? "s" : ""} d'avance.`);
  if (h.catches === "SERVE") out.push(`${weakLabel} peut arrêter la balle (la bloquer) sur le service adverse.`);
  if (h.catches === "ONE") out.push(`${weakLabel} peut arrêter la balle une fois par échange.`);
  if (h.catches === "TWO") out.push(`${weakLabel} peut arrêter la balle deux fois par échange.`);
  if (h.serveMiss) out.push(`${strongLabel} : service raté = −1 point.`);
  if (h.fewer) out.push(`${strongLabel} joue avec ${h.fewer} joueur${h.fewer > 1 ? "s" : ""} de moins sur le terrain.`);
  return out;
}

// ===== Classement des equipes du cours (matchs valides) =====
export type TeamStanding = { team: string; played: number; won: number; draws: number; lost: number; pf: number; pa: number; pts: number };
export function standings(results: { a: string; b: string; sa: number; sb: number }[]): TeamStanding[] {
  const t = new Map<string, TeamStanding>();
  const get = (id: string) => { let x = t.get(id); if (!x) { x = { team: id, played: 0, won: 0, draws: 0, lost: 0, pf: 0, pa: 0, pts: 0 }; t.set(id, x); } return x; };
  for (const r of results) {
    const A = get(r.a), B = get(r.b);
    A.played++; B.played++; A.pf += r.sa; A.pa += r.sb; B.pf += r.sb; B.pa += r.sa;
    if (r.sa > r.sb) { A.won++; B.lost++; A.pts += 3; } else if (r.sa < r.sb) { B.won++; A.lost++; B.pts += 3; } else { A.draws++; B.draws++; A.pts++; B.pts++; }
  }
  return [...t.values()].sort((x, y) => y.pts - x.pts || (y.pf - y.pa) - (x.pf - x.pa) || y.pf - x.pf);
}

// ===== Etat d'un match =====
export type EvLike = { id: string; kind: string; teamId: string | null; playerId: string | null; data: unknown; authorId: string; role: string; at: number };
export type VMatch = { id: string; teams: string[]; ref: string | null; court: string | null; round: number | null; createdAt: number; settings: Record<string, unknown>; events: EvLike[] };
export type VStatus = "LIVE" | "ENDED" | "PENDING" | "DISPUTED" | "VALIDATED";
export type VState = { status: VStatus; live: [number, number]; endedAt: number | null; result: { a: number; b: number; by: string; byTeam: string | null; at: number } | null; confirmed: boolean };
const pair = (d: unknown): [number, number] | null => {
  const o = (d ?? {}) as Record<string, unknown>;
  const a = Math.round(Number(o.a)), b = Math.round(Number(o.b));
  return Number.isFinite(a) && Number.isFinite(b) && a >= 0 && b >= 0 && a <= 99 && b <= 99 ? [a, b] : null;
};
// byTeam(authorId, role) : l'equipe du match de l'auteur (null = arbitre ou prof).
export function volleyState(m: VMatch, byTeam: (authorId: string, at: number) => string | null): VState {
  const ev = [...m.events].sort((x, y) => x.at - y.at);
  const scores = ev.filter((e) => e.kind === "SCORE").map((e) => pair(e.data)).filter((x): x is [number, number] => !!x);
  const live = scores.length ? scores[scores.length - 1] : headOf(m.settings); // points d'avance du handicap au depart
  const end = ev.find((e) => e.kind === "END");
  const results = ev.filter((e) => e.kind === "RESULT" && pair(e.data));
  const last = results[results.length - 1];
  if (!last) return { status: end ? "ENDED" : "LIVE", live, endedAt: end?.at ?? null, result: null, confirmed: false };
  const [a, b] = pair(last.data)!;
  const team = last.role === "STAFF" || last.role === "REFEREE" ? null : byTeam(last.authorId, last.at);
  const result = { a, b, by: last.authorId, byTeam: team, at: last.at };
  if (!team) return { status: "VALIDATED", live, endedAt: end?.at ?? last.at, result, confirmed: true };
  // Un joueur a encode : valide si un joueur de l'AUTRE equipe confirme (ou encode le meme score) ; conteste s'il encode autre chose.
  const after = ev.filter((e) => e.at > last.at || e === last);
  const otherConfirms = after.some((e) => e.kind === "CONFIRM" && byTeam(e.authorId, e.at) !== null && byTeam(e.authorId, e.at) !== team);
  const earlierOther = results.filter((e) => e !== last && byTeam(e.authorId, e.at) !== null && byTeam(e.authorId, e.at) !== team);
  const sameByOther = earlierOther.some((e) => { const p = pair(e.data)!; return p[0] === a && p[1] === b; });
  const disputed = earlierOther.length > 0 && !sameByOther;
  return { status: otherConfirms || sameByOther ? "VALIDATED" : disputed ? "DISPUTED" : "PENDING", live, endedAt: end?.at ?? last.at, result, confirmed: otherConfirms || sameByOther };
}
// Fin automatique (format aux points) : une equipe a atteint le score.
export const reached = (live: [number, number], points: number) => live[0] >= points || live[1] >= points;

// ===== Votes MVP =====
// Le dernier vote de chaque joueur compte. { own, opp } : MVP de son equipe, MVP de l'equipe adverse.
export function mvpVotes(m: VMatch): Map<string, { own: string | null; opp: string | null }> {
  const out = new Map<string, { own: string | null; opp: string | null }>();
  for (const e of [...m.events].filter((x) => x.kind === "MVP").sort((x, y) => x.at - y.at)) {
    const d = (e.data ?? {}) as Record<string, unknown>;
    out.set(e.authorId, { own: typeof d.own === "string" ? d.own : null, opp: typeof d.opp === "string" ? d.opp : null });
  }
  return out;
}
// Les voix recues par joueur (son equipe + l'adverse), le ou les MVP du match.
export function mvpTally(m: VMatch): { counts: Map<string, number>; top: string[] } {
  const counts = new Map<string, number>();
  for (const v of mvpVotes(m).values()) for (const id of [v.own, v.opp]) if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  const best = Math.max(0, ...counts.values());
  return { counts, top: best > 0 ? [...counts].filter(([, n]) => n === best).map(([id]) => id) : [] };
}

// ===== ELO par joueur =====
// Force d'une equipe = moyenne des ELO de ses joueurs. Chaque joueur de l'equipe recoit le meme ecart (delta) :
// K x (resultat - attendu), resultat 1 / 0,5 (egalite) / 0. K plus fort pour les premiers matchs (classement qui se place vite).
export const VOLLEY_START = 1000;
export const kVolley = (games: number) => (games < 5 ? 40 : games < 15 ? 28 : 20);
export type VEntry = { id: string; rating: number; games: number; won: number; lost: number; draws: number; last: number | null };
export type VGame = { at: number; a: string[]; b: string[]; sa: number; sb: number };
export function computeVolleyElo(games: VGame[], start: (id: string) => number = () => VOLLEY_START): Map<string, VEntry> {
  const e = new Map<string, VEntry>();
  const get = (id: string) => { let x = e.get(id); if (!x) { x = { id, rating: start(id), games: 0, won: 0, lost: 0, draws: 0, last: null }; e.set(id, x); } return x; };
  for (const g of [...games].sort((x, y) => x.at - y.at)) {
    if (!g.a.length || !g.b.length) continue;
    const A = g.a.map(get), B = g.b.map(get);
    const ra = A.reduce((s, x) => s + x.rating, 0) / A.length, rb = B.reduce((s, x) => s + x.rating, 0) / B.length;
    const ea = 1 / (1 + 10 ** ((rb - ra) / 400));
    const s = g.sa > g.sb ? 1 : g.sa < g.sb ? 0 : 0.5;
    for (const [list, res, exp] of [[A, s, ea], [B, 1 - s, 1 - ea]] as const) {
      for (const x of list) {
        const d = kVolley(x.games) * (res - exp);
        x.rating += d;
        x.last = d;
        x.games++;
        if (res === 1) x.won++; else if (res === 0) x.lost++; else x.draws++;
      }
    }
  }
  return e;
}
