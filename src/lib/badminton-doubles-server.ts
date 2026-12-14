// Equipes et poules des DOUBLES (Sartay 11/12, glisser-deposer du prof) : lecture de l'etat, geste (src/lib/badminton-doubles.ts),
// ecriture. Appele par editDoublesAction (src/app/eleve/badminton-actions.ts) APRES le controle d'acces (prof de la seance).
// Les lignes joueurs sont mises a jour en place (aucune n'est effacee) ; settings.doublesEditedAt change a chaque geste pour
// que le pouls (badmintonPulseAction hache les reglages des tournois) rafraichisse tous les ecrans.
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { matchState } from "@/lib/badminton";
import { badmintonRoster, handicapSamples, loadEloBoard, loadTournamentMatches, loadTournaments, peopleOf, sessionSport } from "@/lib/badminton-server";
import { DOUBLES_POOL, DUO_POINTS, HANDICAP_ELO_PER_POINT, POOL_NAMES, calibrateHandicap, makeManualPools, readGone, readTourSettings } from "@/lib/badminton-tournament";
import { ELO_START } from "@/lib/badminton-elo";
import { applyDoublesEdit, doublesLocks, type DoublesEdit } from "@/lib/badminton-doubles";

export async function editDoubles(tournamentId: string, sessionId: string, edit: DoublesEdit): Promise<{ error: string } | { info: string }> {
  const row = await db.orm.public.BadmintonTournament.where({ id: tournamentId }).first();
  const t = (await loadTournaments(sessionId)).find((x) => x.id === tournamentId);
  const doubles = t?.settings.doubles;
  if (!row || row.cancelledAt || !t || t.closedAt || !doubles) return { error: "Ce n'est pas un tournoi de doubles en cours." };
  const rows = (await db.orm.public.BadmintonTournamentPlayer.where({ tournamentId }).all()).map((r) => ({ id: r.id, studentId: r.studentId, pool: r.pool, seed: r.seed, elo: r.elo }));
  const count = () => db.orm.public.BadmintonMatch.where({ tournamentId }).aggregate((a) => ({ n: a.count() }));
  const before = (await count()).n;
  const tm = await loadTournamentMatches(tournamentId);
  const locks = doublesLocks(rows, doubles, tm, readGone(row.settings));
  const session = await db.orm.public.Session.where({ id: sessionId }).first();
  const board = await loadEloBoard(await sessionSport(session));
  const people = await peopleOf([], [...rows.map((r) => r.studentId), ...Object.values(doubles)]);
  const res = applyDoublesEdit(rows, doubles, locks, edit, (id) => board.entries.get(id)?.rating ?? ELO_START, (id) => people.get(id)?.name ?? "?");
  if ("error" in res) return res;
  const cur = (row.settings ?? {}) as Record<string, unknown>;
  const raced = await db.transaction(async (tx) => {
    // Un double lance (ou encode) entre la lecture et l'ecriture : on n'ecrit rien.
    const now = await tx.orm.public.BadmintonMatch.where({ tournamentId }).aggregate((a) => ({ n: a.count() }));
    if (now.n !== before) return true;
    for (const r of res.rows.filter((x) => res.changed.includes(x.id))) await tx.orm.public.BadmintonTournamentPlayer.where({ id: r.id }).update({ studentId: r.studentId, pool: r.pool, seed: r.seed, elo: r.elo });
    await tx.orm.public.BadmintonTournament.where({ id: tournamentId }).update({ settings: JSON.parse(JSON.stringify({ ...cur, doubles: res.doubles, doublesEditedAt: Date.now() })) });
    return false;
  });
  if (raced) return { error: "Un double vient de commencer : rechargez la page et recommencez." };
  return { info: res.info };
}

