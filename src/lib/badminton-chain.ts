// ENCHAINEMENT des equipes de 2 vers un grand tableau (Sartay 07/12 : « apres les matchs par equipe de 2, tu peux lancer
// automatiquement derriere un grand tableau, individuel, en 11 points, comme je viens de faire avec le groupe de 5-6 »).
//
// Quand TOUTES les rencontres du tournoi « Equipes de 2 » sont jouees (poules, rattrapages, suites, finale), et si le prof
// l'a demande (settings.team.duoThen), le tournoi est clos (il reste consultable) et un grand tableau individuel est lance
// a sa place, comme le prof le ferait a la main : memes eleves (ceux encore dans une equipe, sans les profs qui
// completaient), tetes de serie selon l'ELO du moment, 1 set de `duoThen.points`, sans 2 points d'ecart, memes terrains.
//
// Pas de cron : la verification se fait a l'affichage des pages du badminton (prof et eleves), qui se rafraichissent des
// qu'un score est encode. Plusieurs pages peuvent tenter l'enchainement en meme temps : le grand tableau a un identifiant
// DEDUIT du tournoi d'equipes, la base refuse le second (une seule creation, tout ou rien).
import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { activeTournament, badmintonRoster, loadEloBoard, loadTournamentMatches, sessionSport, type BmTournament } from "@/lib/badminton-server";
import { isSessionOpen } from "@/lib/scheduling";
import { teamsOf } from "@/lib/badminton-teams";
import { DOUBLES_POOL, makePlayers, readTourSettings, TOUR_KINDS } from "@/lib/badminton-tournament";
import { ELO_START } from "@/lib/badminton-elo";

