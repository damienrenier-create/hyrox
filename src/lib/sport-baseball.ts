// BASEBALL des options sport de 2e (Sartay 24/12). Module PUR.
//
// « Les matchs sont organises : attaque, defense, by, sur les differents terrains. » Chaque terrain recoit un GROUPE de 3
// equipes (2 si le compte ne tombe pas juste) : une en attaque, une en defense, une au repos (« by »). A chaque changement,
// les roles tournent : l'attaque passe en defense, la defense au repos, le repos a l'attaque (a 2 equipes : elles echangent).
// « Changement de role en fonction des cours : des options a cocher. Au temps, ou au sifflet du prof, ou au nombre
// d'elimines, ou au nombre de points, ou de frappeurs » : le premier declencheur atteint fait tourner les roles.
// « Les joueurs en defense et au repos peuvent inscrire les stats des joueurs » (couches a cocher par le prof) : point (et qui
// marque), rattrape au vol, home run, elimine, balle touchee au 1er ou au 2e essai (« par defaut : 2 essais et si le deuxieme
// est rate, l'eleve lance quand meme son attaque »).
// Journal (SportEvent du match) : STAT { type, try?, phase }, UNDO { target }, ROTATE { phase, why }, PICK (equipe choisie
// par un eleve qui est dans deux equipes du meme tour), END (groupes refaits).

import { sportSettings, type TeamView } from "@/lib/sport";

export type Role = "ATTACK" | "DEFENSE" | "BYE";
export const ROLE_TEXT: Record<Role, { icon: string; name: string }> = {
  ATTACK: { icon: "🏏", name: "attaque" },
  DEFENSE: { icon: "🧤", name: "défense" },
  BYE: { icon: "📋", name: "repos" },
};

// ===== Reglages (Session.settings.sport.baseball) =====
// Declencheurs : 0 = pas coche. whistle : le prof peut toujours siffler le changement (console).
export type StatType = "BAT" | "RUN" | "HR" | "OUT" | "CATCH";
export const STAT_LAYERS: { id: StatType; icon: string; name: string; hint: string }[] = [
  { id: "BAT", icon: "🏏", name: "Frappe (1er / 2e essai)", hint: "Balle touchée au 1er essai, au 2e, ou ratée (il lance quand même)." },
  { id: "RUN", icon: "🏃", name: "Point (qui marque)", hint: "Un point pour l'équipe, au nom du joueur qui marque." },
  { id: "HR", icon: "💥", name: "Home run", hint: "Compte aussi le point." },
  { id: "OUT", icon: "❌", name: "Éliminé", hint: "Le joueur en attaque est éliminé." },
  { id: "CATCH", icon: "🧤", name: "Rattrapé au vol", hint: "Au nom du défenseur qui rattrape." },
];
export type BaseballConfig = {
  courts: number;
  tries: number; // essais a la batte (2 par defaut)
  layers: StatType[];
  time: number; // minutes par manche (0 = non)
  outs: number; // elimines (0 = non)
  points: number; // points (0 = non)
  batters: number; // frappeurs (0 = non)
  allBat: boolean; // quand tous les joueurs de l'attaque ont frappe
};
export const BASEBALL_DEFAULTS: BaseballConfig = { courts: 2, tries: 2, layers: ["BAT", "RUN", "HR", "OUT", "CATCH"], time: 0, outs: 0, points: 0, batters: 0, allBat: true };
const nat = (v: unknown, hi: number, d: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= 0 && n <= hi ? n : d; };
export function readBaseballConfig(settings: unknown): BaseballConfig {
  const o = (sportSettings(settings).baseball ?? {}) as Record<string, unknown>;
  const d = BASEBALL_DEFAULTS;
  const layers = Array.isArray(o.layers) ? STAT_LAYERS.map((l) => l.id).filter((id) => (o.layers as unknown[]).includes(id)) : d.layers;
  return {
    courts: Math.max(1, nat(o.courts, 8, d.courts)),
    tries: Math.max(1, nat(o.tries, 5, d.tries)),
    layers,
    time: nat(o.time, 60, d.time),
    outs: nat(o.outs, 30, d.outs),
    points: nat(o.points, 50, d.points),
    batters: nat(o.batters, 40, d.batters),
    allBat: typeof o.allBat === "boolean" ? o.allBat : d.allBat,
  };
}
export function triggerText(c: BaseballConfig): string {
  const t: string[] = [];
  if (c.time) t.push(`toutes les ${c.time} min`);
  if (c.outs) t.push(`après ${c.outs} éliminé${c.outs > 1 ? "s" : ""}`);
  if (c.points) t.push(`après ${c.points} point${c.points > 1 ? "s" : ""}`);
  if (c.batters) t.push(`après ${c.batters} frappeur${c.batters > 1 ? "s" : ""}`);
  if (c.allBat) t.push("quand tous les joueurs de l'attaque ont frappé");
  t.push("au sifflet du prof");
  return t.join(", ");
}

