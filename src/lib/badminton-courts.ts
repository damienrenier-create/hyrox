// TERRAINS du tournoi (Sartay 27/11 : « je dois pouvoir parametrer le nombre de terrains dispo pour le tournoi et que
// l'app designe un terrain pour chaque joueur ; plus facile si les joueurs d'une meme poule sont, si possible, l'un a cote
// de l'autre. Par defaut 8 terrains ; parfois 9 ou 10, parfois 7, 6, 5 ou 4 ») ; un match par terrain par defaut, ou deux
// (demi-terrains A et B), reglable. Module PUR.
//
// Chaque poule (rencontre entre deux equipes, bloc de places du tableau) recoit un BLOC de terrains voisins, de la taille
// du nombre de matchs qu'elle joue en meme temps (moins s'il n'y a pas assez de terrains : chacun au moins un, dans
// l'ordre). Dans un bloc, les matchs de la ronde en cours prennent les terrains dans l'ordre de l'horaire, et ne bougent
// plus ; ceux qui n'ont pas de place ATTENDENT, et prennent dans l'ordre le terrain d'un match termine.
import type { BmMatch } from "@/lib/badminton";
import { bracketOf, pairKey, poolsOf, type PairingStatus, type TourKind, type TourPairing, type TourPlayer, type TourSettings } from "@/lib/badminton-tournament";
import { duoCurrent, teamsOf, type Rencontre, type TeamPairing } from "@/lib/badminton-teams";

export const COURT_COUNTS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
export const DEFAULT_COURTS = 8;
export type CourtSettings = { courts: number; perCourt: 1 | 2 };
export function readCourtSettings(raw: unknown): CourtSettings {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const n = Number(o.courts);
  return { courts: Number.isInteger(n) && n >= 1 && n <= 20 ? n : DEFAULT_COURTS, perCourt: Number(o.perCourt) === 2 ? 2 : 1 };
}
// Terrains preferes (Sartay 30/11 : « tant que faire se peut, envoyer, par ordre de preference, les tetes de serie sur les
// terrains suivants : 8 terrains : 1 - 8 - 4 - 5 - 2 - 7 - 6 - 3 ; 10 terrains : 3 - 5 - 6 - 8 »). Les places sont rangees
// de la plus forte a la plus faible (poule A d'abord, et dans une poule le match de sa tete de serie ; equipes : la premiere
// rencontre, le duel des coachs d'abord) : la k-ieme place va sur le k-ieme terrain de cette liste, puis les autres terrains
// dans l'ordre. Autre nombre de terrains : dans l'ordre 1, 2, 3…
export const COURT_PREFS: Record<number, number[]> = { 8: [1, 8, 4, 5, 2, 7, 6, 3], 10: [3, 5, 6, 8] };
export function courtOrder(n: number): number[] {
  const pref = (COURT_PREFS[n] ?? []).filter((c) => c >= 1 && c <= n);
  return [...pref, ...Array.from({ length: n }, (_, i) => i + 1).filter((c) => !pref.includes(c))];
}
// Place (1, 2, 3… de la plus forte) → place sur le terrain prefere ; demi-terrains : le terrain suit l'ordre, A/B gardes.
export function preferredSlot(slot: number, cs: CourtSettings): number {
  const order = courtOrder(cs.courts);
  if (cs.perCourt === 1) return order[slot - 1] ?? slot;
  const c = Math.ceil(slot / 2);
  return ((order[c - 1] ?? c) - 1) * 2 + (slot % 2 ? 1 : 2);
}
// Nom d'une place : « 3 » (un match par terrain) ou « 3A » / « 3B » (demi-terrains).
export const slotLabel = (slot: number, perCourt: 1 | 2) => (perCourt === 1 ? String(slot) : `${Math.ceil(slot / 2)}${slot % 2 ? "A" : "B"}`);

type Pair = { a: string; b: string; status: PairingStatus };
export type CourtGroup = { key: string; capacity: number; pairings: Pair[] };
// Pour chaque rencontre en cours ou a jouer : sa place (numero), ou null = en attente d'un terrain.
export function assignCourts(groups: CourtGroup[], cs: CourtSettings, fair = false): Map<string, number | null> {
  const total = Math.max(1, cs.courts * cs.perCourt);
  const live = groups.filter((g) => g.pairings.some((p) => p.status === "todo" || p.status === "live" || p.status === "disputed"));
  // Taille des blocs : ce qu'il faut, sinon une part (au moins 1 par groupe, tant qu'il reste des places).
  const want = live.map((g) => Math.max(1, g.capacity));
  const sum = want.reduce((t, x) => t + x, 0);
  let size = want.slice();
  if (fair && sum > total) {
    // 30/11 (Sartay : « toutes les poules doivent avancer au meme niveau ; pas ok de faire jouer toute une poule pendant que
    // les autres n'ont pas encore joue ») : une place a la fois au groupe le moins servi (part de ses besoins), a egalite le
    // premier ; plus de bloc genereux pour les premiers et d'une seule place pour le dernier.
    size = want.map(() => 0);
    for (let left = total; left > 0; left--) {
      let k = -1;
      want.forEach((w, i) => { if (size[i] < w && (k < 0 || size[i] / w < size[k] / want[k])) k = i; });
      if (k < 0) break;
      size[k]++;
    }
  } else if (sum > total) {
    size = want.map((w) => Math.floor((w * total) / sum));
    let left = total - size.reduce((t, x) => t + x, 0);
    for (let i = 0; i < size.length && left > 0; i++) if (size[i] === 0) { size[i] = 1; left--; }
    for (let i = 0; left > 0 && i < size.length * 4; i++) { const k = i % size.length; if (size[k] < want[k]) { size[k]++; left--; } }
    // Plus de groupes que de places : les derniers n'en ont pas (leurs matchs attendent).
    let over = size.reduce((t, x) => t + x, 0) - total;
    for (let i = size.length - 1; over > 0 && i >= 0; i--) { const cut = Math.min(over, size[i]); size[i] -= cut; over -= cut; }
  }
  const out = new Map<string, number | null>();
  let next = 1;
  live.forEach((g, i) => {
    const slots = Array.from({ length: size[i] }, (_, j) => next + j);
    next += size[i];
    // Positions fixes dans l'ordre de l'horaire ; les matchs sans place prennent, dans l'ordre, celle d'un match termine.
    const freed: number[] = [];
    const waiting: Pair[] = [];
    g.pairings.forEach((p, j) => {
      const s = j < slots.length ? slots[j] : null;
      if (s === null) { waiting.push(p); return; }
      if (p.status === "played" || p.status === "gone" || p.status === "bye") freed.push(s);
      else out.set(pairKey(p.a, p.b), s);
    });
    for (const p of waiting) {
      if (p.status === "played" || p.status === "gone" || p.status === "bye") continue;
      out.set(pairKey(p.a, p.b), freed.length ? freed.shift()! : null);
    }
  });
  return out;
}