// Identifiant du grand tableau qui suit un tournoi d'equipes (forme UUID v4, deduit : le meme a chaque tentative).
export function chainedId(duoId: string): string {
  const h = createHash("sha256").update(`duo-then:${duoId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

type SessionRow = Parameters<typeof badmintonRoster>[0] & Parameters<typeof isSessionOpen>[0] & { label?: string | null; cycleId?: string | null };

// true si le grand tableau vient d'etre lance (ou l'a ete par une autre page en meme temps) : relire les tournois.
export async function chainAfterDuo(session: SessionRow, tours: BmTournament[]): Promise<boolean> {
  const t = activeTournament(tours);
  const then = t?.kind === "TEAMS" && t.settings.team?.duo ? t.settings.team.duoThen : null;
  if (!t || !then || !t.sessionId || !isSessionOpen(session)) return false;
  try {
    const st = teamsOf(t.players, await loadTournamentMatches(t.id), t.settings);
    if (!st.done || !st.rounds.some((r) => r.rencontres.length)) return false;
    if (then.doubles) return await chainDoubles(session, t, st, then.points);
    // Joueurs : les eleves encore dans une equipe (pas partis), sans les profs (ils ne completaient que les equipes de 2).
    const roster = await badmintonRoster(session);
    const staff = new Set(roster.filter((p) => p.staff).map((p) => p.id));
    const gone = new Set(t.players.filter((p) => p.gone).map((p) => p.studentId));
    const ids = [...new Set(st.teams.flatMap((x) => x.members.filter((m) => !m.away).map((m) => m.id)))].filter((id) => !staff.has(id) && !gone.has(id));
    if (ids.length < 2) return false;
    const board = await loadEloBoard(await sessionSport(session));
    const eloOf = (id: string) => board.entries.get(id)?.rating ?? ELO_START;
    const settings = readTourSettings({ sets: 1, points: then.points, poolSize: 0, deuce: false, cap: 0, courts: t.settings.courts, perCourt: t.settings.perCourt, noCourts: t.settings.noCourts }, "BRACKET");
    const players = makePlayers("BRACKET", ids.map((id) => ({ id, elo: eloOf(id) })), settings);
    const day = new Date().toLocaleDateString("fr-BE", { day: "2-digit", month: "2-digit", timeZone: "Europe/Brussels" });
    const id = chainedId(t.id);
    const launchGames = Object.fromEntries(ids.map((x) => [x, board.entries.get(x)?.games ?? 0]));
    await db.transaction(async (tx) => {
      await tx.orm.public.BadmintonTournament.create({ id, sessionId: t.sessionId!, kind: "BRACKET", label: `${TOUR_KINDS.find((k) => k.id === "BRACKET")!.name} du ${day}`, settings: JSON.parse(JSON.stringify({ ...settings, fairCourts: true, seedCourts: true, launchGames, afterDuo: t.id })), createdById: t.createdById ?? "" });
      for (const p of players) await tx.orm.public.BadmintonTournamentPlayer.create({ tournamentId: id, studentId: p.studentId, pool: p.pool, seed: p.seed, elo: p.elo });
      await tx.orm.public.BadmintonTournament.where({ id: t.id }).update({ cancelledAt: Temporal.Now.instant(), cancelledBy: t.createdById ?? null });
    });
    return true;
  } catch (e) {
    // Une autre page l'a lance au meme moment (identifiant deja pris) : il existe, on relit. Sinon : rien ne change.
    const there = await db.orm.public.BadmintonTournament.where({ id: chainedId(t.id) }).first().catch(() => null);
    if (!there) console.error("chainAfterDuo", e);
    return !!there;
  }
}

// DOUBLES a la place du grand tableau (Sartay 11/12 : « on gardera les memes equipes, mais on fera des poules de 4 equipes de 2 ;
// il faudra calculer le handicap en fonction de la somme ELO de l'equipe ») : un tournoi en poules (POOLS) dont chaque joueur
// est le capitaine (le mieux classe) d'une equipe encore complete, son partenaire dans settings.doubles. Poules de 4 equipes
// PAR NIVEAU (somme des ELO), les dernieres a 3 si le compte ne tombe pas juste. L'equipe du prof qui completait reste telle
// quelle (« les memes equipes »). Une equipe a qui il manque un joueur (depart) ne joue pas les doubles.
async function chainDoubles(session: SessionRow, t: BmTournament, st: ReturnType<typeof teamsOf>, points: number): Promise<boolean> {
  const gone = new Set(t.players.filter((p) => p.gone).map((p) => p.studentId));
  const board = await loadEloBoard(await sessionSport(session));
  const eloOf = (id: string) => board.entries.get(id)?.rating ?? ELO_START;
  const pairs = st.teams
    .map((x) => x.members.filter((m) => !m.away && !gone.has(m.id)).map((m) => m.id))
    .filter((ids) => ids.length === 2)
    .map((ids) => [...ids].sort((p, q) => eloOf(q) - eloOf(p) || p.localeCompare(q)));
  if (pairs.length < 2) return false;
  const doubles = Object.fromEntries(pairs.map(([c, p]) => [c, p]));
  const settings = readTourSettings({ sets: 1, points, poolSize: DOUBLES_POOL, deuce: t.settings.deuce, cap: t.settings.cap, eloPerPoint: t.settings.eloPerPoint, courts: t.settings.courts, perCourt: t.settings.perCourt, noCourts: t.settings.noCourts, doubles }, "POOLS");
  const players = makePlayers("POOLS", pairs.map(([c, p]) => ({ id: c, elo: eloOf(c) + eloOf(p) })), settings);
  const day = new Date().toLocaleDateString("fr-BE", { day: "2-digit", month: "2-digit", timeZone: "Europe/Brussels" });
  const id = chainedId(t.id);
  const launchGames = Object.fromEntries(pairs.flat().map((x) => [x, board.entries.get(x)?.games ?? 0]));
  await db.transaction(async (tx) => {
    await tx.orm.public.BadmintonTournament.create({ id, sessionId: t.sessionId!, kind: "POOLS", label: `Doubles du ${day}`, settings: JSON.parse(JSON.stringify({ ...settings, fairCourts: true, launchGames, afterDuo: t.id, doubles })), createdById: t.createdById ?? "" });
    for (const p of players) await tx.orm.public.BadmintonTournamentPlayer.create({ tournamentId: id, studentId: p.studentId, pool: p.pool, seed: p.seed, elo: p.elo });
    await tx.orm.public.BadmintonTournament.where({ id: t.id }).update({ cancelledAt: Temporal.Now.instant(), cancelledBy: t.createdById ?? null });
  });
  return true;
}
