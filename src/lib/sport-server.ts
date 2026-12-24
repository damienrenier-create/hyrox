// Sports collectifs (Sartay 24/12) : lecture d'une seance cote serveur. Regles dans src/lib/sport.ts.
import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { toMs } from "@/lib/scheduling";
import { badmintonRoster, type BmPerson } from "@/lib/badminton-server";
import { readSessionClasses, readSessionGuests, readSessionSex } from "@/lib/session-roles";
import { isSport, keptRuleOf, keptToApply, KEPT_BY, MAX_TEAMS, readRuleKind, readTeamsConfig, readUserIds, rulesForSport, sportSettings, teamsNow, type MemberRow, type Rule, type Sport, type TeamRow, type TeamView, type TeamsConfig } from "@/lib/sport";

export const SPORT_STAFF_ROLES = ["MASTER_ADMIN", "ADMIN", "GREFFIER"];
export const SPORT_TEACHER_ROLES = ["MASTER_ADMIN", "ADMIN"];

// Identifiant fixe (UUID tire d'une empreinte) : deux telephones qui creent la meme chose au meme moment ecrivent la meme ligne
// (la seconde echoue et on relit), jamais deux equipes « 3 » dans une seance.
export function sportId(seed: string): string {
  const h = createHash("sha256").update(`sport:${seed}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
export const teamIdOf = (sessionId: string, number: number) => sportId(`team:${sessionId}:${number}`);

type SessionLike = Parameters<typeof badmintonRoster>[0] & { wodType: string };

// Les eleves de la seance : ses classes (du sexe de la seance si elle est garcons / filles) et ses invites ; pas les profs, pas
// les 1P des autres classes (au badminton ils etaient proposes partout).
export async function sportRoster(session: SessionLike): Promise<BmPerson[]> {
  const classes = readSessionClasses(session.settings);
  const sex = readSessionSex(session.settings);
  const guests = readSessionGuests(session.settings);
  return (await badmintonRoster(session)).filter((p) => !p.staff && (guests.includes(p.id) || (!!p.className && classes.includes(p.className) && (!sex || !p.sex || p.sex === sex))));
}
export function studentInSportSession(session: { settings?: unknown }, userId: string, className: string | null): boolean {
  if (readSessionGuests(session.settings).includes(userId)) return true;
  return !!className && readSessionClasses(session.settings).includes(className);
}

export async function loadRules(sport: Sport): Promise<Rule[]> {
  const rows = await db.orm.public.SportRule.where((r) => r.endedAt.isNull()).all();
  const rules = rows.flatMap((r) => {
    const kind = readRuleKind(r.kind);
    return kind ? [{ id: r.id, kind, userIds: readUserIds(r.userIds), sport: isSport(r.sport) ? r.sport : null, note: r.note ?? null, createdAt: toMs(r.createdAt) }] : [];
  });
  return rulesForSport(rules, sport);
}

export type TeamsData = { teams: TeamRow[]; members: MemberRow[]; views: TeamView[] };
export async function loadTeams(sessionId: string): Promise<TeamsData> {
  const [teams, rows] = await Promise.all([db.orm.public.SportTeam.where({ sessionId }).all(), db.orm.public.SportTeamMember.where({ sessionId }).all()]);
  const members: MemberRow[] = rows.map((m) => ({ id: m.id, teamId: m.teamId, userId: m.userId, addedById: m.addedById, at: toMs(m.at), leftAt: m.leftAt ? toMs(m.leftAt) : null }));
  const teamRows: TeamRow[] = teams.map((t) => ({ id: t.id, number: t.number, name: t.name ?? null, closedAt: t.closedAt ?? null, createdAt: t.createdAt }));
  return { teams: teamRows, members, views: teamsNow(teamRows, members) };
}

// Cree l'equipe numero n de la seance si elle n'existe pas encore (identifiant fixe : jamais en double).
export async function ensureTeam(sessionId: string, number: number, by: string): Promise<string> {
  const id = teamIdOf(sessionId, number);
  if (await db.orm.public.SportTeam.where({ id }).first()) return id;
  try {
    await db.orm.public.SportTeam.create({ id, sessionId, number, createdById: by });
  } catch {
    if (!(await db.orm.public.SportTeam.where({ id }).first())) throw new Error("Équipe impossible à créer.");
  }
  return id;
}

// « Garder cette equipe telle quelle si possible » (Sartay 24/12) : au premier affichage du cours, les equipes gardees sont
// recreees avec leurs eleves de la seance (voir keptToApply). Rien a faire : false.
export async function applyKeptTeams(session: SessionLike & { id: string }, sport: Sport, cfg: TeamsConfig, data: TeamsData, rules: Rule[], roster: BmPerson[]): Promise<boolean> {
  const applied = new Set(data.members.map((m) => keptRuleOf(m.addedById)).filter((x): x is string => !!x));
  const todo = keptToApply(data.views, rules, new Set(roster.map((p) => p.id)), cfg, applied);
  if (!todo.length) return false;
  for (const k of todo) {
    const teamId = await ensureTeam(session.id, k.number, KEPT_BY(k.rule.id));
    for (const userId of k.users) {
      const id = sportId(`keep:${session.id}:${k.rule.id}:${userId}`);
      try {
        await db.orm.public.SportTeamMember.create({ id, teamId, sessionId: session.id, userId, addedById: KEPT_BY(k.rule.id) });
      } catch {
        /* deja inscrit par une autre page au meme moment */
      }
    }
  }
  return true;
}

// Nombre d'equipes de depart d'une seance de VOLLEY selon son effectif (24/12 : jusqu'a ~50 eleves garcons et filles ensemble ;
// 6 equipes de 6 ne suffisaient pas) : assez de places a 6 par equipe. Ecrit une fois dans la seance (le prof le change ensuite).
async function ensureTeamsDefault(session: { id: string; settings?: unknown }, sport: Sport, rosterSize: number): Promise<unknown> {
  if (sport !== "VOLLEY" || sportSettings(session.settings).teams !== undefined) return session.settings;
  const teams = Math.min(MAX_TEAMS, Math.max(readTeamsConfig(session.settings, sport).teams, Math.ceil(rosterSize / 6)));
  const fresh = await db.orm.public.Session.where({ id: session.id }).first();
  const base = (fresh?.settings && typeof fresh.settings === "object" ? fresh.settings : {}) as Record<string, unknown>;
  if (sportSettings(base).teams !== undefined) return base;
  const next = { ...base, sport: { ...sportSettings(base), teams } };
  await db.orm.public.Session.where({ id: session.id }).update({ settings: JSON.parse(JSON.stringify(next)) });
  return next;
}

// Tout ce qu'il faut pour afficher une seance de sport (eleve ou prof).
export async function loadSportSession(session: SessionLike & { id: string }) {
  const sport = session.wodType as Sport;
  const [roster, rules, data0] = await Promise.all([sportRoster(session), loadRules(sport), loadTeams(session.id)]);
  const cfg = readTeamsConfig(await ensureTeamsDefault(session, sport, roster.length), sport);
  const data = (await applyKeptTeams(session, sport, cfg, data0, rules, roster)) ? await loadTeams(session.id) : data0;
  return { sport, cfg, roster, rules, ...data };
}

// ===== Matchs / terrains (baseball, volley) =====
// Un terrain : ses equipes dans l'ordre de depart (settings.teams, sinon A, B, C) et son journal.
export type SportMatchData = { id: string; sport: string; teams: string[]; court: string | null; round: number | null; settings: Record<string, unknown>; createdAt: number; events: { id: string; kind: string; teamId: string | null; playerId: string | null; data: unknown; authorId: string; role: string; at: number }[] };
export async function loadSportMatches(sessionId: string): Promise<SportMatchData[]> {
  const [rows, events] = await Promise.all([db.orm.public.SportMatch.where({ sessionId }).all(), db.orm.public.SportEvent.where({ sessionId }).all()]);
  return rows
    .map((m) => {
      const settings = (m.settings && typeof m.settings === "object" ? m.settings : {}) as Record<string, unknown>;
      const teams = Array.isArray(settings.teams) && settings.teams.every((x) => typeof x === "string") ? (settings.teams as string[]) : [m.teamAId, m.teamBId, ...(m.teamCId ? [m.teamCId] : [])];
      return {
        id: m.id, sport: m.sport, teams, court: m.court ?? null, round: m.round ?? null, settings, createdAt: toMs(m.createdAt),
        events: events.filter((e) => e.matchId === m.id).map((e) => ({ id: e.id, kind: e.kind, teamId: e.teamId ?? null, playerId: e.playerId ?? null, data: e.data ?? null, authorId: e.authorId, role: e.role, at: toMs(e.at) })).sort((a, b) => a.at - b.at),
      };
    })
    .sort((a, b) => (a.round ?? 0) - (b.round ?? 0) || String(a.court ?? "").localeCompare(String(b.court ?? ""), "fr", { numeric: true }));
}
// Le tour en cours : les terrains du dernier tour lance.
export function currentRound<M extends { round: number | null }>(matches: M[]): { round: number; matches: M[] } {
  const round = Math.max(0, ...matches.map((m) => m.round ?? 0));
  return { round, matches: matches.filter((m) => (m.round ?? 0) === round && round > 0) };
}