// RENFORTS D'ABORD (Sartay 01/12, urgent : « le 4e de l'equipe n'a jamais de joueur pour l'aider, puisqu'il a un ELO faible
// et que les ELO faibles n'ont pas encore joue ; faut faire jouer en premier les candidats potentiels au role de renfort ») :
// tournoi par equipes lance depuis (settings.renfortFirst) dont les equipes n'ont pas toutes le meme nombre de joueurs au
// lancement → dans chaque rencontre, les duels se jouent du plus petit ELO au plus grand (le joueur en trop est le plus faible
// de son equipe : ses renforts possibles sont les plus faibles des autres equipes, libres plus tot). Ordre fixe pour tout le
// tournoi : un match ne change jamais de terrain en cours de ronde.
export function renfortFirst(t: { players: TourPlayer[]; settings: TourSettings }): boolean {
  if (t.settings.candidatesFirst !== true) return false;
  const sizes = new Map<string, number>();
  for (const p of t.players) sizes.set(p.pool, (sizes.get(p.pool) ?? 0) + 1);
  return new Set(sizes.values()).size > 1;
}
// Les groupes d'un tournoi : poules (ronde en cours + rattrapages), rencontres d'equipes (prochaine vague), blocs du tableau.
export function courtGroups(t: { kind: TourKind; players: TourPlayer[]; settings: TourSettings }, matches: BmMatch[]): CourtGroup[] {
  // Rencontres reelles (deux joueurs connus, ni repos ni attente du tour precedent).
  const real = (list: { a: string | null | undefined; b: string | null | undefined; status: PairingStatus }[]): Pair[] => list.flatMap((p) => (typeof p.a === "string" && typeof p.b === "string" && p.status !== "bye" && p.status !== "wait" ? [{ a: p.a, b: p.b, status: p.status }] : []));
  if (t.kind === "TEAMS") return []; // tournoi par equipes : teamCourts (01/12)
  if (t.kind === "BRACKET") {
    const br = bracketOf(t.players, matches);
    return br.rounds.flatMap((r) => r.groups.map((g) => {
      const ps = real(g.pairings);
      return { key: `${r.n}:${g.lo}`, capacity: ps.length, pairings: ps };
    })).filter((g) => g.pairings.some((p) => p.status === "todo" || p.status === "live" || p.status === "disputed"));
  }
  const pools = poolsOf(t.players, matches, t.kind === "HANDICAP" ? t.settings : null, t.settings.poolLegs);
  return pools.map((pool) => {
    const active = pool.players.filter((id) => !t.players.find((p) => p.studentId === id)?.gone).length;
    const round = pool.rounds.find((x) => x.n === pool.current);
    const ps = real([...(round?.pairings ?? []), ...pool.catchUp]);
    return { key: pool.name, capacity: Math.max(1, Math.floor(active / 2)), pairings: ps };
  });
}

