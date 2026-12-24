"use server";

// Sports collectifs (Sartay 24/12, regles : src/lib/sport.ts). Equipes d'un cours : un eleve rejoint une equipe, en change,
// la quitte, y inscrit des camarades (2 equipes au maximum) ; le prof modifie tout et pose des restrictions. Rien n'est
// efface : un depart = leftAt.
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { getSession } from "@/lib/session-server";
import { inPreview, PREVIEW_READ_ONLY } from "@/lib/preview";
import { pupilWindowOpen } from "@/lib/badminton-server";
import { currentRound, ensureTeam, loadRules, loadSportMatches, loadTeams, sportId, sportRoster, SPORT_STAFF_ROLES, SPORT_TEACHER_ROLES, studentInSportSession, teamIdOf, type SportMatchData } from "@/lib/sport-server";
import { handicapFor, planRound, reached, readVolleyConfig, VOLLEY_START, type VMatch, type VolleyConfig } from "@/lib/sport-volley";
import { lineupAt, loadVolleyElo, stateOf, toVMatch } from "@/lib/sport-volley-server";
import { toMs } from "@/lib/scheduling";
import { fieldState, makeGroups, picksOf, playersOn, readBaseballConfig, rotateDue, STAT_LAYERS, type BaseballConfig, type MatchLike as BbMatch, type StatType } from "@/lib/sport-baseball";
import { inTeam, isSport, joinProblem, MAX_TEAMS, MAX_TEAMS_PER_STUDENT, newHardProblems, problemText, readTeamsConfig, ruleProblems, RULE_KINDS, sportSettings, teamsOfStudent, togetherFollowers, withMember, withoutMember, type RuleKind, type Sport, type TeamView } from "@/lib/sport";

export type SportResult = { error: string } | { ok: true; info?: string; warnings?: string[] };

type Ctx = { userId: string; staff: boolean; teacher: boolean; session: NonNullable<Awaited<ReturnType<typeof sessionOf>>>; sport: Sport };
const sessionOf = (id: string) => db.orm.public.Session.where({ id }).first();

async function context(sessionId: string): Promise<{ error: string } | Ctx> {
  const user = await getSession();
  if (!user) return { error: "Connecte-toi d'abord." };
  if (await inPreview()) return { error: PREVIEW_READ_ONLY };
  const session = await sessionOf(String(sessionId ?? ""));
  if (!session || session.deletedAt || !isSport(session.wodType)) return { error: "Séance introuvable." };
  const staff = SPORT_STAFF_ROLES.includes(user.role);
  if (!staff) {
    const me = await db.orm.public.User.where({ id: user.id }).first();
    if (!me || !studentInSportSession(session, me.id, me.className ?? null)) return { error: "Cette séance n'est pas celle de ta classe." };
    if (!pupilWindowOpen(session)) return { error: "Le cours est terminé : demande à ton prof." };
  }
  return { userId: user.id, staff, teacher: SPORT_TEACHER_ROLES.includes(user.role), session, sport: session.wodType as Sport };
}

function done(sessionId: string) {
  revalidatePath(`/eleve/sport/${sessionId}`);
  revalidatePath("/admin/sport");
}

async function names(c: Ctx): Promise<(id: string) => string> {
  const roster = await sportRoster(c.session);
  const by = new Map(roster.map((p) => [p.id, p.firstName || p.name]));
  return (id: string) => by.get(id) ?? "?";
}

// Une inscription : identifiant fixe par (equipe, eleve, nieme passage) : un double clic n'inscrit jamais deux fois.
async function addMember(sessionId: string, teamId: string, userId: string, by: string) {
  const before = (await db.orm.public.SportTeamMember.where({ teamId }).all()).filter((m) => m.userId === userId);
  if (before.some((m) => !m.leftAt)) return;
  try {
    await db.orm.public.SportTeamMember.create({ id: sportId(`member:${teamId}:${userId}:${before.length}`), teamId, sessionId, userId, addedById: by });
  } catch {
    /* meme inscription envoyee deux fois */
  }
}
async function removeMember(teamId: string, userId: string, by: string) {
  const rows = (await db.orm.public.SportTeamMember.where({ teamId }).all()).filter((m) => m.userId === userId && !m.leftAt);
  for (const r of rows) await db.orm.public.SportTeamMember.where({ id: r.id }).update({ leftAt: Temporal.Now.instant(), leftById: by });
}

// Verifie un changement d'un eleve (restrictions du prof) : un texte si refuse.
async function ruleCheck(c: Ctx, before: TeamView[], after: TeamView[]): Promise<string | null> {
  const p = newHardProblems(before, after, await loadRules(c.sport));
  return p.length ? problemText(p[0], await names(c)) : null;
}

// ===== Eleve =====

