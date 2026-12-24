// SPORTS COLLECTIFS (Sartay 24/12) : VOLLEY (3e-6e, mixte) et BASEBALL (options sport de 2e). Module PUR (importable cote client).
//
// EQUIPES (communes aux deux sports) : « une interface par eleve dans laquelle ils choisissent de quelle equipe ils font
// partie ; nombre d'equipes parametre par le prof ; les eleves peuvent rejoindre une equipe, inscrire d'autres eleves dans leur
// equipe et changer d'equipe ; un eleve peut etre dans 2 equipes maximum » ; « les equipes sont refaites a chaque cours » ;
// « comme en hyrox, une console pour le prof qui peut tout modifier et creer des restrictions : eux doivent etre ensemble,
// garder cette equipe telle quelle si possible, ces eleves-la ne peuvent pas etre ensemble ».
// Tables : SportTeam (une equipe d'une seance, numero 1..N), SportTeamMember (depart = leftAt, jamais efface), SportRule.

export type Sport = "VOLLEY" | "BASEBALL";
export const SPORTS: Sport[] = ["VOLLEY", "BASEBALL"];
export const isSport = (w: unknown): w is Sport => w === "VOLLEY" || w === "BASEBALL";
export const SPORT_NAME: Record<Sport, string> = { VOLLEY: "Volley", BASEBALL: "Baseball" };
export const SPORT_EMOJI: Record<Sport, string> = { VOLLEY: "🏐", BASEBALL: "⚾" };
export const sportHeading = (s: Sport) => `${SPORT_EMOJI[s]} ${SPORT_NAME[s]}`;
export const sportPupilHref = (sessionId: string) => `/eleve/sport/${sessionId}`;
export const sportStaffHref = (sessionId: string) => `/admin/sport?session=${sessionId}`;

export const MAX_TEAMS_PER_STUDENT = 2;
export const MAX_TEAMS = 16;

// ===== Reglages de la seance (Session.settings.sport) =====
// teams : nombre d'equipes (le prof) ; min / max : taille d'une equipe ; locked : equipes figees par le prof (les eleves ne
// changent plus rien).
export type TeamsConfig = { teams: number; min: number; max: number; locked: boolean };
const TEAM_DEFAULTS: Record<Sport, Omit<TeamsConfig, "locked">> = {
  VOLLEY: { teams: 6, min: 2, max: 6 }, // « les equipes sont composees de 2 a 6 eleves »
  BASEBALL: { teams: 6, min: 3, max: 8 }, // 2 terrains de 3 equipes (attaque, defense, repos)
};
const int = (v: unknown, lo: number, hi: number, d: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : d; };
export function sportSettings(settings: unknown): Record<string, unknown> {
  const o = (settings as { sport?: unknown } | null)?.sport;
  return o && typeof o === "object" ? (o as Record<string, unknown>) : {};
}
export function readTeamsConfig(settings: unknown, sport: Sport): TeamsConfig {
  const o = sportSettings(settings);
  const d = TEAM_DEFAULTS[sport];
  const min = int(o.min, 1, 12, d.min);
  return {
    teams: int(o.teams, 2, MAX_TEAMS, d.teams),
    min,
    max: Math.max(min, int(o.max, 1, 20, d.max)),
    locked: o.locked === true,
  };
}

// ===== Etat des equipes =====
export type TeamRow = { id: string; number: number; name?: string | null; closedAt?: unknown | null; createdAt?: unknown };
export type MemberRow = { id: string; teamId: string; userId: string; addedById: string; at: number; leftAt: number | null };
export type TeamMember = { userId: string; addedById: string; at: number };
export type TeamView = { id: string; number: number; name: string | null; members: TeamMember[] };
export const teamLabel = (t: { number: number; name?: string | null }) => (t.name ? `${t.name} (équipe ${t.number})` : `Équipe ${t.number}`);
export const teamShort = (t: { number: number; name?: string | null }) => t.name || `Équipe ${t.number}`;

