// Volley (Sartay 24/12) : lancer une organisation (Enfer-Paradis, rondes de niveau, championnat par poules) et la ronde suivante.
// Logique serveur appelee par les actions (src/app/eleve/sport-actions.ts) apres le controle du prof.
import { db } from "@/lib/db";
import { toMs } from "@/lib/scheduling";
import { currentRound, loadSportMatches, loadTeams, sportId } from "@/lib/sport-server";
import { readTeamsConfig, sportSettings } from "@/lib/sport";
import { champRounds, checkLayout, courtsPerPool, handicapFor, ladderNext, pairLayout, planRound, poolLayout, readChamp, readVolleyConfig, type VMatch } from "@/lib/sport-volley";
import { stateOf, toVMatch, volleyRatings } from "@/lib/sport-volley-server";

export type LCtx = { userId: string; session: { id: string; settings?: unknown; label?: string | null } };
type LResult = { error: string } | { ok: true; info?: string };
const sport = "VOLLEY" as const;
const isEnded = (m: VMatch) => m.events.some((e) => e.kind === "END");
async function volleyMembers(sessionId: string) {
  const rows = await db.orm.public.SportTeamMember.where({ sessionId }).all();
  return rows.map((x) => ({ teamId: x.teamId, userId: x.userId, at: toMs(x.at), leftAt: x.leftAt ? toMs(x.leftAt) : null }));
}
async function writeVolleySettings(c: LCtx, volley: Record<string, unknown>) {
  const fresh = await db.orm.public.Session.where({ id: c.session.id }).first();
  const settings = (fresh?.settings && typeof fresh.settings === "object" ? fresh.settings : {}) as Record<string, unknown>;
  const next = { ...settings, sport: { ...sportSettings(settings), volley } };
  await db.orm.public.Session.where({ id: c.session.id }).update({ settings: JSON.parse(JSON.stringify(next)) });
}

// Ce qu'il faut pour lancer une ronde : equipes pretes (assez de joueurs), force (moyenne des ELO), ronde en cours.
export async function volleySetup(c: LCtx) {
  const cfg = readVolleyConfig(c.session.settings, c.session.label ?? null);
  const tcfg = readTeamsConfig(c.session.settings, sport);
  const { views } = await loadTeams(c.session.id);
  const ready = views.filter((t) => t.members.length >= Math.max(1, tcfg.min));
  const { rating } = await volleyRatings();
  const force = (id: string) => { const t = ready.find((x) => x.id === id); return t && t.members.length ? t.members.reduce((s, m) => s + rating(m.userId), 0) / t.members.length : 0; };
  const all = (await loadSportMatches(c.session.id)).filter((m) => m.sport === "VOLLEY");
  const { round, matches } = currentRound(all);
  return { cfg, tcfg, ready, force, all, round, matches };
}
type NewMatch = { a: string; b: string; court: number; ref: string | null; extra?: Record<string, unknown> };
// Cree les matchs de la ronde suivante (handicap fige) et arrete ceux encore en cours.
async function createVolleyRound(c: LCtx, s: Awaited<ReturnType<typeof volleySetup>>, list: NewMatch[], why: string): Promise<{ error: string } | null> {
  const size = (id: string) => s.ready.find((t) => t.id === id)?.members.length ?? 0;
  try {
    await db.transaction(async (tx) => {
      for (const [i, p] of list.entries()) {
        const fa = s.force(p.a), fb = s.force(p.b);
        const settings = { teams: [p.a, p.b], ref: p.ref, format: s.cfg.format, points: s.cfg.points, minutes: s.cfg.minutes, mode: s.cfg.mode, handicap: handicapFor(s.cfg, fa, fb, size(fa >= fb ? p.a : p.b)), ...(p.extra ?? {}) };
        await tx.orm.public.SportMatch.create({ id: sportId(`volley:${c.session.id}:${s.round + 1}:${i}`), sessionId: c.session.id, sport: "VOLLEY", teamAId: p.a, teamBId: p.b, teamCId: null, court: String(p.court), round: s.round + 1, settings: JSON.parse(JSON.stringify(settings)), createdById: c.userId });
      }
      for (const m of s.matches.map(toVMatch).filter((x) => !isEnded(x))) await tx.orm.public.SportEvent.create({ id: sportId(`end:${m.id}`), sessionId: c.session.id, matchId: m.id, kind: "END", data: { why }, authorId: c.userId, role: "STAFF" });
    });
  } catch {
    return { error: "Cette ronde vient d'être lancée (double clic ?)." };
  }
  return null;
}
// Les arbitres d'une ronde : les equipes qui ne jouent pas, une par terrain (si le prof l'a coche), en partant du dernier terrain.
const withRefs = (pairs: { a: string; b: string; court: number; extra?: Record<string, unknown> }[], idle: string[], on: boolean): NewMatch[] => {
  const refs = on ? [...idle] : [];
  return [...pairs].sort((x, y) => y.court - x.court).map((p) => ({ ...p, ref: refs.shift() ?? null })).sort((x, y) => x.court - y.court);
};
// Gagnant d'un match (Enfer-Paradis) : le resultat encode, sinon le score en direct au coup de sifflet ; egalite = null.
async function winnerOf(c: LCtx, m: VMatch): Promise<string | null> {
  const st = stateOf(m, await volleyMembers(c.session.id));
  const [a, b] = st.result ? [st.result.a, st.result.b] : st.live;
  return a > b ? m.teams[0] : b > a ? m.teams[1] : null;
}

