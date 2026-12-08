// Tournoi de badminton PAR EQUIPES, « tournoi des coachs » (Sartay 24/11). Module PUR (importable cote client).
//
// « Les meilleurs ELO sont nommes capitaine / coach en fonction du nombre d'equipes ; les equipes sont remplies de
// maniere a ce que 1. elles comportent le meme nombre de joueurs, 2. le total ELO entre les equipes soit le plus proche
// possible. L'appli designe les matchs : les tetes de serie de chaque equipe s'affrontent et ainsi de suite ; si les
// equipes n'ont pas le meme nombre de joueurs, l'app designe le joueur le plus proche en ELO. Le but de chaque coach est
// de remporter le plus de points possible avec son equipe ; chaque joueur (coach compris) joue au moins un match et
// rapporte des points a son equipe : les points ELO gagnes pendant le match ; une defaite ne rapporte rien (ni n'enleve). »
//
// - EQUIPES : les `count` meilleurs ELO sont les coachs (un par equipe). Les autres joueurs sont repartis pour que les
//   equipes aient le meme nombre de joueurs (a un pres) et la meme moyenne d'ELO (= le meme total quand elles ont le meme
//   nombre de joueurs) : du plus fort au plus faible, chacun va dans l'equipe la plus faible qui a encore de la place,
//   puis des echanges de joueurs (jamais les coachs) tant qu'ils rapprochent les equipes. Le prof peut tout changer avant
//   le lancement (glisser-deposer, coach a la main).
// - RENCONTRE entre deux equipes : les joueurs de chaque equipe sont ranges par ELO (au lancement) ; le 1er affronte le
//   1er, le 2e le 2e… (vague 1). Equipe plus nombreuse : chaque joueur « en trop » affronte le joueur de l'autre equipe le
//   plus proche de lui en ELO, qui joue donc deux fois (vague 2, apres la vague 1 : au temps, un 2e coup de sifflet).
// - POINTS rapportes par un match : ce que le gagnant gagne a l'ELO (meme formule que le classement : K 40 sur ses 10
//   premiers matchs puis 20, ecart au score ×1 a ×1,5, ELO du moment dans le tournoi) ; le perdant ne rapporte rien.
//   Egalite (matchs au temps) : reglage `draw` — HALF : chacun rapporte la moitie de ce qu'une victoire lui aurait
//   rapporte (le moins bien classe un peu plus) ; ELO : ce que l'ELO donne vraiment (le moins bien classe gagne un peu,
//   l'autre rien). Arrondi au point par match.
//   (Remarque : avec ces regles, un match equilibre rapporte en moyenne autant aux deux equipes ; ce qui fait gagner une
//   equipe, c'est que ses joueurs fassent mieux que ce que leur ELO annonce.)
// - Rencontre gagnee : l'equipe qui a le plus de points, puis le plus de matchs gagnes ; sinon egalite (championnat) ou,
//   au tableau, la plus grande difference de points joues, puis l'equipe la moins bien classee (moyenne d'ELO).
// - POINTS AU CLASSEMENT (Sartay 01/12 : « ca n'a pas de sens de classer une equipe de 4 avec des equipes de 3 »,
//   puis « oui » au ×¾) : une rencontre jouee en plus de duels que la plus petite equipe au lancement (4 contre 3, avec
//   le renfort) compte, au classement, pour ce nombre de duels : ses points x 3/4 pour LES DEUX equipes (l'adversaire
//   garde les points de son renfort). Le score de la rencontre et son vainqueur restent ceux des duels joues. Tournois
//   lances depuis (ts.perDuel), et tous les tableaux (leurs places ne dependent pas des points).
// - FORMATS : championnat (LEAGUE, chacune contre chacune, eventuellement en poules d'equipes ; classement aux points,
//   puis rencontres gagnees, puis matchs gagnes) ou tableau (BRACKET, 1/8, 1/4, 1/2, finale ; les perdants jouent les
//   places suivantes, chacun joue tous les tours).
// - RETARDATAIRE : il rejoint l'equipe qui a le moins de joueurs presents et joue a partir de la prochaine rencontre de
//   son equipe pas encore commencee. JOUEUR PARTI : il sort des rencontres pas encore commencees ; dans une rencontre
//   commencee, ses matchs pas encore joues ne rapportent rien (« parti »). Une rencontre commence a son 1er match encode,
//   ou au 1er coup de sifflet de sa ronde (au temps).
import { isOfficial, matchState, themeOf, type BmMatch, type BmSet } from "@/lib/badminton";
import { THEME_ELO_WEIGHT } from "@/lib/badminton-themes";
import { K_NEW_GAMES, expectedScore, kFactor, marginFactor } from "@/lib/badminton-elo";
import { handicapOfMatch } from "@/lib/badminton-constraints";
import { POOL_NAMES, bracketSize, pairingOf, readTeamSettings, roundRobin, seedOrder, type PairingStatus, TEAM_WIN_BONUS, type TeamSettings, type TeamSub, type TeamTimer, type TourEntrant, type TourPlayer, type TourSettings , pairKey, type DuoMix, type DuoSwap } from "@/lib/badminton-tournament";

const byElo = (a: TourEntrant, b: TourEntrant) => b.elo - a.elo || a.id.localeCompare(b.id);
const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);

