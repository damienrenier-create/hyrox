// Badminton (Sartay 20/10) : lecture des matchs d'une seance et regles d'acces, cote serveur. Voir src/lib/badminton.ts.
import { db } from "@/lib/db";
import { currentSchool } from "@/lib/school";
import { isPickleball, type BmSport } from "@/lib/badminton-sport";
import { memberNames } from "@/lib/staff-names";
import { teacherNameById } from "@/lib/staff";
import { isTestClass, notDeleted, readSessionClasses, readSessionGuests, readSessionSex } from "@/lib/session-roles";
import { isSessionOpen, toMs } from "@/lib/scheduling";
import { BM_FREE, doublesOfMatch, isOfficial, matchState, readKind, readRole, readSets, themeOf, type BmMatch } from "@/lib/badminton";
import { computeElo, type EloEntry, type EloGame } from "@/lib/badminton-elo";
import { teamsOf } from "@/lib/badminton-teams";
import { bracketOf, poolsOf, readGone, readLate, readTourKind, readTourSettings, type HandicapSample, type TourKind, type TourPlayer, type TourSettings } from "@/lib/badminton-tournament";
import { impactSourcesOf, myRallies, readRally, undoneRallies, readScoutConfig, readStrokeSheet, type MyRally, type Rally, type ScoutConfig, type StrokeSheet } from "@/lib/badminton-scout";
import { BM_SELF_EVAL_WINDOW_MS } from "@/lib/self-eval-timing";
import { betsOfMatch, handicapOfMatch } from "@/lib/badminton-constraints";
import { strokeTapsOf, type StrokeTap } from "@/lib/badminton-strokes";

export const BM_STAFF_ROLES = ["MASTER_ADMIN", "ADMIN", "GREFFIER"];
// Apres la fin de la seance, un eleve peut encore signer ou corriger ses matchs pendant ce delai.
export const BM_AFTER_MS = 24 * 3600_000;

export type BmPerson = { id: string; name: string; firstName: string; lastName: string; className: string | null; sex: string | null; staff: boolean };
type SessionLike = { id: string; wodType: string; settings?: unknown; isActive: boolean; opensAt?: unknown | null; closesAt?: unknown | null; raceEndedAt?: unknown | null; createdAt: unknown; deletedAt?: unknown | null };

// Les matchs d'une seance, ou tous les matchs libres (sessionId = BM_FREE).
export async function loadMatches(sessionId: string): Promise<BmMatch[]> {
  const free = sessionId === BM_FREE;
  const [rows, events] = await Promise.all([
    free ? db.orm.public.BadmintonMatch.where((m) => m.sessionId.isNull()).all() : db.orm.public.BadmintonMatch.where({ sessionId }).all(),
    free ? db.orm.public.BadmintonEvent.where((e) => e.sessionId.isNull()).all() : db.orm.public.BadmintonEvent.where({ sessionId }).all(),
  ]);
  return toMatches(rows, events);
}
// La page d'une seance (01/12, rapidite) : ses matchs ET ses observations de scouting, en UNE lecture (avant : deux fois les
// memes lignes, loadMatches puis loadScoutingMatches).
export async function loadSessionMatches(sessionId: string): Promise<{ matches: BmMatch[]; scouting: BmMatch[] }> {
  if (sessionId === BM_FREE) return { matches: await loadMatches(sessionId), scouting: [] };
  const [rows, events] = await Promise.all([db.orm.public.BadmintonMatch.where({ sessionId }).all(), db.orm.public.BadmintonEvent.where({ sessionId }).all()]);
  return { matches: toMatches(rows, events), scouting: toMatches(rows, events, true).filter((m) => m.scouting) };
}
// Les observations de scouting d'une seance (26/11) : jamais dans loadMatches (ce ne sont pas des matchs).
export async function loadScoutingMatches(sessionId: string): Promise<BmMatch[]> {
  const [rows, events] = await Promise.all([db.orm.public.BadmintonMatch.where({ sessionId }).all(), db.orm.public.BadmintonEvent.where({ sessionId }).all()]);
  return toMatches(rows, events, true).filter((m) => m.scouting);
}
// Un seul match et son journal.
export async function loadMatch(matchId: string): Promise<BmMatch | null> {
  const [rows, events] = await Promise.all([db.orm.public.BadmintonMatch.where({ id: matchId }).all(), db.orm.public.BadmintonEvent.where({ matchId }).all()]);
  return toMatches(rows, events, true)[0] ?? null;
}