// Les equipes en ce moment : ouvertes, avec leurs membres presents (arrivee la plus ancienne d'abord), par numero.
export function teamsNow(teams: TeamRow[], members: MemberRow[]): TeamView[] {
  return teams
    .filter((t) => !t.closedAt)
    .map((t) => ({
      id: t.id,
      number: t.number,
      name: t.name ?? null,
      members: members.filter((m) => m.teamId === t.id && m.leftAt === null).sort((a, b) => a.at - b.at).map((m) => ({ userId: m.userId, addedById: m.addedById, at: m.at })),
    }))
    .sort((a, b) => a.number - b.number);
}
export const teamsOfStudent = (views: TeamView[], userId: string) => views.filter((t) => t.members.some((m) => m.userId === userId));
export const inTeam = (t: TeamView, userId: string) => t.members.some((m) => m.userId === userId);

// ===== Restrictions du prof (SportRule) =====
// TOGETHER : ces eleves doivent etre dans une meme equipe ; APART : jamais dans la meme equipe ; KEEP : garder cette equipe
// telle quelle si possible (elle est recreee toute seule au debut du cours suivant, voir keptToApply).
export type RuleKind = "TOGETHER" | "APART" | "KEEP";
export const RULE_KINDS: RuleKind[] = ["TOGETHER", "APART", "KEEP"];
export const RULE_TEXT: Record<RuleKind, { icon: string; name: string }> = {
  TOGETHER: { icon: "🤝", name: "Doivent être ensemble" },
  APART: { icon: "🚫", name: "Jamais ensemble" },
  KEEP: { icon: "📌", name: "Garder cette équipe (si possible)" },
};
export type Rule = { id: string; kind: RuleKind; userIds: string[]; sport: Sport | null; note: string | null; createdAt: number };
export const readRuleKind = (v: unknown): RuleKind | null => (v === "TOGETHER" || v === "APART" || v === "KEEP" ? v : null);
export const readUserIds = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && !!x))] : []);
export const rulesForSport = (rules: Rule[], sport: Sport) => rules.filter((r) => r.sport === null || r.sport === sport);

// Ce qui ne respecte pas une restriction. hard = bloque un eleve (APART, TOGETHER) ; KEEP n'est qu'un avertissement.
export type RuleProblem = { ruleId: string; kind: RuleKind; users: string[]; hard: boolean };
export function ruleProblems(views: TeamView[], rules: Rule[]): RuleProblem[] {
  const out: RuleProblem[] = [];
  const teamsOf = (id: string) => views.filter((t) => inTeam(t, id)).map((t) => t.id);
  for (const r of rules) {
    if (r.userIds.length < 2) continue;
    if (r.kind === "APART") {
      for (const t of views) {
        const here = r.userIds.filter((id) => inTeam(t, id));
        if (here.length >= 2) out.push({ ruleId: r.id, kind: r.kind, users: here, hard: true });
      }
      continue;
    }
    // TOGETHER / KEEP : ceux qui ont une equipe doivent en partager une (un eleve encore sans equipe n'est pas un probleme).
    const placed = r.userIds.filter((id) => teamsOf(id).length > 0);
    if (placed.length < 2) continue;
    const shared = teamsOf(placed[0]).filter((tid) => placed.every((id) => teamsOf(id).includes(tid)));
    if (!shared.length) out.push({ ruleId: r.id, kind: r.kind, users: placed, hard: r.kind === "TOGETHER" });
  }
  return out;
}
const problemKey = (p: RuleProblem) => `${p.ruleId}|${[...p.users].sort().join(",")}`;
// Les problemes qu'un changement CREE (ceux qui existaient deja ne bloquent pas : le prof les a peut-etre voulus).
export function newHardProblems(before: TeamView[], after: TeamView[], rules: Rule[]): RuleProblem[] {
  const had = new Set(ruleProblems(before, rules).map(problemKey));
  return ruleProblems(after, rules).filter((p) => p.hard && !had.has(problemKey(p)));
}

// Un changement simule (pour verifier avant d'ecrire) : ajouter / retirer un eleve d'une equipe.
export function withMember(views: TeamView[], teamId: string, userId: string, by: string, at: number): TeamView[] {
  return views.map((t) => (t.id === teamId && !inTeam(t, userId) ? { ...t, members: [...t.members, { userId, addedById: by, at }] } : t));
}
export function withoutMember(views: TeamView[], teamId: string, userId: string): TeamView[] {
  return views.map((t) => (t.id === teamId ? { ...t, members: t.members.filter((m) => m.userId !== userId) } : t));
}