// ===== Composition des equipes =====
// Ecart entre les equipes : variance des moyennes d'ELO (meme chose que les totaux quand les tailles sont egales).
function spread(teams: TourEntrant[][]): number {
  const avgs = teams.filter((t) => t.length).map((t) => mean(t.map((e) => e.elo)));
  const m = mean(avgs);
  return avgs.reduce((s, a) => s + (a - m) ** 2, 0);
}
// COMPOSITION « CHAQUE DUEL SERRE » (Sartay 30/11 : « vas-y, code les trois, et mets les 3 regles en meme temps pour le
// prochain tournoi par equipes »), par defaut pour les nouveaux tournois ; « AVERAGE » = la regle d'avant (moyennes egales).
// 1. PAR TRANCHES, EN SERPENT : les k meilleurs sont les coachs (tranche 1), les k suivants les n°2… ; la tranche 1 va de
//    l'equipe A a la derniere, la tranche 2 dans l'autre sens, etc. : l'equipe du coach le plus fort recoit le n°2 le plus
//    faible. Chaque duel (1er contre 1er, 2e contre 2e…) oppose donc deux joueurs de la meme tranche.
// 2. ELO DE FORME (`form`, badminton-elo.ts) pour ranger les joueurs : l'ELO + la moitie de ses 5 derniers matchs.
// 3. LES « INCONNUS » (`unsure` : moins de 10 matchs au classement) repartis : au plus un de plus par equipe que les
//    autres (echange avec un joueur de la meme tranche, le plus proche).
// Puis des echanges DANS une meme tranche (entre joueurs de meme statut) tant qu'ils rapprochent les moyennes.
export type TeamCompose = "DUELS" | "AVERAGE";
function makeDuelTeams(entrants: TourEntrant[], count: number): string[][] {
  const str = (e: TourEntrant) => e.form ?? e.elo;
  const sorted = [...entrants].sort((a, b) => str(b) - str(a) || a.id.localeCompare(b.id));
  const n = sorted.length;
  if (!n) return [];
  const k = Math.max(1, Math.min(count, n));
  const teams: TourEntrant[][] = Array.from({ length: k }, () => []);
  const tier = new Map<string, number>();
  sorted.forEach((e, i) => { const t = Math.floor(i / k), pos = i % k; teams[t % 2 ? k - 1 - pos : pos].push(e); tier.set(e.id, t); });
  const tiers = Math.ceil(n / k);
  const at = (team: number, t: number) => teams[team].findIndex((e) => tier.get(e.id) === t);
  const swap = (i: number, a: number, j: number, b: number) => { const x = teams[i][a]; teams[i][a] = teams[j][b]; teams[j][b] = x; };
  const strSpread = () => spread(teams.map((x) => x.map((e) => ({ ...e, elo: str(e) }))));
  // 3. Inconnus : de l'equipe qui en a le plus vers celle qui en a le moins, par un echange dans la meme tranche.
  const unsureIn = (i: number) => teams[i].filter((e) => e.unsure).length;
  for (let guard = 0; guard < n; guard++) {
    const counts = teams.map((_, i) => unsureIn(i));
    const hi = counts.indexOf(Math.max(...counts)), lo = counts.indexOf(Math.min(...counts));
    if (counts[hi] - counts[lo] <= 1) break;
    let best: [number, number, number] | null = null;
    for (let t = 0; t < tiers; t++) {
      const a = at(hi, t), b = at(lo, t);
      if (a < 0 || b < 0 || !teams[hi][a].unsure || teams[lo][b].unsure) continue;
      const d = Math.abs(str(teams[hi][a]) - str(teams[lo][b]));
      if (!best || d < best[2]) best = [a, b, d];
    }
    if (!best) break;
    swap(hi, best[0], lo, best[1]);
  }
  // Moyennes : echanges dans une meme tranche (pas les coachs), entre joueurs de meme statut.
  for (let pass = 0; pass < 100; pass++) {
    let cur = strSpread();
    let move: (() => void) | null = null;
    for (let t = 1; t < tiers; t++) for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) {
      const a = at(i, t), b = at(j, t);
      if (a < 0 || b < 0 || !!teams[i][a].unsure !== !!teams[j][b].unsure) continue;
      swap(i, a, j, b);
      const c = strSpread();
      swap(i, a, j, b);
      if (c < cur - 1e-9) { cur = c; move = () => swap(i, a, j, b); }
    }
    if (!move) break;
    move();
  }
  return teams.map((t) => [...t].sort((a, b) => str(b) - str(a) || a.id.localeCompare(b.id)).map((e) => e.id));
}
export function makeTeams(entrants: TourEntrant[], count: number, compose: TeamCompose = "AVERAGE"): string[][] {
  if (compose === "DUELS") return makeDuelTeams(entrants, count);
  const sorted = [...entrants].sort(byElo);
  const n = sorted.length;
  if (!n) return [];
  const k = Math.max(1, Math.min(count, n));
  const base = Math.floor(n / k);
  const extra = n % k; // nombre d'equipes qui auront un joueur de plus
  const teams: TourEntrant[][] = sorted.slice(0, k).map((e) => [e]); // les coachs
  const total = (t: TourEntrant[]) => t.reduce((s, e) => s + e.elo, 0);
  let big = 0;
  for (const e of sorted.slice(k)) {
    let best = -1;
    for (let i = 0; i < k; i++) {
      const len = teams[i].length;
      if (!(len < base || (len === base && big < extra))) continue;
      if (best < 0 || total(teams[i]) < total(teams[best]) || (total(teams[i]) === total(teams[best]) && len < teams[best].length)) best = i;
    }
    if (teams[best].length === base) big++;
    teams[best].push(e);
  }
  // Echanges (jamais le coach, en tete de chaque equipe) et deplacements entre une equipe a n+1 et une a n, tant que ca
  // rapproche les equipes.
  for (let pass = 0; pass < 200; pass++) {
    let cur = spread(teams);
    let move: (() => void) | null = null;
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) {
      if (i === j) continue;
      for (let p = 1; p < teams[i].length; p++) {
        if (i < j) for (let q = 1; q < teams[j].length; q++) {
          const ti = teams[i].map((e, x) => (x === p ? teams[j][q] : e));
          const tj = teams[j].map((e, x) => (x === q ? teams[i][p] : e));
          const c = spread(teams.map((t, x) => (x === i ? ti : x === j ? tj : t)));
          if (c < cur - 1e-9) { cur = c; move = () => { teams[i] = ti; teams[j] = tj; }; }
        }
        if (teams[i].length === teams[j].length + 1) {
          const ti = teams[i].filter((_, x) => x !== p);
          const tj = [...teams[j], teams[i][p]];
          const c = spread(teams.map((t, x) => (x === i ? ti : x === j ? tj : t)));
          if (c < cur - 1e-9) { cur = c; move = () => { teams[i] = ti; teams[j] = tj; }; }
        }
      }
    }
    if (!move) break;
    move();
  }
  return teams.map((t) => [t[0], ...t.slice(1).sort(byElo)].map((e) => e.id));
}
// ===== EQUIPES DE 2 (Sartay 06/12 : « nouvelle formule en badminton : les equipes de 2 ») =====
// « A. creer autant de poules que necessaire ; B. au sein d'une poule faire des equipes equitables ; C. le joueur 1 de
// l'equipe 1 rencontre le joueur 1 de l'equipe 2 pendant que le joueur 2 de l'equipe 1 scoute et que le joueur 2 de l'equipe
// 2 encode les points d'arbitrage ; D. les joueurs 2 s'affrontent pendant que les joueurs 1 scoutent et arbitrent ; E. joueur
// 1 de l'equipe 1 contre joueur 2 de l'equipe 2 ; F. joueur 2 de l'equipe 1 contre joueur 1 de l'equipe 2. Chacun joue 2
// matchs, scoute 1 fois et arbitre 1 fois ; chaque joueur ramene des points a son equipe ; l'equipe qui a ramene le plus de
// points gagne (pas de money time). » Reponses du 06/12 : scout et arbitre selon le tableau ; points = ce que le vainqueur
// gagne a l'ELO, defaite 0 (comme le tournoi par equipes « ELO ») ; HANDICAP a chaque match (le match compte alors comme
// entre egaux) ; 1 set de 13 points par defaut ; poules de 8 joueurs par defaut, par niveau sauf « coupe du monde » ; fin :
// la poule terminee, ou une finale, avec le classement de chaque equipe ; nombre impair d'eleves : le prof titulaire
// complete ; classement de la poule au total des points ; l'arbitre est le coequipier d'un des deux joueurs (inevitable a 4) ;
// « ok tant que les attributions d'arbitrage et de scouting suivent ; les dispenses peuvent toujours arbitrer et scouter ce
// qu'ils veulent, il peut y avoir des renforts par d'autres eleves, mais il faut au moins proposer le scout et l'arbitrage a
// ceux qui ne jouent pas » ; 8 demi-terrains en general.
//   Match | Joueurs | Scout (observe le joueur adverse) | Arbitre
//   1 (C) | X1 – Y1 | X2 (observe Y1)                   | Y2
//   2 (D) | X2 – Y2 | X1 (observe Y2)                   | Y1
//   3 (E) | X1 – Y2 | Y1 (observe X1)                   | X2
//   4 (F) | X2 – Y1 | Y2 (observe X2)                   | X1
// X1 = le meilleur ELO de l'equipe X. Une rencontre se joue sur UN terrain, match apres match (badminton-courts.ts duoCourts).
// Poule de 3 equipes (duoTrio, 08/12) : scout et target vides (pas de scout designe), slot = le temps de la poule (1-6),
// ready = ses deux joueurs ont fini ce qui le precede (voir « POULE DE 3 EQUIPES » dans teamsOf).
export type DuoRoles = { n: 1 | 2 | 3 | 4; scout: string; target: string; ref: string; slot?: number; ready?: boolean };
// Poules puis equipes : participants ranges par ELO de forme ; autant de poules que necessaire (poolSize joueurs par poule,
// 0 = une seule poule ; jamais une poule d'une seule equipe ; poules de tailles equilibrees). LEVEL : poule 1 = les meilleurs,
// poule 2 les suivants… ; WORLD (« coupe du monde ») : les joueurs sont distribues en serpent entre les poules, chaque poule
// recoit des joueurs de tous les niveaux. Dans chaque poule : equipes « chaque duel serre » (makeTeams DUELS : les meilleurs
// sont les joueurs 1, le joueur 1 le plus fort recoit le joueur 2 le plus faible, puis echanges pour egaliser les equipes).
export function makeDuoTeams(entrants: TourEntrant[], poolSize: number, mix: DuoMix): { teams: string[][]; groups: number[] } {
  const str = (e: TourEntrant) => e.form ?? e.elo;
  const sorted = [...entrants].sort((a, b) => str(b) - str(a) || a.id.localeCompare(b.id));
  const T = Math.floor(sorted.length / 2);
  if (T < 2) return { teams: [], groups: [] };
  const per = poolSize > 0 ? Math.max(2, Math.floor(poolSize / 2)) : T;
  let k = Math.max(1, Math.ceil(T / per));
  while (k > 1 && Math.floor(T / k) < 2) k--;
  const sizes = Array.from({ length: k }, (_, i) => Math.floor(T / k) + (i < T % k ? 1 : 0)); // equipes par poule
  const pools: TourEntrant[][] = sizes.map(() => []);
  const list = sorted.slice(0, 2 * T);
  if (mix === "LEVEL") {
    let i = 0;
    sizes.forEach((n, p) => { pools[p] = list.slice(i, i + 2 * n); i += 2 * n; });
  } else {
    // Serpent : poules 1 → k, puis k → 1…, en sautant une poule deja pleine.
    const room = sizes.map((n) => 2 * n);
    const seq: number[] = [];
    for (let r = 0; seq.length < list.length; r++) {
      const order = r % 2 ? [...sizes.keys()].reverse() : [...sizes.keys()];
      for (const p of order) if (room[p] > 0 && seq.length < list.length) { seq.push(p); room[p]--; }
    }
    list.forEach((e, i) => pools[seq[i]].push(e));
  }
  const teams: string[][] = [];
  const groups: number[] = [];
  pools.forEach((pool, g) => { for (const t of makeTeams(pool, sizes[g], "DUELS")) { teams.push(t); groups.push(g); } });
  return { teams, groups };
}
// ===== EQUIPES DE 2 : PLACES ET REMPLACEMENTS (Sartay 06/12 soir : « les retardataires pourront prendre la place du prof ou faire
// equipe avec le prof ; si un eleve quitte le cours, l'orphelin prend la place du prof, ou alors le prof remplace l'eleve qui
// quitte ») =====
// Chaque equipe a deux places (J1, J2) : ses joueurs du lancement (ou de son arrivee). Un remplacement (ts.duoSwaps) fait
// passer une place a un autre joueur a partir d'un moment ; une place peut changer plusieurs fois (chaine). orig : les joueurs
// d'origine des deux places ; chain : les titulaires successifs d'une place et depuis quand ; holder : le titulaire a un moment.
export function duoSlots(players: TourPlayer[], ts: TeamSettings) {
  const swaps = [...ts.duoSwaps].sort((p, q) => p.at - q.at);
  const ins = new Set(swaps.map((s) => `${s.team}|${s.in}`));
  const orig = (l: string) => [...new Map(players.filter((p) => p.pool === l && !ins.has(`${l}|${p.studentId}`)).map((p) => [p.studentId, p] as const)).values()].sort((p, q) => p.seed - q.seed || q.elo - p.elo || p.studentId.localeCompare(q.studentId)).map((p) => p.studentId);
  const chain = (l: string, id: string): { id: string; from: number }[] => {
    const out = [{ id, from: 0 }];
    let cur = id;
    for (const s of swaps) if (s.team === l && s.out === cur) { cur = s.in; out.push({ id: cur, from: s.at }); }
    return out;
  };
  const holder = (l: string, id: string, t: number) => { let h = id; for (const c of chain(l, id)) if (c.from <= t) h = c.id; return h; };
  const now = (l: string, t: number) => orig(l).map((id) => holder(l, id, t));
  return { orig, chain, holder, now };
}
// SUITE (07/12) : les equipes qui ont fini toutes leurs rencontres (et ne sont pas arretees) se rencontrent deux a deux, chacune
// avec l'equipe libre la plus proche de son niveau (moyenne d'ELO) qu'elle n'a pas encore rencontree ; une equipe sans adversaire
// possible attend la suite suivante.
export function planDuoNext(st: TeamsState, ts: TeamSettings): { pairs: { x: string; y: string }[]; waiting: string[] } {
  const all = st.rounds.flatMap((r) => r.rencontres).filter((x) => x.x && x.y && x.status !== "bye" && x.status !== "wait");
  const met = new Set(all.map((x) => pairKey(x.x!, x.y!)));
  const free = st.teams.filter((t) => ts.duoOut[t.letter] === undefined && t.members.some((m) => !m.away) && all.some((x) => x.x === t.letter || x.y === t.letter) && all.filter((x) => x.x === t.letter || x.y === t.letter).every((x) => x.status === "done")).sort((p, q) => q.avg - p.avg || p.letter.localeCompare(q.letter));
  const left = new Set(free.map((t) => t.letter));
  const pairs: { x: string; y: string }[] = [];
  for (const t of free) {
    if (!left.has(t.letter)) continue;
    const o = free.filter((u) => u.letter !== t.letter && left.has(u.letter) && !met.has(pairKey(t.letter, u.letter))).sort((p, q) => Math.abs(p.avg - t.avg) - Math.abs(q.avg - t.avg))[0];
    if (!o) continue;
    left.delete(t.letter); left.delete(o.letter);
    pairs.push({ x: t.letter, y: o.letter });
  }
  return { pairs, waiting: [...left] };
}
// Ce que l'app fait quand un joueur part ou arrive (calcule ici, ecrit par badminton-actions.ts) : remplacements, equipe arretee,
// equipe ajoutee (lettre → moment, poule), joueurs a inscrire au tournoi, et la phrase pour le prof.
export type DuoChange = { swaps: DuoSwap[]; out: Record<string, number>; late: Record<string, number>; group: Record<string, number>; rows: { studentId: string; pool: string; seed: number }[]; text: string };
const noChange = (): DuoChange => ({ swaps: [], out: {}, late: {}, group: {}, rows: [], text: "" });
// UN ELEVE PART : le prof titulaire ne joue pas → il prend sa place ; le prof joue → « l'orphelin » (son coequipier) prend la place
// du prof, et l'equipe de l'eleve parti s'arrete (ses rencontres a venir : forfait). Le prof lui-meme, ou le coequipier du prof,
// qui part : l'equipe du prof s'arrete.
export function planDuoLeave(players: TourPlayer[], ts: TeamSettings, leaver: string, teacher: string | null, now: number, name: (id: string) => string): DuoChange {
  const sl = duoSlots(players, ts);
  const letters = [...new Set(players.map((p) => p.pool))].sort().filter((l) => ts.duoOut[l] === undefined);
  const teamOf = (id: string) => letters.find((l) => sl.now(l, now).includes(id)) ?? null;
  const res = noChange();
  const q = teamOf(leaver);
  if (!q) return { ...res, text: `${name(leaver)} ne tient plus de place dans une équipe : rien à changer.` };
  const t = teacher ? teamOf(teacher) : null;
  if (leaver === teacher || (t && t === q)) { res.out[q] = now; res.text = `L'équipe ${q} s'arrête : ses rencontres à venir sont perdues par forfait.`; return res; }
  if (!teacher) { res.text = `${name(leaver)} part : pas de prof titulaire pour le remplacer, ses matchs restants ne comptent pas.`; return res; }
  if (!t) {
    res.swaps.push({ team: q, out: leaver, in: teacher, at: now });
    if (!players.some((p) => p.studentId === teacher)) res.rows.push({ studentId: teacher, pool: q, seed: players.find((p) => p.studentId === leaver)?.seed ?? 2 });
    res.text = `${name(teacher)} remplace ${name(leaver)} dans l'équipe ${q}.`;
    return res;
  }
  const orphan = sl.now(q, now).find((id) => id !== leaver) ?? null;
  res.out[q] = now;
  if (!orphan) { res.text = `L'équipe ${q} s'arrête : ses rencontres à venir sont perdues par forfait.`; return res; }
  res.swaps.push({ team: t, out: teacher, in: orphan, at: now });
  res.text = `${name(orphan)} (seul dans l'équipe ${q}) prend la place de ${name(teacher)} dans l'équipe ${t} ; l'équipe ${q} s'arrête (forfait pour ses rencontres à venir).`;
  return res;
}
// UN RETARDATAIRE ARRIVE : le prof joue → le retardataire prend sa place ; le prof ne joue pas → ils forment une NOUVELLE equipe,
// dans la poule la plus proche de leur niveau (coupe du monde : la moins nombreuse), qui rencontre chaque equipe de sa poule
// en « rattrapage », des qu'une equipe et un terrain sont libres (sans changer les rondes des autres).
export function planDuoLate(players: TourPlayer[], ts: TeamSettings, late: { id: string; elo: number }, teacher: { id: string; elo: number } | null, now: number, name: (id: string) => string): DuoChange | { error: string } {
  const sl = duoSlots(players, ts);
  const letters = [...new Set(players.map((p) => p.pool))].sort();
  const active = letters.filter((l) => ts.duoOut[l] === undefined);
  const res = noChange();
  const t = teacher ? active.find((l) => sl.now(l, now).includes(teacher.id)) ?? null : null;
  if (t && teacher) {
    const k = sl.now(t, now).indexOf(teacher.id);
    res.swaps.push({ team: t, out: teacher.id, in: late.id, at: now });
    res.rows.push({ studentId: late.id, pool: t, seed: k + 1 });
    res.text = `${name(late.id)} prend la place de ${name(teacher.id)} dans l'équipe ${t}.`;
    return res;
  }
  if (!teacher) return { error: "Pas de prof titulaire pour faire équipe avec le retardataire : il peut arbitrer et scouter les matchs qu'il veut." };
  const letter = POOL_NAMES.split("").find((c) => !letters.includes(c));
  if (!letter) return { error: "Plus de lettre d'équipe disponible." };
  const gs = [...new Set(active.map((l) => ts.duoGroup[l] ?? 0))].sort((a, b) => a - b);
  const eloOf = (id: string) => players.find((p) => p.studentId === id)?.elo ?? 1000;
  const avg = (g: number) => mean(active.filter((l) => (ts.duoGroup[l] ?? 0) === g).flatMap((l) => sl.now(l, now)).map(eloOf));
  const size = (g: number) => active.filter((l) => (ts.duoGroup[l] ?? 0) === g).length;
  const mine = (late.elo + teacher.elo) / 2;
  const g = (ts.duoMix === "WORLD" ? [...gs].sort((a, b) => size(a) - size(b) || a - b) : [...gs].sort((a, b) => Math.abs(avg(a) - mine) - Math.abs(avg(b) - mine) || a - b))[0] ?? 0;
  const [s1, s2] = late.elo >= teacher.elo ? [late.id, teacher.id] : [teacher.id, late.id];
  res.rows.push({ studentId: s1, pool: letter, seed: 1 }, { studentId: s2, pool: letter, seed: 2 });
  res.late[letter] = now;
  res.group[letter] = g;
  res.text = `Nouvelle équipe ${letter} : ${name(late.id)} + ${name(teacher.id)}, ${gs.length > 1 ? `poule ${g + 1}` : "dans la poule"} ; elle rencontre chaque équipe de sa poule dès qu'une équipe et un terrain sont libres.`;
  return res;
}
// Equipes modifiees a la main, puis participants coches ou decoches : un decoche quitte son equipe ; un nouveau coche
// rejoint l'equipe qui a le moins de joueurs (puis le plus petit total d'ELO).
export function reconcileTeams(groups: string[][], chosen: TourEntrant[]): string[][] {
  const ids = new Set(chosen.map((c) => c.id));
  const elo = new Map(chosen.map((c) => [c.id, c.elo]));
  const out = groups.map((t) => t.filter((id) => ids.has(id)));
  const placed = new Set(out.flat());
  if (!out.length) out.push([]);
  for (const c of [...chosen].sort(byElo)) {
    if (placed.has(c.id)) continue;
    const tot = (t: string[]) => t.reduce((s, id) => s + (elo.get(id) ?? 0), 0);
    let best = 0;
    out.forEach((t, i) => { if (t.length < out[best].length || (t.length === out[best].length && tot(t) < tot(out[best]))) best = i; });
    out[best] = [...out[best], c.id];
    placed.add(c.id);
  }
  return out;
}
// Equipes faites ou modifiees a la main : chaque equipe a au moins un joueur, personne deux fois, exactement les coches.
export function checkTeams(groups: string[][], ids: string[]): string | null {
  const g = groups.filter((t) => t.length);
  if (g.length < 2) return "Il faut au moins 2 équipes.";
  if (g.length > POOL_NAMES.length) return `${POOL_NAMES.length} équipes au maximum.`;
  const seen = new Set<string>();
  for (const t of g) for (const id of t) {
    if (seen.has(id)) return "Un joueur est dans deux équipes.";
    seen.add(id);
  }
  const want = new Set(ids);
  if (seen.size !== want.size || [...want].some((id) => !seen.has(id))) return "Les équipes ne correspondent pas aux participants cochés : rechargez la page.";
  return null;
}
// Joueurs du tournoi : equipe = lettre (colonne `pool`), tete de serie = rang d'ELO dans l'equipe.
export function teamPlayers(groups: string[][], eloOf: (id: string) => number): TourPlayer[] {
  return groups
    .filter((t) => t.length)
    .flatMap((t, i) => t.map((id) => ({ id, elo: eloOf(id) })).sort(byElo).map((e, s) => ({ studentId: e.id, pool: POOL_NAMES[i], seed: s + 1, elo: Math.round(e.elo) })));
}
// Coach d'une equipe : celui choisi par le prof s'il est dans l'equipe, sinon sa tete de serie.
export function coachOf(ts: TeamSettings, letter: string, members: TourPlayer[]): string {
  const c = ts.coaches[letter];
  if (c && members.some((p) => p.studentId === c)) return c;
  return [...members].sort((a, b) => b.elo - a.elo || a.seed - b.seed)[0]?.studentId ?? "";
}