// Rejoindre l'equipe n (ses partenaires « ensemble » du prof encore sans equipe le suivent). from : l'equipe qu'il quitte
// en meme temps (« changer d'equipe »).
export async function joinTeamAction(sessionId: string, number: number, from: string | null = null): Promise<SportResult> {
  const c = await context(sessionId);
  if ("error" in c) return c;
  if (c.staff) return { error: "Le prof place les élèves depuis sa console." };
  const cfg = readTeamsConfig(c.session.settings, c.sport);
  const { views } = await loadTeams(c.session.id);
  const leaving = from ? views.find((t) => t.id === from && inTeam(t, c.userId)) ?? null : null;
  if (from && !leaving) return { error: "Tu n'es plus dans cette équipe : la page se met à jour." };
  const base = leaving ? withoutMember(views, leaving.id, c.userId) : views;
  const n = Math.round(Number(number));
  const why = joinProblem(base, cfg, n, c.userId);
  if (why) return { error: why };
  const teamId = teamIdOf(c.session.id, n);
  const now = Date.now();
  const target = base.find((t) => t.number === n);
  const team: TeamView = target ?? { id: teamId, number: n, name: null, members: [] };
  let after = target ? base : [...base, team].sort((a, b) => a.number - b.number);
  after = withMember(after, team.id, c.userId, c.userId, now);
  const rules = await loadRules(c.sport);
  const room = cfg.max - (after.find((t) => t.id === team.id)?.members.length ?? 0);
  const followers = togetherFollowers(base, rules, c.userId).filter((id) => teamsOfStudent(after, id).length < MAX_TEAMS_PER_STUDENT).slice(0, Math.max(0, room));
  for (const id of followers) after = withMember(after, team.id, id, c.userId, now);
  const refused = await ruleCheck(c, views, after);
  if (refused) return { error: refused };
  if (leaving) await removeMember(leaving.id, c.userId, c.userId);
  const id = await ensureTeam(c.session.id, n, c.userId);
  await addMember(c.session.id, id, c.userId, c.userId);
  const nm = followers.length ? await names(c) : null;
  for (const f of followers) await addMember(c.session.id, id, f, c.userId);
  done(c.session.id);
  return { ok: true, info: followers.length && nm ? `${followers.map(nm).join(", ")} ${followers.length > 1 ? "te suivent" : "te suit"} (le prof veut que vous soyez ensemble).` : undefined };
}

export async function leaveTeamAction(sessionId: string, teamId: string): Promise<SportResult> {
  const c = await context(sessionId);
  if ("error" in c) return c;
  if (c.staff) return { error: "Le prof place les élèves depuis sa console." };
  if (readTeamsConfig(c.session.settings, c.sport).locked) return { error: "Le prof a figé les équipes : demande-lui pour changer." };
  const { views } = await loadTeams(c.session.id);
  const t = views.find((x) => x.id === teamId);
  if (!t || !inTeam(t, c.userId)) return { error: "Tu n'es plus dans cette équipe." };
  await removeMember(t.id, c.userId, c.userId);
  done(c.session.id);
  return { ok: true };
}

// Inscrire un camarade dans MON equipe (il la voit sur son telephone et peut la quitter).
export async function addMateAction(sessionId: string, teamId: string, userId: string): Promise<SportResult> {
  const c = await context(sessionId);
  if ("error" in c) return c;
  if (c.staff) return { error: "Le prof place les élèves depuis sa console." };
  const cfg = readTeamsConfig(c.session.settings, c.sport);
  if (cfg.locked) return { error: "Le prof a figé les équipes : demande-lui pour changer." };
  const { views } = await loadTeams(c.session.id);
  const t = views.find((x) => x.id === teamId);
  if (!t || !inTeam(t, c.userId)) return { error: "Tu peux inscrire un camarade seulement dans ton équipe." };
  const roster = await sportRoster(c.session);
  const mate = roster.find((p) => p.id === String(userId ?? ""));
  if (!mate) return { error: "Cet élève n'est pas dans ce cours." };
  if (inTeam(t, mate.id)) return { error: `${mate.firstName} est déjà dans ton équipe.` };
  if (teamsOfStudent(views, mate.id).length >= MAX_TEAMS_PER_STUDENT) return { error: `${mate.firstName} est déjà dans ${MAX_TEAMS_PER_STUDENT} équipes.` };
  if (t.members.length >= cfg.max) return { error: `Ton équipe est complète (${cfg.max} joueurs).` };
  const refused = await ruleCheck(c, views, withMember(views, t.id, mate.id, c.userId, Date.now()));
  if (refused) return { error: refused };
  await addMember(c.session.id, t.id, mate.id, c.userId);
  done(c.session.id);
  return { ok: true, info: `${mate.firstName} est inscrit${mate.sex === "F" ? "e" : ""} dans ton équipe.` };
}

// Retirer un camarade que J'AI inscrit (une erreur de nom) ; les autres partent eux-memes.
export async function removeMateAction(sessionId: string, teamId: string, userId: string): Promise<SportResult> {
  const c = await context(sessionId);
  if ("error" in c) return c;
  if (c.staff) return { error: "Le prof place les élèves depuis sa console." };
  if (readTeamsConfig(c.session.settings, c.sport).locked) return { error: "Le prof a figé les équipes : demande-lui pour changer." };
  const { views } = await loadTeams(c.session.id);
  const t = views.find((x) => x.id === teamId);
  const m = t?.members.find((x) => x.userId === String(userId ?? ""));
  if (!t || !m || !inTeam(t, c.userId)) return { error: "Cet élève n'est plus dans ton équipe." };
  if (m.addedById !== c.userId) return { error: "Tu peux retirer seulement un camarade que tu as inscrit toi-même." };
  await removeMember(t.id, m.userId, c.userId);
  done(c.session.id);
  return { ok: true };
}

