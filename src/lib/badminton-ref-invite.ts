// Proposer d'arbitrer aux eleves au repos (Sartay 30/11 : « les eleves au repos, qui ne jouent pas : un petit pop up pour
// leur proposer d'aller arbitrer un match de leur poule ; on suggere et s'il clique sur accepter, il se retrouve direct au
// bon endroit »). Module PUR.
//
// - AU REPOS : dans le tournoi, pas parti, aucun match a jouer dans le coup de sifflet en cours (meme regle que le scouting,
//   `dueNow`), pas deja en train d'arbitrer ou de scouter en direct (`busy`), et PRESENT a ce cours (une trace dans la
//   seance : un absent ne « prend » jamais un match a la place d'un eleve present).
// - LE MATCH : une rencontre « a jouer » (ni en direct, ni encodee) du coup de sifflet en cours, sans lui ; d'abord celles qui
//   ont un terrain (elles commencent maintenant), puis celles qui attendent un terrain.
//   Poules (et handicap) : la ronde en cours de SA poule. Par equipes (Sartay 30/11 : « en fait, au tournoi par equipes,
//   les poules sont des equipes » ; il arbitre ET coache) : la vague en cours, un match de SON equipe (un coequipier contre
//   l'equipe adverse). Tableau : rien (pas de « poule »).
// - UN ARBITRE PAR MATCH : les eleves au repos (ordre fixe) recoivent chacun un match different ; s'il y a plus d'eleves au
//   repos que de matchs, les derniers ne recoivent rien. Un match qu'un arbitre ouvre en direct n'est plus « a jouer » : au
//   rafraichissement suivant, il n'est plus propose a personne.
import type { BmMatch } from "@/lib/badminton";
import { duoNow, teamsOf } from "@/lib/badminton-teams";
import { pairKey, poolsOf, type PairingStatus, type TourKind, type TourPlayer, type TourSettings } from "@/lib/badminton-tournament";

export type RefInvite = { a: string; b: string; label: string };
type Cand = { a: string; b: string; label: string; team?: [string | null | undefined, string | null | undefined] };

const pendingFor = (id: string, list: { a?: string | null; b?: string | null; status: PairingStatus }[]) => list.some((p) => (p.a === id || p.b === id) && (p.status === "todo" || p.status === "live"));

export function refereeInvites(t: { kind: TourKind; players: TourPlayer[]; settings: TourSettings }, matches: BmMatch[], present: Set<string>, busy: Set<string>, courts: Map<string, string | null> = new Map()): Map<string, RefInvite> {
  const out = new Map<string, RefInvite>();
  const gone = new Set(t.players.filter((p) => p.gone).map((p) => p.studentId));
  const free = (id: string) => !gone.has(id) && present.has(id) && !busy.has(id);
  // Sur un terrain d'abord (le match commence maintenant), puis en attente d'un terrain ; sinon l'ordre du tournoi.
  const byCourt = (list: Cand[]) => [...list].sort((x, y) => Number(!courts.get(pairKey(x.a, x.b))) - Number(!courts.get(pairKey(y.a, y.b))));
  const assign = (resting: string[], cands: Cand[], ok: (id: string, c: Cand) => boolean = () => true) => {
    const left = byCourt(cands);
    for (const id of [...resting].sort()) {
      const i = left.findIndex((c) => c.a !== id && c.b !== id && ok(id, c));
      if (i < 0) continue;
      const [c] = left.splice(i, 1);
      out.set(id, { a: c.a, b: c.b, label: c.label });
    }
  };
  if (t.kind === "BRACKET") return out;
  // EQUIPES DE 2 (06/12, Sartay : « il faut au moins proposer le scout et l'arbitrage a ceux qui ne jouent pas ») : l'arbitre
  // DESIGNE du match en cours de chaque rencontre jouable (elle a un terrain ou en attend un), s'il n'est ni parti ni deja
  // occupe en direct. Pas de condition de presence : son role est connu des le lancement. Les autres eleves (dispenses
  // compris) peuvent toujours arbitrer le match qu'ils veulent.
  if (t.kind === "TEAMS" && t.settings.team?.duo) {
    const st = teamsOf(t.players, matches, t.settings);
    // Poule de 3 equipes (08/12) : deux matchs en cours par poule ; l'arbitre designe (equipe au repos) n'est pas invite tant
    // qu'il a lui-meme un match en cours a jouer.
    const playing = new Set(st.rounds.flatMap((r) => r.rencontres.flatMap((x) => duoNow(x).flatMap((p) => [p.a, p.b]))));
    for (const r of st.rounds) for (const x of r.rencontres) for (const p of duoNow(x)) {
      if (p.status !== "todo" || !p.duo || gone.has(p.a) || gone.has(p.b) || !courts.has(pairKey(p.a, p.b))) continue;
      const id = p.duo.ref;
      if (!id || gone.has(id) || busy.has(id) || out.has(id) || (x.trio && playing.has(id))) continue;
      out.set(id, { a: p.a, b: p.b, label: `Équipes de 2 · ${r.label} · rencontre équipe ${x.x} – équipe ${x.y} · match ${p.duo.n}/4 : tu es l'arbitre désigné` });
    }
    return out;
  }
  if (t.kind === "TEAMS") {
    const st = teamsOf(t.players, matches, t.settings);
    if (!st.next) return out;
    const { round, wave } = st.next;
    const r = st.rounds.find((x) => x.n === round);
    if (!r) return out;
    const now = r.rencontres.flatMap((x) => x.matches.filter((p) => p.wave === wave));
    const cands: Cand[] = r.rencontres.flatMap((x) => x.matches.filter((p) => p.wave === wave && p.status === "todo" && !gone.has(p.a) && !gone.has(p.b)).map((p) => ({ a: p.a, b: p.b, label: `${r.label || `Ronde ${r.n}`}${wave === 2 ? " (2e vague)" : ""} · rencontre équipe ${x.x} – équipe ${x.y}`, team: [x.x, x.y] as Cand["team"] })));
    const teamOf = new Map(t.players.map((p) => [p.studentId, p.pool]));
    const resting = t.players.map((p) => p.studentId).filter((id) => free(id) && !pendingFor(id, now));
    assign(resting, cands, (id, c) => !!c.team?.includes(teamOf.get(id)));
    return out;
  }
  for (const pool of poolsOf(t.players, matches, t.kind === "HANDICAP" ? t.settings : null, t.settings.poolLegs)) {
    if (pool.current === null) continue;
    const r = pool.rounds.find((x) => x.n === pool.current);
    if (!r) continue;
    const cands: Cand[] = r.pairings.flatMap((p) => (p.b && p.status === "todo" && !gone.has(p.a) && !gone.has(p.b) ? [{ a: p.a, b: p.b, label: `Poule ${pool.name} · ronde ${r.n}` }] : []));
    const resting = pool.players.filter((id) => free(id) && !pendingFor(id, [...r.pairings, ...pool.catchUp]));
    assign(resting, cands);
  }
  return out;
}