type MatchRow = { id: string; sessionId: string | null; playerAId: string; playerBId: string; createdById: string; createdAt: unknown; tournamentId?: string | null };
type EventRow = { id: string; matchId: string; kind: string; sets: unknown; authorId: string; role: string; at: unknown; targetId?: string | null };
// keepScouting : garder les observations de scouting (26/11) ; par defaut elles sont ecartees (ni ELO, ni tournoi, ni listes).
function toMatches(rows: MatchRow[], events: EventRow[], keepScouting = false): BmMatch[] {
  return rows
    .map((m) => ({
      id: m.id,
      sessionId: m.sessionId,
      playerAId: m.playerAId,
      playerBId: m.playerBId,
      createdById: m.createdById,
      createdAt: toMs(m.createdAt),
      tournamentId: m.tournamentId ?? null,
      events: events
        .filter((e) => e.matchId === m.id)
        .flatMap((e) => {
          const kind = readKind(e.kind);
          // THEME / RALLY (24/11) : leurs parametres sont dans la colonne JSON (`data`), pas des sets.
          const raw = kind === "THEME" || kind === "RALLY" || kind === "SCOUT" || kind === "HANDICAP" || kind === "BET" || kind === "STROKE" || kind === "SCOUTING" || kind === "TIPS" || kind === "GUEST" || kind === "DOUBLES";
          return kind ? [{ id: e.id, kind, sets: raw ? null : readSets(e.sets), authorId: e.authorId, role: readRole(e.role), at: toMs(e.at), targetId: e.targetId ?? null, ...(raw ? { data: e.sets } : {}) }] : [];
        }),
    }))
    .map((m) => ({ ...m, scouting: m.events.some((e) => e.kind === "SCOUTING") }))
    .filter((m) => keepScouting || !m.scouting)
    .sort((a, b) => b.createdAt - a.createdAt);
}

// Renfort d'un tournoi par equipes (30/11) : le cote du joueur venu d'une autre equipe (ligne GUEST : le joueur en trop).
function renfortSide(m: BmMatch): "A" | "B" | null {
  const e = m.events.find((x) => x.kind === "GUEST");
  const extra = (e?.data as { extra?: unknown } | null | undefined)?.extra;
  return typeof extra === "string" && extra ? (extra === m.playerAId ? "B" : "A") : null;
}

// ===== Tournois (Sartay 09/11, regles dans src/lib/badminton-tournament.ts) =====
export type BmTournament = { id: string; sessionId: string | null; kind: TourKind; label: string; settings: TourSettings; createdAt: number; closedAt: number | null; players: TourPlayer[]; createdById?: string };
// Les tournois d'une seance (`sessionId`), ou tous ceux qui ne sont pas clos (`null`, pour les continuer ailleurs).
export async function loadTournaments(sessionId: string | null): Promise<BmTournament[]> {
  const rows = sessionId ? await db.orm.public.BadmintonTournament.where({ sessionId }).all() : await db.orm.public.BadmintonTournament.where((t) => t.cancelledAt.isNull()).all();
  if (!rows.length) return [];
  const players = await db.orm.public.BadmintonTournamentPlayer.where((p) => p.tournamentId.in(rows.map((r) => r.id))).all();
  return rows
    .map((r) => ({
      id: r.id,
      sessionId: r.sessionId ?? null,
      kind: readTourKind(r.kind),
      label: r.label,
      settings: readTourSettings(r.settings, readTourKind(r.kind)),
      createdAt: toMs(r.createdAt),
      closedAt: r.cancelledAt ? toMs(r.cancelledAt) : null,
      createdById: r.createdById,
      players: players.filter((p) => p.tournamentId === r.id).map((p) => ({ studentId: p.studentId, pool: p.pool, seed: p.seed, elo: p.elo, ...(readLate(r.settings).includes(p.studentId) ? { late: true } : {}), ...(readGone(r.settings).includes(p.studentId) ? { gone: true } : {}) })),
    }))
    .sort((a, b) => b.createdAt - a.createdAt);
}
// Les matchs d'un tournoi, toutes seances confondues (un tournoi peut se continuer au cours suivant).
export async function loadTournamentMatches(tournamentId: string): Promise<BmMatch[]> {
  const rows = await db.orm.public.BadmintonMatch.where({ tournamentId }).all();
  if (!rows.length) return [];
  const events = await db.orm.public.BadmintonEvent.where((e) => e.matchId.in(rows.map((r) => r.id))).all();
  return toMatches(rows, events);
}
// Le tournoi en cours d'une seance (un seul a la fois) : le plus recent qui n'a pas ete clos.
export const activeTournament = (list: BmTournament[]): BmTournament | null => list.find((t) => !t.closedAt) ?? null;

// Plusieurs seances de badminton ouvertes pour un meme eleve (deux profs dont les creneaux n'ont pas ete fusionnes ;
// Sartay 26/11 : « par defaut, si un prof lance un tournoi, c'est son bouton qui s'affiche sur le telephone de tous
// les eleves, surtout si l'autre prof n'a pas lance de tournoi ») : s'il y a un tournoi en cours, seules les seances
// a tournoi restent (d'abord celle ou l'eleve joue) ; les autres seances (Hyrox…) ne bougent pas. `tour` : le tournoi
// en cours de chaque seance gardee, et `inTour` : l'eleve y joue (pas parti).
export async function preferTournamentSessions<T extends { id: string; wodType: string }>(open: T[], studentId: string): Promise<{ sessions: T[]; tour: Map<string, { label: string; inTour: boolean }> }> {
  const tour = new Map<string, { label: string; inTour: boolean }>();
  for (const s of open.filter((x) => x.wodType === "BADMINTON")) {
    const t = activeTournament(await loadTournaments(s.id));
    if (t) tour.set(s.id, { label: t.label, inTour: t.players.some((p) => p.studentId === studentId && !p.gone) });
  }
  if (!tour.size) return { sessions: open, tour };
  const mineIn = open.some((s) => tour.get(s.id)?.inTour);
  const keep = (s: T) => s.wodType !== "BADMINTON" || (mineIn ? !!tour.get(s.id)?.inTour : tour.has(s.id));
  return { sessions: open.filter(keep), tour };
}