export async function renameTeamAction(sessionId: string, teamId: string, name: string): Promise<SportResult> {
  const c = await context(sessionId);
  if ("error" in c) return c;
  const { views } = await loadTeams(c.session.id);
  const t = views.find((x) => x.id === teamId);
  if (!t) return { error: "Équipe introuvable." };
  if (!c.staff && !inTeam(t, c.userId)) return { error: "Seuls ses joueurs nomment leur équipe." };
  const clean = String(name ?? "").replace(/\s+/g, " ").trim().slice(0, 24);
  await db.orm.public.SportTeam.where({ id: t.id }).update({ name: clean || null });
  done(c.session.id);
  return { ok: true };
}

// ===== Prof =====

async function staffCtx(sessionId: string): Promise<{ error: string } | Ctx> {
  const c = await context(sessionId);
  if ("error" in c) return c;
  if (!c.staff) return { error: "Réservé aux profs." };
  return c;
}
async function writeSportSettings(c: Ctx, patch: Record<string, unknown>) {
  const fresh = await sessionOf(c.session.id);
  const settings = (fresh?.settings && typeof fresh.settings === "object" ? fresh.settings : {}) as Record<string, unknown>;
  const next = { ...settings, sport: { ...sportSettings(settings), ...patch } };
  await db.orm.public.Session.where({ id: c.session.id }).update({ settings: JSON.parse(JSON.stringify(next)) });
}

// Nombre d'equipes, taille, equipes figees.
export async function setTeamsConfigAction(sessionId: string, patch: { teams?: number; min?: number; max?: number; locked?: boolean }): Promise<SportResult> {
  const c = await staffCtx(sessionId);
  if ("error" in c) return c;
  const cur = readTeamsConfig(c.session.settings, c.sport);
  const next = {
    teams: patch.teams !== undefined ? Math.round(Number(patch.teams)) : cur.teams,
    min: patch.min !== undefined ? Math.round(Number(patch.min)) : cur.min,
    max: patch.max !== undefined ? Math.round(Number(patch.max)) : cur.max,
    locked: patch.locked !== undefined ? !!patch.locked : cur.locked,
  };
  if (!(next.teams >= 2 && next.teams <= MAX_TEAMS)) return { error: `Entre 2 et ${MAX_TEAMS} équipes.` };
  if (!(next.min >= 1 && next.max >= next.min && next.max <= 20)) return { error: "Taille d'équipe impossible." };
  await writeSportSettings(c, next);
  done(c.session.id);
  return { ok: true };
}

// Placer un eleve : le retirer d'une equipe (from), le mettre dans l'equipe n (to), ou les deux (deplacer). Le prof passe
// outre les restrictions et la taille : on lui dit seulement ce qui ne les respecte plus.
export async function staffPlaceAction(sessionId: string, userId: string, from: string | null, to: number | null): Promise<SportResult> {
  const c = await staffCtx(sessionId);
  if ("error" in c) return c;
  const cfg = readTeamsConfig(c.session.settings, c.sport);
  const roster = await sportRoster(c.session);
  const who = roster.find((p) => p.id === String(userId ?? ""));
  if (!who) return { error: "Cet élève n'est pas dans ce cours." };
  const { views } = await loadTeams(c.session.id);
  let after = views;
  if (from) {
    const t = views.find((x) => x.id === from);
    if (!t || !inTeam(t, who.id)) return { error: "Il n'est plus dans cette équipe : la page se met à jour." };
    after = withoutMember(after, t.id, who.id);
  }
  if (to !== null) {
    const n = Math.round(Number(to));
    if (!(n >= 1 && n <= MAX_TEAMS)) return { error: "Équipe impossible." };
    const t = after.find((x) => x.number === n);
    if (t && inTeam(t, who.id)) return { ok: true };
    if (teamsOfStudent(after, who.id).length >= MAX_TEAMS_PER_STUDENT) return { error: `${who.firstName} est déjà dans ${MAX_TEAMS_PER_STUDENT} équipes : retirez-le d'une équipe d'abord.` };
    const id = teamIdOf(c.session.id, n);
    after = withMember(t ? after : [...after, { id, number: n, name: null, members: [] }], t?.id ?? id, who.id, c.userId, Date.now());
  }
  if (from) await removeMember(from, who.id, c.userId);
  if (to !== null) await addMember(c.session.id, await ensureTeam(c.session.id, Math.round(Number(to)), c.userId), who.id, c.userId);
  done(c.session.id);
  const nm = await names(c);
  const warnings = ruleProblems(after, await loadRules(c.sport)).map((p) => problemText(p, nm));
  const big = after.filter((t) => t.members.length > cfg.max).map((t) => `Équipe ${t.number} : ${t.members.length} joueurs (maximum ${cfg.max}).`);
  return { ok: true, warnings: [...warnings, ...big] };
}