// Prof : lancer avec SA disposition (Sartay 24/12 : « choisir le nombre de terrains ou le nombre d'equipes ; des poules, des drag
// n drop, des championnats ») : Enfer-Paradis / rondes = un groupe de 2 equipes par terrain + les equipes en attente ;
// championnat = les poules. Sans disposition : la disposition automatique. Les matchs en cours s'arretent.
export async function launchVolley(c: LCtx, layout0: string[][] | null = null): Promise<LResult> {
  const s = await volleySetup(c);
  if (s.ready.length < 2) return { error: `Il faut au moins deux équipes d'au moins ${s.tcfg.min} joueurs.` };
  const sorted = [...s.ready].sort((x, y) => s.force(y.id) - s.force(x.id) || x.number - y.number).map((t) => t.id);
  const mode = s.cfg.mode;
  const layout = layout0 ? layout0.map((g) => g.map(String)) : mode === "CHAMP" ? poolLayout(sorted, s.cfg.pools, s.cfg.poolKind) : pairLayout(sorted, s.cfg.courts);
  const bad = checkLayout(mode, layout, s.ready.map((t) => t.id), s.cfg.courts);
  if (bad) return { error: bad };
  if (mode === "CHAMP") {
    const champ = { pools: layout, courts: courtsPerPool(layout, s.cfg.courts), legs: s.cfg.legs, first: s.round + 1 };
    const first = champRounds(champ, s.cfg.referees)[0] ?? [];
    await writeVolleySettings(c, { ...s.cfg, champ });
    const err = await createVolleyRound(c, s, first.map((g) => ({ a: g.a, b: g.b, court: g.court, ref: g.ref, extra: { pool: g.pool } })), "nouveau championnat");
    if (err) return err;
    return { ok: true, info: `Championnat lancé : ${layout.length} poule${layout.length > 1 ? "s" : ""}, ronde 1/${champRounds(champ, false).length}.` };
  }
  const fields = layout.slice(0, -1), idle = layout[layout.length - 1] ?? [];
  const pairs = fields.map((g, i) => ({ a: g[0], b: g[1], court: i + 1, extra: mode === "LADDER" ? { waiting: idle, courts: fields.length } : {} }));
  const err = await createVolleyRound(c, s, withRefs(pairs, idle, s.cfg.referees), "nouvelle organisation");
  if (err) return err;
  return { ok: true, info: `${mode === "LADDER" ? "Enfer-Paradis lancé" : "Ronde lancée"} : ${fields.length} match${fields.length > 1 ? "s" : ""}${idle.length ? `, ${idle.length} équipe${idle.length > 1 ? "s" : ""} en attente` : ""}.` };
}