// ===== Groupes de terrains =====
// Les equipes qui ont des joueurs, reparties sur les terrains : des groupes de 3 autant que possible (jamais d'equipe seule).
// round : un nouveau tour melange autrement (decalage), pour rencontrer d'autres equipes.
export function makeGroups(teamIds: string[], courts: number, round = 1): string[][] {
  const n = teamIds.length;
  if (n < 2) return [];
  const shift = ((round - 1) * 2) % n;
  const ids = [...teamIds.slice(shift), ...teamIds.slice(0, shift)];
  // Nombre de groupes = le nombre de terrains choisi par le prof (Sartay 24/12 : « je dois choisir moi-meme le nombre d'equipes
  // et le nombre de terrains (pools) ») ; seulement s'il manque d'equipes, moins de terrains (2 equipes au moins par terrain).
  // 4 equipes ou plus sur un terrain : une en attaque, une en defense, les autres au repos.
  const g = Math.max(1, Math.min(courts, Math.floor(n / 2)));
  const sizes = Array.from({ length: g }, (_, i) => Math.floor(n / g) + (i < n % g ? 1 : 0));
  const out: string[][] = [];
  let k = 0;
  for (const s of sizes) { out.push(ids.slice(k, k + s)); k += s; }
  return out;
}

// Repartition choisie a la main par le prof : chaque equipe avec des joueurs une fois, au moins 2 equipes par terrain.
export function checkGroups(groups: string[][], ready: string[]): string | null {
  const all = groups.flat();
  if (!groups.length) return "Aucun terrain.";
  if (groups.some((g) => g.length < 2)) return "Il faut au moins deux équipes par terrain.";
  if (new Set(all).size !== all.length) return "Une équipe est sur deux terrains.";
  if (all.some((id) => !ready.includes(id))) return "Une de ces équipes n'a plus de joueurs : la page se met à jour.";
  if (ready.some((id) => !all.includes(id))) return "Une équipe n'a pas de terrain.";
  return null;
}

// Role d'une equipe (position i dans le groupe de k equipes) a la manche p : 0 = attaque, 1 = defense, 2 = repos.
export function roleAt(i: number, k: number, phase: number): Role {
  const r = (i + phase) % k;
  return r === 0 ? "ATTACK" : r === 1 ? "DEFENSE" : "BYE";
}

// ===== Etat d'un terrain (match) =====
export type EvLike = { id: string; kind: string; teamId: string | null; playerId: string | null; data: unknown; authorId: string; at: number };
// teams : les equipes du terrain dans l'ordre de depart (1re a l'attaque, 2e en defense, 3e au repos, les suivantes au repos).
export type MatchLike = { id: string; teams: string[]; court: string | null; round: number | null; createdAt: number; events: EvLike[] };
export type Stat = { id: string; type: StatType; try: number | null; phase: number; teamId: string; playerId: string; authorId: string; at: number };
export const matchTeams = (m: MatchLike) => m.teams;

export function readStat(e: EvLike): Stat | null {
  if (e.kind !== "STAT" || !e.teamId || !e.playerId) return null;
  const d = (e.data ?? {}) as Record<string, unknown>;
  const type = STAT_LAYERS.find((l) => l.id === d.type)?.id;
  if (!type) return null;
  const t = Number(d.try);
  return { id: e.id, type, try: type === "BAT" && [0, 1, 2, 3, 4, 5].includes(t) ? t : null, phase: Number(d.phase) || 0, teamId: e.teamId, playerId: e.playerId, authorId: e.authorId, at: e.at };
}
export const undoneOf = (events: EvLike[]) => new Set(events.filter((e) => e.kind === "UNDO").map((e) => String((e.data as { target?: unknown } | null)?.target ?? "")));
export const pointsOf = (s: Stat) => (s.type === "RUN" || s.type === "HR" ? 1 : 0);