// Restrictions (durent d'un cours a l'autre, pour ce sport).
export async function addRuleAction(sessionId: string, kind: RuleKind, userIds: string[], note = ""): Promise<SportResult> {
  const c = await staffCtx(sessionId);
  if ("error" in c) return c;
  if (!c.teacher) return { error: "Réservé aux profs." };
  if (!RULE_KINDS.includes(kind)) return { error: "Restriction inconnue." };
  const ids = [...new Set((Array.isArray(userIds) ? userIds : []).map(String))];
  if (ids.length < 2) return { error: "Choisissez au moins deux élèves." };
  const roster = new Set((await sportRoster(c.session)).map((p) => p.id));
  if (ids.some((id) => !roster.has(id))) return { error: "Un de ces élèves n'est pas dans ce cours." };
  await db.orm.public.SportRule.create({ sport: c.sport, kind, userIds: ids, note: String(note ?? "").trim().slice(0, 120) || null, createdById: c.userId });
  done(c.session.id);
  return { ok: true };
}
export async function endRuleAction(sessionId: string, ruleId: string): Promise<SportResult> {
  const c = await staffCtx(sessionId);
  if ("error" in c) return c;
  if (!c.teacher) return { error: "Réservé aux profs." };
  const r = await db.orm.public.SportRule.where({ id: String(ruleId ?? "") }).first();
  if (!r || r.endedAt) return { error: "Restriction déjà retirée." };
  await db.orm.public.SportRule.where({ id: r.id }).update({ endedAt: Temporal.Now.instant(), endedBy: c.userId });
  done(c.session.id);
  return { ok: true };
}
// « Garder cette equipe telle quelle si possible » : une restriction KEEP avec ses joueurs actuels.
export async function keepTeamAction(sessionId: string, teamId: string): Promise<SportResult> {
  const c = await staffCtx(sessionId);
  if ("error" in c) return c;
  const { views } = await loadTeams(c.session.id);
  const t = views.find((x) => x.id === teamId);
  if (!t || t.members.length < 2) return { error: "Il faut au moins deux joueurs dans l'équipe." };
  return addRuleAction(sessionId, "KEEP", t.members.map((m) => m.userId), t.name ?? "");
}