// ===== Classement ELO (Sartay 03/11, regles dans src/lib/badminton-elo.ts) =====
// Tous les matchs de toutes les seances de badminton et les matchs libres officiels (inter-classes), recalcules a chaque
// affichage. La classe de test
// (7A) n'entre jamais dans les statistiques des vraies classes : ses eleves ont leur classement a part (pour les tests).
// sport (pickleball seulement, 04/12) : ceux qui ont joue au moins un match de pickleball (les autres y gardent leur ELO de
// badminton, sans match de pickleball).
export type EloBoard = { entries: Map<string, EloEntry>; people: Map<string, BmPerson>; test: Set<string>; sport?: Set<string> };
// RAPIDITE (Sartay 01/12 : « l'app est de plus en plus lente, la 4G des eleves rame ») : le classement relisait TOUT
// l'historique (18 307 lignes, 5,4 Mo le 01/12, dont 14 046 « photos » du score en direct) a chaque affichage, et chaque
// telephone le refaisait toutes les 8 s quand le handicap ou les mises etaient actifs (2,8 s a chaque fois).
// 1. Seules les lignes utiles au calcul : sans LIVE (un LIVE n'est accepte que pendant le direct, jamais apres le score :
//    il ne change aucun match fini ; un match encore en direct n'est pas officiel), ni le scouting (RALLY, UNRALLY, STROKE).
// 2. Le resultat est garde en memoire (par ecole) tant que rien ne change pour le classement : la cle compte les lignes
//    utiles (jamais effacees : un ajout, une annulation, une seance a la corbeille ou restauree la change).
// Aussi le pouls des eleves (badmintonPulseAction) : ce qui change un ecran, sans les touchers du direct ni du scouting.
export const BM_RESULT_KINDS = ["SCORE", "VALIDATE", "DISPUTE", "CANCEL", "WITNESS_ASK", "WITNESS", "WITNESS_NO", "REMATCH", "THEME", "SCOUT", "SCOUTING", "HANDICAP", "BET", "TIPS", "GUEST", "DOUBLES"];
const ELO_KINDS = BM_RESULT_KINDS;
const eloMemo = new Map<string, { key: string; board: Promise<EloBoard> }>();
// Le sport d'une seance du moteur badminton (03/12, voir badminton-sport.ts) : sa seance-type ou son cycle « Pickleball ».
export async function sessionSport(session: { label?: string | null; cycleId?: string | null } | null | undefined): Promise<BmSport> {
  if (!session) return "BADMINTON";
  if (isPickleball(session.label)) return "PICKLEBALL";
  if (!session.cycleId) return "BADMINTON";
  const cycle = await db.orm.public.Cycle.where({ id: session.cycleId }).first();
  return isPickleball(cycle?.name) ? "PICKLEBALL" : "BADMINTON";
}
// Les seances (non supprimees) du moteur badminton, chacune avec son sport.
async function bmSessionsBySport(): Promise<{ id: string; sport: BmSport }[]> {
  const [sessions, cycles] = await Promise.all([db.orm.public.Session.where({ wodType: "BADMINTON" }).all(), db.orm.public.Cycle.where({}).all()]);
  const cycleName = new Map(cycles.map((c) => [c.id, c.name]));
  return sessions.filter(notDeleted).map((s) => ({ id: s.id, sport: isPickleball(s.label) || isPickleball(s.cycleId ? cycleName.get(s.cycleId) : null) ? "PICKLEBALL" : "BADMINTON" }));
}
// sport (03/12) : le classement du badminton (matchs des seances de badminton + matchs libres), ou celui du pickleball, qui
// part de l'ELO de badminton de chacun (classement, nombre de matchs) ; un eleve sans match de pickleball y garde son ELO de
// badminton.
export async function loadEloBoard(sport: BmSport = "BADMINTON"): Promise<EloBoard> {
  const [schoolId, n, list, handicaps] = await Promise.all([
    currentSchool(),
    db.orm.public.BadmintonEvent.where((e) => e.kind.in(ELO_KINDS)).aggregate((a) => ({ n: a.count() })),
    bmSessionsBySport(),
    db.orm.public.BadmintonTournament.where({ kind: "HANDICAP" }).aggregate((a) => ({ n: a.count() })),
  ]);
  const school = `${String(schoolId ?? "origine")}|${sport}`; // chaque ecole a son classement (lib/db.ts filtre par ecole), chaque sport aussi
  const key = `${n.n}|${list.length}|${list.filter((s) => s.sport === "PICKLEBALL").length}|${handicaps.n}`;
  const hit = eloMemo.get(school);
  if (hit && hit.key === key) return hit.board;
  const board = sport === "PICKLEBALL" ? computePickleBoard(list) : computeEloBoard(list.filter((s) => s.sport === "BADMINTON").map((s) => s.id), true);
  eloMemo.set(school, { key, board });
  board.catch(() => { if (eloMemo.get(school)?.board === board) eloMemo.delete(school); });
  return board;
}
async function computePickleBoard(list: { id: string; sport: BmSport }[]): Promise<EloBoard> {
  const base = await loadEloBoard("BADMINTON");
  const start = new Map([...base.entries].map(([id, e]) => [id, { rating: e.rating, games: e.games }]));
  const own = await computeEloBoard(list.filter((s) => s.sport === "PICKLEBALL").map((s) => s.id), false, start);
  return { entries: new Map([...base.entries, ...own.entries]), people: new Map([...base.people, ...own.people]), test: new Set([...base.test, ...own.test]), sport: new Set(own.entries.keys()) };
}
// Matchs de pickleball d'un eleve (04/12) : son ELO de depart (badminton) compte ses matchs de badminton dans `games`.
export const sportGames = (board: EloBoard, e: EloEntry): number => (board.sport ? (board.sport.has(e.id) ? e.won + e.draws + e.lost : 0) : e.games);