// ===== Points rapportes par chaque match =====
// ma, mb (01/12 soir) : les memes points si le match est le MONEY TIME d'un tournoi lance depuis (ts.moneyBonus) : bonus de
// victoire MONEY_WIN_BONUS au lieu de TEAM_WIN_BONUS (scoring POINTS ; ELO : pareil que pa, pb).
export type MatchPts = { a: string; b: string; pa: number; pb: number; ma: number; mb: number };
// Tous les matchs officiels du tournoi, dans l'ordre : ELO du moment (ELO au lancement + matchs du tournoi), K selon le
// nombre de matchs de chacun au lancement.
export function teamMatchPoints(players: TourPlayer[], matches: BmMatch[], s: TourSettings): Map<string, MatchPts> {
  const ids = new Set(players.map((p) => p.studentId));
  const rating = new Map(players.map((p) => [p.studentId, p.elo]));
  const games = new Map(players.map((p) => [p.studentId, s.launchGames[p.studentId] ?? K_NEW_GAMES]));
  const draw = s.team?.draw ?? "HALF";
  const scoring = s.team?.scoring ?? "ELO";
  const out = new Map<string, MatchPts>();
  for (const m of [...matches].sort((x, y) => x.createdAt - y.createdAt)) {
    const a = m.playerAId, b = m.playerBId;
    if (!ids.has(a) || !ids.has(b) || a === b) continue;
    const st = matchState(m);
    if (!isOfficial(m, st) || !st.result) continue;
    const ra = rating.get(a)!, rb = rating.get(b)!;
    // Match avec HANDICAP (contrainte de la lecon, 26/11 soir) : le handicap a deja egalise les chances (esperance ½,
    // coefficient 1) et ses points d'avance ne comptent pas comme points marques.
    const head = handicapOfMatch(m);
    const ea = head ? 0.5 : expectedScore(ra, rb), eb = 1 - ea;
    const nSets = st.sets?.length ?? 1;
    const scored: [number, number] = head ? [Math.max(0, st.result.points[0] - head[0] * nSets), Math.max(0, st.result.points[1] - head[1] * nSets)] : st.result.points;
    const themed = !!themeOf(m); // match a theme (24/11) : moitie de poids, sans l'ecart au score
    const ka = kFactor(games.get(a)!) * (themed ? THEME_ELO_WEIGHT : 1), kb = kFactor(games.get(b)!) * (themed ? THEME_ELO_WEIGHT : 1);
    const mg = themed ? 1 : marginFactor(st.result);
    const sa = st.result.winner === "A" ? 1 : st.result.winner === "DRAW" ? 0.5 : 0;
    let pa = 0, pb = 0, ma = 0, mb = 0;
    if (scoring === "POINTS") {
      // Chaque point marque compte, la victoire ajoute un bonus ; le tout x 2 x (1 - chances) (x1 a ELO egal).
      const bonusA = sa === 1 ? TEAM_WIN_BONUS : sa === 0.5 ? TEAM_WIN_BONUS / 2 : 0, bonusB = sa === 0 ? TEAM_WIN_BONUS : sa === 0.5 ? TEAM_WIN_BONUS / 2 : 0;
      pa = (scored[0] + bonusA) * 2 * (1 - ea);
      pb = (scored[1] + bonusB) * 2 * (1 - eb);
      const up = MONEY_WIN_BONUS / TEAM_WIN_BONUS;
      ma = (scored[0] + bonusA * up) * 2 * (1 - ea);
      mb = (scored[1] + bonusB * up) * 2 * (1 - eb);
    } else if (sa === 1) pa = ka * mg * (1 - ea);
    else if (sa === 0) pb = kb * mg * (1 - eb);
    else if (draw === "HALF") { pa = (ka * (1 - ea)) / 2; pb = (kb * (1 - eb)) / 2; }
    else { pa = Math.max(0, ka * (0.5 - ea)); pb = Math.max(0, kb * (0.5 - eb)); }
    if (scoring !== "POINTS") { ma = pa; mb = pb; }
    out.set(m.id, { a, b, pa: Math.round(pa), pb: Math.round(pb), ma: Math.round(ma), mb: Math.round(mb) });
    rating.set(a, ra + ka * mg * (sa - ea));
    rating.set(b, rb + kb * mg * (1 - sa - eb));
    games.set(a, games.get(a)! + 1);
    games.set(b, games.get(b)! + 1);
  }
  return out;
}

// ===== Ce que se joue dans MON prochain match (Sartay 26/11 : « expliquer aux eleves, au bas de leur horaire, la maniere
// dont sont calcules les points rapportes a l'equipe, pour comprendre ce qui se joue, ce qu'ils doivent faire ou le score
// a atteindre pour sauver l'equipe ») : avec l'ELO du moment dans le tournoi et le vrai K de chacun (meme calcul que
// teamMatchPoints). win = ce que je rapporte si je gagne [score serre, 16 points d'ecart ou plus] ; lose = ce que mon
// adversaire rapporte a son equipe s'il gagne ; draw = au temps, ce que chacun rapporte sur une egalite.
// POINTS (26/11) : coef = mon coefficient, coefOpp = celui de l'adversaire ; target = points d'un set (0 = au temps).
// bonus : bonus de victoire (TEAM_WIN_BONUS ; money time des tournois lances depuis le 01/12 soir : MONEY_WIN_BONUS).
export type TeamStakes = { win: [number, number]; lose: [number, number]; draw: [number, number] | null; chance: number; base: number; themed: boolean; scoring: "ELO" | "POINTS"; coef: number; coefOpp: number; target: number; bonus?: number };
// handicap (26/11 soir) : mon prochain match se joue avec handicap (contrainte de la lecon) : coefficient 1 des deux cotes.
export function teamStakes(players: TourPlayer[], matches: BmMatch[], s: TourSettings, me: string, opp: string, themed: boolean, handicap = false): TeamStakes {
  const rating = new Map(players.map((p) => [p.studentId, p.elo]));
  const games = new Map(players.map((p) => [p.studentId, s.launchGames[p.studentId] ?? K_NEW_GAMES]));
  for (const m of [...matches].sort((x, y) => x.createdAt - y.createdAt)) {
    const a = m.playerAId, b = m.playerBId;
    if (!rating.has(a) || !rating.has(b) || a === b) continue;
    const st = matchState(m);
    if (!isOfficial(m, st) || !st.result) continue;
    const ra = rating.get(a)!, rb = rating.get(b)!, ea = handicapOfMatch(m) ? 0.5 : expectedScore(ra, rb);
    const th = !!themeOf(m);
    const ka = kFactor(games.get(a)!) * (th ? THEME_ELO_WEIGHT : 1), kb = kFactor(games.get(b)!) * (th ? THEME_ELO_WEIGHT : 1);
    const mg = th ? 1 : marginFactor(st.result);
    const sa = st.result.winner === "A" ? 1 : st.result.winner === "DRAW" ? 0.5 : 0;
    rating.set(a, ra + ka * mg * (sa - ea));
    rating.set(b, rb + kb * mg * (1 - sa - (1 - ea)));
    games.set(a, games.get(a)! + 1);
    games.set(b, games.get(b)! + 1);
  }
  const em = handicap ? 0.5 : expectedScore(rating.get(me) ?? 1000, rating.get(opp) ?? 1000);
  const w = themed ? THEME_ELO_WEIGHT : 1;
  const km = kFactor(games.get(me) ?? K_NEW_GAMES) * w, ko = kFactor(games.get(opp) ?? K_NEW_GAMES) * w;
  const top = themed ? 1 : 1.5; // ecart au score : x1 (serre) a x1,5 (16 points d'ecart ou plus) ; theme : sans ecart
  const base = km * (1 - em);
  const draw = s.team?.mode === "TIME" ? ((s.team?.draw ?? "HALF") === "HALF" ? [Math.round(base / 2), Math.round((ko * em) / 2)] as [number, number] : [Math.round(Math.max(0, km * (0.5 - em))), Math.round(Math.max(0, ko * (em - 0.5)))] as [number, number]) : null;
  const scoring = s.team?.scoring ?? "ELO";
  const coef = 2 * (1 - em), coefOpp = 2 * em;
  const target = s.team?.mode === "TIME" ? 0 : s.points;
  if (scoring === "POINTS") {
    // win = [moi si je gagne target-(target-3), lui], lose = [moi si je perds (target-3)-target, lui] (exemples)
    const t = target || 11, near = Math.max(0, t - 3);
    const r = (n: number) => Math.round(n);
    return { win: [r((t + TEAM_WIN_BONUS) * coef), r(near * coefOpp)], lose: [r(near * coef), r((t + TEAM_WIN_BONUS) * coefOpp)], draw: s.team?.mode === "TIME" ? [r((TEAM_WIN_BONUS / 2) * coef), r((TEAM_WIN_BONUS / 2) * coefOpp)] : null, chance: em, base, themed, scoring, coef, coefOpp, target };
  }
  return { win: [Math.round(base), Math.round(base * top)], lose: [Math.round(ko * em), Math.round(ko * em * top)], draw, chance: em, base, themed, scoring, coef, coefOpp, target };
}
// POINTS (26/11) : le score adverse le plus haut avec lequel une victoire (target points) fait gagner au moins `need` points
// d'avance a mon equipe dans la rencontre (null : impossible, meme a target-0).
export function scoreFor(st: TeamStakes, need: number): number | null {
  if (!st.target) return null;
  for (let x = st.target - 1; x >= 0; x--) if (Math.round((st.target + (st.bonus ?? TEAM_WIN_BONUS)) * st.coef) - Math.round(x * st.coefOpp) >= need) return x;
  return null;
}
// Ecart minimal au score pour rapporter au moins `need` points (null : impossible, meme a 16 points d'ecart).
export function marginFor(st: TeamStakes, need: number): number | null {
  if (need <= Math.round(st.base)) return 0;
  if (st.themed) return null;
  for (let m = 1; m <= 16; m++) if (Math.round(st.base * (1 + m / 32)) >= need) return m;
  return null;
}

