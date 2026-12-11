// Equipes et poules des DOUBLES modifiables par le prof (Sartay 11/12 : « ajoute moi la possibilite de modifier les duos en
// drag and drop. certains seront contents de jouer avec ou contre leurs amis »). Module pur (aucune base) : l'action
// serveur (editDoublesAction, src/app/eleve/badminton-actions.ts) lit l'etat, applique le geste ici, puis ecrit.
//
// Un tournoi de doubles (11/12) = un tournoi en poules dont chaque ligne joueur est le CAPITAINE d'une equipe (le mieux
// classe), son partenaire dans settings.doubles. Trois gestes :
// - SWAP_PLAYERS : echanger deux joueurs de deux equipes (« jouer AVEC son ami ») ; chaque equipe garde sa place dans sa
//   poule (poule + numero), donc l'ordre des rencontres de la poule ne bouge pas ; capitaine et somme des ELO recalcules ;
// - SWAP_TEAMS : echanger deux equipes de poule (« jouer CONTRE son ami ») ;
// - MOVE_TEAM : deplacer une equipe dans une autre poule (chacune garde au moins 2 equipes).
// Verrous : une equipe dont un double a commence (direct) ou est enregistre (quel que soit son statut, sauf annule) ne
// change plus de joueurs ; une poule ou un double a commence ou est enregistre ne perd ni ne gagne d'equipe. Une equipe
// dont un joueur est parti (ou un joueur seul, sans partenaire) ne bouge pas. Rien n'est efface : les lignes joueurs sont
// mises a jour en place, et un double deja enregistre garde sa ligne DOUBLES (ses 4 joueurs) : l'historique reste juste.
import { matchState, type BmMatch } from "@/lib/badminton";

export type DoublesRow = { id: string; studentId: string; pool: string; seed: number; elo: number };
export type DoublesEdit = { kind: "SWAP_PLAYERS"; a: string; b: string } | { kind: "SWAP_TEAMS"; a: string; b: string } | { kind: "MOVE_TEAM"; team: string; pool: string };
// teams : capitaines des equipes verrouillees ; pools : poules ou un double a commence ou est enregistre.
export type DoublesLocks = { teams: string[]; pools: string[] };
export type DoublesEditResult = { error: string } | { rows: DoublesRow[]; changed: string[]; doubles: Record<string, string>; info: string };

export function readDoublesEdit(v: unknown): DoublesEdit | null {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  if (!o) return null;
  if ((o.kind === "SWAP_PLAYERS" || o.kind === "SWAP_TEAMS") && typeof o.a === "string" && typeof o.b === "string" && o.a && o.b) return { kind: o.kind, a: o.a, b: o.b };
  if (o.kind === "MOVE_TEAM" && typeof o.team === "string" && typeof o.pool === "string" && o.team && o.pool) return { kind: "MOVE_TEAM", team: o.team, pool: o.pool };
  return null;
}

// Verrous lus sur les matchs du tournoi (les matchs d'un double sont enregistres entre les deux capitaines).
export function doublesLocks(rows: { studentId: string; pool: string }[], doubles: Record<string, string>, matches: BmMatch[], gone: string[] = []): DoublesLocks {
  const captainOf = (id: string) => (doubles[id] !== undefined ? id : Object.entries(doubles).find(([, p]) => p === id)?.[0] ?? id);
  const poolOf = new Map(rows.map((r) => [r.studentId, r.pool]));
  const teams = new Set<string>();
  const pools = new Set<string>();
  for (const m of matches) {
    if (matchState(m).status === "CANCELLED") continue;
    for (const id of [m.playerAId, m.playerBId]) {
      const c = captainOf(id);
      teams.add(c);
      const p = poolOf.get(c);
      if (p) pools.add(p);
    }
  }
  const out = new Set(gone);
  for (const r of rows) if (!doubles[r.studentId] || out.has(r.studentId) || out.has(doubles[r.studentId])) teams.add(r.studentId);
  return { teams: [...teams].filter((id) => poolOf.has(id)).sort(), pools: [...pools].sort() };
}

const byRating = (eloOf: (id: string) => number) => (p: string, q: string) => eloOf(q) - eloOf(p) || p.localeCompare(q);