// TERRAINS DU TOURNOI PAR EQUIPES (Sartay 01/12 : « fais jouer les matchs de ronde en ronde ; que toutes les equipes soient
// au meme niveau (tout en remplissant les terrains en priorite) »). Seule la ronde en cours joue (la suivante attend que
// toutes les rencontres soient finies, voir teamMineOf). Pendant la ronde, l'app REJOUE ce qui s'est passe dans l'ordre du
// temps : au debut, les terrains sont distribues un a un a la rencontre la moins avancee (part de ses duels deja lances), et
// chaque terrain libere (score encode) va aussitot a la rencontre la moins avancee qui a encore un duel a lancer. Aucun
// terrain vide tant qu'un duel de la ronde attend ; aucune rencontre ne prend d'avance sur les autres ; un match lance garde
// son terrain (le passe ne change pas). Dans une rencontre, les duels partent dans l'ordre de l'horaire (renforts d'abord :
// du plus petit ELO au plus grand). Matchs en plus / de renfort : des que leurs joueurs sont libres (au temps : apres la
// 1re vague de toute la ronde, au 2e coup de sifflet).
// since (01/12 soir) : rempli, s'il est donne, avec le moment ou chaque duel a recu son terrain (scouting : le match qui a
// commence le plus recemment).
function teamCourts(t: { kind: TourKind; players: TourPlayer[]; settings: TourSettings }, matches: BmMatch[], total: number, now = Date.now(), since?: Map<string, number>): Map<string, number | null> {
  const out = new Map<string, number | null>();
  const st = teamsOf(t.players, matches, t.settings, now);
  if (!st.next) return out;
  const cur = st.next.round;
  const byId = new Map(matches.map((m) => [m.id, m]));
  const scoreAt = (id: string | null) => { const m = id ? byId.get(id) : undefined; const sc = m ? m.events.filter((e) => e.kind === "SCORE").map((e) => e.at) : []; return sc.length ? Math.min(...sc) : 0; };
  const timed = (t.settings as { team?: { mode?: string } }).team?.mode === "TIME";
  const reverse = renfortFirst(t);
  const eloOf = (id: string) => t.players.find((p) => p.studentId === id)?.elo ?? 1000;
  // Renfort trouve a tel moment (ligne GUEST du match, sinon l'etat de l'appel ; anciens matchs : leur creation).
  const guestReady = (p: TeamPairing): number | null => {
    const m = p.matchId ? byId.get(p.matchId) : undefined;
    const kept = Number((m?.events.find((e) => e.kind === "GUEST")?.data as { readyAt?: unknown } | undefined)?.readyAt) || 0;
    return kept || p.readyAt || m?.createdAt || null;
  };
  // UN SEUL FIL DU TEMPS, DE LA PREMIERE RONDE A LA SUIVANTE (01/12 soir, repetition sur la 7A : quand la ronde suivante
  // devenait la ronde en cours, la repartition repartait de zero, tous terrains libres, et les duels deja lances EN AVANCE
  // changeaient de numero de terrain). Chaque ronde commence a la fin de la precedente (start), avec les terrains encore
  // occupes par les duels lances en avance.
  // - availCur : le duel est jouable dans SA ronde (1re vague : au debut de la ronde ; renfort : quand il est trouve ; 2e
  //   vague : quand son joueur est libre, ou au 2e coup de sifflet au temps) ;
  // - availNext : RONDE SUIVANTE EN AVANCE (Sartay 01/12 16h, championnat : « tu peux evidemment attribuer les terrains aux
  //   joueurs qui ont fini leur match si la ronde est sur le point de se terminer et qu'il y a des terrains libres ; le but
  //   c'est de diminuer les temps d'attente ») : ses DEUX joueurs ont fini tous leurs matchs de la ronde d'avant (renfort
  //   compris). Servi seulement quand plus aucun duel des rondes en cours n'attend de terrain ni de renfort (les candidats
  //   renforts restent libres). Au temps : jamais (coup de sifflet).
  type D = { id: string; key: string; round: number; ri: string; rk: number; order: number; availCur: number | null; availNext: number | null; done: number };
  const duels: D[] = [];
  // Taille de chaque rencontre : TOUS ses duels prevus (renfort pas encore trouve, joueur parti compris) : elle ne change pas
  // en cours de ronde, sinon la repartition passee serait recalculee et des matchs lances changeraient de terrain.
  const totalIn = new Map<string, number>();
  const startOf = new Map<number, number | null>(); // debut de chaque ronde (null : pas encore commencee)
  const holesOf = new Map<number, number[]>(); // trous de renfort : ouverts jusqu'a ce que le renfort soit trouve (Infinity : pas encore)
  const rounds = st.rounds.filter((r) => r.n <= cur + 1).sort((p, q) => p.n - q.n);
  let begin: number | null = 0;
  let before: TeamPairing[] | null = null; // les duels de la ronde d'avant
  let beforeRound: (typeof rounds)[number] | null = null;
  for (const r of rounds) {
    const T: number | null = r.n <= cur ? begin : null;
    startOf.set(r.n, T);
    // Candidats d'abord (01/12 16h, joueur en trop qui tourne) : les duels des joueurs les plus proches en ELO des joueurs en
    // trop de la ronde passent en premier (ils seront libres les premiers pour le match de renfort). Ordre fixe pour la ronde.
    const extrasElo = r.rencontres.flatMap((x) => x.matches.filter((p) => p.guest).map((p) => eloOf(p.a || p.b)));
    const near = (p: { a: string; b: string }) => Math.min(...[p.a, p.b].flatMap((id) => extrasElo.map((e) => Math.abs(eloOf(id) - e))));
    const byCandidates = <P extends { a: string; b: string }>(w: P[]) => (extrasElo.length ? [...w].sort((p, q) => near(p) - near(q)) : [...w].reverse());
    const total1 = r.rencontres.flatMap((x) => x.matches.filter((p) => p.wave === 1 && !p.guest && p.status !== "gone"));
    const wave1End = total1.every((p) => scoreAt(p.matchId) > 0) ? Math.max(0, ...total1.map((p) => scoreAt(p.matchId))) : null;
    const prev = before;
    // Libre a partir de la fin de TOUS ses matchs de la ronde d'avant ; un match encore a jouer : pas libre.
    const freeAt = (id: string): number | null => {
      if (!prev) return null;
      const list = prev.filter((p) => p.a === id || p.b === id);
      if (list.some((p) => p.status !== "played" && p.status !== "disputed" && p.status !== "tie")) return null;
      return Math.max(0, ...list.map((p) => scoreAt(p.matchId)));
    };
    // Tableau : une rencontre n'est CONNUE que quand ses deux equipes sont sorties de leur rencontre d'avant ; ses duels ne
    // sont pas jouables plus tot (sinon, une fois connue, elle reecrirait le passe et deplacerait des terrains deja donnes).
    const pr = beforeRound;
    const endOfTeam = (letter: string | null | undefined): number => {
      const x = letter ? pr?.rencontres.find((q) => q.x === letter || q.y === letter) : undefined;
      return x ? Math.max(0, ...x.matches.filter((p) => p.status !== "gone").map((p) => scoreAt(p.matchId))) : 0;
    };
    r.rencontres.forEach((x, i) => {
      if (x.status === "bye" || x.status === "wait") return;
      const known = st.format === "BRACKET" ? Math.max(endOfTeam(x.x), endOfTeam(x.y)) : 0;
      const ri = `${r.n}:${i}`;
      totalIn.set(ri, x.matches.length);
      const w1 = x.matches.filter((p) => p.wave === 1 && !p.guest && p.status !== "gone" && p.a && p.b);
      (reverse ? byCandidates(w1) : w1).forEach((p, j) => {
        const fa = timed ? null : freeAt(p.a), fb = timed ? null : freeAt(p.b);
        duels.push({ id: `${r.n}|${pairKey(p.a, p.b)}`, key: pairKey(p.a, p.b), round: r.n, ri, rk: i, order: j, availCur: T, availNext: fa === null || fb === null ? null : Math.max(fa, fb, known), done: scoreAt(p.matchId) });
      });
      x.matches.filter((p) => p.wave === 2 && p.status !== "gone" && p.a && p.b).forEach((p, j) => {
        let avail: number | null;
        if (timed) avail = wave1End;
        else if (p.guest) avail = guestReady(p);
        else {
          // Le joueur qui joue deux fois (regle d'avant) : libre quand son 1er duel de la rencontre est encode.
          const first = w1.filter((q) => q.a === p.a || q.b === p.a || q.a === p.b || q.b === p.b).map((q) => scoreAt(q.matchId));
          avail = first.every((v) => v > 0) ? Math.max(0, ...first) : null;
        }
        duels.push({ id: `${r.n}|${pairKey(p.a, p.b)}`, key: pairKey(p.a, p.b), round: r.n, ri, rk: i, order: 100 + j, availCur: T === null || avail === null ? null : Math.max(T, avail), availNext: null, done: scoreAt(p.matchId) });
      });
    });
    holesOf.set(r.n, r.rencontres.flatMap((x) => x.matches.filter((p) => p.guest && p.status !== "gone").map((p) => (!p.a || !p.b ? Infinity : guestReady(p) ?? Infinity))));
    // La ronde suivante commence quand celle-ci est finie : a la fin de son dernier duel.
    begin = r.n < cur ? Math.max(T ?? 0, ...duels.filter((d) => d.round === r.n).map((d) => d.done)) : null;
    before = r.rencontres.flatMap((x) => x.matches.filter((p) => p.status !== "gone"));
    beforeRound = r;
  }
  const startedIn = new Map<string, number>();
  const free = Array.from({ length: Math.max(1, total) }, (_, i) => i + 1);
  const slot = new Map<string, number>();
  const started = new Set<string>();
  const start = (d: D) => { started.add(d.id); startedIn.set(d.ri, (startedIn.get(d.ri) ?? 0) + 1); };
  // La ronde en cours a un moment donne : la derniere commencee.
  const activeAt = (at: number) => { let a = rounds[0]?.n ?? cur; for (const r of rounds) { const s = startOf.get(r.n); if (s !== null && s !== undefined && s <= at) a = r.n; } return a; };
  const fill = (at: number) => {
    while (free.length) {
      const a = activeAt(at);
      let pool = duels.filter((d) => !started.has(d.id) && d.availCur !== null && d.availCur <= at);
      if (!pool.length) {
        if ((holesOf.get(a) ?? []).some((h) => h > at)) break; // un renfort manque encore : ses candidats restent libres
        pool = duels.filter((d) => !started.has(d.id) && d.round === a + 1 && d.availNext !== null && d.availNext <= at);
      }
      if (!pool.length) break;
      const share = (d: D) => (startedIn.get(d.ri) ?? 0) / (totalIn.get(d.ri) ?? 1);
      const d = [...pool].sort((p, q) => p.round - q.round || share(p) - share(q) || (startedIn.get(p.ri) ?? 0) - (startedIn.get(q.ri) ?? 0) || p.rk - q.rk || p.order - q.order)[0];
      slot.set(d.id, free.shift()!);
      since?.set(d.key, at);
      start(d);
    }
  };
  // Les moments ou quelque chose change, dans l'ordre : un duel finit (son terrain se libere), un duel devient jouable, une
  // ronde commence, un renfort est trouve.
  const times = new Set<number>([0]);
  for (const d of duels) { if (d.done > 0) times.add(d.done); if (d.availCur !== null) times.add(d.availCur); if (d.availNext !== null) times.add(d.availNext); }
  for (const s of startOf.values()) if (s !== null) times.add(s);
  for (const hs of holesOf.values()) for (const h of hs) if (Number.isFinite(h)) times.add(h);
  for (const at of [...times].sort((p, q) => p - q)) {
    for (const d of duels) {
      if (d.done <= 0 || d.done !== at) continue;
      const s = slot.get(d.id);
      if (s !== undefined) { free.push(s); free.sort((p, q) => p - q); }
      else if (!started.has(d.id)) start(d); // joue sans terrain attribue
    }
    fill(at);
  }
  // Ronde suivante d'abord, puis ronde en cours (deux duels des memes joueurs : celui de la ronde en cours l'emporte).
  for (const d of [...duels].sort((p, q) => q.round - p.round)) {
    if (d.done) continue;
    if (d.round === cur ? d.availCur !== null : d.round === cur + 1 && (d.availNext !== null || slot.has(d.id))) out.set(d.key, slot.get(d.id) ?? null);
  }
  return out;
}