// ===== Rencontres =====
// a = joueur de l'equipe x, b = joueur de l'equipe y ; pts = [points rapportes par a, par b].
// guest (30/11) : match de MERCENAIRE (le joueur en trop contre un joueur d'une autre equipe ; "" = pas encore choisi, statut
// « wait »). money (30/11) : MONEY TIME, le dernier match de la rencontre, ses points comptent double (deja doubles dans pts).
// call (30/11) : l'APPEL AUX RENFORTS en cours (les 3 invites, jusqu'a quand) ; renfort : comment il a ete trouve (il a
// repondu present, ou l'app l'a designe faute de reponse : son equipe d'accueil va le chercher).
export type TeamPairing = { a: string; b: string; wave: 1 | 2; status: PairingStatus; matchId: string | null; sets: BmSet[] | null; winner: "A" | "B" | "DRAW" | null; pts: [number, number]; guest?: boolean; money?: boolean; moneyX?: number; moneyWin?: number; mpts?: [number, number]; call?: { ids: string[]; until: number }; renfort?: "accepted" | "designated"; readyAt?: number; duo?: DuoRoles };
// APPEL AUX RENFORTS (Sartay 30/11 : « envoyer l'invitation aux 3 meilleurs candidats ; le premier qui repond present prend
// la place ; si personne n'a valide a temps, l'app designe le joueur et c'est l'equipe qui va le demarcher » ; « ok pour 30 s »).
export const RENFORT_CALL_MS = 30_000;
export const RENFORT_CALL_SIZE = 3;
// MONEY TIME SERRE (Sartay 01/12 : « le money time est completement abuse » puis « 1,5 si ecart serre dans le match ! ») :
// tournois lances depuis (ts.moneyClose) : le dernier duel compte ×1,5, et seulement si la rencontre est serree avant lui
// (MONEY_CLOSE_GAP points d'ecart ou moins). Avant : ×2 toujours (il pesait la moitie des points de la rencontre et en a
// fait basculer 3 sur 12 le 01/12).
export const MONEY_CLOSE_FACTOR = 1.5;
export const MONEY_CLOSE_GAP = 15;
export const moneyText = (f: number | undefined) => `×${String(f ?? 2).replace(".", ",")}`;
// MONEY TIME « +20 la victoire au lieu de +10 » (Sartay 01/12 soir : « le money time est toujours trop fort, faut le diminuer
// un peu, disons simplement +20 la victoire au lieu de +10 ») : tournois lances depuis (ts.moneyBonus), toujours seulement
// si la rencontre est serree avant lui (MONEY_CLOSE_GAP). Les tournois deja lances gardent leur regle (×2, puis ×1,5).
export const MONEY_WIN_BONUS = 20;
export const moneyLabel = (p: { moneyX?: number; moneyWin?: number }) => (p.moneyWin ? `victoire +${p.moneyWin}` : moneyText(p.moneyX));
export type RencontreStatus = "todo" | "live" | "done" | "bye" | "wait";
// scaled (01/12) : points comptes au classement quand la rencontre a plus de duels que `base` (pts x base / duels).
// trio (08/12) : les 3 equipes de sa poule quand elle se joue « a 3 equipes intercalees » (voir teamsOf).
export type Rencontre = { key: string; round: number; x: string | null | undefined; y: string | null | undefined; stage: string; matches: TeamPairing[]; pts: [number, number]; wins: [number, number]; status: RencontreStatus; winner: "X" | "Y" | "DRAW" | null; begun: number | null; scaled?: { pts: [number, number]; duels: number; base: number }; trio?: string[] };
// Equipes de 2 (06/12) : les matchs d'une rencontre se jouent dans l'ordre (1 → 4) ; le match en cours = le premier ni joue, ni
// en direct conteste (duoCurrent).
// Poule de 3 equipes (08/12) : plusieurs matchs d'une rencontre peuvent se jouer en meme temps (deux terrains) : les matchs en
// cours = ceux en direct et ceux prets (duoNow) ; duoCurrent = le premier d'entre eux.
export const duoNow = (x: Rencontre): TeamPairing[] => (x.trio ? x.matches.filter((p) => p.status === "live" || (p.status === "todo" && !!p.duo?.ready)) : x.matches.filter((p) => p.status === "todo" || p.status === "live").slice(0, 1));
export const duoCurrent = (x: Rencontre): TeamPairing | null => duoNow(x)[0] ?? null;
export const scaledText = (sc: { duels: number; base: number }) => `ramené à ${sc.base} duels (×${sc.base}/${sc.duels})`;
export type TeamRound = { n: number; label: string; rencontres: Rencontre[] };
export type TeamMember = { id: string; seed: number; elo: number; pts: number; played: number; won: number; drawn: number; lost: number; late: boolean; away: boolean };
// pts = points au classement (rencontres ramenees au nombre de duels, 01/12) ; raw = points des duels joues.
export type TeamRow = { letter: string; coach: string; members: TeamMember[]; total: number; avg: number; pts: number; raw: number; played: number; won: number; drawn: number; lost: number; matchesWon: number; group: number; rank: number | null; lo: number; hi: number };
export type TeamsState = { format: TeamSettings["format"]; teams: TeamRow[]; rounds: TeamRound[]; groups: number; done: boolean; next: { round: number; wave: 1 | 2; matches: number } | null };

const awayAt = (iv: [number, number | null][], t: number) => iv.some(([f, to]) => f <= t && (to === null || to > t));
const awayNow = (iv: [number, number | null][]) => iv.some(([, to]) => to === null);
const settled = (p: TeamPairing) => p.status === "played" || p.status === "gone";
const sortByElo = (xs: TourPlayer[]) => [...xs].sort((a, b) => b.elo - a.elo || a.seed - b.seed || a.studentId.localeCompare(b.studentId));

// Les matchs d'une rencontre (voir en tete) : 1er contre 1er… puis chaque joueur en trop contre un joueur de l'autre equipe.
// ROTATION (27/11, Sartay : « pourquoi c'est toujours Mateo Van Der Kaa qui fait 2 matchs ? ») : ce « match en plus » va au
// joueur de la petite equipe qui en a le MOINS fait jusqu'ici dans le tournoi (prior) ; a egalite, le plus proche en ELO.
// Un match en plus deja joue ou commence (played : paires qui ont deja un match entre ces deux equipes) reste tel quel.
// JOUEUR EN TROP QUI TOURNE (Sartay 01/12, urgent : « pourquoi le dernier joueur, celui qui est en trop, joue toujours en
// dernier ? c'est toujours les memes qui comptent double et toujours les memes qu'on attend ») : extraCount = combien de fois
// chacun a deja ete « en trop » dans le tournoi ; le joueur en trop est celui de la grande equipe qui l'a ete le MOINS
// (a egalite le plus petit ELO, comme avant) ; les autres se rencontrent par rang d'ELO. Sans extraCount : le plus petit ELO.
export function pairUp(xs: TourPlayer[], ys: TourPlayer[], opts: { prior?: Map<string, number>; played?: Set<string>; extraCount?: (id: string) => number } = {}): { a: string; b: string; wave: 1 | 2 }[] {
  let sx = sortByElo(xs), sy = sortByElo(ys);
  const ex = opts.extraCount;
  if (ex && sx.length !== sy.length && sx.length && sy.length) {
    const bigOne = sx.length > sy.length ? sx : sy;
    const k = Math.abs(sx.length - sy.length);
    const extras = new Set([...bigOne].sort((p, q) => ex(p.studentId) - ex(q.studentId) || p.elo - q.elo || p.studentId.localeCompare(q.studentId)).slice(0, k).map((p) => p.studentId));
    const re = [...bigOne.filter((p) => !extras.has(p.studentId)), ...bigOne.filter((p) => extras.has(p.studentId))];
    if (sx.length > sy.length) sx = re; else sy = re;
  }
  const n = Math.min(sx.length, sy.length);
  const out: { a: string; b: string; wave: 1 | 2 }[] = [];
  for (let i = 0; i < n; i++) out.push({ a: sx[i].studentId, b: sy[i].studentId, wave: 1 });
  if (!n) return out;
  const xBig = sx.length > sy.length;
  const big = xBig ? sx : sy, small = xBig ? sy : sx;
  const uses = new Map(small.map((p) => [p.studentId, 1]));
  const prior = (id: string) => opts.prior?.get(id) ?? 0;
  for (const e of big.slice(n)) {
    const done = small.find((p) => opts.played?.has(pairKey(e.studentId, p.studentId)));
    const pick = done ?? [...small].sort((p, q) => uses.get(p.studentId)! - uses.get(q.studentId)! || prior(p.studentId) - prior(q.studentId) || Math.abs(p.elo - e.elo) - Math.abs(q.elo - e.elo) || q.elo - p.elo)[0];
    uses.set(pick.studentId, uses.get(pick.studentId)! + 1);
    out.push(xBig ? { a: e.studentId, b: pick.studentId, wave: 2 } : { a: pick.studentId, b: e.studentId, wave: 2 });
  }
  return out;
}

const STAGES: Record<number, string> = { 2: "Finale", 4: "1/2 finale", 8: "1/4 de finale", 16: "1/8 de finale", 32: "1/16 de finale" };
const stageOf = (lo: number, size: number) => (lo === 1 ? STAGES[size] ?? `Places 1 à ${size}` : size === 2 ? `Match pour la ${lo}e place` : `Places ${lo} à ${lo + size - 1}`);