// Les eleves du PICKLEBALL (04/12, Sartay : « ajoute un classement pickleball juste pour S. Baugnee et ses eleves ») : ceux
// des classes d'une seance de pickleball (du sexe de la seance si elle est garcons / filles, invites compris), et quiconque
// a joue un match de pickleball. Personne tant qu'aucune seance de pickleball n'a ete ouverte. Eux seuls voient le
// classement du pickleball, et n'y voient qu'eux.
export async function pickleballGroup(): Promise<{ classes: string[]; ids: Set<string> }> {
  const [sessions, cycles] = await Promise.all([db.orm.public.Session.where({ wodType: "BADMINTON" }).all(), db.orm.public.Cycle.where({}).all()]);
  const cycleName = new Map(cycles.map((c) => [c.id, c.name]));
  const pk = sessions.filter(notDeleted).filter((s) => isPickleball(s.label) || isPickleball(s.cycleId ? cycleName.get(s.cycleId) : null));
  if (!pk.length) return { classes: [], ids: new Set() };
  const [students, rows] = await Promise.all([db.orm.public.User.where({ role: "STUDENT" }).all(), db.orm.public.BadmintonMatch.where((m) => m.sessionId.in(pk.map((s) => s.id))).all()]);
  const ids = new Set<string>();
  for (const s of pk) {
    const classes = readSessionClasses(s.settings), sex = readSessionSex(s.settings), guests = readSessionGuests(s.settings);
    for (const u of students) if (guests.includes(u.id) || (u.className && classes.includes(u.className) && (!sex || !u.sex || u.sex === sex))) ids.add(u.id);
  }
  const isStudent = new Set(students.map((u) => u.id));
  for (const m of rows) for (const p of [m.playerAId, m.playerBId]) if (isStudent.has(p)) ids.add(p);
  return { classes: [...new Set(pk.flatMap((s) => readSessionClasses(s.settings)))], ids };
}
async function computeEloBoard(ids: string[], withFree: boolean, start?: Map<string, { rating: number; games: number }>): Promise<EloBoard> {
  const [rows, events, freeRows, freeEvents] = await Promise.all([
    ids.length ? db.orm.public.BadmintonMatch.where((m) => m.sessionId.in(ids)).all() : Promise.resolve([]),
    ids.length ? db.orm.public.BadmintonEvent.where((e) => e.sessionId.in(ids)).where((e) => e.kind.in(ELO_KINDS)).all() : Promise.resolve([]),
    withFree ? db.orm.public.BadmintonMatch.where((m) => m.sessionId.isNull()).all() : Promise.resolve([]),
    withFree ? db.orm.public.BadmintonEvent.where((e) => e.sessionId.isNull()).where((e) => e.kind.in(ELO_KINDS)).all() : Promise.resolve([]),
  ]);
  // Les LIVE d'un match SANS score encode comptent : un direct jamais termine peut etre valide plus tard par le prof avec son
  // dernier score (0de93cef, 06/11 → valide le 09/11). Apres un SCORE, un LIVE ne change plus rien (le SCORE remplace tout ce
  // qu'un LIVE avait pose, et liveCtx refuse un LIVE une fois le score encode).
  const scored = new Set([...events, ...freeEvents].filter((e) => e.kind === "SCORE" && e.sets !== null).map((e) => e.matchId));
  const open = [...rows, ...freeRows].filter((r) => !scored.has(r.id)).map((r) => r.id);
  const lives = open.length ? await db.orm.public.BadmintonEvent.where((e) => e.matchId.in(open)).where((e) => e.kind.in(["LIVE"])).all() : [];
  const freeIds = new Set(freeRows.map((r) => r.id));
  const matches = [...toMatches(rows, [...events, ...lives.filter((e) => !freeIds.has(e.matchId))]), ...toMatches(freeRows, [...freeEvents, ...lives.filter((e) => freeIds.has(e.matchId))])];
  if (!matches.length) return { entries: new Map(), people: new Map(), test: new Set() };
  const people = await peopleOf(matches);
  const test = new Set([...people.values()].filter((p) => isTestClass(p.className)).map((p) => p.id));
  // Matchs d'un championnat a handicap, ou avec la contrainte handicap (26/11 soir) : esperance ½ ; mises : voir badminton-elo.ts.
  const even = new Set((await db.orm.public.BadmintonTournament.where({ kind: "HANDICAP" }).all()).map((t) => t.id));
  const games: EloGame[] = [];
  for (const m of matches) {
    const st = matchState(m);
    if (!isOfficial(m, st) || test.has(m.playerAId) !== test.has(m.playerBId)) continue;
    const dbl = doublesOfMatch(m); // double (11/12) : les 4 joueurs
    games.push({ matchId: m.id, at: m.createdAt, a: m.playerAId, b: m.playerBId, sets: st.sets!, result: st.result!, even: (!!m.tournamentId && even.has(m.tournamentId)) || !!handicapOfMatch(m), themed: !!themeOf(m), bets: dbl ? null : betsOfMatch(m), renfort: dbl ? null : renfortSide(m), ...(dbl ? { a2: dbl[0], b2: dbl[1] } : {}) });
  }
  return { entries: computeElo(games, start), people, test };
}