// TERRAINS DES EQUIPES DE 2 (06/12, Sartay : « comme d'hab il devrait y avoir generalement 8 demi-terrains de dispo ») : une
// rencontre = UN terrain pour ses 4 matchs, joues l'un apres l'autre (le scout et l'arbitre sont les deux autres joueurs).
// Rejeu dans le temps, comme les poules : une rencontre de la ronde n devient jouable quand ses deux equipes ont fini leur
// rencontre d'avant (une equipe au repos : rien a attendre) et que la ronde n-2 de sa poule est finie (une ronde d'avance au
// plus) ; la finale, quand toutes les poules sont finies. Chaque terrain libere (dernier match de la rencontre encode) va a
// la rencontre jouable de la ronde la plus ancienne, puis a la poule la moins avancee, puis dans l'ordre. Une rencontre
// lancee garde son terrain. Tous ses matchs pas encore joues portent ce numero ; since : le match en cours depuis la fin du
// precedent (ou depuis que la rencontre a recu son terrain).
function duoCourts(t: { kind: TourKind; players: TourPlayer[]; settings: TourSettings }, matches: BmMatch[], total: number, now = Date.now(), since?: Map<string, number>): Map<string, number | null> {
  const out = new Map<string, number | null>();
  const st = teamsOf(t.players, matches, t.settings, now);
  if (!st.next) return out;
  const cur = st.next.round;
  const byId = new Map(matches.map((m) => [m.id, m]));
  const scoreAt = (id: string | null) => { const m = id ? byId.get(id) : undefined; const sc = m ? m.events.filter((e) => e.kind === "SCORE").map((e) => e.at) : []; return sc.length ? Math.min(...sc) : 0; };
  const groupOf = (l: string | null | undefined) => (l ? t.settings.team?.duoGroup[l] ?? 0 : 0);
  // Fin d'une rencontre : tous ses matchs encodes (ou partis) ; 0 = pas finie.
  const endOf = (x: Rencontre): number => {
    const real = x.matches.filter((p) => p.status !== "gone");
    // Rien de joue (equipe arretee, 06/12 soir) : finie au moment de l arret, pas avant (le passe des terrains ne change pas).
    if (!real.length) return x.status === "done" ? Math.max(1, t.settings.team?.duoOut[x.x ?? ""] ?? 0, t.settings.team?.duoOut[x.y ?? ""] ?? 0) : 0;
    // Rencontre interrompue par l arret d une equipe (matchs perdus par forfait) : son terrain se libere a l arret, pas avant.
    const stopAt = x.matches.some((p) => p.status === "gone") ? Math.max(0, t.settings.team?.duoOut[x.x ?? ""] ?? 0, t.settings.team?.duoOut[x.y ?? ""] ?? 0) : 0;
    return real.every((p) => scoreAt(p.matchId) > 0) ? Math.max(stopAt, ...real.map((p) => scoreAt(p.matchId))) : 0;
  };
  // p / who (08/12) : un match d'une poule de 3 equipes (ts.duoTrio, badminton-teams.ts) est place SEUL, pas avec sa rencontre.
  type R = { id: string; x: Rencontre; round: number; group: number; order: number; avail: number | null; done: number; p?: TeamPairing; who?: string[] };
  const list: R[] = [];
  const trios: { x: Rencontre; g: number }[] = [];
  const teamFree = new Map<string, number | null>(); // equipe → fin de sa derniere rencontre (null : pas finie)
  const roundEnd = new Map<string, number | null>(); // `poule:ronde` → fin de la ronde de la poule (null : pas finie)
  const league: R[] = [];
  for (const r of st.rounds) for (const x of r.rencontres) if (x.trio && x.x && x.y && x.status !== "bye" && x.status !== "wait") trios.push({ x, g: groupOf(x.x) });
  // POULE DE 3 EQUIPES (08/12, Sartay : « intercaler les 3 equipes et donner un deuxieme terrain ») : chaque match est place
  // seul, des que ses deux joueurs ont fini les matchs des temps d'avant ou ils jouent ou arbitrent (meme regle que duo.ready),
  // deux terrains au plus pour la poule. Un match abandonne (equipe arretee) se libere au moment de l'arret.
  {
    const items: { x: Rencontre; g: number; p: TeamPairing; slot: number; ids: string[]; done: number }[] = [];
    for (const { x, g } of trios) for (const p of x.matches) {
      const slot = p.duo?.slot ?? 0;
      const gone = p.status === "gone" ? Math.max(1, t.settings.team?.duoOut[x.x ?? ""] ?? 0, t.settings.team?.duoOut[x.y ?? ""] ?? 0) : 0;
      items.push({ x, g, p, slot, ids: [p.a, p.b, p.duo?.ref ?? ""].filter(Boolean), done: gone || scoreAt(p.matchId) });
    }
    for (const it of items) {
      const before = items.filter((q) => q.g === it.g && q.slot < it.slot && (q.ids.includes(it.p.a) || q.ids.includes(it.p.b)));
      const avail = before.every((q) => q.done > 0) ? Math.max(0, ...before.map((q) => q.done)) : null;
      const d: R = { id: `${it.x.key}#${it.p.duo?.n ?? 0}`, x: it.x, round: Math.ceil(it.slot / 2), group: it.g, order: it.slot * 10 + (it.p.duo?.n ?? 0), avail, done: it.done, p: it.p, who: [it.p.a, it.p.b] };
      list.push(d);
      league.push(d);
    }
  }
  for (const r of [...st.rounds].sort((p, q) => p.n - q.n)) {
    const final = r.label === "Finale";
    // Rattrapages (06/12 soir) : une equipe arrivee en cours de tournoi joue des qu'elle et son adversaire sont libres (pas dans
    // l'enchainement des rondes) ; jamais avant son arrivee.
    // Suite (07/12) : pareil, a partir du moment ou le prof l'a lancee.
    const floating = r.label === "Rattrapages" || r.label.startsWith("Suite");
    const suiteAt = (x: Rencontre) => t.settings.team?.duoNext.find((e) => (e.x === x.x && e.y === x.y) || (e.x === x.y && e.y === x.x))?.at ?? 0;
    const joined = (l: string) => t.settings.team?.duoLate[l] ?? 0;
    const ends = new Map<number, number[]>();
    const open = new Set<number>();
    r.rencontres.forEach((x, i) => {
      if (x.status === "bye" || x.status === "wait" || !x.x || !x.y) return;
      const g = groupOf(x.x);
      if (x.trio) return; // poule de 3 equipes : placee plus haut, match par match
      const fx = teamFree.has(x.x) ? teamFree.get(x.x)! : 0, fy = teamFree.has(x.y) ? teamFree.get(x.y)! : 0;
      const gate = r.n <= 2 || final ? 0 : roundEnd.has(`${g}:${r.n - 2}`) ? roundEnd.get(`${g}:${r.n - 2}`)! : 0;
      const all = final ? (league.every((q) => q.done > 0) ? Math.max(0, ...league.map((q) => q.done)) : null) : 0;
      const avail = floating ? Math.max(joined(x.x), joined(x.y), suiteAt(x)) : fx === null || fy === null || gate === null || all === null ? null : Math.max(fx, fy, gate, all);
      const done = endOf(x);
      const d: R = { id: x.key, x, round: r.n, group: g, order: i, avail, done };
      list.push(d);
      if (!final) league.push(d);
      if (floating) return;
      if (done) ends.set(g, [...(ends.get(g) ?? []), done]); else open.add(g);
    });
    if (floating) continue;
    for (const d of list.filter((q) => q.round === r.n && !q.p)) { teamFree.set(d.x.x!, d.done || null); teamFree.set(d.x.y!, d.done || null); }
    for (const g of new Set([...ends.keys(), ...open])) roundEnd.set(`${g}:${r.n}`, open.has(g) ? null : Math.max(0, ...(ends.get(g) ?? [0])));
  }
  const free = Array.from({ length: Math.max(1, total) }, (_, i) => i + 1);
  const slot = new Map<string, number>();
  const given = new Map<string, number>();
  const started = new Set<string>();
  const startedIn = new Map<string, number>();
  const totalIn = new Map<string, number>();
  for (const d of list) totalIn.set(`${d.round}:${d.group}`, (totalIn.get(`${d.round}:${d.group}`) ?? 0) + 1);
  const start = (d: R) => { started.add(d.id); startedIn.set(`${d.round}:${d.group}`, (startedIn.get(`${d.round}:${d.group}`) ?? 0) + 1); };
  // Une equipe ne joue jamais deux rencontres en meme temps (rattrapages, 06/12 soir). Poule de 3 equipes (08/12) : entre deux
  // de ses matchs, ce sont les JOUEURS qui ne jouent jamais deux fois en meme temps ; deux terrains au plus pour la poule.
  const playing = (e: R, at: number) => started.has(e.id) && !(e.done > 0 && e.done <= at);
  const clash = (d: R, e: R) => (d.who && e.who ? d.who.some((id) => e.who!.includes(id)) : [d.x.x, d.x.y].some((l) => !!l && (l === e.x.x || l === e.x.y)));
  const blocked = (d: R, at: number) => list.some((e) => e !== d && playing(e, at) && clash(d, e)) || (!!d.who && list.filter((e) => !!e.who && e.group === d.group && slot.has(e.id) && playing(e, at)).length >= 2);
  const fill = (at: number) => {
    while (free.length) {
      const pool = list.filter((d) => !started.has(d.id) && d.avail !== null && d.avail <= at && !(d.done > 0 && d.done <= at) && !blocked(d, at));
      if (!pool.length) break;
      const share = (d: R) => (startedIn.get(`${d.round}:${d.group}`) ?? 0) / (totalIn.get(`${d.round}:${d.group}`) ?? 1);
      const d = [...pool].sort((p, q) => p.round - q.round || share(p) - share(q) || p.group - q.group || p.order - q.order)[0];
      slot.set(d.id, free.shift()!);
      given.set(d.id, at);
      start(d);
    }
  };
  const times = new Set<number>([0]);
  for (const d of list) { if (d.done > 0) times.add(d.done); if (d.avail !== null) times.add(d.avail); }
  for (const at of [...times].sort((p, q) => p - q)) {
    for (const d of list) {
      if (d.done <= 0 || d.done !== at) continue;
      const s = slot.get(d.id);
      if (s !== undefined) { free.push(s); free.sort((p, q) => p - q); }
      else if (!started.has(d.id)) start(d); // jouee sans terrain attribue
    }
    fill(at);
  }
  for (const d of list) {
    if (d.done > 0 || (d.round > cur && !d.p && !slot.has(d.id)) || d.avail === null) continue;
    const s = slot.get(d.id) ?? null;
    if (d.p) {
      // Poule de 3 equipes : ce match seul, et son terrain depuis le moment ou il l'a recu.
      if ((d.p.status === "todo" || d.p.status === "live") && d.p.a && d.p.b) { out.set(pairKey(d.p.a, d.p.b), s); if (since && s !== null) since.set(pairKey(d.p.a, d.p.b), given.get(d.id) ?? 0); }
      continue;
    }
    for (const p of d.x.matches) if ((p.status === "todo" || p.status === "live") && p.a && p.b) out.set(pairKey(p.a, p.b), s);
    const now0 = duoCurrent(d.x);
    if (since && s !== null && now0) {
      const before = d.x.matches.slice(0, d.x.matches.indexOf(now0)).map((p) => scoreAt(p.matchId));
      since.set(pairKey(now0.a, now0.b), Math.max(given.get(d.id) ?? 0, ...before));
    }
  }
  return out;
}

