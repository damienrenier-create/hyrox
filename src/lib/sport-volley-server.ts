// Volley (Sartay 24/12) : lecture cote serveur (regles : src/lib/sport-volley.ts).
import { db } from "@/lib/db";
import { notDeleted } from "@/lib/session-roles";
import { toMs } from "@/lib/scheduling";
import { currentRound, loadSportMatches, type SportMatchData } from "@/lib/sport-server";
import { inTeam, teamShort, type TeamView } from "@/lib/sport";
import { loadEloBoard } from "@/lib/badminton-server";
import { champRounds, ladderTitle, pairLayout, poolLayout, POOL_NAMES, readChamp, computeVolleyElo, volleyStart, formatText, handicapText, mvpTally, mvpVotes, readHandicap, readVolleyConfig, standings, volleyState, VOLLEY_START, type VEntry, type VGame, type VMatch, type VolleyConfig, type VState } from "@/lib/sport-volley";

type MemberHist = { teamId: string; userId: string; at: number; leftAt: number | null };

export const toVMatch = (m: SportMatchData): VMatch => ({ id: m.id, teams: m.teams.slice(0, 2), ref: typeof m.settings.ref === "string" ? m.settings.ref : null, court: m.court, round: m.round, createdAt: m.createdAt, settings: m.settings, events: m.events });

// Les joueurs d'une equipe a l'instant t (inscrits avant, pas encore partis) ; un eleve des deux equipes du match joue pour
// celle qu'il a choisie (PICK du match), sinon pour aucune.
export function lineupAt(m: VMatch, teamId: string, t: number, members: MemberHist[]): string[] {
  const inAt = (team: string) => new Set(members.filter((x) => x.teamId === team && x.at <= t && (x.leftAt === null || x.leftAt > t)).map((x) => x.userId));
  const mine = inAt(teamId);
  const other = inAt(m.teams.find((x) => x !== teamId) ?? "");
  const picks = new Map<string, string>();
  for (const e of [...m.events].filter((x) => x.kind === "PICK" && x.playerId && x.teamId).sort((a, b) => a.at - b.at)) picks.set(e.playerId!, e.teamId!);
  return [...mine].filter((id) => !other.has(id) || picks.get(id) === teamId);
}
export function stateOf(m: VMatch, members: MemberHist[]): VState {
  return volleyState(m, (authorId, at) => m.teams.find((t) => lineupAt(m, t, at, members).includes(authorId)) ?? null);
}

async function membersOf(sessionIds: string[]): Promise<MemberHist[]> {
  if (!sessionIds.length) return [];
  const rows = await db.orm.public.SportTeamMember.where((x) => x.sessionId.in(sessionIds)).all();
  return rows.map((x) => ({ teamId: x.teamId, userId: x.userId, at: toMs(x.at), leftAt: x.leftAt ? toMs(x.leftAt) : null }));
}

// ELO de volley de tous les eleves (et leur depart, pour qui n'a pas encore joue)
export async function volleyRatings(): Promise<{ elo: Map<string, VEntry>; starts: Map<string, { start: number; tier: number | null }>; rating: (id: string) => number }> {
  const starts = await volleyStarts();
  const elo = await loadVolleyElo((id) => starts.get(id)?.start ?? VOLLEY_START);
  return { elo, starts, rating: (id) => elo.get(id)?.rating ?? starts.get(id)?.start ?? VOLLEY_START };
}
// ELO de volley de tous les eleves (toutes les seances de volley de l'ecole), sur les resultats VALIDES.
// Depart de chaque eleve (tiers des garcons, 1000 pour les filles).
export async function volleyStarts(): Promise<Map<string, { start: number; tier: number | null }>> {
  const [board, users] = await Promise.all([loadEloBoard("BADMINTON"), db.orm.public.User.where({ role: "STUDENT" }).all()]);
  return new Map(users.map((u) => { const e = board.entries.get(u.id); return [u.id, volleyStart(u.sex ?? null, e && e.games > 0 ? e.rating : null)]; }));
}
export async function loadVolleyElo(start0?: (id: string) => number): Promise<Map<string, VEntry>> {
  const starts = start0 ? null : await volleyStarts();
  const start = start0 ?? ((id: string) => starts?.get(id)?.start ?? VOLLEY_START);
  const sessions = (await db.orm.public.Session.where({ wodType: "VOLLEY" }).all()).filter(notDeleted);
  const ids = sessions.map((s) => s.id);
  const [matches, members] = await Promise.all([Promise.all(ids.map((id) => loadSportMatches(id))).then((x) => x.flat().filter((m) => m.sport === "VOLLEY")), membersOf(ids)]);
  const games: VGame[] = [];
  for (const raw of matches) {
    const m = toVMatch(raw);
    const st = stateOf(m, members);
    if (st.status !== "VALIDATED" || !st.result) continue;
    const t = st.endedAt ?? st.result.at;
    games.push({ at: t, a: lineupAt(m, m.teams[0], t, members), b: lineupAt(m, m.teams[1], t, members), sa: st.result.a, sb: st.result.b });
  }
  return computeVolleyElo(games, start);
}