// NOUVEAUX DOUBLES composes par le prof (Sartay 11/12 15:27 : « mets l'outil en place pour que je puisse creer les equipes
// de mon choix a la fin des matchs de poules ») : a partir des joueurs d'un tournoi de doubles de la seance, un NOUVEAU
// tournoi en poules de doubles avec les equipes et les poules choisies (capitaine = le mieux classe, ELO = somme), memes
// reglages (points, terrains, deux points d'ecart, plafond, bareme du handicap). L'ancien est clos (il reste consultable,
// rien n'est efface). Rien ne s'enchaine ensuite. Appele par launchDoublesAction APRES le controle d'acces.
// DOUBLES LANCES DIRECTEMENT (Sartay 14/12 : « oui ajoute un bouton double et la possibilite de creer des equipes ») : fromId
// null = pas de doubles precedents ; joueurs = eleves de la seance (ou le prof titulaire qui complete), reglages du lanceur
// (points, deux points d'ecart, plafond, terrains), bareme du handicap calcule sur les matchs joues (comme les Equipes de 2).
export type DoublesLaunchOptions = { points?: number; deuce?: boolean; cap?: number; courts?: number };
export async function launchDoubles(sessionId: string, fromId: string | null, pools0: unknown, by: string, opts: DoublesLaunchOptions = {}): Promise<{ error: string } | { id: string; label: string }> {
  const tours = await loadTournaments(sessionId);
  const from = fromId ? tours.find((x) => x.id === fromId) ?? null : null;
  const prev = from?.settings.doubles ?? null;
  if (fromId && (!from || !prev)) return { error: "Tournoi de doubles précédent introuvable : rechargez la page." };
  const other = tours.find((x) => !x.closedAt && x.id !== fromId);
  if (other) return { error: fromId ? `Un autre tournoi est en cours (${other.label}) : clôturez-le d'abord.` : "Un tournoi est déjà en cours dans cette séance : clos-le d'abord." };
  const session = await db.orm.public.Session.where({ id: sessionId }).first();
  if (!session) return { error: "Séance introuvable." };
  if (!Array.isArray(pools0) || !pools0.length) return { error: "Aucune poule." };
  const pools = pools0.map((p) => (Array.isArray(p) ? p.map((t) => (Array.isArray(t) ? t.map((x) => String(x ?? "")) : [])) : []));
  if (pools.length > POOL_NAMES.length) return { error: `${POOL_NAMES.length} poules au maximum.` };
  const allowed = new Set(prev ? [...Object.keys(prev), ...Object.values(prev)] : (await badmintonRoster(session)).map((p) => p.id));
  const seen = new Set<string>();
  for (const pool of pools) {
    if (pool.length < 2) return { error: "Chaque poule a besoin d'au moins 2 équipes." };
    for (const team of pool) {
      if (team.length !== 2 || !team[0] || !team[1] || team[0] === team[1]) return { error: "Chaque équipe compte exactement 2 joueurs." };
      for (const id of team) {
        if (!allowed.has(id)) return { error: prev ? "Un joueur ne vient pas des doubles précédents : rechargez la page." : "Un joueur n'est pas de cette séance : rechargez la page." };
        if (seen.has(id)) return { error: "Un joueur est dans deux équipes." };
        seen.add(id);
      }
    }
  }
  if (from && fromId && !from.closedAt && (await loadTournamentMatches(fromId)).some((m) => matchState(m).status === "LIVE")) return { error: "Un double est encore en direct : attendez qu'il soit fini (ou terminez-le), puis lancez les nouveaux doubles." };
  const board = await loadEloBoard(await sessionSport(session));
  const eloOf = (id: string) => board.entries.get(id)?.rating ?? ELO_START;
  const teams = pools.map((pool) => pool.map((team) => [...team].sort((p, q) => eloOf(q) - eloOf(p) || p.localeCompare(q)) as [string, string]));
  const doubles = Object.fromEntries(teams.flat().map(([c, p]) => [c, p]));
  const sum = new Map(teams.flat().map(([c, p]) => [c, eloOf(c) + eloOf(p)]));
  const s0 = from?.settings;
  const points = s0 ? s0.points : readTourSettings({ points: opts.points ?? DUO_POINTS }, "POOLS").points;
  const eloPerPoint = s0 ? s0.eloPerPoint : calibrateHandicap(handicapSamples(board), points)?.eloPerPoint ?? HANDICAP_ELO_PER_POINT;
  const settings = s0
    ? readTourSettings({ sets: 1, points, poolSize: DOUBLES_POOL, deuce: s0.deuce, cap: s0.cap, eloPerPoint, courts: s0.courts, perCourt: s0.perCourt, noCourts: s0.noCourts, doubles }, "POOLS")
    : readTourSettings({ sets: 1, points, poolSize: DOUBLES_POOL, deuce: opts.deuce === true, cap: opts.cap, eloPerPoint, courts: opts.courts, perCourt: 1, noCourts: false, doubles }, "POOLS");
  const players = makeManualPools(teams.map((pool) => pool.map(([c]) => c)), (id) => sum.get(id) ?? ELO_START);
  const day = new Date().toLocaleDateString("fr-BE", { day: "2-digit", month: "2-digit", timeZone: "Europe/Brussels" });
  const before = tours.filter((x) => x.settings.doubles).length;
  const label = before ? `Doubles du ${day} (${before + 1})` : `Doubles du ${day}`;
  const launchGames = Object.fromEntries([...seen].map((x) => [x, board.entries.get(x)?.games ?? 0]));
  const id = randomUUID();
  const dup = await db.transaction(async (tx) => {
    // Double clic, ou deux profs en meme temps : un seul lancement.
    const rows = await tx.orm.public.BadmintonTournament.where({ sessionId }).all();
    if (rows.some((r) => (fromId && (r.settings as Record<string, unknown> | null)?.doublesFrom === fromId) || (!r.cancelledAt && r.id !== fromId))) return true;
    await tx.orm.public.BadmintonTournament.create({ id, sessionId, kind: "POOLS", label, settings: JSON.parse(JSON.stringify({ ...settings, fairCourts: true, launchGames, doubles, ...(fromId ? { doublesFrom: fromId } : {}) })), createdById: by });
    for (const p of players) await tx.orm.public.BadmintonTournamentPlayer.create({ tournamentId: id, studentId: p.studentId, pool: p.pool, seed: p.seed, elo: p.elo });
    if (from && fromId && !from.closedAt) await tx.orm.public.BadmintonTournament.where({ id: fromId }).update({ cancelledAt: Temporal.Now.instant(), cancelledBy: by });
    return false;
  });
  if (dup) return { error: fromId ? "Ces doubles ont déjà été lancés (ou un autre tournoi est en cours) : rechargez la page." : "Un tournoi est déjà en cours dans cette séance : rechargez la page." };
  return { id, label };
}
