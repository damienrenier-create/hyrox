// Classement ELO du badminton (Sartay 03/11). Module PUR (importable cote client). Regles :
// - tout le monde part a 1000 (« c'est okay ») ;
// - un match compte s'il a un score et n'est ni conteste, ni annule, ni encore en direct : signe ou pas (« un match non
//   conteste compte, pas la peine qu'il soit signe ») ; un match LIBRE (hors cours) seulement une fois officiel : atteste
//   par 2 autres eleves, ou valide par un prof (isOfficial, src/lib/badminton.ts) ;
// - match d'un CHAMPIONNAT A HANDICAP (09/11) : le handicap a ramene les chances a 50/50, donc esperance ½ quel que soit
//   l'ecart de classement (gagner en remontant son handicap rapporte comme une victoire contre un egal) ;
// - formule ELO classique : score attendu = 1 / (1 + 10^((Rb − Ra) / 400)) ; victoire 1, egalite 0,5, defaite 0 ;
// - K = 40 sur les 10 premiers matchs d'un eleve (son classement se place vite), puis 20 (plus stable) ;
// - ecart au score : ×1 pour un match serre, jusqu'a ×1,5 a 16 points d'ecart ou plus (un 21-5) ;
// - « provisoire » tant qu'un eleve a moins de 5 matchs ;
// - MISE DE CERTITUDE (26/11 soir, src/lib/badminton-constraints.ts) : les points gagnes OU perdus par un joueur sont
//   multiplies par sa mise (0 = ×0,8 … 2 = ×1 … 5 = ×1,7) ; chaque joueur a la sienne ; match a HANDICAP (contrainte de la
//   lecon) : esperance ½, comme au championnat a handicap ;
// - RENFORT (30/11, tournoi par equipes) : le joueur venu d'une autre equipe boucher le trou d'une equipe incomplete gagne
//   25 % de points d'ELO EN PLUS s'il gagne ce match (Sartay : « motivons le renfort avec un petit bonus d'ELO » ; « annonce
//   25 % de bonus ») : ce que la victoire lui rapporte, x1,25 ;
// - recalcule a chaque affichage dans l'ordre des matchs : rien n'est stocke, une correction ou une contestation se
//   repercute toute seule ;
// - un seul classement pour toutes les classes (inter-classes) ; l'eleve le voit dans l'onglet « Classement » de son
//   espace (pas sur chaque match), d'abord son groupe de cours.
import { swapSets, type BmResult, type BmSet } from "@/lib/badminton";
import { THEME_ELO_WEIGHT } from "@/lib/badminton-themes";
import { betMult, type BmBets } from "@/lib/badminton-constraints";

export const ELO_START = 1000;
export const ELO_PROVISIONAL_GAMES = 5;
const K_NEW = 40;
const K_SETTLED = 20;
export const K_NEW_GAMES = 10;
const MARGIN_FULL = 16;
export const RENFORT_BONUS = 0.25; // part des points gagnes en plus (25 %)
export const RENFORT_BONUS_TEXT = "+25 %";

// even : match a handicap ; themed (24/11) : match a theme, compte pour THEME_ELO_WEIGHT d'un match, sans l'ecart au score.
// renfort (30/11) : le cote du renfort d'un tournoi par equipes (bonus s'il gagne).
// a2 / b2 (11/12) : DOUBLE, les partenaires de A et de B (src/lib/badminton-tournament.ts doubles).
export type EloGame = { matchId: string; at: number; a: string; b: string; sets: BmSet[]; result: BmResult; even?: boolean; themed?: boolean; bets?: BmBets | null; renfort?: "A" | "B" | null; a2?: string | null; b2?: string | null };
export type EloStep = { matchId: string; at: number; opponentId: string; outcome: "W" | "D" | "L"; sets: BmSet[]; before: number; after: number; even?: boolean; themed?: boolean; bet?: number | null; bonus?: number; doubles?: boolean };
export type EloEntry = { id: string; rating: number; games: number; won: number; draws: number; lost: number; provisional: boolean; steps: EloStep[] };

// Score attendu de A contre B (formule ELO classique) et K d'un joueur selon son nombre de matchs deja comptes.
export const expectedScore = (ra: number, rb: number) => 1 / (1 + 10 ** ((rb - ra) / 400));
export const kFactor = (games: number) => (games < K_NEW_GAMES ? K_NEW : K_SETTLED);
// « ELO de forme » (Sartay 30/11, pour COMPOSER les equipes seulement) : l'ELO + la moitie de ce que l'eleve a gagne ou perdu
// sur ses 5 derniers matchs (un eleve qui progresse vite est sous-cote par son ELO). L'ELO officiel ne change pas.
export const FORM_GAMES = 5;
export function formElo(e: { rating: number; steps: { before: number }[] } | undefined, fallback: number): number {
  if (!e) return fallback;
  const s = e.steps.slice(-FORM_GAMES);
  return s.length ? e.rating + 0.5 * (e.rating - s[0].before) : e.rating;
}
// ELO encore incertain : moins de 10 matchs au classement (la ou le K vaut encore 40).
export const eloUnsure = (games: number) => games < K_NEW_GAMES;

export function marginFactor(r: BmResult): number {
  if (r.winner === "DRAW") return 1;
  return 1 + Math.min(MARGIN_FULL, Math.abs(r.points[0] - r.points[1])) / (2 * MARGIN_FULL);
}