export function teamsOf(players: TourPlayer[], matches: BmMatch[], s: TourSettings, now = Date.now()): TeamsState {
  const ts = s.team ?? readTeamSettings(null);
  const sl = ts.duo ? duoSlots(players, ts) : null; // equipes de 2 : places et remplacements (06/12 soir)
  const letters = [...new Set(players.map((p) => p.pool))].sort();
  const members = (l: string) => players.filter((p) => p.pool === l);
  // Parti sans date (settings.gone seul) : absent maintenant, sans toucher aux rencontres commencees.
  const ivOf = (id: string, p?: TourPlayer) => { const iv = ts.away[id] ?? []; return iv.length || !p?.gone ? iv : ([[Number.MAX_SAFE_INTEGER, null]] as [number, number | null][]); };
  const isAwayNow = (id: string) => awayNow(ivOf(id, players.find((p) => p.studentId === id)));
  // Les joueurs d'une equipe pour une rencontre commencee a `t` (null : pas encore commencee = ceux qui sont la).
  const membersAt = (l: string, t: number | null) => members(l).filter((p) => {
    const iv = ivOf(p.studentId, p);
    if (t === null) return !awayNow(iv);
    const late = ts.lateAt[p.studentId];
    return !(late && late > t) && !awayAt(iv, t);
  });
  const initial = (l: string) => members(l).filter((p) => !ts.lateAt[p.studentId]);
  const avg0 = (l: string) => mean(initial(l).map((p) => p.elo));
  // Points au classement (01/12) : nombre de duels de reference = la plus petite equipe au lancement.
  const sizes = letters.map((l) => initial(l).length).filter((n) => n > 0);
  const base = sizes.length ? Math.min(...sizes) : 0;
  const perDuel = (ts.perDuel || ts.format === "BRACKET") && base > 0;
  // Remplacants (26/11) : a partir de sa ronde, le remplacant prend la place du joueur parti dans les rencontres de son
  // equipe (meme ELO de depart, donc meme adversaire) ; ses points vont a cette equipe.
  const subFor = (out: string, round: number): string | null => {
    const list = ts.subs.filter((x) => x.out === out && x.round <= round).sort((p, q) => p.at - q.at);
    return list.length ? list[list.length - 1].in : null;
  };
  const subsOf = (l: string, round: number, busy: Set<string>) => members(l).flatMap((p) => {
    if (!isAwayNow(p.studentId)) return [];
    const by = subFor(p.studentId, round);
    return by && !busy.has(by) ? [{ out: p, by }] : [];
  });
  const withSubs = (l: string, xs: TourPlayer[], subs: { out: TourPlayer; by: string }[]): TourPlayer[] => {
    let list = xs;
    for (const { out, by } of subs) {
      const virt = { ...out, studentId: by, pool: l, gone: false };
      list = list.some((q) => q.studentId === out.studentId) ? list.map((q) => (q.studentId === out.studentId ? virt : q)) : [...list, virt];
    }
    return list;
  };
  const pointsOf = teamMatchPoints(players, matches, s);
  // MERCENAIRES (Sartay 30/11 : « aller chercher, dans une autre equipe, un joueur du meme ELO que l'adversaire QUI A DEJA
  // joue son match ; faire jouer ce trou en fin de round systematiquement ») — tournois lances depuis (ts.guestHoles).
  // Le joueur en trop d'une equipe plus nombreuse ne joue plus contre un joueur de l'equipe adverse qui jouerait deux fois :
  // a la FIN DE LA RONDE (plus aucun duel ordinaire a jouer ni en cours), il affronte le joueur d'une autre equipe le plus
  // proche de son ELO, libre (il a joue son match) ; ses points vont a l'equipe incomplete. Pas de renfort possible (deux
  // equipes seulement) : la regle d'avant. Le match porte une ligne GUEST (ronde, joueur en trop) : il ne compte que pour ce
  // trou, jamais comme un duel ordinaire entre ces deux joueurs.
  const guestOf = (m: BmMatch): { round: number; extra: string } | null => {
    const e = m.events.find((x) => x.kind === "GUEST");
    if (!e) return null;
    const d = (e.data ?? {}) as { round?: unknown; extra?: unknown };
    return { round: Number(d.round) || 0, extra: typeof d.extra === "string" ? d.extra : "" };
  };
  const regular = matches.filter((m) => !guestOf(m));
  const live = regular.filter((m) => matchState(m).status !== "CANCELLED");
  const guestUses = new Map<string, number>(); // matchs de renfort de chacun (pour faire tourner)
  const fixedGuests = (round: number) => {
    const out = new Map<string, string | null>();
    for (const m of matches) {
      const g = guestOf(m);
      if (!g || matchState(m).status === "CANCELLED") continue;
      const id = g.extra === m.playerAId ? m.playerBId : m.playerAId;
      if (g.round === round && g.extra) out.set(g.extra, id);
    }
    return out;
  };
  for (const m of matches) { const g = guestOf(m); if (g && matchState(m).status !== "CANCELLED") { const id = g.extra === m.playerAId ? m.playerBId : m.playerAId; guestUses.set(id, (guestUses.get(id) ?? 0) + 1); } }
  // MONEY TIME (Sartay 30/11 : « lors du dernier match de chaque round, les points rapportes a l'equipe comptent double ;
  // l'occasion de relancer une partie perdue d'avance ; sauf si le dernier match est un renfort ») — case cochee au
  // lancement (ts.moneyTime). Le dernier duel ordinaire de la rencontre : celui qui reste seul a jouer (annonce), puis, la
  // rencontre finie, celui qui s'est termine en dernier. Jamais un match de renfort. Au moins 2 duels dans la rencontre.
  const finishedAt = (id: string | null) => { const m = id ? matches.find((x) => x.id === id) : undefined; const sc = m ? m.events.filter((e) => e.kind === "SCORE").map((e) => e.at) : []; return sc.length ? Math.min(...sc) : 0; };
  const markMoney = (list: TeamPairing[]) => {
    const reg = list.filter((p) => !p.guest && p.status !== "gone" && p.status !== "bye");
    if (reg.length < 2) return;
    const open = reg.filter((p) => !settled(p));
    const money = open.length === 1 ? open[0] : open.length === 0 ? [...reg].sort((p, q) => finishedAt(q.matchId) - finishedAt(p.matchId))[0] : null;
    if (!money) return;
    if (ts.moneyClose) {
      // L'ecart AVANT le dernier duel : les autres duels, plus le match de renfort s'il etait fini a ce moment-la (ordre fixe :
      // le money time annonce ne change plus).
      const others = reg.filter((p) => p !== money);
      const moment = Math.max(0, ...others.map((p) => finishedAt(p.matchId)));
      const before = [...others, ...list.filter((p) => p.guest && settled(p) && finishedAt(p.matchId) > 0 && finishedAt(p.matchId) <= moment)];
      const gap = Math.abs(before.reduce((t, p) => t + p.pts[0], 0) - before.reduce((t, p) => t + p.pts[1], 0));
      if (gap > MONEY_CLOSE_GAP) return;
    }
    money.money = true;
    if (ts.moneyBonus) {
      // Bonus de victoire +20 au lieu de +10 (pas encore joue : rien a changer).
      money.moneyWin = MONEY_WIN_BONUS;
      if (money.mpts) money.pts = money.mpts;
      return;
    }
    const f = ts.moneyClose ? MONEY_CLOSE_FACTOR : 2;
    money.moneyX = f;
    money.pts = [Math.round(money.pts[0] * f), Math.round(money.pts[1] * f)];
  };
  const extraUses = new Map<string, number>(); // matchs en plus deja attribues (rotation, 27/11), ronde apres ronde
  const extraRoles = new Map<string, number>(); // fois « en trop » (match de renfort), ronde apres ronde (01/12, ts.rotateFrom)

  // guests : renforts de la ronde (joueur en trop → renfort ; null = aucun possible, regle d'avant ; absent = pas encore
  // choisi). probe : premier passage (on regarde la ronde sans rien compter).
  // Appels en cours et facon dont chaque renfort a ete trouve (cle : `ronde:joueur en trop`).
  const callOf = new Map<string, { ids: string[]; until: number }>();
  const howOf = new Map<string, "accepted" | "designated">();
  const readyOf = new Map<string, number>(); // renfort trouve a ce moment-la (terrains : badminton-courts.ts)
  const rencontre = (x: string | null | undefined, y: string | null | undefined, round: number, stage: string, needWinner: boolean, guests: Map<string, string | null> | null = null, probe = false): Rencontre => {
    const key = `${round}:${x ?? "?"}-${y ?? "?"}`;
    if (x === undefined || y === undefined) return { key, round, x, y, stage, matches: [], pts: [0, 0], wins: [0, 0], status: "wait", winner: null, begun: null };
    if (x === null || y === null) return { key, round, x, y, stage, matches: [], pts: [0, 0], wins: [0, 0], status: "bye", winner: x === null ? (y === null ? null : "Y") : "X", begun: null };
    const busy = new Set([...members(x), ...members(y)].map((p) => p.studentId)); // un remplacant n'est jamais de ces deux equipes
    const sx = subsOf(x, round, busy), sy = subsOf(y, round, busy);
    const xi = new Set([...members(x).map((p) => p.studentId), ...sx.map((z) => z.by)]), yi = new Set([...members(y).map((p) => p.studentId), ...sy.map((z) => z.by)]);
    const times = live.filter((m) => (xi.has(m.playerAId) && yi.has(m.playerBId)) || (yi.has(m.playerAId) && xi.has(m.playerBId))).map((m) => m.createdAt);
    const start = ts.roundStarts[String(round)];
    if (start) times.push(start);
    const begun = times.length ? Math.min(...times) : null;
    const xs = withSubs(x, membersAt(x, begun), sx), ys = withSubs(y, membersAt(y, begun), sy);
    const playedPairs = new Set(live.filter((m) => (xi.has(m.playerAId) && yi.has(m.playerBId)) || (yi.has(m.playerAId) && xi.has(m.playerBId))).map((m) => pairKey(m.playerAId, m.playerBId)));
    const rotate = ts.guestHoles && ts.rotateFrom > 0 && round >= ts.rotateFrom;
    const planned = pairUp(xs, ys, { prior: extraUses, played: playedPairs, ...(rotate ? { extraCount: (id: string) => extraRoles.get(id) ?? 0 } : {}) });
    const bigX = xs.length > ys.length;
    const pairing = (a: string, b: string, wave: 1 | 2, pool: BmMatch[], guest: boolean): TeamPairing => {
      const raw = pairingOf(a, b, pool);
      const status: PairingStatus = (isAwayNow(a) || isAwayNow(b)) && (raw.status === "todo" || raw.status === "disputed") ? "gone" : raw.status;
      const pp = raw.status === "played" && raw.matchId ? pointsOf.get(raw.matchId) : undefined;
      const pts: [number, number] = pp ? (pp.a === a ? [pp.pa, pp.pb] : [pp.pb, pp.pa]) : [0, 0];
      const mpts: [number, number] | null = pp ? (pp.a === a ? [pp.ma, pp.mb] : [pp.mb, pp.ma]) : null;
      return { a, b, wave, status, matchId: raw.matchId, sets: raw.sets, winner: status === "played" ? raw.winner : null, pts, ...(mpts ? { mpts } : {}), ...(guest ? { guest: true } : {}) };
    };
    const guestPool = ts.guestHoles ? matches.filter((m) => guestOf(m)?.round === round) : [];
    // EQUIPES DE 2 (06/12) : les 4 matchs de la rencontre, dans l'ordre, avec le scout et l'arbitre de chacun (voir DuoRoles).
    // Chaque place (J1, J2) est tenue par son joueur du moment (remplacements, duoSlots) ; un match deja lance garde ses joueurs
    // (le match entre deux titulaires successifs de ces places, chacun depuis son entree). Equipe arretee (duoOut) : ses matchs
    // pas encore lances sont perdus par forfait (« parti »).
    const dx = sl ? sl.orig(x) : [], dy = sl ? sl.orig(y) : [];
    const stopped = !!sl && (ts.duoOut[x] !== undefined || ts.duoOut[y] !== undefined);
    const duoPair = (a0: string, b0: string, n: DuoRoles["n"], scout: [string, string], ref: [string, string]): TeamPairing => {
      let best: TeamPairing | null = null, bestAt = -1;
      for (const ha of sl!.chain(x, a0)) for (const hb of sl!.chain(y, b0)) {
        const pool = regular.filter((m) => m.createdAt >= Math.max(ha.from, hb.from) && ((m.playerAId === ha.id && m.playerBId === hb.id) || (m.playerAId === hb.id && m.playerBId === ha.id)) && matchState(m).status !== "CANCELLED");
        if (!pool.length) continue;
        const at = Math.max(...pool.map((m) => m.createdAt));
        if (at > bestAt) { bestAt = at; best = pairing(ha.id, hb.id, 1, pool, false); }
      }
      const p = best ?? pairing(sl!.holder(x, a0, now), sl!.holder(y, b0, now), 1, [], false);
      const status: PairingStatus = stopped && p.status === "todo" ? "gone" : p.status;
      return { ...p, status, duo: { n, scout: sl!.holder(scout[0], scout[1], now), target: n <= 2 ? p.b : p.a, ref: sl!.holder(ref[0], ref[1], now) } };
    };
    const duoList: TeamPairing[] = dx.length >= 2 && dy.length >= 2 ? [
      duoPair(dx[0], dy[0], 1, [x, dx[1]], [y, dy[1]]),
      duoPair(dx[1], dy[1], 2, [x, dx[0]], [y, dy[0]]),
      duoPair(dx[0], dy[1], 3, [y, dy[0]], [x, dx[1]]),
      duoPair(dx[1], dy[0], 4, [y, dy[1]], [x, dx[0]]),
    ] : [];
    const list: TeamPairing[] = duoList.length ? duoList : planned.map(({ a, b, wave }) => {
      if (ts.guestHoles && wave === 2 && guests) {
        const e = bigX ? a : b;
        const g = guests.get(e);
        if (g === undefined) { const call = callOf.get(`${round}:${e}`); return { a: bigX ? e : "", b: bigX ? "" : e, wave, status: "wait" as PairingStatus, matchId: null, sets: null, winner: null, pts: [0, 0] as [number, number], guest: true, ...(call ? { call } : {}) }; }
        if (g !== null) { const how = howOf.get(`${round}:${e}`) ?? (ts.renfortCalls[`${round}:${e}`]?.accepted === g ? "accepted" : "designated"); const at = readyOf.get(`${round}:${e}`) ?? ts.renfortCalls[`${round}:${e}`]?.at; return { ...pairing(bigX ? e : g, bigX ? g : e, wave, guestPool, true), renfort: how, ...(at ? { readyAt: at } : {}) }; }
      }
      return pairing(a, b, wave, regular, false);
    });
    if (!probe) for (const p of list) if (p.wave === 2 && !p.guest) { const sm = bigX ? p.b : p.a; extraUses.set(sm, (extraUses.get(sm) ?? 0) + 1); }
    if (!probe) for (const p of list) if (p.wave === 2 && p.guest) { const e = bigX ? p.a : p.b; if (e) extraRoles.set(e, (extraRoles.get(e) ?? 0) + 1); }
    if (ts.moneyTime) markMoney(list);
    const pts: [number, number] = [list.reduce((t, p) => t + p.pts[0], 0), list.reduce((t, p) => t + p.pts[1], 0)];
    const wins: [number, number] = [list.filter((p) => p.winner === "A").length, list.filter((p) => p.winner === "B").length];
    // Une equipe sans joueur present : forfait, l'autre gagne.
    if (!list.length) return { key, round, x, y, stage, matches: [], pts, wins, status: "done", winner: xs.length ? "X" : ys.length ? "Y" : needWinner ? "X" : "DRAW", begun };
    const duels = list.filter((p) => p.status !== "bye").length;
    const scaled = perDuel && duels > base ? { pts: [Math.round((pts[0] * base) / duels), Math.round((pts[1] * base) / duels)] as [number, number], duels, base } : undefined;
    const status: RencontreStatus = list.every(settled) ? "done" : list.some((p) => p.status === "live") ? "live" : "todo";
    let winner: Rencontre["winner"] = null;
    if (status === "done") {
      winner = pts[0] !== pts[1] ? (pts[0] > pts[1] ? "X" : "Y") : wins[0] !== wins[1] ? (wins[0] > wins[1] ? "X" : "Y") : "DRAW";
      if (winner === "DRAW" && needWinner) {
        const diff = list.reduce((t, p) => t + (p.sets ?? []).reduce((u, [i, j]) => u + i - j, 0), 0);
        winner = diff ? (diff > 0 ? "X" : "Y") : avg0(x) !== avg0(y) ? (avg0(x) < avg0(y) ? "X" : "Y") : x < y ? "X" : "Y";
      }
      // Equipes de 2 : une equipe arretee perd par forfait la rencontre qui n'a rien rapporte a personne.
      if (ts.duo && winner === "DRAW") { const ox = ts.duoOut[x] !== undefined, oy = ts.duoOut[y] !== undefined; if (ox !== oy) winner = ox ? "Y" : "X"; }
    }
    return { key, round, x, y, stage, matches: list, pts, wins, status, winner, begun, ...(scaled ? { scaled } : {}) };
  };

  // Une ronde entiere (30/11, renforts) : un premier passage pour voir si la ronde est finie, puis le choix des
  // renforts (le plus proche en ELO, libre, d'une autre equipe ; un match de renfort de plus = 30 points d'ELO
  // d'ecart en plus, pour faire tourner), puis la ronde avec ses renforts.
  type RoundPair = { x: string | null | undefined; y: string | null | undefined; stage: string; need: boolean };
  const buildRound = (pairs: RoundPair[], n: number): Rencontre[] => {
    if (!ts.guestHoles) return pairs.map((p) => rencontre(p.x, p.y, n, p.stage, p.need));
    const fixed = fixedGuests(n);
    const probe = pairs.map((p) => rencontre(p.x, p.y, n, p.stage, p.need, fixed, true));
    const holes = probe.flatMap((r) => r.matches.filter((p) => p.guest && p.status === "wait").map((p) => ({ e: p.a || p.b, r })));
    const roundOpen = probe.some((r) => r.matches.some((p) => !p.guest && (p.status === "todo" || p.status === "live")));
    // RENFORT EN COURS DE RONDE (Sartay 01/12, urgent : « le 4e de l'equipe n'a jamais de joueur pour l'aider, puisqu'il a un
    // ELO faible et que les ELO faibles n'ont pas encore joue ; faut faire jouer en premier les candidats potentiels au role
    // de renfort ») : les duels des plus petits ELO passent en premier (ordre des terrains, badminton-courts.ts
    // `renfortFirst`), et l'appel part DES QU'UN des 3 meilleurs candidats (les plus proches en ELO, qu'ils aient joue ou non)
    // a fini son match de la ronde, sans attendre la fin de la ronde. Ronde finie : comme avant, n'importe qui de libre.
    if (holes.length) {
      // Occupes : tout joueur qui a encore un match a jouer dans la ronde, y compris les autres joueurs en trop (ils n'ont pas joue).
      const busy = new Set(probe.flatMap((r) => r.matches.filter((p) => !settled(p)).flatMap((p) => [p.a, p.b]).filter(Boolean)));
      const used = new Set([...fixed.values()].filter((v): v is string => !!v));
      const eloOf = (id: string) => players.find((p) => p.studentId === id)?.elo ?? 1000;
      // Fin de la ronde = la fin du dernier duel ordinaire.
      const ends = probe.flatMap((r) => r.matches.filter((p) => !p.guest).map((p) => finishedAt(p.matchId)));
      const roundEnd = ends.length ? Math.max(...ends) : now;
      const begins = probe.map((r) => r.begun).filter((v): v is number => v !== null);
      // Libre depuis quand : la fin de son duel de la ronde (pas de duel cette ronde : le debut de la ronde).
      const freeSince = (id: string): number | null => {
        const t = probe.flatMap((r) => r.matches.filter((p) => !p.guest && (p.a === id || p.b === id)).map((p) => finishedAt(p.matchId)));
        return t.length ? Math.max(...t) : begins.length ? Math.min(...begins) : null;
      };
      const invited = new Set<string>(); // un joueur n'est appele que pour un seul trou a la fois
      for (const h of [...holes].sort((p, q) => eloOf(q.e) - eloOf(p.e) || p.e.localeCompare(q.e))) {
        const key = `${n}:${h.e}`;
        const here = new Set([h.r.x, h.r.y]);
        const cost = (p: TourPlayer) => Math.abs(p.elo - eloOf(h.e)) + 30 * (guestUses.get(p.studentId) ?? 0);
        const eligible = (id: string) => { const p = players.find((q) => q.studentId === id); return !!p && !here.has(p.pool) && id !== h.e && !p.gone && !isAwayNow(id) && !used.has(id); };
        const free = (id: string) => eligible(id) && !busy.has(id);
        const byCost = (p: TourPlayer, q: TourPlayer) => cost(p) - cost(q) || p.studentId.localeCompare(q.studentId);
        // Il a repondu present (le premier) : il prend la place, s'il est toujours libre.
        const acc = ts.renfortCalls[key]?.accepted;
        if (acc && free(acc)) { fixed.set(h.e, acc); used.add(acc); howOf.set(key, "accepted"); readyOf.set(key, ts.renfortCalls[key]!.at); continue; }
        // Les 3 meilleurs candidats, libres ou pas : l'appel part quand l'un d'eux a fini son match.
        const ideal = players.filter((p) => eligible(p.studentId) && !invited.has(p.studentId)).sort(byCost).slice(0, RENFORT_CALL_SIZE);
        const ready = ideal.filter((p) => !busy.has(p.studentId)).map((p) => freeSince(p.studentId)).filter((v): v is number => v !== null && v > 0);
        if (roundOpen && !ready.length) continue; // les meilleurs candidats jouent encore : on attend
        const top = players.filter((p) => free(p.studentId) && !invited.has(p.studentId)).sort(byCost).slice(0, RENFORT_CALL_SIZE).map((p) => p.studentId);
        if (!top.length) { if (!roundOpen) fixed.set(h.e, null); continue; } // personne de libre, ronde finie : regle d'avant
        // L'appel dure RENFORT_CALL_MS a partir du moment ou le premier des meilleurs candidats a ete libre (ronde finie : au
        // plus tard la fin de la ronde).
        const start = ready.length ? Math.min(...ready, ...(roundOpen ? [] : [roundEnd])) : roundEnd;
        const until = start + RENFORT_CALL_MS;
        // Personne n'a repondu : le meilleur est designe, parmi ceux qui etaient libres a la fin de l'appel (un joueur qui finit
        // son match plus tard ne lui prend jamais la place : le designe ne change plus).
        if (now >= until) { const pick = players.filter((p) => free(p.studentId) && !invited.has(p.studentId) && (freeSince(p.studentId) ?? 0) <= until).sort(byCost)[0]?.studentId ?? top[0]; fixed.set(h.e, pick); used.add(pick); howOf.set(key, "designated"); readyOf.set(key, until); continue; }
        for (const id of top) invited.add(id);
        callOf.set(key, { ids: top, until });
      }
    }
    return pairs.map((p) => rencontre(p.x, p.y, n, p.stage, p.need, fixed));
  };

  const rounds: TeamRound[] = [];
  const places = new Map<string, { lo: number; hi: number }>();
  const groupOf = new Map<string, number>();
  let groups = 1;
  if (ts.format === "BRACKET") {
    // Tableau : tetes de serie = moyenne d'ELO au lancement ; les places vides (exempts) vont aux meilleures.
    const seeds = [...letters].sort((p, q) => avg0(q) - avg0(p) || p.localeCompare(q));
    const size = bracketSize(Math.max(2, seeds.length));
    type Slot = string | null | undefined;
    let blocks: { lo: number; slots: Slot[] }[] = [{ lo: 1, slots: seedOrder(size).map((n) => seeds[n - 1] ?? null) }];
    for (let n = 1; size >> n >= 1; n++) {
      const next: { lo: number; slots: Slot[] }[] = [];
      const list: Rencontre[] = [];
      // Toute la ronde d'abord (renforts : ils dependent des autres rencontres de la ronde), puis le tableau avance.
      const built = buildRound(blocks.flatMap((g) => { const L = g.slots.length; const out: RoundPair[] = []; for (let i = 0; i < L; i += 2) out.push({ x: g.slots[i], y: g.slots[i + 1], stage: stageOf(g.lo, L), need: true }); return out; }), n);
      let k = 0;
      for (const g of blocks) {
        const L = g.slots.length;
        for (const sl of g.slots) if (sl) places.set(sl, { lo: g.lo, hi: g.lo + L - 1 });
        const win: Slot[] = [], lose: Slot[] = [];
        for (let i = 0; i < L; i += 2) {
          const r = built[k++];
          if (r.status !== "bye" || r.x || r.y) list.push(r);
          const decided = (r.status === "done" || r.status === "bye") && r.winner;
          win.push(decided ? (r.winner === "X" ? r.x : r.y) : r.status === "bye" ? null : undefined);
          lose.push(decided ? (r.status === "bye" ? null : r.winner === "X" ? r.y : r.x) : r.status === "bye" ? null : undefined);
        }
        next.push({ lo: g.lo, slots: win }, { lo: g.lo + L / 2, slots: lose });
      }
      rounds.push({ n, label: `Tour ${n}`, rencontres: list });
      blocks = next;
      if (blocks.every((g) => g.slots.length <= 1)) break;
    }
    for (const g of blocks) if (g.slots[0]) places.set(g.slots[0], { lo: g.lo, hi: g.lo });
  } else {
    // Championnat : chacune contre chacune, dans `groups` poules d'equipes (equipe 1 → poule 1, 2 → 2…). Equipes de 2 (06/12) :
    // les poules fixees au lancement (ts.duoGroup).
    if (ts.duo) {
      groups = Math.max(1, ...letters.map((l) => (ts.duoGroup[l] ?? 0) + 1));
      letters.forEach((l) => groupOf.set(l, ts.duoGroup[l] ?? 0));
    } else {
      groups = Math.max(1, Math.min(ts.groups, Math.floor(letters.length / 2)));
      letters.forEach((l, i) => groupOf.set(l, i % groups));
    }
    // Equipes de 2 arrivees en cours de tournoi (duoLate) : hors des rondes (voir « Rattrapages » plus bas).
    const lateL = ts.duo ? letters.filter((l) => ts.duoLate[l] !== undefined).sort((p, q) => ts.duoLate[p] - ts.duoLate[q] || p.localeCompare(q)) : [];
    const per = Array.from({ length: groups }, (_, g) => roundRobin(letters.filter((l) => groupOf.get(l) === g && !lateL.includes(l))));
    const count = Math.max(0, ...per.map((r) => r.length));
    for (let n = 1; n <= count; n++) {
      const list = buildRound(per.flatMap((r, g) => (r[n - 1] ?? []).map(([x, y]) => ({ x, y, stage: groups > 1 ? `Poule ${g + 1}` : "", need: false }))), n);
      rounds.push({ n, label: `Ronde ${n}`, rencontres: list });
    }
    // POULE DE 3 EQUIPES (Sartay 08/12 : « si la poule est composee de 6 personnes, la 3e equipe de 2 doit attendre une eternite
    // avant de jouer, et les autres poules finissent trop vite ; il faut intercaler les 3 equipes d'une meme poule pour que tout
    // le monde joue a tour de role, et donner un deuxieme terrain, quitte a sacrifier les scoutings et l'arbitrage ») — tournois
    // lances depuis (ts.duoTrio). Les 3 rencontres de la poule (R1, R2, R3 : l'ordre des rondes) se jouent par moities, sur deux
    // terrains : temps 1 = R1 matchs 1 et 2 en meme temps, temps 2 = R2 matchs 1 et 2, temps 3 = R3 matchs 1 et 2, puis temps 4-6
    // = R1, R2, R3 matchs 3 et 4. L'ordre des matchs de chaque rencontre ne change pas (1 et 2, puis 3 et 4). Chaque equipe joue
    // deux temps sur trois (au plus un temps d'attente). L'equipe au repos arbitre : son J1 le match 1 (ou 3), son J2 le match 2
    // (ou 4) ; pas de scout designe (le scouting reste ouvert a tous). Un match est PRET (duo.ready) quand ses deux joueurs ont
    // fini les matchs des temps d'avant ou ils jouent ou arbitrent (pas besoin d'attendre l'autre terrain).
    if (ts.duo && ts.duoTrio && sl) for (let g = 0; g < groups; g++) {
      const trio = letters.filter((l) => groupOf.get(l) === g && !lateL.includes(l));
      if (trio.length !== 3) continue;
      const rs = rounds.filter((r) => r.n <= count).flatMap((r) => r.rencontres.filter((x) => !!x.x && !!x.y && trio.includes(x.x) && trio.includes(x.y)));
      if (rs.length !== 3 || rs.some((x) => x.matches.length !== 4 || x.matches.some((p) => !p.duo))) continue;
      const items: { p: TeamPairing; slot: number; ids: string[] }[] = [];
      rs.forEach((x, i) => {
        x.trio = [...trio];
        const rest = trio.find((l) => l !== x.x && l !== x.y)!;
        const o = sl.orig(rest);
        x.matches.forEach((p, j) => {
          const slot = j < 2 ? i + 1 : i + 4;
          const ref = o.length ? sl.holder(rest, o[Math.min(j % 2, o.length - 1)], now) : "";
          p.duo = { n: p.duo!.n, scout: "", target: "", ref, slot };
          items.push({ p, slot, ids: [p.a, p.b, ref].filter(Boolean) });
        });
      });
      const finished = (p: TeamPairing) => p.status !== "todo" && p.status !== "live";
      for (const it of items) it.p.duo!.ready = items.every((q) => q.slot >= it.slot || finished(q.p) || (!q.ids.includes(it.p.a) && !q.ids.includes(it.p.b)));
    }
    // RATTRAPAGES (06/12 soir) : une equipe arrivee en cours de tournoi (retardataire + prof) rencontre chaque equipe de sa poule,
    // hors des rondes : des qu'elle et son adversaire sont libres et qu'un terrain se libere (badminton-courts.ts duoCourts).
    if (lateL.length) {
      const n = count + 1;
      const pairs: RoundPair[] = [];
      lateL.forEach((l, i) => { const g = groupOf.get(l) ?? 0; for (const o of letters.filter((k) => groupOf.get(k) === g && k !== l && (!lateL.includes(k) || lateL.indexOf(k) < i))) pairs.push({ x: o, y: l, stage: `${groups > 1 ? `Poule ${g + 1} · ` : ""}rattrapage`, need: false }); });
      rounds.push({ n, label: "Rattrapages", rencontres: buildRound(pairs, n) });
    }
    // SUITE (07/12, Sartay : « quand les matchs sont termines, il faut que je puisse relancer la suite ») : les rencontres ajoutees
    // par le prof entre equipes qui ont fini (planDuoNext), ronde « Suite n », jouees des qu'un terrain se libere (duoCourts).
    if (ts.duo) for (const k of [...new Set(ts.duoNext.map((e) => e.n))].sort((a, b) => a - b)) {
      const n = (rounds[rounds.length - 1]?.n ?? 0) + 1;
      rounds.push({ n, label: `Suite ${k}`, rencontres: buildRound(ts.duoNext.filter((e) => e.n === k).map((e) => ({ x: e.x, y: e.y, stage: `suite ${k}`, need: false })), n) });
    }
    // FINALE des equipes de 2 (06/12, Sartay : « soit la poule est terminee, soit c'est la finale ») : quand toutes les poules
    // sont finies, les deux meilleurs premiers de poule (points, puis rencontres gagnees, puis matchs gagnes) se rencontrent.
    if (ts.duo && ts.duoFinal && groups > 1) {
      const league = rounds.flatMap((r) => r.rencontres);
      const n = (rounds[rounds.length - 1]?.n ?? 0) + 1;
      if (league.length && league.every((r) => r.status === "done" || r.status === "bye")) {
        const sc = (l: string) => { const mine = league.filter((r) => (r.x === l || r.y === l) && r.status === "done"); const sd = (r: Rencontre) => (r.x === l ? 0 : 1); return { l, pts: mine.reduce((t, r) => t + r.pts[sd(r)], 0), won: mine.filter((r) => r.winner === (sd(r) === 0 ? "X" : "Y")).length, mw: mine.reduce((t, r) => t + r.wins[sd(r)], 0) }; };
        const best = (xs: ReturnType<typeof sc>[]) => [...xs].sort((p, q) => q.pts - p.pts || q.won - p.won || q.mw - p.mw || p.l.localeCompare(q.l));
        const winners = best(Array.from({ length: groups }, (_, g) => best(letters.filter((l) => groupOf.get(l) === g && ts.duoOut[l] === undefined).map(sc))[0]).filter(Boolean));
        if (winners.length >= 2) rounds.push({ n, label: "Finale", rencontres: buildRound([{ x: winners[0].l, y: winners[1].l, stage: "Finale", need: true }], n) });
      } else rounds.push({ n, label: "Finale", rencontres: [rencontre(undefined, undefined, n, "Finale", true)] });
    }
  }

  // Equipes : points, rencontres, joueurs.
  const all = rounds.flatMap((r) => r.rencontres);
  const teams: TeamRow[] = letters.map((l) => {
    // Equipes de 2 : les remplacants de l'equipe en font partie ; un joueur qui ne tient plus de place (remplace, ou equipe arretee)
    // est « absent ».
    const ms0 = members(l);
    const ms = sl ? [...ms0, ...[...new Set(ts.duoSwaps.filter((s) => s.team === l).map((s) => s.in))].filter((id) => !ms0.some((p) => p.studentId === id)).map((id) => ({ ...(players.find((p) => p.studentId === id) ?? { studentId: id, seed: 9, elo: 1000 }), pool: l }))] : ms0;
    const holds = (id: string) => !sl || (ts.duoOut[l] === undefined && sl.now(l, now).includes(id));
    const here = ms.filter((p) => !isAwayNow(p.studentId) && holds(p.studentId));
    const mineAll = all.filter((r) => (r.x === l || r.y === l) && r.status !== "bye" && r.status !== "wait");
    // Equipes de 2 (06/12) : le classement de la poule ne compte pas la finale (elle decide des deux premieres places).
    const mine = ts.duo ? mineAll.filter((r) => r.stage !== "Finale") : mineAll;
    const side = (r: Rencontre) => (r.x === l ? 0 : 1);
    const done = mine.filter((r) => r.status === "done");
    const memberRows: TeamMember[] = sortByElo(ms).map((p) => {
      const mm = mineAll.flatMap((r) => r.matches.filter((x) => (side(r) === 0 ? x.a : x.b) === p.studentId).map((x) => ({ x, me: side(r) })));
      const played = mm.filter(({ x }) => x.status === "played");
      return {
        id: p.studentId, seed: p.seed, elo: p.elo,
        pts: mm.reduce((t, { x, me }) => t + x.pts[me], 0),
        played: played.length,
        won: played.filter(({ x, me }) => x.winner === (me === 0 ? "A" : "B")).length,
        drawn: played.filter(({ x }) => x.winner === "DRAW").length,
        lost: played.filter(({ x, me }) => x.winner === (me === 0 ? "B" : "A")).length,
        late: !!ts.lateAt[p.studentId], away: isAwayNow(p.studentId) || !holds(p.studentId),
      };
    });
    const pl = places.get(l) ?? { lo: 1, hi: letters.length };
    return {
      // Coach parti : le meilleur ELO encore present prend la couronne (le coach choisi la reprend s'il revient).
      letter: l, coach: coachOf(ts, l, here.length ? here : ms), members: memberRows,
      total: here.reduce((t, p) => t + p.elo, 0), avg: Math.round(mean(here.map((p) => p.elo))),
      pts: mine.reduce((t, r) => t + (r.scaled ?? r).pts[side(r)], 0),
      raw: mine.reduce((t, r) => t + r.pts[side(r)], 0),
      played: done.length,
      won: done.filter((r) => r.winner === (side(r) === 0 ? "X" : "Y")).length,
      drawn: done.filter((r) => r.winner === "DRAW").length,
      lost: done.filter((r) => r.winner === (side(r) === 0 ? "Y" : "X")).length,
      matchesWon: mine.reduce((t, r) => t + r.wins[side(r)], 0),
      group: groupOf.get(l) ?? 0, rank: null, lo: pl.lo, hi: pl.hi,
    };
  });
  const done = all.every((r) => r.status === "done" || r.status === "bye");
  if (ts.format === "BRACKET") {
    const order = [...teams].sort((p, q) => p.lo - q.lo || avg0(q.letter) - avg0(p.letter));
    order.forEach((t, i) => (t.rank = done ? i + 1 : t.lo === t.hi ? t.lo : null));
  } else {
    for (let g = 0; g < groups; g++) {
      const list = teams.filter((t) => t.group === g).sort((p, q) => q.pts - p.pts || q.won + q.drawn / 2 - (p.won + p.drawn / 2) || q.matchesWon - p.matchesWon || p.letter.localeCompare(q.letter));
      list.forEach((t, i) => (t.rank = i + 1));
    }
    // Equipes de 2 (06/12) : classement de CHAQUE equipe a la fin. La finale d'abord (vainqueur 1er, finaliste 2e), puis
    // poules par niveau : poule apres poule, dans l'ordre du classement de la poule ; coupe du monde : les 1ers de poule, puis
    // les 2es…, departages par les points.
    if (ts.duo && done) {
      const fin = rounds.find((r) => r.label === "Finale")?.rencontres[0];
      const top = fin && fin.status === "done" && fin.x && fin.y && fin.winner ? (fin.winner === "Y" ? [fin.y, fin.x] : [fin.x, fin.y]) : [];
      const rest = teams.filter((t) => !top.includes(t.letter)).sort((p, q) => (ts.duoMix === "LEVEL" ? p.group - q.group : 0) || (p.rank ?? 99) - (q.rank ?? 99) || q.pts - p.pts || p.letter.localeCompare(q.letter));
      [...top.map((l) => teams.find((t) => t.letter === l)!), ...rest].forEach((t, i) => { t.lo = i + 1; t.hi = i + 1; });
    }
  }
  // Prochain coup de sifflet (au temps) : la 1re ronde pas finie, sa vague 1 puis sa vague 2.
  let next: TeamsState["next"] = null;
  for (const r of rounds) {
    const open = r.rencontres.filter((x) => x.status === "todo" || x.status === "live");
    if (!open.length) { if (r.rencontres.some((x) => x.status === "wait")) break; continue; }
    const pend = (w: 1 | 2) => open.flatMap((x) => x.matches).filter((p) => p.wave === w && !settled(p)).length;
    next = pend(1) ? { round: r.n, wave: 1, matches: pend(1) } : { round: r.n, wave: 2, matches: pend(2) };
    break;
  }
  return { format: ts.format, teams, rounds, groups, done, next };
}