// Partenaires « ensemble » d'un eleve qui n'ont pas encore d'equipe : ils le suivent quand il rejoint une equipe.
export function togetherFollowers(views: TeamView[], rules: Rule[], userId: string): string[] {
  const placed = new Set(views.flatMap((t) => t.members.map((m) => m.userId)));
  return [...new Set(rules.filter((r) => r.kind === "TOGETHER" && r.userIds.includes(userId)).flatMap((r) => r.userIds))].filter((id) => id !== userId && !placed.has(id));
}

// « Garder cette equipe » : au debut d'un cours, les regles KEEP dont au moins 2 eleves sont dans la seance, aucun n'a encore
// d'equipe, pas encore appliquees dans cette seance (applied : les membres inscrits par une regle portent addedById
// « rule:<id> », voir KEPT_BY). Chaque equipe gardee prend le premier numero libre (jamais au-dela du nombre d'equipes du prof).
export const KEPT_BY = (ruleId: string) => `rule:${ruleId}`;
export const keptRuleOf = (addedById: string): string | null => (addedById.startsWith("rule:") ? addedById.slice(5) : null);
export function keptToApply(views: TeamView[], rules: Rule[], roster: Set<string>, cfg: TeamsConfig, applied: Set<string>): { rule: Rule; number: number; users: string[] }[] {
  const placed = new Set(views.flatMap((t) => t.members.map((m) => m.userId)));
  const used = new Set(views.filter((t) => t.members.length > 0).map((t) => t.number)); // une equipe vide se reprend
  const out: { rule: Rule; number: number; users: string[] }[] = [];
  for (const r of rules.filter((x) => x.kind === "KEEP" && !applied.has(x.id)).sort((a, b) => a.createdAt - b.createdAt)) {
    const users = r.userIds.filter((id) => roster.has(id)).slice(0, cfg.max);
    if (users.length < 2 || users.some((id) => placed.has(id))) continue;
    let n = 1;
    while (used.has(n) && n <= cfg.teams) n++;
    if (n > cfg.teams) break;
    used.add(n);
    users.forEach((id) => placed.add(id));
    out.push({ rule: r, number: n, users });
  }
  return out;
}

// Ce qu'un eleve peut faire, et pourquoi pas (texte pour l'eleve).
export function joinProblem(views: TeamView[], cfg: TeamsConfig, number: number, userId: string): string | null {
  if (cfg.locked) return "Le prof a figé les équipes : demande-lui pour changer.";
  if (number < 1 || number > cfg.teams) return "Cette équipe n'existe pas.";
  const t = views.find((x) => x.number === number);
  if (t && inTeam(t, userId)) return "Tu es déjà dans cette équipe.";
  if (teamsOfStudent(views, userId).length >= MAX_TEAMS_PER_STUDENT) return `Tu es déjà dans ${MAX_TEAMS_PER_STUDENT} équipes : quittes-en une d'abord.`;
  if (t && t.members.length >= cfg.max) return `Cette équipe est complète (${cfg.max} joueurs).`;
  return null;
}

// Texte d'un probleme de restriction pour un eleve (sans dire qui a demande quoi : « le prof »).
export function problemText(p: RuleProblem, name: (id: string) => string): string {
  const who = p.users.map(name).join(" et ");
  return p.kind === "APART" ? `Le prof ne veut pas que ${who} soient dans la même équipe.` : `Le prof veut que ${who} soient dans la même équipe.`;
}

// Joueurs d'une equipe pour un match : un eleve dans 2 equipes CHOISIT avant le match (Sartay 24/12 : « si un eleve est dans
// deux equipes, il choisit avant le match »). choices = { [userId]: teamId } (ligne PICK du match, la plus recente compte).
export function lineupOf(t: TeamView, other: TeamView | null, choices: Record<string, string>): { playing: string[]; undecided: string[] } {
  const playing: string[] = [];
  const undecided: string[] = [];
  for (const m of t.members) {
    if (!other || !inTeam(other, m.userId)) { playing.push(m.userId); continue; }
    const c = choices[m.userId];
    if (c === t.id) playing.push(m.userId);
    else if (!c) undecided.push(m.userId);
  }
  return { playing, undecided };
}
