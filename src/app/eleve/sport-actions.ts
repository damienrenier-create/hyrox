"use server";

// Sports collectifs (Sartay 24/12, regles : src/lib/sport.ts). Equipes d'un cours : un eleve rejoint une equipe, en change,
// la quitte, y inscrit des camarades (2 equipes au maximum) ; le prof modifie tout et pose des restrictions. Rien n'est
// efface : un depart = leftAt.
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { getSession } from "@/lib/session-server";
import { inPreview, PREVIEW_READ_ONLY } from "@/lib/preview";
import { pupilWindowOpen } from "@/lib/badminton-server";
import { ensureTeam, loadRules, loadTeams, sportId, sportRoster, SPORT_STAFF_ROLES, SPORT_TEACHER_ROLES, studentInSportSession, teamIdOf } from "@/lib/sport-server";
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