// ===== Pouls (les ecrans se rafraichissent quand quelque chose change) =====
const hash = (v: unknown) => { const t = JSON.stringify(v) ?? ""; let h = 5381; for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
export async function sportPulseAction(sessionId: string): Promise<string> {
  const user = await getSession();
  if (!user) return "";
  try {
    const [s, teams, members, matches, events, rules] = await Promise.all([
      sessionOf(String(sessionId ?? "")),
      db.orm.public.SportTeam.where({ sessionId }).all(),
      db.orm.public.SportTeamMember.where({ sessionId }).all(),
      db.orm.public.SportMatch.where({ sessionId }).aggregate((a) => ({ n: a.count() })),
      db.orm.public.SportEvent.where({ sessionId }).aggregate((a) => ({ n: a.count() })),
      db.orm.public.SportRule.where({}).all(),
    ]);
    return [hash(s?.settings ?? null), s?.isActive ? 1 : 0, hash(teams.map((t) => [t.id, t.name])), hash(members.map((m) => [m.id, m.leftAt ? 1 : 0])), matches.n, events.n, hash(rules.map((r) => [r.id, r.endedAt ? 1 : 0]))].join("|");
  } catch {
    return "";
  }
}

// ===== BASEBALL (regles : src/lib/sport-baseball.ts) =====

const baseballMatch = (m: SportMatchData): BbMatch => ({ id: m.id, teams: m.teams, court: m.court, round: m.round, createdAt: m.createdAt, events: m.events });
async function roundOf(sessionId: string, sport: Sport = "BASEBALL") {
  const all = (await loadSportMatches(sessionId)).filter((m) => m.sport === sport);
  return currentRound(all);
}
// Le role d'un eleve sur un terrain : l'equipe pour laquelle il joue (choix s'il est dans deux equipes du tour).
async function myTeamOn(sessionId: string, m: SportMatchData, roundMatches: SportMatchData[], userId: string): Promise<{ teamId: string } | { error: string }> {
  const { views } = await loadTeams(sessionId);
  const roundTeams = new Set(roundMatches.flatMap((x) => x.teams));
  const mine = views.filter((t) => roundTeams.has(t.id) && inTeam(t, userId));
  if (!mine.length) return { error: "Tu n'es dans aucune équipe de ces terrains." };
  let team = mine[0];
  if (mine.length > 1) {
    const picks = picksOf(roundMatches.flatMap((x) => x.events));
    const chosen = mine.find((t) => t.id === picks[userId]);
    if (!chosen) return { error: "Tu es dans deux équipes : choisis d'abord pour laquelle tu joues." };
    team = chosen;
  }
  if (!m.teams.includes(team.id)) return { error: "Ton équipe ne joue pas sur ce terrain." };
  return { teamId: team.id };
}
async function addSportEvent(c: Ctx, matchId: string | null, kind: string, fields: { teamId?: string | null; playerId?: string | null; data?: unknown; id?: string }) {
  const row = { ...(fields.id ? { id: fields.id } : {}), sessionId: c.session.id, matchId, kind, teamId: fields.teamId ?? null, playerId: fields.playerId ?? null, data: fields.data === undefined ? null : JSON.parse(JSON.stringify(fields.data)), authorId: c.userId, role: c.staff ? "STAFF" : "PLAYER" };
  return (await db.orm.public.SportEvent.create(row)).id;
}
// Changement de roles : une seule ligne par manche (identifiant fixe) : deux sifflets en meme temps ne font qu'un changement.
async function rotate(c: Ctx, m: SportMatchData, phase: number, why: string): Promise<boolean> {
  try {
    await addSportEvent(c, m.id, "ROTATE", { id: sportId(`rotate:${m.id}:${phase}`), data: { phase: phase + 1, why } });
    return true;
  } catch {
    return false;
  }
}
// Joueurs de l'attaque (pour « tous les joueurs ont frappe ») et verification des declencheurs apres une saisie.
async function autoRotate(c: Ctx, matchId: string): Promise<string | null> {
  const { matches } = await roundOf(c.session.id);
  const m = matches.find((x) => x.id === matchId);
  if (!m) return null;
  const st = fieldState(baseballMatch(m));
  const { views } = await loadTeams(c.session.id);
  const attackers = playersOn(views.find((t) => t.id === st.attack), new Set(matches.flatMap((x) => x.teams)), views, picksOf(matches.flatMap((x) => x.events))).playing;
  const why = rotateDue(readBaseballConfig(c.session.settings), st, attackers, Date.now());
  if (!why) return null;
  return (await rotate(c, m, st.phase, why)) ? why : null;
}

// Prof : terrains, essais, declencheurs, couches de stats.
export async function setBaseballConfigAction(sessionId: string, patch: Partial<BaseballConfig>): Promise<SportResult> {
  const c = await staffCtx(sessionId);
  if ("error" in c) return c;
  if (c.sport !== "BASEBALL") return { error: "Ce n'est pas une séance de baseball." };
  const cur = readBaseballConfig(c.session.settings);
  const next = readBaseballConfig({ sport: { baseball: { ...cur, ...patch } } });
  await writeSportSettings(c, { baseball: next });
  done(c.session.id);
  return { ok: true };
}

// Prof : lancer les terrains (un nouveau tour : les groupes changent ; le tour d'avant est clos, ses stats restent).
export async function launchBaseballAction(sessionId: string): Promise<SportResult> {
  const c = await staffCtx(sessionId);
  if ("error" in c) return c;
  if (c.sport !== "BASEBALL") return { error: "Ce n'est pas une séance de baseball." };
  const cfg = readBaseballConfig(c.session.settings);
  const { views } = await loadTeams(c.session.id);
  const ready = views.filter((t) => t.members.length > 0);
  if (ready.length < 2) return { error: "Il faut au moins deux équipes avec des joueurs." };
  const { round, matches } = await roundOf(c.session.id);
  const groups = makeGroups(ready.map((t) => t.id), cfg.courts, round + 1);
  const id = sportId(`baseball:${c.session.id}:${round + 1}`);
  try {
    await db.transaction(async (tx) => {
      for (const [i, g] of groups.entries()) {
        await tx.orm.public.SportMatch.create({ id: i === 0 ? id : sportId(`baseball:${c.session.id}:${round + 1}:${i}`), sessionId: c.session.id, sport: "BASEBALL", teamAId: g[0], teamBId: g[1], teamCId: g[2] ?? null, court: String(i + 1), round: round + 1, settings: { teams: g }, createdById: c.userId });
      }
      for (const m of matches) await tx.orm.public.SportEvent.create({ sessionId: c.session.id, matchId: m.id, kind: "END", authorId: c.userId, role: "STAFF" });
    });
  } catch {
    return { error: "Ce tour vient d'être lancé (double clic ?)." };
  }
  done(c.session.id);
  return { ok: true, info: `Tour ${round + 1} : ${groups.length} terrain${groups.length > 1 ? "s" : ""}.` };
}

// Changement au sifflet du prof : un terrain, ou tous (matchId null).
export async function whistleAction(sessionId: string, matchId: string | null): Promise<SportResult> {
  const c = await staffCtx(sessionId);
  if ("error" in c) return c;
  const { matches } = await roundOf(c.session.id);
  const list = matches.filter((m) => (!matchId || m.id === matchId) && !m.events.some((e) => e.kind === "END"));
  if (!list.length) return { error: "Aucun terrain en cours." };
  for (const m of list) await rotate(c, m, fieldState(baseballMatch(m)).phase, "sifflet du prof");
  done(c.session.id);
  return { ok: true };
}

// Un eleve dans deux equipes du tour choisit pour laquelle il joue (avant de jouer ou d'encoder).
export async function pickTeamAction(sessionId: string, teamId: string): Promise<SportResult> {
  const c = await context(sessionId);
  if ("error" in c) return c;
  const { matches } = await roundOf(c.session.id, c.sport);
  const m = matches.find((x) => x.teams.includes(String(teamId ?? "")));
  const { views } = await loadTeams(c.session.id);
  const t = views.find((x) => x.id === teamId);
  if (!m || !t || !inTeam(t, c.userId)) return { error: "Cette équipe n'est pas la tienne, ou elle ne joue pas." };
  await addSportEvent(c, m.id, "PICK", { teamId: t.id, playerId: c.userId });
  done(c.session.id);
  return { ok: true };
}

// Une stat (par un joueur en defense ou au repos sur ce terrain, ou un prof).
export async function baseballStatAction(sessionId: string, matchId: string, input: { type: StatType; playerId: string; try?: number }): Promise<SportResult> {
  const c = await context(sessionId);
  if ("error" in c) return c;
  if (c.sport !== "BASEBALL") return { error: "Ce n'est pas une séance de baseball." };
  const cfg = readBaseballConfig(c.session.settings);
  const type = STAT_LAYERS.find((l) => l.id === input?.type)?.id;
  if (!type || !cfg.layers.includes(type)) return { error: "Cette stat n'est pas ouverte aujourd'hui." };
  const { matches } = await roundOf(c.session.id);
  const m = matches.find((x) => x.id === matchId);
  if (!m) return { error: "Ce terrain n'est plus en cours : la page se met à jour." };
  const st = fieldState(baseballMatch(m));
  if (st.ended) return { error: "Ce terrain est terminé." };
  if (!c.staff) {
    const mine = await myTeamOn(c.session.id, m, matches, c.userId);
    if ("error" in mine) return mine;
    if (st.roles[mine.teamId] === "ATTACK") return { error: "Ton équipe est à l'attaque : ce sont la défense et l'équipe au repos qui encodent." };
  }
  const { views } = await loadTeams(c.session.id);
  const roundTeams = new Set(matches.flatMap((x) => x.teams));
  const picks = picksOf(matches.flatMap((x) => x.events));
  const teamId = type === "CATCH" ? st.defense : st.attack;
  const players = playersOn(views.find((t) => t.id === teamId), roundTeams, views, picks).playing;
  const playerId = String(input.playerId ?? "");
  if (!players.includes(playerId)) return { error: type === "CATCH" ? "Ce joueur n'est pas en défense." : "Ce joueur n'est pas à l'attaque." };
  const t = Math.round(Number(input.try));
  if (type === "BAT" && !(t >= 0 && t <= cfg.tries)) return { error: "Essai impossible." };
  await addSportEvent(c, m.id, "STAT", { teamId, playerId, data: { type, ...(type === "BAT" ? { try: t } : {}), phase: st.phase } });
  const why = await autoRotate(c, m.id);
  done(c.session.id);
  return { ok: true, info: why ? `🔁 Changement ! (${why})` : undefined };
}

// Annuler ma derniere saisie sur ce terrain (dans la manche en cours).
export async function undoStatAction(sessionId: string, matchId: string): Promise<SportResult> {
  const c = await context(sessionId);
  if ("error" in c) return c;
  const { matches } = await roundOf(c.session.id);
  const m = matches.find((x) => x.id === matchId);
  if (!m) return { error: "Ce terrain n'est plus en cours." };
  const st = fieldState(baseballMatch(m));
  const last = [...st.stats].reverse().find((s) => s.authorId === c.userId && s.phase === st.phase);
  if (!last) return { error: "Rien à annuler dans cette manche." };
  await addSportEvent(c, m.id, "UNDO", { data: { target: last.id } });
  done(c.session.id);
  return { ok: true, info: "Dernière saisie annulée." };
}

// Fin du temps (declencheur « au temps ») : le telephone qui voit le compte a rebours a zero le signale ; le serveur verifie.
export async function checkRotateAction(sessionId: string, matchId: string): Promise<SportResult> {
  const c = await context(sessionId);
  if ("error" in c) return c;
  const why = await autoRotate(c, String(matchId ?? ""));
  if (why) done(c.session.id);
  return { ok: true, info: why ? `🔁 Changement ! (${why})` : undefined };
}

// ===== VOLLEY (regles : src/lib/sport-volley.ts) =====

async function volleyRound(c: Ctx) {
  const { round, matches } = await roundOf(c.session.id, "VOLLEY");
  return { round, matches, vm: matches.map(toVMatch) };
}
async function volleyMembers(sessionId: string) {
  const rows = await db.orm.public.SportTeamMember.where({ sessionId }).all();
  return rows.map((x) => ({ teamId: x.teamId, userId: x.userId, at: toMs(x.at), leftAt: x.leftAt ? toMs(x.leftAt) : null }));
}
// Qui suis-je pour ce match : joueur d'une des deux equipes, arbitre (equipe au repos designee), prof, ou personne.
async function volleyRole(c: Ctx, m: VMatch): Promise<{ team: string | null; referee: boolean } | { error: string }> {
  if (c.staff) return { team: null, referee: true };
  const members = await volleyMembers(c.session.id);
  const now = Date.now();
  const team = m.teams.find((t) => lineupAt(m, t, now, members).includes(c.userId)) ?? null;
  if (team) return { team, referee: false };
  const inBoth = m.teams.every((t) => members.some((x) => x.teamId === t && x.userId === c.userId && x.leftAt === null));
  if (inBoth) return { error: "Tu es dans les deux équipes : choisis d'abord pour laquelle tu joues." };
  const { views } = await loadTeams(c.session.id);
  if (m.ref && views.some((t) => t.id === m.ref && inTeam(t, c.userId))) return { team: null, referee: true };
  return { error: "Tu ne joues pas ce match et tu ne l'arbitres pas." };
}
async function endMatch(c: Ctx, m: VMatch, why: string) {
  try {
    await addSportEvent(c, m.id, "END", { id: sportId(`end:${m.id}`), data: { why } });
  } catch {
    /* deja fini */
  }
}
const isEnded = (m: VMatch) => m.events.some((e) => e.kind === "END");

export async function setVolleyConfigAction(sessionId: string, patch: Partial<VolleyConfig>): Promise<SportResult> {
  const c = await staffCtx(sessionId);
  if ("error" in c) return c;
  if (c.sport !== "VOLLEY") return { error: "Ce n'est pas une séance de volley." };
  const next = readVolleyConfig({ sport: { volley: { ...readVolleyConfig(c.session.settings), ...patch } } });
  await writeSportSettings(c, { volley: next });
  done(c.session.id);
  return { ok: true };
}

// Prof : une nouvelle ronde (les equipes deux par deux, de force voisine, sans rejouer un adversaire du cours si possible ;
// les equipes en trop au repos arbitrent). Les matchs encore en cours de la ronde d'avant s'arretent.
export async function launchVolleyRoundAction(sessionId: string): Promise<SportResult> {
  const c = await staffCtx(sessionId);
  if ("error" in c) return c;
  if (c.sport !== "VOLLEY") return { error: "Ce n'est pas une séance de volley." };
  const cfg = readVolleyConfig(c.session.settings);
  const tcfg = readTeamsConfig(c.session.settings, c.sport);
  const { views } = await loadTeams(c.session.id);
  const ready = views.filter((t) => t.members.length >= Math.max(1, tcfg.min));
  if (ready.length < 2) return { error: `Il faut au moins deux équipes d'au moins ${tcfg.min} joueurs.` };
  const elo = await loadVolleyElo();
  const force = (t: TeamView) => t.members.reduce((s, m) => s + (elo.get(m.userId)?.rating ?? VOLLEY_START), 0) / t.members.length;
  const all = (await loadSportMatches(c.session.id)).filter((m) => m.sport === "VOLLEY");
  const { round, matches } = currentRound(all);
  const played = new Set(all.map((m) => [m.teams[0], m.teams[1]].sort().join("|")));
  const plan = planRound(ready.map((t) => ({ id: t.id, force: force(t) })), cfg.courts, played, round + 1, cfg.referees);
  // Handicap fige dans le match (ecart des forces au lancement).
  const handicapOf = (a: string, b: string) => {
    const A = ready.find((t) => t.id === a)!, B = ready.find((t) => t.id === b)!;
    const fa = force(A), fb = force(B);
    return handicapFor(cfg, fa, fb, (fa >= fb ? A : B).members.length);
  };
  try {
    await db.transaction(async (tx) => {
      for (const [i, p] of plan.courts.entries()) {
        await tx.orm.public.SportMatch.create({ id: sportId(`volley:${c.session.id}:${round + 1}:${i}`), sessionId: c.session.id, sport: "VOLLEY", teamAId: p.a, teamBId: p.b, teamCId: null, court: String(i + 1), round: round + 1, settings: JSON.parse(JSON.stringify({ teams: [p.a, p.b], ref: p.ref, format: cfg.format, points: cfg.points, minutes: cfg.minutes, handicap: handicapOf(p.a, p.b) })), createdById: c.userId });
      }
      for (const m of matches.map(toVMatch).filter((x) => !isEnded(x))) await tx.orm.public.SportEvent.create({ id: sportId(`end:${m.id}`), sessionId: c.session.id, matchId: m.id, kind: "END", data: { why: "nouvelle ronde" }, authorId: c.userId, role: "STAFF" });
    });
  } catch {
    return { error: "Cette ronde vient d'être lancée (double clic ?)." };
  }
  done(c.session.id);
  return { ok: true, info: `Ronde ${round + 1} : ${plan.courts.length} match${plan.courts.length > 1 ? "s" : ""}${plan.rest.length ? `, ${plan.rest.length} équipe${plan.rest.length > 1 ? "s" : ""} au repos` : ""}.` };
}

// Prof : coup de sifflet (fin d'un match, ou de tous les matchs de la ronde).
export async function volleyWhistleAction(sessionId: string, matchId: string | null): Promise<SportResult> {
  const c = await staffCtx(sessionId);
  if ("error" in c) return c;
  const { vm } = await volleyRound(c);
  const list = vm.filter((m) => (!matchId || m.id === matchId) && !isEnded(m));
  if (!list.length) return { error: "Aucun match en cours." };
  for (const m of list) await endMatch(c, m, "sifflet du prof");
  done(c.session.id);
  return { ok: true, info: "Fin des matchs : les équipes encodent le résultat." };
}

// Score en direct (couche « score en direct ») : arbitre, joueur du match ou prof. Le format aux points arrete le match (ou
// tous les matchs : « premiere equipe a X points »).
// +1 / -1 pour une equipe (side 0 ou 1) : le serveur part du dernier score enregistre (deux appuis rapides comptent deux points).
export async function volleyScoreAction(sessionId: string, matchId: string, side: number, delta: number): Promise<SportResult> {
  const c = await context(sessionId);
  if ("error" in c) return c;
  const cfg = readVolleyConfig(c.session.settings);
  if (!cfg.layers.includes("LIVE") && !c.staff) return { error: "Le score en direct n'est pas ouvert aujourd'hui." };
  const { vm } = await volleyRound(c);
  const m = vm.find((x) => x.id === matchId);
  if (!m) return { error: "Ce match n'est plus en cours : la page se met à jour." };
  if (isEnded(m)) return { error: "Le match est fini : encode le résultat." };
  const who = await volleyRole(c, m);
  if ("error" in who) return who;
  // Un arbitre designe compte seul (deux telephones qui comptent en meme temps s'ecraseraient).
  if (m.ref && !c.staff && !who.referee) return { error: "C'est l'arbitre qui compte les points." };
  if (!(side === 0 || side === 1) || !(delta === 1 || delta === -1)) return { error: "Score impossible." };
  const cur = stateOf(m, await volleyMembers(c.session.id)).live;
  const sa = Math.max(0, cur[0] + (side === 0 ? delta : 0)), sb = Math.max(0, cur[1] + (side === 1 ? delta : 0));
  if (sa > 99 || sb > 99) return { error: "Score impossible." };
  await addSportEvent(c, m.id, "SCORE", { data: { a: sa, b: sb } });
  const fmt = (m.settings.format as string) ?? cfg.format;
  const pts = Number(m.settings.points) || cfg.points;
  let info: string | undefined;
  if ((fmt === "POINTS" || fmt === "FIRST") && reached([sa, sb], pts)) {
    if (fmt === "FIRST") { for (const x of vm.filter((y) => !isEnded(y))) await endMatch(c, x, `${pts} points sur le terrain ${m.court}`); info = "🏁 Score atteint : fin de tous les matchs !"; }
    else { await endMatch(c, m, `${pts} points`); info = "🏁 Score atteint : fin du match."; }
  }
  done(c.session.id);
  return { ok: true, info };
}

// Fin du temps (format au temps) : un telephone a zero le signale, le serveur verifie.
export async function volleyTimeAction(sessionId: string): Promise<SportResult> {
  const c = await context(sessionId);
  if ("error" in c) return c;
  const cfg = readVolleyConfig(c.session.settings);
  const { vm } = await volleyRound(c);
  let n = 0;
  for (const m of vm.filter((x) => !isEnded(x))) {
    const min = Number(m.settings.minutes) || cfg.minutes;
    if ((m.settings.format ?? cfg.format) === "TIME" && Date.now() >= m.createdAt + min * 60_000) { await endMatch(c, m, `${min} min`); n++; }
  }
  if (n) done(c.session.id);
  return { ok: true };
}

// Resultat (match fini) : arbitre ou prof = valide ; joueur = a confirmer par l'autre equipe.
export async function volleyResultAction(sessionId: string, matchId: string, a: number, b: number): Promise<SportResult> {
  const c = await context(sessionId);
  if ("error" in c) return c;
  const { vm } = await volleyRound(c);
  const all = vm.find((x) => x.id === matchId) ? vm : (await loadSportMatches(c.session.id)).filter((m) => m.sport === "VOLLEY").map(toVMatch);
  const m = all.find((x) => x.id === matchId);
  if (!m) return { error: "Match introuvable." };
  if (!c.staff && !isEnded(m)) return { error: "Le match n'est pas fini : le résultat s'encode après le coup de sifflet." };
  const who = await volleyRole(c, m);
  if ("error" in who) return who;
  if (!c.staff && stateOf(m, await volleyMembers(c.session.id)).status === "VALIDATED") return { error: "Le résultat est déjà validé : demande au prof pour le corriger." };
  const sa = Math.round(Number(a)), sb = Math.round(Number(b));
  if (!(sa >= 0 && sb >= 0 && sa <= 99 && sb <= 99)) return { error: "Score impossible." };
  await db.orm.public.SportEvent.create({ sessionId: c.session.id, matchId: m.id, kind: "RESULT", teamId: who.team, data: { a: sa, b: sb }, authorId: c.userId, role: c.staff ? "STAFF" : who.referee ? "REFEREE" : "PLAYER" });
  if (c.staff && !isEnded(m)) await endMatch(c, m, "résultat du prof");
  done(c.session.id);
  return { ok: true, info: who.team ? "Résultat envoyé : l'autre équipe doit le confirmer." : "Résultat enregistré." };
}
export async function volleyConfirmAction(sessionId: string, matchId: string): Promise<SportResult> {
  const c = await context(sessionId);
  if ("error" in c) return c;
  const m = (await loadSportMatches(c.session.id)).filter((x) => x.sport === "VOLLEY").map(toVMatch).find((x) => x.id === matchId);
  if (!m) return { error: "Match introuvable." };
  const who = await volleyRole(c, m);
  if ("error" in who) return who;
  const st = stateOf(m, await volleyMembers(c.session.id));
  if (!st.result) return { error: "Aucun résultat à confirmer." };
  if (who.team && st.result.byTeam === who.team) return { error: "C'est l'autre équipe qui confirme." };
  await addSportEvent(c, m.id, "CONFIRM", { teamId: who.team });
  done(c.session.id);
  return { ok: true, info: "Résultat confirmé." };
}

// Votes MVP (apres le match) : le MVP de mon equipe (pas moi) et celui de l'equipe adverse. Le dernier vote compte.
export async function volleyMvpAction(sessionId: string, matchId: string, own: string, opp: string): Promise<SportResult> {
  const c = await context(sessionId);
  if ("error" in c) return c;
  if (c.staff) return { error: "Les joueurs votent." };
  if (!readVolleyConfig(c.session.settings).layers.includes("MVP")) return { error: "Les votes MVP ne sont pas ouverts aujourd'hui." };
  const m = (await loadSportMatches(c.session.id)).filter((x) => x.sport === "VOLLEY").map(toVMatch).find((x) => x.id === matchId);
  if (!m) return { error: "Match introuvable." };
  if (!isEnded(m)) return { error: "On vote à la fin du match." };
  const members = await volleyMembers(c.session.id);
  const t = m.events.find((e) => e.kind === "END")?.at ?? Date.now();
  const mine = m.teams.find((x) => lineupAt(m, x, t, members).includes(c.userId));
  if (!mine) return { error: "Seuls les joueurs du match votent." };
  const other = m.teams.find((x) => x !== mine)!;
  if (!own || own === c.userId || !lineupAt(m, mine, t, members).includes(own)) return { error: "Choisis le MVP de ton équipe (pas toi)." };
  if (!opp || !lineupAt(m, other, t, members).includes(opp)) return { error: "Choisis le MVP de l'équipe adverse." };
  await addSportEvent(c, m.id, "MVP", { teamId: mine, data: { own, opp } });
  done(c.session.id);
  return { ok: true, info: "Merci pour ton vote !" };
}