// Le match a-b est-il un match d'une rencontre, encore a jouer ?
// Le match a encoder entre a et b est-il un match de renfort ? Sa ronde et le joueur en trop (ligne GUEST du match).
// readyAt (01/12) : moment ou le renfort a ete trouve, garde sur la ligne GUEST (les terrains se rejouent dans le temps).
export function pendingTeamGuest(st: TeamsState, a: string, b: string): { round: number; extra: string; readyAt?: number } | null {
  const teamOf = new Map(st.teams.flatMap((t) => t.members.map((m) => [m.id, t.letter] as const)));
  for (const r of st.rounds) for (const x of r.rencontres) for (const p of x.matches) {
    if (!p.guest || !p.a || !p.b || (p.status !== "todo" && p.status !== "disputed")) continue;
    if (!((p.a === a && p.b === b) || (p.a === b && p.b === a))) continue;
    const inHere = (id: string) => teamOf.get(id) === x.x || teamOf.get(id) === x.y;
    return { round: r.n, extra: inHere(p.a) ? p.a : p.b, ...(p.readyAt ? { readyAt: p.readyAt } : {}) };
  }
  return null;
}
// Points d'un match multiplies pour l'affichage des enjeux (money time : ×2 avant le 01/12, ×1,5 depuis).
// Money time « victoire +20 » (01/12 soir) : les memes mises, avec le bonus de victoire MONEY_WIN_BONUS (scoring POINTS).
export function moneyStakes(st: TeamStakes): TeamStakes {
  if (st.scoring !== "POINTS") return st;
  const t = st.target || 11, r = (n: number) => Math.round(n);
  return { ...st, win: [r((t + MONEY_WIN_BONUS) * st.coef), st.win[1]], lose: [st.lose[0], r((t + MONEY_WIN_BONUS) * st.coefOpp)], draw: st.draw ? [r((MONEY_WIN_BONUS / 2) * st.coef), r((MONEY_WIN_BONUS / 2) * st.coefOpp)] : null, bonus: MONEY_WIN_BONUS };
}
export const scaleStakes = (st: TeamStakes, f: number): TeamStakes => ({ ...st, win: [Math.round(st.win[0] * f), Math.round(st.win[1] * f)], lose: [Math.round(st.lose[0] * f), Math.round(st.lose[1] * f)], draw: st.draw ? [Math.round(st.draw[0] * f), Math.round(st.draw[1] * f)] : null, base: st.base * f, coef: st.coef * f, coefOpp: st.coefOpp * f });
// L'appel aux renforts ou je suis invite (le plus urgent d'abord) : la ronde, le joueur en trop, l'equipe qui manque d'un
// joueur et son adversaire, jusqu'a quand.
export type RenfortCall = { round: number; extra: string; team: string; until: number; ids: string[] };
export function renfortCallFor(st: TeamsState, id: string, now = Date.now()): RenfortCall | null {
  const teamOf = new Map(st.teams.flatMap((t) => t.members.map((m) => [m.id, t.letter] as const)));
  for (const r of st.rounds) for (const x of r.rencontres) for (const p of x.matches) {
    if (!p.guest || p.status !== "wait" || !p.call || !p.call.ids.includes(id) || now > p.call.until) continue;
    const extra = p.a || p.b;
    const team = teamOf.get(extra) === x.x ? x.y : x.x;
    if (team) return { round: r.n, extra, team, until: p.call.until, ids: p.call.ids };
  }
  return null;
}
export function pendingTeamPairing(st: TeamsState, a: string, b: string): boolean {
  return st.rounds.some((r) => r.rencontres.some((x) => x.matches.some((p) => ((p.a === a && p.b === b) || (p.a === b && p.b === a)) && (p.status === "todo" || p.status === "disputed"))));
}