// Les sets joues (vraies classes) pour calculer le bareme du handicap : ecart d'ELO avant le match, ecart de points, longueur.
export function handicapSamples(board: EloBoard): HandicapSample[] {
  const seen = new Set<string>();
  const out: HandicapSample[] = [];
  for (const e of board.entries.values()) {
    if (board.test.has(e.id)) continue;
    for (const s of e.steps) {
      if (seen.has(s.matchId) || s.even || s.themed) continue; // un set de championnat a handicap est fait pour finir a egalite ; un match a theme ne se compte pas pareil : hors calcul
      seen.add(s.matchId);
      const os = board.entries.get(s.opponentId)?.steps.find((x) => x.matchId === s.matchId);
      if (!os) continue;
      for (const [x, y] of s.sets) out.push({ gap: s.before - os.before, margin: x - y, len: Math.max(x, y) });
    }
  }
  return out;
}

// Groupe de cours d'un eleve pour le classement : les classes (et le sexe, si la seance est garcons / filles) de sa
// derniere seance de badminton ; sinon sa classe seule.
export async function badmintonGroupOf(className: string | null): Promise<{ classes: string[]; sex: string | null }> {
  if (!className) return { classes: [], sex: null };
  const sessions = (await db.orm.public.Session.where({ wodType: "BADMINTON" }).all())
    .filter((s) => notDeleted(s) && readSessionClasses(s.settings).includes(className))
    .sort((a, b) => toMs(b.opensAt ?? b.createdAt) - toMs(a.opensAt ?? a.createdAt));
  return sessions[0] ? { classes: readSessionClasses(sessions[0].settings), sex: readSessionSex(sessions[0].settings) } : { classes: [className], sex: null };
}

// Matchs libres (03/11) : n'importe quel eleve, toutes classes ; les eleves de test (7A) entre eux seulement.
export async function freeRoster(test: boolean): Promise<BmPerson[]> {
  const students = await db.orm.public.User.where({ role: "STUDENT" }).all();
  return [
    ...students
      .filter((u) => u.className && isTestClass(u.className) === test)
      .map((u) => person(u, null))
      .sort((a, b) => a.lastName.localeCompare(b.lastName, "fr") || a.firstName.localeCompare(b.firstName, "fr")),
    ...(await teachersAsPlayers()),
  ];
}

// Les profs jouent aussi (Sartay 06/11 : « les profs doivent etre joignables et jouables dans n'importe quel match ») :
// ils sont dans toutes les listes de joueurs, seance ou match libre.
async function teachersAsPlayers(): Promise<BmPerson[]> {
  const [users, names] = await Promise.all([db.orm.public.User.where({}).all(), teacherNameById()]);
  return users.filter((u) => BM_TEACHER_ROLES.includes(u.role)).map((u) => person(u, names.get(u.id) ?? null)).sort((a, b) => a.name.localeCompare(b.name, "fr"));
}
const BM_TEACHER_ROLES = ["MASTER_ADMIN", "ADMIN"];
// Une personne telle que les listes de choix l'affichent : un prof porte « prof » a la place d'une classe.
export const pickerRef = (p: BmPerson) => ({ id: p.id, name: p.name, className: p.staff ? "prof" : p.className });

