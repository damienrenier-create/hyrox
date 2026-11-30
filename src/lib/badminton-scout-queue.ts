// Le prochain match a scouter (Sartay 26/11 : « quand un joueur est scout, il faut lui attribuer le prochain match qui
// n'est pas encore joue, pour ne pas qu'il arrive dans un match qui a deja commence ; on ne peut scouter qu'un match qui
// est sur le point de commencer »). Module PUR.
//
// Pendant un tournoi : les rencontres « a jouer » (ni en direct, ni encodees), dans l'ordre du tournoi, sans le scout
// lui-meme ni un joueur parti. Un match deja pris par un autre scout (il l'a ouvert en direct) n'est plus « a jouer » :
// deux scouts ne recoivent jamais le meme match.
// - Par equipes : la ronde (et la vague) du prochain coup de sifflet.
// - Tableau : le premier tour qui a encore des matchs a jouer.
// - Poules (et handicap) : la ronde en cours de chaque poule, puis ses matchs en retard.
//
// 30/11 (Sartay : « pas au match qui suit mais celui d'apres : a cause de la latence, on propose souvent aux eleves de
// scouter des matchs qui ont deja eu lieu » ; « pas grave si plusieurs joueurs scoutent le meme match, par contre il faut
// etre sur que le match n'a pas eu lieu ») : on SAUTE le coup de sifflet en cours (ses matchs « a jouer » ont peut-etre deja
// commence sans tableau en direct) et on propose le suivant : la vague d'apres (equipes), la ronde d'apres (poules, tableau).
// Plus de rattrapages proposes (ils se jouent a tout moment). Rien a proposer : liste vide, plutot qu'un match deja joue.
import type { BmMatch } from "@/lib/badminton";
import { teamsOf } from "@/lib/badminton-teams";
import { bracketOf, poolsOf, type TourKind, type TourPlayer, type TourSettings } from "@/lib/badminton-tournament";

export type ScoutPick = { a: string; b: string; label: string };

// Le joueur doit-il jouer MAINTENANT ? (30/11, Sartay : « quand un eleve a fini son match, il faut evidemment lui laisser
// la possibilite de scouter ».) Oui s'il a un match pas encore joue dans le coup de sifflet en cours (equipes : la vague en
// cours ; poules : la ronde en cours de sa poule, ou un rattrapage ; tableau : le tour en cours). Ses matchs des rondes
// suivantes ne l'empechent pas de scouter entre-temps.
export function dueNow(t: { kind: TourKind; players: TourPlayer[]; settings: TourSettings }, matches: BmMatch[], id: string): boolean {
  const pending = (p: { a?: string | null; b?: string | null; status: string }) => (p.a === id || p.b === id) && (p.status === "todo" || p.status === "live");
  if (t.kind === "TEAMS") {
    const st = teamsOf(t.players, matches, t.settings);
    if (!st.next) return false;
    const r = st.rounds.find((x) => x.n === st.next!.round);
    return !!r?.rencontres.some((x) => x.matches.some((p) => p.wave === st.next!.wave && pending(p)));
  }
  if (t.kind === "BRACKET") {
    const br = bracketOf(t.players, matches);
    const r = br.rounds.find((x) => x.groups.some((g) => g.pairings.some((p) => p.status === "todo" || p.status === "live")));
    return !!r?.groups.some((g) => g.pairings.some(pending));
  }
  const pools = poolsOf(t.players, matches, t.kind === "HANDICAP" ? t.settings : null, t.settings.poolLegs);
  const pool = pools.find((p) => p.players.includes(id));
  if (!pool) return false;
  const r = pool.rounds.find((x) => x.n === pool.current);
  return [...(r?.pairings ?? []), ...pool.catchUp].some(pending);
}
// busy : paires deja observees par un autre scout (observation en cours) : jamais proposees deux fois.
export function scoutQueue(t: { kind: TourKind; players: TourPlayer[]; settings: TourSettings }, matches: BmMatch[], scoutId: string, busy: Set<string> = new Set()): ScoutPick[] {
  const gone = new Set(t.players.filter((p) => p.gone).map((p) => p.studentId));
  const ok = (a: string | null | undefined, b: string | null | undefined): boolean => !!a && !!b && a !== scoutId && b !== scoutId && !gone.has(a) && !gone.has(b);
  const out: ScoutPick[] = [];
  const seen = new Set<string>();
  const push = (a: string, b: string, label: string) => { const k = [a, b].sort().join("|"); if (!seen.has(k) && !busy.has(k)) { seen.add(k); out.push({ a, b, label }); } };
  if (t.kind === "TEAMS") {
    const st = teamsOf(t.players, matches, t.settings);
    if (!st.next) return out;
    const after = (r: number, w: number) => r > st.next!.round || (r === st.next!.round && w > st.next!.wave);
    for (const r of st.rounds) for (const w of [1, 2] as const) {
      if (!after(r.n, w)) continue;
      // 30/11 : jamais un match de la vague ou le scout joue lui-meme.
      if (r.rencontres.some((x) => x.matches.some((p) => p.wave === w && (p.a === scoutId || p.b === scoutId) && (p.status === "todo" || p.status === "live")))) continue;
      for (const x of r.rencontres) for (const p of x.matches) if (p.wave === w && p.status === "todo" && ok(p.a, p.b)) push(p.a, p.b, `${r.label || `Ronde ${r.n}`}${w === 2 ? " (2e vague)" : ""} · ${x.stage ? `${x.stage} · ` : ""}équipes ${x.x} – ${x.y}`);
      if (out.length) return out;
    }
    return out;
  }
  if (t.kind === "BRACKET") {
    const br = bracketOf(t.players, matches);
    const cur = br.rounds.findIndex((r) => r.groups.some((g) => g.pairings.some((p) => p.status === "todo" || p.status === "live")));
    if (cur < 0) return out;
    for (const r of br.rounds.slice(cur + 1)) {
      if (r.groups.some((g) => g.pairings.some((p) => (p.a === scoutId || p.b === scoutId) && (p.status === "todo" || p.status === "live")))) continue;
      for (const g of r.groups) for (const p of g.pairings) if (p.status === "todo" && ok(p.a, p.b)) push(p.a as string, p.b as string, `Tour ${r.n}`);
      if (out.length) return out;
    }
    return out;
  }
  const pools = poolsOf(t.players, matches, t.kind === "HANDICAP" ? t.settings : null, t.settings.poolLegs);
  for (const pool of pools) {
    if (pool.current === null) continue;
    const r = pool.rounds.find((x) => x.n === pool.current! + 1);
    if (r?.pairings.some((p) => (p.a === scoutId || p.b === scoutId) && (p.status === "todo" || p.status === "live"))) continue;
    for (const p of r?.pairings ?? []) if (p.status === "todo" && ok(p.a, p.b)) push(p.a, p.b as string, `Poule ${pool.name} · ronde ${r!.n}`);
  }
  return out;
}