// Ce que voit un joueur : son equipe, son prochain match (ou le match en cours), la rencontre et la ronde.
// held (01/12) : sa rencontre de la ronde suivante est connue, mais les equipes avancent ensemble (ronde par ronde).
export type TeamMine = { team: TeamRow; round: TeamRound | null; rencontre: Rencontre | null; pairing: TeamPairing | null; side: 0 | 1; waiting: boolean; resting: boolean; finished: boolean; sub?: boolean; held?: boolean };
// early (01/12 16h) : ce duel d'une ronde suivante a recu un terrain en avance (badminton-courts.ts) : il se joue maintenant.
export function teamMineOf(st: TeamsState, studentId: string, early?: (a: string, b: string) => boolean): TeamMine | null {
  const team = st.teams.find((t) => t.members.some((m) => m.id === studentId));
  if (!team) return null;
  // RONDE PAR RONDE (Sartay 01/12 : « fais jouer les matchs de ronde en ronde, que toutes les equipes soient au meme niveau ») :
  // une rencontre d'une ronde apres la ronde en cours (st.next) attend que toutes les equipes aient fini la ronde en cours.
  const later = (r: TeamRound) => !!st.next && r.n > st.next.round;
  // Remplacant (26/11) : un match a jouer pour une AUTRE equipe passe d'abord (il a deja joue le sien dans cette ronde).
  for (const r of st.rounds) for (const x of r.rencontres) {
    if (later(r)) continue;
    if (x.x === team.letter || x.y === team.letter || (x.status !== "todo" && x.status !== "live")) continue;
    const p = x.matches.find((m) => (m.a === studentId || m.b === studentId) && !settled(m));
    if (!p) continue;
    const side: 0 | 1 = p.a === studentId ? 0 : 1;
    const host = st.teams.find((t) => t.letter === (side === 0 ? x.x : x.y));
    if (host) return { team: host, round: r, rencontre: x, pairing: p, side, waiting: false, resting: false, finished: false, sub: true };
  }
  for (const r of st.rounds) for (const x of r.rencontres) {
    if (x.x !== team.letter && x.y !== team.letter) continue;
    const side: 0 | 1 = x.x === team.letter ? 0 : 1;
    if (x.status === "wait") return { team, round: r, rencontre: x, pairing: null, side, waiting: true, resting: false, finished: false };
    // Equipe au repos pendant une ronde qui se joue encore : on le dit (pas le match de la ronde suivante, dont
    // l'adversaire joue peut-etre en ce moment).
    if (x.status === "bye") {
      if (r.rencontres.some((y) => y.status === "todo" || y.status === "live")) return { team, round: r, rencontre: x, pairing: null, side, waiting: false, resting: true, finished: false };
      continue;
    }
    const p = x.matches.find((m) => (side === 0 ? m.a : m.b) === studentId && !settled(m));
    if (p && later(r) && !(p.status === "live" || early?.(p.a, p.b))) return { team, round: r, rencontre: x, pairing: null, side, waiting: false, resting: false, finished: false, held: true };
    if (p) return { team, round: r, rencontre: x, pairing: p, side, waiting: false, resting: false, finished: false };
  }
  // Plus rien a jouer : son equipe joue encore (ou se repose) dans la ronde en cours, ou tout est fini.
  const cur = st.next ? st.rounds.find((r) => r.n === st.next!.round) ?? null : null;
  const here = cur?.rencontres.find((x) => x.x === team.letter || x.y === team.letter) ?? null;
  return { team, round: cur, rencontre: here, pairing: null, side: here?.y === team.letter ? 1 : 0, waiting: false, resting: !!cur && (!here || here.status === "bye"), finished: !st.next };
}