// Onglet « Classement » de l'espace eleve : des que sa classe a eu une seance de badminton, ou qu'il a joue un match.
export async function badmintonTabVisible(userId: string, className: string | null): Promise<boolean> {
  const sessions = (await db.orm.public.Session.where({ wodType: "BADMINTON" }).all()).filter(notDeleted);
  if (!sessions.length) return false;
  if (className && sessions.some((s) => readSessionClasses(s.settings).includes(className))) return true;
  return !!(await db.orm.public.BadmintonMatch.where({ playerAId: userId }).first()) || !!(await db.orm.public.BadmintonMatch.where({ playerBId: userId }).first());
}

// Eleves de la seance : ceux de ses classes (et les 1P, souvent integres a d'autres classes, comme au greffier), du sexe
// de la seance si elle est garcons / filles (sexe inconnu : propose quand meme) ; puis les profs (06/11).
export async function badmintonRoster(session: SessionLike): Promise<BmPerson[]> {
  const classes = readSessionClasses(session.settings);
  const sex = readSessionSex(session.settings);
  const guests = readSessionGuests(session.settings); // eleves invites d'une autre classe (17/11)
  const students = await db.orm.public.User.where({ role: "STUDENT" }).all();
  return [
    ...students
      .filter((u) => guests.includes(u.id) || (u.className && (classes.includes(u.className) || /^1p/i.test(u.className)) && (!sex || !u.sex || u.sex === sex)))
      .map((u) => person(u, null))
      .sort((a, b) => (a.className ?? "").localeCompare(b.className ?? "", "fr", { numeric: true }) || a.lastName.localeCompare(b.lastName, "fr") || a.firstName.localeCompare(b.firstName, "fr")),
    ...(await teachersAsPlayers()),
  ];
}

type UserRow = { id: string; role: string; name: string; firstName?: string | null; lastName?: string | null; className?: string | null; sex?: string | null };
function person(u: UserRow, staffName: string | null): BmPerson {
  const n = memberNames(u as Parameters<typeof memberNames>[0]);
  const staff = u.role !== "STUDENT";
  return { id: u.id, name: staff ? staffName ?? u.name : `${n.firstName} ${n.lastName}`.trim() || u.name, firstName: n.firstName || u.name, lastName: n.lastName, className: staff ? null : u.className ?? null, sex: u.sex ?? null, staff };
}

// Noms de tous ceux qui apparaissent dans les matchs (joueurs, arbitres, profs).
export async function peopleOf(matches: BmMatch[], extra: string[] = []): Promise<Map<string, BmPerson>> {
  const ids = [...new Set([...extra, ...matches.flatMap((m) => [m.playerAId, m.playerBId, m.createdById, ...m.events.map((e) => e.authorId), ...(doublesOfMatch(m) ?? [])])])];
  if (!ids.length) return new Map();
  const [users, teachers] = await Promise.all([db.orm.public.User.where((u) => u.id.in(ids)).all(), teacherNameById()]);
  return new Map(users.map((u) => [u.id, person(u, teachers.get(u.id) ?? null)]));
}

// Un eleve encode dans une seance de SA classe (ou il a deja un match) ; un prof partout.
export async function studentInSession(session: SessionLike, userId: string, className: string | null): Promise<boolean> {
  const classes = readSessionClasses(session.settings);
  if (className && (classes.includes(className) || /^1p/i.test(className))) return true;
  if (readSessionGuests(session.settings).includes(userId)) return true; // eleve invite (17/11)
  const mine = await db.orm.public.BadmintonMatch.where({ sessionId: session.id }).all();
  return mine.some((m) => m.playerAId === userId || m.playerBId === userId || m.createdById === userId);
}

