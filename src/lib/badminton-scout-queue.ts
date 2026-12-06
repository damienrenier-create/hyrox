// Le prochain match a scouter (Sartay 26/11 : « quand un joueur est scout, il faut lui attribuer le prochain match qui
// n'est pas encore joue, pour ne pas qu'il arrive dans un match qui a deja commence ; on ne peut scouter qu'un match qui
// est sur le point de commencer »). Module PUR.
//
// Pendant un tournoi : les rencontres « a jouer » (ni en direct, ni encodees), dans l'ordre du tournoi, sans le scout
// lui-meme ni un joueur parti. Un match deja pris par un autre scout (il l'a ouvert en direct) n'est plus « a jouer » :
// deux scouts ne recoivent jamais le meme match.
// - Par equipes : la ronde en cours, puis la suivante.
// - Tableau : le premier tour qui a encore des matchs a jouer, puis le suivant.
// - Poules (et handicap) : la ronde en cours de chaque poule (et ses rattrapages), puis sa ronde suivante.
//
// 30/11 (Sartay : « pas au match qui suit mais celui d'apres : a cause de la latence, on propose souvent aux eleves de
// scouter des matchs qui ont deja eu lieu » ; « pas grave si plusieurs joueurs scoutent le meme match, par contre il faut
// etre sur que le match n'a pas eu lieu ») : jamais un match qui a peut-etre deja commence sans tableau en direct.
//
// 01/12 (Sartay, urgent : deux scouts envoyes a 15:19 sur Mathys – Gordon, un match de la ronde 2, alors que Mathys jouait
// encore contre Hugo en ronde 1 : « programmer un match qui doit arriver et pas un match au hasard ») : un match propose a
// ses DEUX joueurs LIBRES (ni en train de jouer, ni appeles sur un terrain), et c'est leur prochain match :
// 1. un match de la ronde en cours qui ATTEND un terrain (terrains de l'app : il prendra le prochain terrain libere) ;
// 2. sinon, un match de la ronde suivante dont les deux joueurs ont fini leur match de la ronde en cours.
// Jamais un match dont un joueur joue encore ; rien de sur : liste vide (« reviens dans un moment »).
import type { BmMatch } from "@/lib/badminton";
import { duoCurrent, duoMineOf, teamsOf } from "@/lib/badminton-teams";
import { courtSince, tourCourts } from "@/lib/badminton-courts";
import { matchState } from "@/lib/badminton";
import { bracketOf, pairKey, poolsOf, type TourKind, type TourPlayer, type TourSettings } from "@/lib/badminton-tournament";

// started (01/12 soir) : le match a deja commence (proposition « en cours », voir scoutInProgress).
export type ScoutPick = { a: string; b: string; label: string; started?: boolean };