// EQUIPES DE 2 (06/12) : ce que voit un joueur. La rencontre de son equipe en cours (la premiere pas finie dans l'ordre des
// rondes ; une rencontre d'une ronde suivante attend la fin de la ronde en cours, sauf si elle a deja commence ou recu un
// terrain : early), le match en cours de cette rencontre et SON role dans ce match (jouer, scouter, arbitrer), et son prochain
// match a jouer dans la rencontre.
export type DuoRole = "play" | "scout" | "ref" | null;
// Poule de 3 equipes (08/12) : turn = il attend son tour (son prochain match n'est pas encore pret) ; outside = il arbitre une
// rencontre des deux autres equipes de sa poule.
export type DuoMine = { team: TeamRow; round: TeamRound | null; rencontre: Rencontre | null; side: 0 | 1; current: TeamPairing | null; role: DuoRole; next: TeamPairing | null; waiting: boolean; resting: boolean; held: boolean; finished: boolean; turn?: boolean; outside?: boolean };
export function duoMineOf(st: TeamsState, id: string, early?: (a: string, b: string) => boolean): DuoMine | null {
  // Son equipe : celle ou il tient une place maintenant (remplacements, 06/12 soir), sinon celle de son inscription.
  const team = st.teams.find((t) => t.members.some((m) => m.id === id && !m.away)) ?? st.teams.find((t) => t.members.some((m) => m.id === id));
  if (!team) return null;
  const base = { team, current: null, role: null, next: null, waiting: false, resting: false, held: false, finished: false } as const;
  const list = st.rounds.flatMap((r) => r.rencontres.filter((x) => x.x === team.letter || x.y === team.letter).map((x) => ({ r, x })));
  const sideOf = (x: Rencontre): 0 | 1 => (x.x === team.letter ? 0 : 1);
  const open = (x: Rencontre) => x.status === "todo" || x.status === "live";
  const view = ({ r, x }: { r: TeamRound; x: Rencontre }): DuoMine => {
    const side = sideOf(x);
    const current = duoCurrent(x);
    const next = x.matches.find((p) => (p.status === "todo" || p.status === "live") && (side === 0 ? p.a : p.b) === id) ?? null;
    const role: DuoRole = !current ? null : current.a === id || current.b === id ? "play" : current.duo?.scout === id ? "scout" : current.duo?.ref === id ? "ref" : null;
    return { ...base, round: r, rencontre: x, side, current, role, next };
  };
  // Poule de 3 equipes (08/12, voir teamsOf) tant qu'elle se joue : son match pret (a jouer), sinon le match pret qu'il arbitre,
  // sinon une autre rencontre commencee (rattrapage…), sinon son prochain match (il attend son tour).
  const pool = st.rounds.flatMap((r) => r.rencontres.filter((x) => !!x.trio?.includes(team.letter)).map((x) => ({ r, x })));
  if (pool.some(({ x }) => open(x))) {
    const ready = pool.flatMap(({ r, x }) => duoNow(x).map((p) => ({ r, x, p })));
    const play = ready.find(({ p }) => p.a === id || p.b === id);
    if (play) return { ...base, round: play.r, rencontre: play.x, side: sideOf(play.x), current: play.p, role: "play", next: play.p };
    const ref = ready.find(({ p }) => p.duo?.ref === id);
    if (ref) return { ...base, round: ref.r, rencontre: ref.x, side: 0, current: ref.p, role: "ref", outside: ref.x.x !== team.letter && ref.x.y !== team.letter };
    const other = list.filter(({ x }) => !x.trio && open(x));
    const busy = other.find(({ x }) => x.matches.some((p) => p.status !== "todo" && p.status !== "gone")) ?? other.find(({ x }) => { const c = duoCurrent(x); return !!c && !!early?.(c.a, c.b); });
    if (busy) return view(busy);
    const mine = pool.flatMap(({ r, x }) => x.matches.filter((p) => (p.status === "todo" || p.status === "live") && (p.a === id || p.b === id)).map((p) => ({ r, x, p }))).sort((u, v) => (u.p.duo?.slot ?? 0) - (v.p.duo?.slot ?? 0))[0];
    if (mine) return { ...base, round: mine.r, rencontre: mine.x, side: sideOf(mine.x), current: duoCurrent(mine.x), role: null, next: mine.p, turn: true };
    return { ...base, round: null, rencontre: null, side: 0 };
  }
  // Une rencontre deja commencee, puis une rencontre qui a recu un terrain (rattrapage, ronde suivante en avance).
  const begun = list.find(({ x }) => open(x) && x.matches.some((p) => p.status !== "todo" && p.status !== "gone"));
  if (begun) return view(begun);
  const onCourt = list.find(({ x }) => { const c = open(x) ? duoCurrent(x) : null; return !!c && !!early?.(c.a, c.b); });
  if (onCourt) return view(onCourt);
  for (const it of list) {
    const { r, x } = it;
    if (x.status === "done") continue;
    if (x.status === "wait") return { ...base, round: r, rencontre: x, side: sideOf(x), waiting: true };
    if (x.status === "bye") { if (r.rencontres.some((y) => y.status === "todo" || y.status === "live")) return { ...base, round: r, rencontre: x, side: sideOf(x), resting: true }; continue; }
    const v = view(it);
    if (st.next && r.n > st.next.round) return { ...v, current: null, role: null, held: true };
    return v;
  }
  const cur = st.next ? st.rounds.find((r) => r.n === st.next!.round) ?? null : null;
  const here = cur?.rencontres.find((x) => x.x === team.letter || x.y === team.letter) ?? null;
  return { ...base, round: cur, rencontre: here, side: here?.y === team.letter ? 1 : 0, resting: !!cur && (!here || here.status === "bye"), finished: !st.next };
}

// Chrono en cours (au temps) : fin prevue, s'il tourne.
export const runningTimer = (ts: TeamSettings | null | undefined, now = Date.now()): TeamTimer | null => (ts?.timer && !ts.timer.stoppedAt && ts.timer.endsAt > now - 10 * 60_000 ? ts.timer : null);
export const teamFormatText = (s: TourSettings, teams: number) => {
  const ts = s.team ?? readTeamSettings(null);
  if (ts.duo) {
    const g = Math.max(1, ...Object.values(ts.duoGroup).map((v) => v + 1));
    return `${teams} équipes de 2 · ${g > 1 ? `${g} poules ${ts.duoMix === "WORLD" ? "« coupe du monde »" : "par niveau"}${ts.duoFinal ? " + finale" : ""}` : "une poule"} · ${s.sets === 1 ? "1 set" : s.sets === 2 ? "2 sets" : "2 sets gagnants"} de ${s.points} points${s.deuce ? ", 2 points d'écart" : ""} · handicap`;
  }
  const fmt = ts.format === "BRACKET" ? "tableau" : ts.groups > 1 && teams >= 4 ? `championnat en ${Math.min(ts.groups, Math.floor(teams / 2))} poules` : "championnat";
  const play = ts.mode === "TIME" ? `matchs de ${ts.minutes} min au chrono` : `${s.sets === 1 ? "1 set" : s.sets === 2 ? "2 sets" : "2 sets gagnants"} de ${s.points} points${s.deuce ? ", 2 points d'écart" : ""}`;
  return `${teams} équipes · ${fmt} · ${play}`;
};

// ===== Remplacant d'un joueur parti (Sartay 26/11 : « un joueur d'une autre poule, du meme niveau, peut-il le remplacer ?
// il faut quelqu'un qui n'est pas dans la meme partie du tableau, et qui a deja joue son match, pour ne pas l'attendre ») =====
// round : la ronde a partir de laquelle il remplace (la 1re ronde de l'equipe pas encore finie) ; candidats : ni de cette
// equipe ni de son adversaire, present, dans une autre partie du tableau (places possibles qui ne se croisent pas) ou une
// autre poule d'equipes, pas deja remplacant ; ceux qui ont deja joue leur match de la ronde d'abord, puis l'ELO le plus proche.
export type SubCandidate = { id: string; team: string; elo: number; played: boolean };
export function subCandidates(st: TeamsState, players: TourPlayer[], subs: TeamSub[], out: string): { round: number | null; current: string | null; list: SubCandidate[] } {
  const me = players.find((p) => p.studentId === out);
  if (!me) return { round: null, current: null, list: [] };
  const l = me.pool;
  const host = st.teams.find((t) => t.letter === l);
  let round: number | null = null, opp: string | null | undefined = null;
  for (const r of st.rounds) {
    const x = r.rencontres.find((y) => (y.x === l || y.y === l) && y.status !== "done" && y.status !== "bye");
    if (x) { round = r.n; opp = x.x === l ? x.y : x.x; break; }
  }
  const mine = [...subs].filter((x) => x.out === out).sort((p, q) => p.at - q.at);
  const current = mine.length ? mine[mine.length - 1].in : null;
  if (round === null || !host) return { round, current, list: [] };
  const taken = new Set(subs.filter((x) => x.out !== out).map((x) => x.in).filter((x): x is string => !!x));
  const rr = st.rounds.find((r) => r.n === round);
  const pendingIn = (id: string) => (rr?.rencontres ?? []).some((x) => x.matches.some((m) => (m.a === id || m.b === id) && m.status !== "played" && m.status !== "gone"));
  // Jamais quelqu'un qui a deja joue contre un joueur de l'equipe adverse : leur ancien match serait repris comme s'il etait
  // celui de la rencontre (un meme duel ne se joue qu'une fois dans le tournoi).
  const oppIds = new Set(st.teams.find((t) => t.letter === opp)?.members.map((m) => m.id) ?? []);
  const met = new Set(st.rounds.flatMap((r) => r.rencontres.flatMap((x) => x.matches.filter((m) => m.status !== "todo" && m.status !== "gone").flatMap((m) => (oppIds.has(m.a) ? [m.b] : oppIds.has(m.b) ? [m.a] : [])))));
  const list: SubCandidate[] = [];
  for (const t of st.teams) {
    if (t.letter === l || t.letter === opp) continue;
    if (st.format === "BRACKET" ? !(t.hi < host.lo || t.lo > host.hi) : st.groups > 1 && t.group === host.group) continue;
    for (const m of t.members) if (!m.away && !taken.has(m.id) && !met.has(m.id)) list.push({ id: m.id, team: t.letter, elo: m.elo, played: !pendingIn(m.id) });
  }
  list.sort((p, q) => Number(q.played) - Number(p.played) || Math.abs(p.elo - me.elo) - Math.abs(q.elo - me.elo));
  return { round, current, list };
}

// ===== « Pret » avant un match au temps (26/11, voir TeamReady) =====
// La ronde / vague du prochain coup de sifflet, ses joueurs attendus (matchs pas encore joues, partis exclus, remplacants
// compris) et ceux qui ont dit « pret ». null : pas au temps, rien a lancer, ou le chrono de cette vague tourne deja.
export type ReadyState = { round: number; wave: 1 | 2; expected: string[]; ready: string[] };
export function readyState(st: TeamsState, ts: TeamSettings, now = Date.now()): ReadyState | null {
  if (ts.mode !== "TIME" || !st.next) return null;
  const { round, wave } = st.next;
  const run = runningTimer(ts, now);
  if (run && run.round === round && run.wave === wave) return null;
  const r = st.rounds.find((x) => x.n === round);
  const expected = [...new Set((r?.rencontres ?? []).flatMap((x) => x.matches.filter((m) => m.wave === wave && m.status === "todo").flatMap((m) => [m.a, m.b])))];
  if (!expected.length) return null;
  const ids = ts.ready && ts.ready.round === round && ts.ready.wave === wave ? ts.ready.ids : [];
  return { round, wave, expected, ready: expected.filter((id) => ids.includes(id)) };
}