// Fenetre d'ecriture d'un eleve : seance ouverte, ou terminee depuis moins de 24 h (signer apres la sonnerie).
export function pupilWindowOpen(session: SessionLike, nowMs = Date.now()): boolean {
  if (session.deletedAt) return false;
  if (isSessionOpen(session as Parameters<typeof isSessionOpen>[0], nowMs)) return true;
  if (session.opensAt && nowMs < toMs(session.opensAt)) return false;
  return nowMs < pupilWindowEnd(session);
}
// Fin de cette fenetre : 24 h apres la fin de la seance.
export function pupilWindowEnd(session: SessionLike): number {
  return sessionEndMs(session) + BM_AFTER_MS;
}
// Fin du cours (heure prevue de fin).
export function sessionEndMs(session: SessionLike): number {
  return session.closesAt ? toMs(session.closesAt) : session.raceEndedAt ? toMs(session.raceEndedAt) : toMs(session.createdAt) + 12 * 3600_000;
}
// Auto-evaluation de badminton (26/11 soir) : ouverte pendant le cours et jusqu'a 3 JOURS apres sa fin (avant : 24 h ;
// les mots selon le moment de l'envoi : src/lib/self-eval-timing.ts). Encoder ses matchs reste limite a 24 h.
export function selfEvalEnd(session: SessionLike): number {
  return sessionEndMs(session) + BM_SELF_EVAL_WINDOW_MS;
}
export function selfEvalOpen(session: SessionLike, nowMs = Date.now()): boolean {
  if (session.deletedAt) return false;
  if (isSessionOpen(session as Parameters<typeof isSessionOpen>[0], nowMs)) return true;
  if (session.opensAt && nowMs < toMs(session.opensAt)) return false;
  return nowMs < selfEvalEnd(session);
}
// Pas d auto-evaluation avant 2 matchs (Sartay 30/11 : « remplir son auto-eval avant d avoir fait 2 matchs ? pas ok, sauf
// si ce n est pas un joueur evidemment »). Joueur = inscrit a un tournoi du cours (et pas parti), ou a deja joue un match ;
// un match compte quand il a un score (en attente de validation ou valide). Apres la fin du cours, plus de match possible :
// le verrou tombe (sinon un eleve elimine apres un match ne pourrait jamais la remplir, et perdrait son classement ELO).
export const SELF_EVAL_MIN_MATCHES = 2;
// 30/11, 11 h (Sartay : « il faut au moins avoir joue 75 % de ses matchs avant que ce soit possible ») : pendant un tournoi,
// need = 75 % (arrondi au-dessus) de SES matchs connus du tournoi (ni repos, ni adversaire parti, ni tour pas encore tire) ;
// hors tournoi : SELF_EVAL_MIN_MATCHES. Toujours leve a la fin du cours ; un eleve qui ne joue pas n est pas bloque.
export const SELF_EVAL_SHARE = 0.75;
export async function selfEvalGate(session: SessionLike, userId: string, nowMs = Date.now()): Promise<{ played: number; need: number; blocked: boolean }> {
  const played = (await loadMatches(session.id)).filter((m) => (m.playerAId === userId || m.playerBId === userId) && ["PENDING", "VALIDATED"].includes(matchState(m).status)).length;
  // 30/11 (Sartay : « fin du cours, quoi qu'il arrive les auto-evals doivent etre dispos ») : plus de verrou pendant les 10
  // dernieres minutes (le rappel de fin de cours s'affiche), ni des que le prof ferme la seance (meme avant l'heure).
  if (nowMs >= sessionEndMs(session) - 10 * 60_000 || !session.isActive) return { played, need: 0, blocked: false };
  // Le prof l'a ouverte a tous (30/11 : « lance l'auto-eval pour tout le monde maintenant »).
  if ((session.settings as { selfEvalAll?: unknown } | null)?.selfEvalAll === true) return { played, need: 0, blocked: false };
  const tours = (await loadTournaments(session.id)).sort((x, y) => y.createdAt - x.createdAt);
  const t = tours.find((x) => x.players.some((p) => p.studentId === userId));
  const me = t?.players.find((p) => p.studentId === userId);
  if (!t || !me) return { played, need: SELF_EVAL_MIN_MATCHES, blocked: played > 0 && played < SELF_EVAL_MIN_MATCHES };
  if (me.gone) return { played, need: 0, blocked: false };
  const tm = await loadTournamentMatches(t.id);
  const mine = (p: { a?: string | null; b?: string | null }) => p.a === userId || p.b === userId;
  const all: { status: string }[] = t.kind === "TEAMS"
    ? teamsOf(t.players, tm, t.settings).rounds.flatMap((r) => r.rencontres.flatMap((x) => x.matches.filter(mine)))
    : t.kind === "BRACKET"
      ? bracketOf(t.players, tm).rounds.flatMap((r) => r.groups.flatMap((g) => g.pairings.filter(mine)))
      // Poules (30/11 : « 75 % de la premiere ronde des poules evidemment ; une revanche ne doit pas en faire partie ») : l'aller seul.
      : poolsOf(t.players, tm, t.kind === "HANDICAP" ? t.settings : null, t.settings.poolLegs).flatMap((p) => [...p.rounds.filter((r) => !p.twice || r.n <= p.rounds.length / 2).flatMap((r) => r.pairings), ...p.catchUp].filter(mine));
  const real = all.filter((p) => p.status !== "bye" && p.status !== "gone" && p.status !== "wait");
  const done = real.filter((p) => p.status === "played" || p.status === "disputed" || p.status === "tie").length;
  const need = Math.max(1, Math.ceil(real.length * SELF_EVAL_SHARE));
  return { played: done, need, blocked: real.length > 0 && done < need };
}