export type VTeamRef = { id: string; label: string; force: number; players: { id: string; name: string }[] };
export type VMatchView = {
  id: string; court: string; round: number; createdAt: number;
  a: VTeamRef; b: VTeamRef; ref: { id: string; label: string } | null;
  status: VState["status"]; live: [number, number]; result: { a: number; b: number; byTeam: string | null; byName: string } | null;
  mvp: { names: string[]; votes: number } | null; voters: number;
  handicap: string[]; // regles du handicap en clair (vide : sans handicap)
  title: string; // « 😇 Paradis », « 🔥 Enfer », « Poule A »
  pool: number | null;
};
export type VolleyView = {
  cfg: VolleyConfig; formatText: string; round: number; matches: VMatchView[]; rest: { id: string; label: string }[];
  // Eleve
  pick: { id: string; label: string }[] | null;
  mine: { match: string; team: string | null; referee: boolean; myVote: { own: string | null; opp: string | null } | null } | null;
  elo: { rating: number; games: number; last: number | null } | null;
  // Prof : classement des joueurs du cours
  table: { id: string; name: string; rating: number; games: number; won: number; lost: number; draws: number; start: number; tier: number | null }[];
  // Classement des equipes du cours (matchs valides de toutes les rondes).
  standings: { label: string; played: number; won: number; draws: number; lost: number; diff: number; pts: number }[];
  // Championnat en cours : ronde x/y, classement par poule.
  champ: { round: number; total: number; pools: { name: string; standings: VolleyView["standings"] }[] } | null;
  // Prof : les equipes pretes (assez de joueurs) et la disposition automatique du mode choisi (modifiable a la main).
  ready: { id: string; label: string; force: number; players: number }[];
  auto: string[][];
  waiting: string[]; // Enfer-Paradis : equipes en attente (libelles)
  minPlayers: number;
};