// Prof : la ronde suivante, selon l'organisation : Enfer-Paradis (on monte, on descend), rondes de niveau, ou la ronde suivante du
// championnat. Les matchs encore en cours s'arretent.
export async function nextVolleyRound(c: LCtx): Promise<LResult> {
  const s = await volleySetup(c);
  if (s.round === 0) return launchVolley(c, null);
  if (s.ready.length < 2) return { error: `Il faut au moins deux équipes d'au moins ${s.tcfg.min} joueurs.` };
  if (s.cfg.mode === "CHAMP") {
    const champ = readChamp(c.session.settings);
    if (!champ) return { error: "Composez d'abord les poules et lancez le championnat." };
    const rounds = champRounds(champ, s.cfg.referees);
    const idx = s.round + 1 - champ.first;
    if (idx < 0 || idx >= rounds.length) return { error: "Le championnat est terminé : relancez-en un, ou changez d'organisation." };
    const err = await createVolleyRound(c, s, rounds[idx].map((g) => ({ a: g.a, b: g.b, court: g.court, ref: g.ref, extra: { pool: g.pool } })), "ronde suivante");
    if (err) return err;
    return { ok: true, info: `Championnat : ronde ${idx + 1}/${rounds.length}.` };
  }
  if (s.cfg.mode === "LADDER") {
    const prev = s.matches.map(toVMatch).sort((x, y) => Number(x.court) - Number(y.court));
    const readyIds = new Set(s.ready.map((t) => t.id));
    const res = await Promise.all(prev.map(async (m) => ({ a: m.teams[0], b: m.teams[1], winner: await winnerOf(c, m) })));
    const waiting0 = (Array.isArray(prev[0]?.settings.waiting) ? (prev[0].settings.waiting as string[]) : []).filter((id) => readyIds.has(id));
    // Equipes arrivees depuis (ou plus assez de joueurs) : les nouvelles attendent, les absentes sortent.
    const onCourt = new Set(res.flatMap((r) => [r.a, r.b]));
    const waiting = [...waiting0, ...s.ready.map((t) => t.id).filter((id) => !onCourt.has(id) && !waiting0.includes(id))];
    const next = ladderNext(res.filter((r) => readyIds.has(r.a) && readyIds.has(r.b)), waiting);
    if (!next.courts.length) return { error: "Plus assez d'équipes sur les terrains : relancez l'Enfer-Paradis." };
    const pairs = next.courts.map(([a, b], i) => ({ a, b, court: i + 1, extra: { waiting: next.waiting, courts: next.courts.length } }));
    const err = await createVolleyRound(c, s, withRefs(pairs, next.waiting, s.cfg.referees), "ronde suivante");
    if (err) return err;
    return { ok: true, info: `Ronde ${s.round + 1} : les gagnants montent, les perdants descendent.` };
  }
  const played = new Set(s.all.map((m) => [m.teams[0], m.teams[1]].sort().join("|")));
  const plan = planRound(s.ready.map((t) => ({ id: t.id, force: s.force(t.id) })), s.cfg.courts, played, s.round + 1, s.cfg.referees);
  const err = await createVolleyRound(c, s, plan.courts.map((p, i) => ({ a: p.a, b: p.b, court: i + 1, ref: p.ref })), "nouvelle ronde");
  if (err) return err;
  return { ok: true, info: `Ronde ${s.round + 1} : ${plan.courts.length} match${plan.courts.length > 1 ? "s" : ""}${plan.rest.length ? `, ${plan.rest.length} équipe${plan.rest.length > 1 ? "s" : ""} au repos` : ""}.` };
}