// TERRAINS DES POULES (championnat, championnat a handicap), REJOUES DANS LE TEMPS comme les equipes (Sartay 03/12, pendant le
// cours 5GTa+6GTd : 8 terrains pour 12 matchs par ronde, 4 terrains vides en fin de ronde alors que des matchs de la ronde
// suivante avaient leurs deux joueurs libres : « occupe les terrains au max ! envoie la ronde suivante des que c'est possible !
// mais jamais plus d'une ronde d'avance evidemment »). Un match de la ronde n est jouable quand ses deux joueurs ont fini tous
// leurs matchs des rondes d'avant, et jamais avant la fin de la ronde n-2 de sa poule (une ronde d'avance au plus). Chaque
// terrain libere va au match jouable de la ronde la plus ancienne (rattrapages d'abord), puis a la poule la moins avancee,
// puis dans l'ordre de l'horaire. Un match lance garde son terrain (le passe est rejoue, il ne change pas).
// BASCULE des tournois lances avant POOL_REPLAY_FROM : jusque-la, la repartition d'avant ; a ce moment-la, l'app reprend
// EXACTEMENT les terrains alors affiches (aucun match en cours ne change de terrain), puis rejoue la suite avec la regle ci-dessus.
const POOL_REPLAY_FROM = Date.parse("2026-12-03T10:59:00Z"); // 03/12, 11:59 a Bruxelles
function poolCourts(t: { kind: TourKind; players: TourPlayer[]; settings: TourSettings }, matches: BmMatch[], cs: CourtSettings, fair: boolean, now: number): Map<string, number | null> | null {
  const created = (t as { createdAt?: number }).createdAt ?? 0;
  const from = created < POOL_REPLAY_FROM ? POOL_REPLAY_FROM : 0;
  if (now < from) return null; // avant la bascule : la repartition d'avant
  const total = Math.max(1, cs.courts * cs.perCourt);
  const byId = new Map(matches.map((m) => [m.id, m]));
  const scoreAt = (id: string | null) => { const m = id ? byId.get(id) : undefined; const sc = m ? m.events.filter((e) => e.kind === "SCORE").map((e) => e.at) : []; return sc.length ? Math.min(...sc) : 0; };
  const finished = (p: TourPairing) => p.status === "bye" || p.status === "gone" || scoreAt(p.matchId) > 0;
  const real = (p: TourPairing): p is TourPairing & { b: string } => !!p.a && !!p.b && p.status !== "bye" && p.status !== "gone" && p.status !== "wait";
  type D = { id: string; key: string; ri: string; round: number; pi: number; order: number; avail: number | null; done: number };
  const duels: D[] = [];
  const totalIn = new Map<string, number>();
  const pools = poolsOf(t.players, matches, t.kind === "HANDICAP" ? t.settings : null, t.settings.poolLegs);
  pools.forEach((pool, pi) => {
    const rounds = [...pool.rounds].sort((x, y) => x.n - y.n);
    const endOf = (n: number): number | null => { const r = rounds.find((x) => x.n === n); if (!r) return 0; return r.pairings.every(finished) ? Math.max(0, ...r.pairings.map((p) => scoreAt(p.matchId))) : null; };
    const freeAt = (id: string, n: number): number | null => {
      const mine = rounds.filter((r) => r.n < n).flatMap((r) => r.pairings).filter((p) => p.a === id || p.b === id);
      return mine.every(finished) ? Math.max(0, ...mine.map((p) => scoreAt(p.matchId))) : null;
    };
    const cur = pool.current ?? Infinity;
    // Poule passee en aller-retour (auto, a la fin de l'aller) : les rondes du retour n'existent qu'a partir de la fin de l'aller
    // (sinon le rejeu leur donnerait des terrains dans le passe et deplacerait des matchs deja lances).
    const half = pool.twice ? Math.floor(rounds.length / 2) : rounds.length;
    const allerEnd = pool.twice ? (rounds.filter((r) => r.n <= half).every((r) => r.pairings.every(finished)) ? Math.max(0, ...rounds.filter((r) => r.n <= half).flatMap((r) => r.pairings.map((p) => scoreAt(p.matchId)))) : null) : 0;
    for (const r of rounds) {
      if (r.n > cur + 1) break; // une ronde d'avance au plus
      const g0 = r.n <= 2 ? 0 : endOf(r.n - 2);
      const gate = g0 === null || (r.n > half && allerEnd === null) ? null : Math.max(g0, r.n > half ? allerEnd ?? 0 : 0);
      const ri = `${pi}:${r.n}`;
      const ps = r.pairings.filter(real);
      totalIn.set(ri, ps.length);
      ps.forEach((p, j) => {
        const fa = freeAt(p.a, r.n), fb = freeAt(p.b, r.n);
        duels.push({ id: `${ri}|${pairKey(p.a, p.b)}`, key: pairKey(p.a, p.b), ri, round: r.n, pi, order: j, avail: gate === null || fa === null || fb === null ? null : Math.max(gate, fa, fb), done: scoreAt(p.matchId) });
      });
    }
    // Rattrapages (retardataires) : avant tout le reste, a partir de l'arrivee du retardataire (settings.lateAt, 03/12 ; avant :
    // son premier match du tournoi). Arrivee inconnue : pas de terrain (rien de donne dans le passe).
    const lateAt = ((t.settings as { lateAt?: Record<string, number> }).lateAt ?? {}) as Record<string, number>;
    const arrived = (id: string): number | null => Number(lateAt[id]) || (matches.filter((m) => m.playerAId === id || m.playerBId === id).map((m) => m.createdAt).sort((x, y) => x - y)[0] ?? null);
    const late = pool.catchUp.filter(real);
    totalIn.set(`${pi}:0`, late.length);
    late.forEach((p, j) => {
      const who = t.players.filter((q) => q.late && (q.studentId === p.a || q.studentId === p.b)).map((q) => arrived(q.studentId));
      const avail = who.some((x) => x === null) ? null : Math.max(0, ...(who as number[]));
      duels.push({ id: `${pi}:0|${pairKey(p.a, p.b)}`, key: pairKey(p.a, p.b), ri: `${pi}:0`, round: 0, pi, order: j, avail, done: scoreAt(p.matchId) });
    });
  });
  const free = Array.from({ length: total }, (_, i) => i + 1);
  const slot = new Map<string, number>();
  const started = new Set<string>();
  const startedIn = new Map<string, number>();
  const start = (d: D) => { started.add(d.id); startedIn.set(d.ri, (startedIn.get(d.ri) ?? 0) + 1); };
  const take = (d: D, s: number) => { const i = free.indexOf(s); if (i >= 0) free.splice(i, 1); slot.set(d.id, s); start(d); };
  const fill = (at: number) => {
    while (free.length) {
      const pool = duels.filter((d) => !started.has(d.id) && d.avail !== null && d.avail <= at && !(d.done > 0 && d.done <= at));
      if (!pool.length) break;
      const share = (d: D) => (startedIn.get(d.ri) ?? 0) / (totalIn.get(d.ri) ?? 1);
      const d = [...pool].sort((p, q) => p.round - q.round || share(p) - share(q) || p.pi - q.pi || p.order - q.order)[0];
      take(d, free[0]);
    }
  };
  if (from) {
    // La bascule : les terrains affiches a ce moment-la (repartition d'avant), repris tels quels.
    const cut = matches.filter((m) => m.createdAt <= from).map((m) => ({ ...m, events: m.events.filter((e) => e.at <= from) })).filter((m) => m.events.length);
    const snap = assignCourts(courtGroups(t, cut), cs, fair);
    for (const d of [...duels].sort((p, q) => p.round - q.round)) {
      if (d.done > 0 && d.done <= from) { start(d); continue; }
      const s = snap.get(d.key);
      if (s && free.includes(s) && !started.has(d.id)) take(d, s);
    }
  }
  fill(from);
  const times = new Set<number>();
  for (const d of duels) { if (d.done > from) times.add(d.done); if (d.avail !== null && d.avail > from) times.add(d.avail); }
  for (const at of [...times].sort((p, q) => p - q)) {
    for (const d of duels) {
      if (d.done !== at) continue;
      const s = slot.get(d.id);
      if (s !== undefined) { free.push(s); free.sort((p, q) => p - q); }
      else if (!started.has(d.id)) start(d); // joue sans terrain attribue
    }
    fill(at);
  }
  const out = new Map<string, number | null>();
  // Ronde la plus ancienne en dernier : elle l'emporte si deux matchs ont les memes joueurs (poule aller-retour).
  for (const d of [...duels].sort((p, q) => q.round - p.round)) if (!d.done && d.avail !== null) out.set(d.key, slot.get(d.id) ?? null);
  return out;
}