// start (13/11, championnat a handicap) : ELO et nombre de matchs de depart de certains joueurs (sinon 1000 et 0).
export function computeElo(games: EloGame[], start?: Map<string, { rating: number; games: number }>): Map<string, EloEntry> {
  const out = new Map<string, EloEntry>();
  const get = (id: string) => {
    let e = out.get(id);
    if (!e) { const s0 = start?.get(id); out.set(id, (e = { id, rating: s0?.rating ?? ELO_START, games: s0?.games ?? 0, won: 0, draws: 0, lost: 0, provisional: (s0?.games ?? 0) < ELO_PROVISIONAL_GAMES, steps: [] })); }
    return e;
  };
  for (const g of [...games].sort((x, y) => x.at - y.at)) {
    if (g.a === g.b) continue;
    // DOUBLE (11/12, Sartay : « handicap en fonction de la somme ELO de l equipe ») : chacun des 4 joueurs gagne ou perd selon
    // SON K ; esperance = moyenne des deux equipes (½ avec handicap) ; ecart au score comme en simple ; pas de mise ni de renfort.
    if (g.a2 && g.b2) {
      const ids = [g.a, g.a2, g.b, g.b2];
      if (new Set(ids).size < 4) continue;
      const [A1, A2, B1, B2] = ids.map(get);
      const expectA = g.even ? 0.5 : expectedScore((A1.rating + A2.rating) / 2, (B1.rating + B2.rating) / 2);
      const scoreA = g.result.winner === "A" ? 1 : g.result.winner === "DRAW" ? 0.5 : 0;
      const m = g.themed ? 1 : marginFactor(g.result);
      const w = g.themed ? THEME_ELO_WEIGHT : 1;
      const outA = scoreA === 1 ? "W" : scoreA === 0 ? "L" : "D";
      const outB = scoreA === 1 ? "L" : scoreA === 0 ? "W" : "D";
      const flags = { ...(g.even ? { even: true } : {}), ...(g.themed ? { themed: true } : {}), doubles: true };
      const moves = ([[A1, outA, scoreA - expectA, g.b, g.sets], [A2, outA, scoreA - expectA, g.b, g.sets], [B1, outB, expectA - scoreA, g.a, swapSets(g.sets)], [B2, outB, expectA - scoreA, g.a, swapSets(g.sets)]] as const).map(([p, o, d, opp, sets]) => ({ p, o, opp, sets, after: p.rating + kFactor(p.games) * w * m * d }));
      for (const x of moves) {
        x.p.steps.push({ matchId: g.matchId, at: g.at, opponentId: x.opp, outcome: x.o, sets: [...x.sets], before: x.p.rating, after: x.after, ...flags });
        x.p.rating = x.after;
        x.p.games++;
        if (x.o === "W") x.p.won++;
        else if (x.o === "L") x.p.lost++;
        else x.p.draws++;
        x.p.provisional = x.p.games < ELO_PROVISIONAL_GAMES;
      }
      continue;
    }
    const A = get(g.a);
    const B = get(g.b);
    const expectA = g.even ? 0.5 : expectedScore(A.rating, B.rating);
    const scoreA = g.result.winner === "A" ? 1 : g.result.winner === "DRAW" ? 0.5 : 0;
    const m = g.themed ? 1 : marginFactor(g.result);
    const w = g.themed ? THEME_ELO_WEIGHT : 1;
    const kA = kFactor(A.games) * w;
    const kB = kFactor(B.games) * w;
    const gainA = kA * m * (scoreA - expectA) * betMult(g.bets?.[0]), gainB = kB * m * (1 - scoreA - (1 - expectA)) * betMult(g.bets?.[1]);
    const bonusA = g.renfort === "A" && scoreA === 1 ? gainA * RENFORT_BONUS : 0, bonusB = g.renfort === "B" && scoreA === 0 ? gainB * RENFORT_BONUS : 0;
    const afterA = A.rating + gainA + bonusA;
    const afterB = B.rating + gainB + bonusB;
    const outA = scoreA === 1 ? "W" : scoreA === 0 ? "L" : "D";
    const outB = scoreA === 1 ? "L" : scoreA === 0 ? "W" : "D";
    const flags = { ...(g.even ? { even: true } : {}), ...(g.themed ? { themed: true } : {}) };
    A.steps.push({ matchId: g.matchId, at: g.at, opponentId: g.b, outcome: outA, sets: g.sets, before: A.rating, after: afterA, ...flags, ...(g.bets?.[0] != null ? { bet: g.bets[0] } : {}), ...(bonusA ? { bonus: bonusA } : {}) });
    B.steps.push({ matchId: g.matchId, at: g.at, opponentId: g.a, outcome: outB, sets: swapSets(g.sets), before: B.rating, after: afterB, ...flags, ...(g.bets?.[1] != null ? { bet: g.bets[1] } : {}), ...(bonusB ? { bonus: bonusB } : {}) });
    for (const [p, o, r] of [[A, outA, afterA], [B, outB, afterB]] as const) {
      p.rating = r;
      p.games++;
      if (o === "W") p.won++;
      else if (o === "L") p.lost++;
      else p.draws++;
      p.provisional = p.games < ELO_PROVISIONAL_GAMES;
    }
  }
  return out;
}

// Classement : ELO decroissant, puis le plus de matchs.
export const rankElo = <T extends { rating: number; games: number }>(list: T[]): T[] => [...list].sort((a, b) => b.rating - a.rating || b.games - a.games);
export const fmtElo = (r: number) => String(Math.round(r));
export const fmtDelta = (before: number, after: number) => { const d = Math.round(after - before); return d > 0 ? `+${d}` : d < 0 ? `−${-d}` : "±0"; };