export async function volleyView(session: { id: string; settings?: unknown; label?: string | null }, views: TeamView[], names: Map<string, string>, rosterIds: string[], viewerId: string | null, minPlayers = 1): Promise<VolleyView> {
  const cfg = readVolleyConfig(session.settings, session.label ?? null);
  const all = (await loadSportMatches(session.id)).filter((m) => m.sport === "VOLLEY");
  const { round, matches: rm } = currentRound(all);
  const [members, { elo, starts, rating: rate }] = await Promise.all([membersOf([session.id]), volleyRatings()]);
  const nm = (id: string) => names.get(id) ?? "?";
  const rating = rate;
  const teamRef = (m: VMatch, id: string, t: number): VTeamRef => {
    const players = lineupAt(m, id, t, members);
    return { id, label: teamShort(views.find((x) => x.id === id) ?? { number: 0 }), force: players.length ? Math.round(players.reduce((s, p) => s + rating(p), 0) / players.length) : VOLLEY_START, players: players.map((p) => ({ id: p, name: nm(p) })) };
  };
  const nowish = Math.max(Date.now(), ...rm.map((m) => m.createdAt)); // lineups « maintenant » (equipes en cours)
  const matches: VMatchView[] = rm.map((raw) => {
    const m = toVMatch(raw);
    const st = stateOf(m, members);
    const t = st.endedAt ?? nowish;
    const tally = mvpTally(m);
    return {
      id: m.id, court: m.court ?? "?", round: m.round ?? 0, createdAt: m.createdAt,
      a: teamRef(m, m.teams[0], t), b: teamRef(m, m.teams[1], t),
      ref: m.ref ? { id: m.ref, label: teamShort(views.find((x) => x.id === m.ref) ?? { number: 0 }) } : null,
      status: st.status, live: st.live,
      result: st.result ? { a: st.result.a, b: st.result.b, byTeam: st.result.byTeam, byName: nm(st.result.by) } : null,
      mvp: tally.top.length ? { names: tally.top.map(nm), votes: tally.counts.get(tally.top[0]) ?? 0 } : null,
      voters: mvpVotes(m).size,
      title: typeof m.settings.pool === "number" ? `Poule ${POOL_NAMES[m.settings.pool] ?? "?"}` : m.settings.mode === "LADDER" ? ladderTitle(Number(m.court), Number(m.settings.courts) || rm.length) : "",
      pool: typeof m.settings.pool === "number" ? m.settings.pool : null,
      handicap: (() => { const h = readHandicap(m.settings); if (h.weak === null) return []; const lab = (id: string) => teamShort(views.find((x) => x.id === id) ?? { number: 0 }); return handicapText(h, lab(m.teams[h.weak]), lab(m.teams[1 - h.weak])); })(),
    };
  });
  const used = new Set(rm.flatMap((m) => m.teams.slice(0, 2)));
  const rest = views.filter((t) => t.members.length > 0 && !used.has(t.id)).map((t) => ({ id: t.id, label: teamShort(t) }));
  let pick: VolleyView["pick"] = null;
  let mine: VolleyView["mine"] = null;
  if (viewerId) {
    // Mon match : celui d'une de mes equipes ; dans les deux equipes d'un meme match : choisir. Sinon j'arbitre peut-etre.
    for (const v of matches) {
      const inA = views.some((t) => t.id === v.a.id && inTeam(t, viewerId));
      const inB = views.some((t) => t.id === v.b.id && inTeam(t, viewerId));
      if (!inA && !inB) continue;
      const team = v.a.players.some((p) => p.id === viewerId) ? v.a.id : v.b.players.some((p) => p.id === viewerId) ? v.b.id : null;
      if (inA && inB && !team) pick = [{ id: v.a.id, label: v.a.label }, { id: v.b.id, label: v.b.label }];
      const raw = rm.find((x) => x.id === v.id)!;
      mine = { match: v.id, team, referee: false, myVote: mvpVotes(toVMatch(raw)).get(viewerId) ?? null };
      if (team) break;
    }
    if (!mine) {
      const refOf = matches.find((v) => v.ref && views.some((t) => t.id === v.ref!.id && inTeam(t, viewerId)));
      if (refOf) mine = { match: refOf.id, team: null, referee: true, myVote: null };
    }
  }
  const me = viewerId ? elo.get(viewerId) : undefined;
  const readyTeams = views.filter((t) => t.members.length >= Math.max(1, minPlayers));
  const forceOf = (t: TeamView) => t.members.reduce((x, m) => x + rating(m.userId), 0) / t.members.length;
  const sortedReady = [...readyTeams].sort((x, y) => forceOf(y) - forceOf(x) || x.number - y.number).map((t) => t.id);
  const done = all.map(toVMatch).flatMap((m) => { const st = stateOf(m, members); return st.status === "VALIDATED" && st.result ? [{ a: m.teams[0], b: m.teams[1], sa: st.result.a, sb: st.result.b }] : []; });
  const label = (id: string) => teamShort(views.find((x) => x.id === id) ?? { number: 0 });
  return {
    cfg, formatText: formatText(cfg), round, matches, rest, pick, mine,
    elo: viewerId ? { rating: Math.round(rating(viewerId)), games: me?.games ?? 0, last: me?.last ?? null } : null,
    champ: (() => {
      const ch = readChamp(session.settings);
      if (!ch || cfg.mode !== "CHAMP" || round < ch.first) return null;
      const total = champRounds(ch, false).length;
      const inChamp = all.filter((m) => (m.round ?? 0) >= ch.first && typeof m.settings.pool === "number").map(toVMatch);
      return { round: Math.min(total, round - ch.first + 1), total, pools: ch.pools.map((g, k) => ({ name: `Poule ${POOL_NAMES[k] ?? k + 1}`, standings: standings(inChamp.filter((m) => m.settings.pool === k).flatMap((m) => { const st = stateOf(m, members); return st.status === "VALIDATED" && st.result ? [{ a: m.teams[0], b: m.teams[1], sa: st.result.a, sb: st.result.b }] : []; })).map((x) => ({ label: label(x.team), played: x.played, won: x.won, draws: x.draws, lost: x.lost, diff: x.pf - x.pa, pts: x.pts })) })) };
    })(),
    ready: readyTeams.map((t) => ({ id: t.id, label: teamShort(t), force: Math.round(forceOf(t)), players: t.members.length })),
    auto: cfg.mode === "CHAMP" ? poolLayout(sortedReady, cfg.pools, cfg.poolKind) : pairLayout(sortedReady, cfg.courts),
    waiting: (() => { const first = [...rm].sort((x, y) => Number(x.court) - Number(y.court))[0]; return Array.isArray(first?.settings.waiting) ? (first.settings.waiting as string[]).map(label) : []; })(),
    minPlayers,
    standings: standings(done).map((x) => ({ label: label(x.team), played: x.played, won: x.won, draws: x.draws, lost: x.lost, diff: x.pf - x.pa, pts: x.pts })),
    // Tous les eleves du cours, avec leur depart (tier des garcons, 1000 pour les filles) ; ceux qui ont joue d'abord classes.
    table: rosterIds.map((id) => { const e = elo.get(id); const st = starts.get(id) ?? { start: VOLLEY_START, tier: null }; return { id, name: nm(id), rating: Math.round(rating(id)), games: e?.games ?? 0, won: e?.won ?? 0, lost: e?.lost ?? 0, draws: e?.draws ?? 0, start: st.start, tier: st.tier }; }).sort((x, y) => y.rating - x.rating || x.name.localeCompare(y.name, "fr")),
  };
}