// CLASSEMENT ELO reserve a ceux qui ont rempli leur auto-evaluation (Sartay 26/11 soir : « bonne idee : pour avoir acces
// au classement ELO, faut avoir rempli l'auto-eval »). Le cours qui compte : le dernier cours de badminton ou l'eleve a
// joue un match (ni annule, ni observation) ; pendant un cours pas encore fini, c'est le precedent (sauf s'il a deja
// rempli celle du cours en cours). null = acces libre. Sinon : le cours a remplir, et s'il est encore ouvert (3 jours) ;
// ferme = « attends ton prochain cours » (le prochain cours remplace celui-ci des qu'il y joue un match).
// La regle vaut pour les cours a partir du 26/11/2026 (jour ou elle a ete decidee) : un cours plus ancien sans auto-eval ne
// bloque personne (les eleves ne connaissaient pas la regle).
export const ELO_GATE_FROM_MS = Date.UTC(2026, 10, 25, 23, 0); // 26/11/2026 00:00 a Bruxelles
export type EloGate = { sessionId: string; dateMs: number; endMs: number; open: boolean };
export async function eloGate(userId: string, nowMs = Date.now()): Promise<EloGate | null> {
  const [asA, asB] = await Promise.all([db.orm.public.BadmintonMatch.where({ playerAId: userId }).all(), db.orm.public.BadmintonMatch.where({ playerBId: userId }).all()]);
  const rows = [...asA, ...asB].filter((m) => m.sessionId);
  if (!rows.length) return null;
  const events = await db.orm.public.BadmintonEvent.where((e) => e.matchId.in(rows.map((m) => m.id))).all();
  const played = toMatches(rows, events).filter((m) => { const st = matchState(m); return (st.status === "PENDING" || st.status === "VALIDATED") && !!st.sets; });
  const ids = [...new Set(played.map((m) => m.sessionId as string))];
  if (!ids.length) return null;
  const [sessions, evals] = await Promise.all([
    db.orm.public.Session.where((s) => s.id.in(ids)).all(),
    db.orm.public.SelfEvaluation.where({ studentId: userId }).all(),
  ]);
  const done = new Set(evals.map((e) => e.sessionId));
  const list = sessions.filter((s) => !s.deletedAt && s.wodType === "BADMINTON").sort((a, b) => sessionEndMs(b) - sessionEndMs(a));
  for (const s of list) {
    if (done.has(s.id)) return null; // la plus recente qui compte est remplie
    if (sessionEndMs(s) < ELO_GATE_FROM_MS) return null; // cours d'avant la regle
    if (sessionEndMs(s) > nowMs) continue; // cours en cours, pas rempli : on regarde le precedent
    return { sessionId: s.id, dateMs: toMs(s.opensAt ?? s.createdAt), endMs: sessionEndMs(s), open: selfEvalOpen(s, nowMs) };
  }
  return null;
}

// ===== Scouting (24/11, regles dans src/lib/badminton-scout.ts) =====
// Reglages de scouting de toutes les seances de badminton : les couches de chaque eleve suivent son dernier reglage.
export async function loadScoutConfigs(): Promise<ScoutConfig[]> {
  return (await db.orm.public.Session.where({ wodType: "BADMINTON" }).all()).filter(notDeleted).map((s) => readScoutConfig(s.settings));
}
// Tout le scouting d'un joueur : les echanges notes dans ses matchs (vus de son cote) et les fiches techniques remplies
// sur lui (la plus recente de chaque scout dans chaque match). Matchs annules exclus.
export type PlayerSheet = { sheet: StrokeSheet; by: string; at: number; matchId: string };
// strokes (26/11 soir) : les coups notes par les scouts de coups, avec le match ou ils l'ont ete.
export async function loadPlayerScouting(playerId: string): Promise<{ rallies: MyRally[]; sheets: PlayerSheet[]; scouts: Map<string, BmPerson>; strokes: (StrokeTap & { matchId: string })[] }> {
  const rows = [...(await db.orm.public.BadmintonMatch.where({ playerAId: playerId }).all()), ...(await db.orm.public.BadmintonMatch.where({ playerBId: playerId }).all())];
  if (!rows.length) return { rallies: [], sheets: [], scouts: new Map(), strokes: [] };
  const events = await db.orm.public.BadmintonEvent.where((e) => e.matchId.in(rows.map((r) => r.id))).all();
  const matches = toMatches(rows, events, true).filter((m) => matchState(m).status !== "CANCELLED"); // observations de scouting comprises (26/11)
  const raw: { matchId: string; at: number; rally: Rally; side: 0 | 1 }[] = [];
  const latest = new Map<string, PlayerSheet>();
  const keep = impactSourcesOf(matches, playerId); // 14/12 : impacts pour les deux joueurs, un releve par match (badminton-scout)
  for (const m of matches) {
    const side: 0 | 1 = m.playerAId === playerId ? 0 : 1;
    for (const e of m.events) {
      if (e.kind === "RALLY" && !undoneRallies(m.events).has(e.id) && keep.has(m.id)) { const r = readRally(e.data); if (r) raw.push({ matchId: m.id, at: e.at, rally: r, side }); }
      if (e.kind === "SCOUT" && e.targetId === playerId) {
        const sheet = readStrokeSheet(e.data);
        const k = `${m.id}|${e.authorId}`;
        if (sheet && (!latest.has(k) || latest.get(k)!.at < e.at)) latest.set(k, { sheet, by: e.authorId, at: e.at, matchId: m.id });
      }
    }
  }
  const sheets = [...latest.values()].sort((a, b) => b.at - a.at);
  const strokes = matches.flatMap((m) => strokeTapsOf(m.events, playerId).map((t) => ({ ...t, matchId: m.id })));
  return { rallies: myRallies(raw), sheets, scouts: await peopleOf([], [...new Set(sheets.map((s) => s.by))]), strokes };
}