export function applyDoublesEdit(rows0: DoublesRow[], doubles0: Record<string, string>, locks: DoublesLocks, edit: DoublesEdit, eloOf: (id: string) => number, nameOf: (id: string) => string = (id) => id): DoublesEditResult {
  const rows = rows0.map((r) => ({ ...r }));
  const doubles = { ...doubles0 };
  const teamOf = (id: string) => rows.find((r) => r.studentId === id || doubles[r.studentId] === id) ?? null;
  const members = (r: DoublesRow) => [r.studentId, doubles[r.studentId]].filter((x): x is string => !!x);
  const teamName = (r: DoublesRow) => members(r).map(nameOf).join(" & ");
  const lockedTeam = (r: DoublesRow) => locks.teams.includes(r.studentId);
  const lockedPool = (p: string) => locks.pools.includes(p);
  const changed = new Set<string>();
  const reseed = (pool: string) => {
    rows.filter((r) => r.pool === pool).sort((p, q) => q.elo - p.elo || p.studentId.localeCompare(q.studentId)).forEach((r, i) => {
      if (r.seed !== i + 1) { r.seed = i + 1; changed.add(r.id); }
    });
  };
  if (edit.kind === "SWAP_PLAYERS") {
    const ra = teamOf(edit.a), rb = teamOf(edit.b);
    if (!ra || !rb) return { error: "Ce joueur n'est pas dans les doubles : rechargez la page." };
    if (ra === rb) return { error: "Ils jouent déjà ensemble." };
    for (const r of [ra, rb]) if (lockedTeam(r)) return { error: `${teamName(r)} : ${doubles[r.studentId] ? "un double de cette équipe a déjà commencé ou est enregistré, ou un joueur est parti" : "joueur seul, sans partenaire"} ; on ne change plus ses joueurs.` };
    const restA = members(ra).filter((x) => x !== edit.a), restB = members(rb).filter((x) => x !== edit.b);
    const before = `${teamName(ra)} et ${teamName(rb)}`;
    for (const [r, team] of [[ra, [...restA, edit.b]], [rb, [...restB, edit.a]]] as const) {
      delete doubles[r.studentId];
      const [cap, partner] = [...team].sort(byRating(eloOf));
      r.studentId = cap;
      r.elo = Math.round(eloOf(cap) + eloOf(partner));
      changed.add(r.id);
    }
    // Apres les deux suppressions : un capitaine d'une equipe peut devenir celui de l'autre.
    for (const [r, team] of [[ra, [...restA, edit.b]], [rb, [...restB, edit.a]]] as const) doubles[r.studentId] = team.find((x) => x !== r.studentId)!;
    return { rows, changed: [...changed], doubles, info: `${before} → ${teamName(ra)} et ${teamName(rb)}.` };
  }
  if (edit.kind === "SWAP_TEAMS") {
    const ra = teamOf(edit.a), rb = teamOf(edit.b);
    if (!ra || !rb) return { error: "Cette équipe n'est pas dans les doubles : rechargez la page." };
    if (ra === rb) return { error: "C'est la même équipe." };
    if (ra.pool === rb.pool) return { error: "Ces deux équipes sont déjà dans la même poule." };
    for (const p of [ra.pool, rb.pool]) if (lockedPool(p)) return { error: `La poule ${p} a déjà un double commencé ou enregistré : ses équipes ne changent plus de poule.` };
    for (const r of [ra, rb]) if (lockedTeam(r)) return { error: `${teamName(r)} ne peut pas changer de poule (joueur parti ou sans partenaire).` };
    const [pa, pb] = [ra.pool, rb.pool];
    ra.pool = pb;
    rb.pool = pa;
    changed.add(ra.id);
    changed.add(rb.id);
    reseed(pa);
    reseed(pb);
    return { rows, changed: [...changed], doubles, info: `${teamName(ra)} passe dans la poule ${pb}, ${teamName(rb)} dans la poule ${pa}.` };
  }
  const r = teamOf(edit.team);
  if (!r) return { error: "Cette équipe n'est pas dans les doubles : rechargez la page." };
  const from = r.pool, to = edit.pool;
  if (!rows.some((x) => x.pool === to)) return { error: "Poule introuvable : rechargez la page." };
  if (from === to) return { error: `Cette équipe est déjà dans la poule ${to}.` };
  for (const p of [from, to]) if (lockedPool(p)) return { error: `La poule ${p} a déjà un double commencé ou enregistré : ses équipes ne changent plus de poule.` };
  if (lockedTeam(r)) return { error: `${teamName(r)} ne peut pas changer de poule (joueur parti ou sans partenaire).` };
  if (rows.filter((x) => x.pool === from).length <= 2) return { error: `La poule ${from} garde au moins 2 équipes : échangez plutôt deux équipes.` };
  r.pool = to;
  changed.add(r.id);
  reseed(from);
  reseed(to);
  return { rows, changed: [...changed], doubles, info: `${teamName(r)} passe dans la poule ${to}.` };
}
