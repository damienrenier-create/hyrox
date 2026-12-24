// Baseball (Sartay 24/12) : ce que voient l'eleve et le prof (regles : src/lib/sport-baseball.ts).
import { currentRound, loadSportMatches, type SportMatchData } from "@/lib/sport-server";
import { batText, fieldState, makeGroups, picksOf, playersOn, playerStats, readBaseballConfig, rotateDue, STAT_LAYERS, triggerText, type BaseballConfig, type PlayerStats, type Role, type Stat } from "@/lib/sport-baseball";
import { inTeam, teamShort, type TeamView } from "@/lib/sport";

export type BbPlayer = { id: string; name: string; batted: boolean; undecided?: boolean };
export type BbTeam = { id: string; label: string; role: Role; score: number; players: BbPlayer[]; undecided: string[] };
export type BbFeed = { id: string; text: string; at: number; mine: boolean };
export type BbField = { id: string; court: string; phase: number; since: number; ended: boolean; teams: BbTeam[]; now: { outs: number; points: number; batters: number }; due: string | null; feed: BbFeed[] };
export type BaseballView = {
  cfg: BaseballConfig;
  triggers: string;
  round: number;
  fields: BbField[];
  // Eleve :
  pick: { id: string; label: string }[] | null; // dans deux equipes du tour, pas encore choisi
  myField: string | null;
  myTeam: string | null;
  canUndo: boolean;
  mine: PlayerStats | null;
  // Prof : stats de tous les joueurs du cours (tous les tours)
  table: { id: string; name: string; s: PlayerStats }[];
  // Prof : les equipes qui ont des joueurs et la repartition automatique du prochain tour (apercu modifiable).
  ready: { id: string; label: string; players: number }[];
  preview: string[][];
};

const statText = (s: Stat, nm: (id: string) => string, tries: number) => {
  const who = nm(s.playerId);
  switch (s.type) {
    case "BAT": return `🏏 ${who} : ${batText(s.try, tries)}`;
    case "RUN": return `🏃 ${who} marque un point`;
    case "HR": return `💥 Home run de ${who} !`;
    case "OUT": return `❌ ${who} est éliminé`;
    case "CATCH": return `🧤 ${who} rattrape au vol`;
  }
};

export async function baseballView(session: { id: string; settings?: unknown }, views: TeamView[], names: Map<string, string>, viewerId: string | null, nowMs: number): Promise<BaseballView> {
  const cfg = readBaseballConfig(session.settings);
  const all = (await loadSportMatches(session.id)).filter((m) => m.sport === "BASEBALL");
  const { round, matches } = currentRound(all);
  const nm = (id: string) => names.get(id) ?? "?";
  const roundTeams = new Set(matches.flatMap((m) => m.teams));
  const picks = picksOf(matches.flatMap((m) => m.events));
  const teamOf = (id: string) => views.find((t) => t.id === id);
  const fields: BbField[] = matches.map((m: SportMatchData) => {
    const st = fieldState({ id: m.id, teams: m.teams, court: m.court, round: m.round, createdAt: m.createdAt, events: m.events });
    const teams = m.teams.map((id) => {
      const lineup = playersOn(teamOf(id), roundTeams, views, picks);
      return { id, label: teamShort(teamOf(id) ?? { number: 0 }), role: st.roles[id], score: st.score[id] ?? 0, players: lineup.playing.map((p) => ({ id: p, name: nm(p), batted: st.roles[id] === "ATTACK" && st.now.batted.has(p) })), undecided: lineup.undecided.map(nm) };
    });
    const attackers = teams.find((t) => t.role === "ATTACK")?.players.map((p) => p.id) ?? [];
    return {
      id: m.id, court: m.court ?? "?", phase: st.phase, since: st.since, ended: st.ended, teams,
      now: { outs: st.now.outs, points: st.now.points, batters: st.now.batters },
      due: rotateDue(cfg, st, attackers, nowMs),
      feed: [...st.stats].reverse().slice(0, 8).map((s) => ({ id: s.id, text: statText(s, nm, cfg.tries), at: s.at, mine: s.authorId === viewerId })),
    };
  });
  // Toutes les stats du cours (tous les tours) : tableau du prof, mes stats.
  const allStats = all.flatMap((m) => fieldState({ id: m.id, teams: m.teams, court: m.court, round: m.round, createdAt: m.createdAt, events: m.events }).stats);
  const ids = [...new Set(allStats.map((s) => s.playerId))];
  let pick: BaseballView["pick"] = null, myField: string | null = null, myTeam: string | null = null, canUndo = false;
  if (viewerId) {
    const mine = views.filter((t) => roundTeams.has(t.id) && inTeam(t, viewerId));
    const chosen = mine.length > 1 ? mine.find((t) => t.id === picks[viewerId]) ?? null : mine[0] ?? null;
    if (mine.length > 1 && !chosen) pick = mine.map((t) => ({ id: t.id, label: teamShort(t) }));
    if (chosen) {
      myTeam = chosen.id;
      const f = matches.find((m) => m.teams.includes(chosen.id));
      myField = f?.id ?? null;
      const fs = fields.find((x) => x.id === myField);
      canUndo = !!fs && fieldState({ id: f!.id, teams: f!.teams, court: f!.court, round: f!.round, createdAt: f!.createdAt, events: f!.events }).stats.some((s) => s.authorId === viewerId && s.phase === fs.phase);
    }
  }
  return {
    cfg, triggers: triggerText(cfg), round, fields, pick, myField, myTeam, canUndo,
    ready: views.filter((t) => t.members.length > 0).map((t) => ({ id: t.id, label: teamShort(t), players: t.members.length })),
    preview: makeGroups(views.filter((t) => t.members.length > 0).map((t) => t.id), cfg.courts, round + 1),
    mine: viewerId ? playerStats(allStats, viewerId) : null,
    table: ids.map((id) => ({ id, name: nm(id), s: playerStats(allStats, id) })).sort((a, b) => b.s.points - a.s.points || a.name.localeCompare(b.name, "fr")),
  };
}
export const STAT_IDS = STAT_LAYERS.map((l) => l.id);