// Le joueur doit-il jouer MAINTENANT ? (30/11, Sartay : « quand un eleve a fini son match, il faut evidemment lui laisser
// la possibilite de scouter ».) Oui s'il a un match pas encore joue dans le coup de sifflet en cours (equipes : la vague en
// cours ; poules : la ronde en cours de sa poule, ou un rattrapage ; tableau : le tour en cours). Ses matchs des rondes
// suivantes ne l'empechent pas de scouter entre-temps.
export function dueNow(t: { kind: TourKind; players: TourPlayer[]; settings: TourSettings }, matches: BmMatch[], id: string): boolean {
  const pending = (p: { a?: string | null; b?: string | null; status: string }) => (p.a === id || p.b === id) && (p.status === "todo" || p.status === "live");
  // Equipes de 2 (06/12) : il joue (ou arbitre, c'est son role) le match en cours de sa rencontre.
  if (t.kind === "TEAMS" && t.settings.team?.duo) {
    let courts = new Map<string, string | null>();
    try { courts = tourCourts(t, matches); } catch { /* sans terrains */ }
    const mine = duoMineOf(teamsOf(t.players, matches, t.settings), id, (a, b) => !!courts.get(pairKey(a, b)));
    return !!mine && (mine.role === "play" || mine.role === "ref");
  }
  if (t.kind === "TEAMS") {
    const st = teamsOf(t.players, matches, t.settings);
    if (!st.next) return false;
    const r = st.rounds.find((x) => x.n === st.next!.round);
    if (r?.rencontres.some((x) => x.matches.some((p) => p.wave === st.next!.wave && pending(p)))) return true;
    // 01/12 16h : son duel de la ronde suivante a recu un terrain en avance (ou se joue deja) : il doit jouer.
    let courts = new Map<string, string | null>();
    try { courts = tourCourts(t, matches); } catch { /* sans terrains */ }
    const nx = st.rounds.find((x) => x.n === st.next!.round + 1);
    return !!nx?.rencontres.some((x) => x.matches.some((p) => (p.a === id || p.b === id) && (p.status === "live" || (p.status === "todo" && !!p.a && !!p.b && !!courts.get(pairKey(p.a, p.b))))));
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

type Duel = { a: string | null | undefined; b: string | null | undefined; status: string; label: string };

// busy : paires deja observees par un autre scout (observation en cours) : jamais proposees deux fois.
export function scoutQueue(t: { kind: TourKind; players: TourPlayer[]; settings: TourSettings }, matches: BmMatch[], scoutId: string, busy: Set<string> = new Set()): ScoutPick[] {
  const gone = new Set(t.players.filter((p) => p.gone).map((p) => p.studentId));
  const ok = (p: Duel): p is Duel & { a: string; b: string } => !!p.a && !!p.b && p.a !== scoutId && p.b !== scoutId && !gone.has(p.a) && !gone.has(p.b);
  const out: ScoutPick[] = [];
  const seen = new Set<string>();
  const add = (p: Duel & { a: string; b: string }, why: string) => {
    const k = pairKey(p.a, p.b);
    if (seen.has(k) || busy.has(k)) return false;
    seen.add(k);
    out.push({ a: p.a, b: p.b, label: `${p.label} · ${why}` });
    return true;
  };
  let courts = new Map<string, string | null>();
  try { courts = tourCourts(t, matches); } catch { /* sans terrains : seulement l'etape 2 */ }
  const open = (p: Duel) => p.status === "todo" || p.status === "live";
  const has = (p: Duel, id: string) => p.a === id || p.b === id;
  // Attend un terrain : l'app ne lui en a pas encore donne (il n'a donc pas commence).
  const waiting = (p: Duel) => p.status === "todo" && !!p.a && !!p.b && courts.has(pairKey(p.a, p.b)) && courts.get(pairKey(p.a, p.b)) === null;
  // cur : la ronde en cours ; next : la suivante.
  // Un duel de la ronde suivante peut avoir recu un terrain en avance (equipes, 01/12 16h) : il se joue (ou va se jouer) la.
  const onCourt = (p: Duel) => p.status === "live" || (p.status === "todo" && !!p.a && !!p.b && !!courts.get(pairKey(p.a, p.b)));
  const offer = (cur: Duel[], next: Duel[]) => {
    // En train de jouer, ou appele sur un terrain (terrain inconnu : on suppose qu'il joue) : pas libre.
    const playing = (id: string) => cur.some((p) => has(p, id) && open(p) && !waiting(p)) || next.some((p) => has(p, id) && onCourt(p));
    const pendingNow = (id: string) => cur.some((p) => has(p, id) && open(p));
    let found = false;
    if (!cur.some((p) => has(p, scoutId) && open(p))) {
      for (const p of cur) if (waiting(p) && ok(p) && !playing(p.a) && !playing(p.b)) found = add(p, "attend un terrain : il prend le prochain terrain libre") || found;
      for (const p of next) if (waiting(p) && ok(p) && !playing(p.a) && !playing(p.b) && !pendingNow(p.a) && !pendingNow(p.b)) found = add(p, "les deux joueurs ont fini leur match : il prend le prochain terrain libre") || found;
    }
    if (found || next.some((p) => has(p, scoutId) && open(p))) return;
    for (const p of next) if (p.status === "todo" && !waiting(p) && !onCourt(p) && ok(p) && !pendingNow(p.a) && !pendingNow(p.b)) add(p, "les deux joueurs ont fini leur match : il commence dès la fin de la ronde en cours");
  };
  // Equipes de 2 (06/12) : les matchs d'une rencontre se jouent l'un apres l'autre ; seul le match en cours de chaque rencontre
  // jouable (elle a un terrain, ou en attend un) est propose (le scout designe de ce match le recoit dans sa carte).
  if (t.kind === "TEAMS" && t.settings.team?.duo) {
    const st = teamsOf(t.players, matches, t.settings);
    for (const r of st.rounds) for (const x of r.rencontres) {
      const p = duoCurrent(x);
      if (!p || p.status !== "todo" || !ok({ ...p, label: "" }) || !courts.has(pairKey(p.a, p.b))) continue;
      add({ a: p.a, b: p.b, status: p.status, label: `${r.label} · équipes ${x.x} – ${x.y} · match ${p.duo?.n ?? "?"}/4` }, courts.get(pairKey(p.a, p.b)) ? `terrain ${courts.get(pairKey(p.a, p.b))}, il va commencer` : "attend un terrain");
    }
    return out;
  }
  if (t.kind === "TEAMS") {
    const st = teamsOf(t.players, matches, t.settings);
    if (!st.next) return out;
    const duels = (n: number): Duel[] => (st.rounds.find((r) => r.n === n)?.rencontres ?? []).flatMap((x) => x.matches.map((p) => ({ a: p.a, b: p.b, status: p.status, label: `Ronde ${n} · ${x.stage ? `${x.stage} · ` : ""}équipes ${x.x} – ${x.y}` })));
    offer(duels(st.next.round), duels(st.next.round + 1));
    return out;
  }
  if (t.kind === "BRACKET") {
    const br = bracketOf(t.players, matches);
    const cur = br.rounds.findIndex((r) => r.groups.some((g) => g.pairings.some((p) => p.status === "todo" || p.status === "live")));
    if (cur < 0) return out;
    const duels = (k: number): Duel[] => (br.rounds[k]?.groups ?? []).flatMap((g) => g.pairings.map((p) => ({ a: p.a, b: p.b, status: p.status, label: `Tour ${br.rounds[k].n}` })));
    offer(duels(cur), duels(cur + 1));
    return out;
  }
  const pools = poolsOf(t.players, matches, t.kind === "HANDICAP" ? t.settings : null, t.settings.poolLegs);
  for (const pool of pools) {
    if (pool.current === null) continue;
    const at = (n: number): Duel[] => (pool.rounds.find((x) => x.n === n)?.pairings ?? []).map((p) => ({ a: p.a, b: p.b, status: p.status, label: `Poule ${pool.name} · ronde ${n}` }));
    const late: Duel[] = pool.catchUp.map((p) => ({ a: p.a, b: p.b, status: p.status, label: `Poule ${pool.name} · rattrapage` }));
    offer([...at(pool.current), ...late], at(pool.current + 1));
  }
  return out;
}

// TOUJOURS UNE PROPOSITION (Sartay 01/12 soir : « un joueur qui scoute et qui ne joue pas le tournoi doit pouvoir scouter a
// tout moment, il doit toujours avoir une proposition de scout : soit le prochain match, soit celui qui a commence le plus
// recemment ») : quand aucun match sur n'est a venir (scoutQueue vide), les matchs EN COURS, le plus recemment commence
// d'abord : un match arbitre en direct (son debut est connu), ou un duel du tournoi sur son terrain (equipes : depuis que
// l'app le lui a donne ; poules et tableau : depuis la fin du match precedent de ses joueurs). Ni le scout lui-meme, ni un
// joueur parti. live : les matchs de la seance (hors scouting), pour les directs.
export function scoutInProgress(t: { kind: TourKind; players: TourPlayer[]; settings: TourSettings; createdAt?: number }, matches: BmMatch[], live: BmMatch[], scoutId: string, now = Date.now()): ScoutPick[] {
  const gone = new Set(t.players.filter((p) => p.gone).map((p) => p.studentId));
  const ok = (a: string | null | undefined, b: string | null | undefined): boolean => !!a && !!b && a !== scoutId && b !== scoutId && !gone.has(a) && !gone.has(b);
  const hm = (ms: number) => new Date(ms).toLocaleTimeString("fr-BE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Brussels" });
  const t0 = t.createdAt ?? 0;
  const found = new Map<string, { a: string; b: string; at: number; label: string }>();
  // 1. Les directs (un arbitre tient le score) : commences a la creation du match.
  for (const m of live) {
    if (matchState(m).status !== "LIVE" || !ok(m.playerAId, m.playerBId)) continue;
    found.set(pairKey(m.playerAId, m.playerBId), { a: m.playerAId, b: m.playerBId, at: m.createdAt, label: `arbitré en direct depuis ${hm(m.createdAt)}` });
  }
  // 2. Les duels du tournoi sur leur terrain.
  let courts = new Map<string, string | null>();
  try { courts = tourCourts(t, matches, now); } catch { /* sans terrains */ }
  const lastEnd = (id: string) => Math.max(t0, ...matches.filter((m) => (m.playerAId === id || m.playerBId === id) && m.events.some((e) => e.kind === "SCORE")).map((m) => Math.min(...m.events.filter((e) => e.kind === "SCORE").map((e) => e.at))));
  let since = new Map<string, number>();
  try { since = courtSince(t, matches, now); } catch { /* sans terrains */ }
  const onCourt: { a: string; b: string; label: string }[] = [];
  if (t.kind === "TEAMS") {
    const st = teamsOf(t.players, matches, t.settings, now);
    // Equipes de 2 (06/12) : seulement le match en cours de chaque rencontre (ses matchs suivants portent le meme terrain).
    const duo = !!t.settings.team?.duo;
    for (const r of st.rounds) for (const x of r.rencontres) for (const p of duo ? [duoCurrent(x)].filter((q): q is NonNullable<typeof q> => !!q) : x.matches) if (p.status === "todo" || p.status === "live") onCourt.push({ a: p.a, b: p.b, label: duo ? `${r.label} · équipes ${x.x} – ${x.y} · match ${p.duo?.n ?? "?"}/4` : `Ronde ${r.n} · équipes ${x.x} – ${x.y}` });
  } else if (t.kind === "BRACKET") {
    const br = bracketOf(t.players, matches);
    for (const r of br.rounds) for (const g of r.groups) for (const p of g.pairings) if ((p.status === "todo" || p.status === "live") && p.a && p.b) onCourt.push({ a: p.a, b: p.b, label: `Tour ${r.n}` });
  } else {
    for (const pool of poolsOf(t.players, matches, t.kind === "HANDICAP" ? t.settings : null, t.settings.poolLegs)) for (const r of pool.rounds) for (const p of r.pairings) if ((p.status === "todo" || p.status === "live") && p.a && p.b) onCourt.push({ a: p.a, b: p.b as string, label: `Poule ${pool.name} · ronde ${r.n}` });
  }
  for (const p of onCourt) {
    if (!ok(p.a, p.b)) continue;
    const k = pairKey(p.a, p.b);
    const court = courts.get(k);
    if (!court || found.has(k)) continue; // pas de terrain : il ne joue pas encore
    const at = since.has(k) ? Math.max(t0, since.get(k)!) : Math.max(lastEnd(p.a), lastEnd(p.b));
    found.set(k, { a: p.a, b: p.b, at, label: `${p.label} · sur son terrain depuis ${hm(at || now)}` });
  }
  return [...found.values()].sort((p, q) => q.at - p.at).map((x) => ({ a: x.a, b: x.b, label: `${x.label} · déjà commencé`, started: true }));
}