// Le terrain de chaque rencontre du tournoi (cle pairKey) : son nom, ou null = en attente.
// Depuis quand chaque duel du tournoi par equipes a son terrain (01/12 soir, scouting « toujours une proposition » : le match
// qui a commence le plus recemment). 0 = des le debut du tournoi. Autres tournois, ou sans terrains : vide.
export function courtSince(t: { kind: TourKind; players: TourPlayer[]; settings: TourSettings & { courts?: number; perCourt?: 1 | 2 } }, matches: BmMatch[], now = Date.now()): Map<string, number> {
  const since = new Map<string, number>();
  if (t.kind !== "TEAMS" || (t.settings as { noCourts?: boolean }).noCourts === true) return since;
  const cs = readCourtSettings(t.settings);
  if (t.settings.team?.duo) duoCourts(t, matches, cs.courts * cs.perCourt, now, since); // equipes de 2 (06/12)
  else teamCourts(t, matches, cs.courts * cs.perCourt, now, since);
  return since;
}

export function tourCourts(t: { kind: TourKind; players: TourPlayer[]; settings: TourSettings & { courts?: number; perCourt?: 1 | 2 } }, matches: BmMatch[], now = Date.now()): Map<string, string | null> {
  const cs = readCourtSettings(t.settings);
  if ((t.settings as { noCourts?: boolean }).noCourts === true) return new Map(); // terrains decoches par le prof (30/11)
  const fair = (t.settings as { fairCourts?: boolean }).fairCourts === true;
  const seed = (t.settings as { seedCourts?: boolean }).seedCourts === true;
  const slots = t.kind === "TEAMS" ? (t.settings.team?.duo ? duoCourts(t, matches, cs.courts * cs.perCourt, now) : teamCourts(t, matches, cs.courts * cs.perCourt, now)) : (t.kind === "POOLS" || t.kind === "HANDICAP" ? poolCourts(t, matches, cs, fair, now) : null) ?? assignCourts(courtGroups(t, matches), cs, fair);
  return new Map([...slots].map(([k, s]) => [k, s === null ? null : slotLabel(seed ? preferredSlot(s, cs) : s, cs.perCourt)]));
}