export type FieldState = {
  phase: number;
  since: number; // debut de la manche (ms)
  ended: boolean;
  roles: Record<string, Role>; // equipe -> role
  attack: string; defense: string; bye: string | null;
  stats: Stat[]; // toutes (sans les annulees)
  score: Record<string, number>; // points par equipe
  now: { outs: number; points: number; batters: number; batted: Set<string> }; // manche en cours (equipe en attaque)
};
export function fieldState(m: MatchLike): FieldState {
  const teams = matchTeams(m);
  const rotations = m.events.filter((e) => e.kind === "ROTATE").sort((a, b) => a.at - b.at);
  const phase = rotations.length;
  const since = rotations.length ? rotations[rotations.length - 1].at : m.createdAt;
  const undone = undoneOf(m.events);
  const stats = m.events.map(readStat).filter((s): s is Stat => !!s && !undone.has(s.id));
  const roles = Object.fromEntries(teams.map((t, i) => [t, roleAt(i, teams.length, phase)])) as Record<string, Role>;
  const attack = teams.find((t) => roles[t] === "ATTACK")!;
  const defense = teams.find((t) => roles[t] === "DEFENSE")!;
  const bye = teams.find((t) => roles[t] === "BYE") ?? null;
  const cur = stats.filter((s) => s.phase === phase && s.teamId === attack);
  return {
    phase, since, ended: m.events.some((e) => e.kind === "END"), roles, attack, defense, bye, stats,
    score: Object.fromEntries(teams.map((t) => [t, stats.filter((s) => s.teamId === t).reduce((n, s) => n + pointsOf(s), 0)])),
    now: { outs: cur.filter((s) => s.type === "OUT").length, points: cur.reduce((n, s) => n + pointsOf(s), 0), batters: cur.filter((s) => s.type === "BAT").length, batted: new Set(cur.filter((s) => s.type === "BAT").map((s) => s.playerId)) },
  };
}

// Faut-il changer ? (le premier declencheur coche qui est atteint). attackers : les joueurs de l'attaque.
export function rotateDue(c: BaseballConfig, st: FieldState, attackers: string[], nowMs: number): string | null {
  if (st.ended) return null;
  if (c.outs && st.now.outs >= c.outs) return `${st.now.outs} éliminé${st.now.outs > 1 ? "s" : ""}`;
  if (c.points && st.now.points >= c.points) return `${st.now.points} point${st.now.points > 1 ? "s" : ""}`;
  if (c.batters && st.now.batters >= c.batters) return `${st.now.batters} frappeur${st.now.batters > 1 ? "s" : ""}`;
  if (c.allBat && attackers.length > 0 && attackers.every((id) => st.now.batted.has(id))) return "tous les joueurs ont frappé";
  if (c.time && nowMs - st.since >= c.time * 60_000) return `${c.time} min`;
  return null;
}

// Les joueurs d'une equipe sur ce terrain : un eleve qui est dans deux equipes du tour joue pour celle qu'il a choisie (PICK) ;
// sans choix, il est « a choisir » (il n'apparait dans aucune).
export function picksOf(events: EvLike[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of [...events].filter((x) => x.kind === "PICK" && x.playerId && x.teamId).sort((a, b) => a.at - b.at)) out[e.playerId!] = e.teamId!;
  return out;
}
export function playersOn(team: TeamView | undefined, roundTeams: Set<string>, views: TeamView[], picks: Record<string, string>): { playing: string[]; undecided: string[] } {
  const playing: string[] = [];
  const undecided: string[] = [];
  for (const m of team?.members ?? []) {
    const other = views.filter((t) => t.id !== team!.id && roundTeams.has(t.id) && t.members.some((x) => x.userId === m.userId));
    if (!other.length) { playing.push(m.userId); continue; }
    const c = picks[m.userId];
    if (c === team!.id) playing.push(m.userId);
    else if (!c) undecided.push(m.userId);
  }
  return { playing, undecided };
}

// Stats d'un joueur sur une liste de terrains.
export type PlayerStats = { points: number; hr: number; outs: number; catches: number; bat1: number; bat2: number; batMiss: number; bats: number };
export function playerStats(stats: Stat[], playerId: string): PlayerStats {
  const mine = stats.filter((s) => s.playerId === playerId);
  const bats = mine.filter((s) => s.type === "BAT");
  return {
    points: mine.reduce((n, s) => n + pointsOf(s), 0),
    hr: mine.filter((s) => s.type === "HR").length,
    outs: mine.filter((s) => s.type === "OUT").length,
    catches: mine.filter((s) => s.type === "CATCH").length,
    bat1: bats.filter((s) => s.try === 1).length,
    bat2: bats.filter((s) => s.try === 2).length,
    batMiss: bats.filter((s) => s.try === 0).length,
    bats: bats.length,
  };
}
export const batText = (t: number | null, tries: number) => (t === 0 ? `raté ${tries} fois (lance quand même)` : t === 1 ? "touché au 1er essai" : `touché au ${t}e essai`);
