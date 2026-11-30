// ARBITRE-COACH (Sartay 30/11 : « a la fin de son match, l'eleve recoit un match a arbitrer / coacher puis, a la fin de
// l'arbitrage, doit donner une ou plusieurs pistes d'amelioration a chaque joueur parmi une liste de propositions »).
// Contrainte de la lecon (settings.coachTips = { on, since }) : pour chaque match qu'il a ARBITRE et dont le score a ete
// donne apres l'activation, l'arbitre (eleve) choisit au moins une piste pour chacun des deux joueurs. Une ligne TIPS du
// journal par joueur (targetId = le joueur, data = { ids }) ; on n'efface rien : la derniere ligne d'un arbitre pour un
// joueur fait foi. Le joueur voit les pistes qu'il a recues ; l'arbitre, celles qu'il a donnees ; le prof, toutes.
// Module PUR.
import type { BmMatch } from "@/lib/badminton";

export type TipId = "LONG" | "SHORT" | "SERVE" | "PRECISION" | "RULES" | "LINES" | "START" | "TECHNIQUE" | "FIGHT" | "STRATEGY" | "AGGRESSION";
// Les propositions de Sartay, mot pour mot (`text`) ; `you` : la meme, adressee au joueur ; `short` : pour les tableaux du prof.
export const TIPS: { id: TipId; text: string; you: string; short: string }[] = [
  { id: "LONG", text: "Améliorer son jeu long", you: "Améliore ton jeu long", short: "jeu long" },
  { id: "SHORT", text: "Améliorer son jeu court", you: "Améliore ton jeu court", short: "jeu court" },
  { id: "SERVE", text: "Améliorer ses services", you: "Améliore tes services", short: "services" },
  { id: "PRECISION", text: "Améliorer sa précision (trop de balles out)", you: "Améliore ta précision (trop de balles out)", short: "précision" },
  { id: "RULES", text: "Améliorer sa connaissance des règles", you: "Améliore ta connaissance des règles", short: "règles" },
  { id: "LINES", text: "Améliorer sa visualisation (repères des lignes)", you: "Améliore ta visualisation (repères des lignes)", short: "visualisation" },
  { id: "START", text: "Améliorer son placement de début de partie (au service ou en réception)", you: "Améliore ton placement de début de partie (au service ou en réception)", short: "placement" },
  { id: "TECHNIQUE", text: "Améliorer sa technique (frappes pas assez puissantes, trop souvent ratées)", you: "Améliore ta technique (frappes pas assez puissantes, trop souvent ratées)", short: "technique" },
  { id: "FIGHT", text: "Améliorer sa combativité (l'œil du tigre)", you: "Améliore ta combativité (l'œil du tigre)", short: "combativité" },
  { id: "STRATEGY", text: "Améliorer sa stratégie (les choix posés)", you: "Améliore ta stratégie (les choix posés)", short: "stratégie" },
  { id: "AGGRESSION", text: "Améliorer son agressivité (intensité des coups)", you: "Améliore ton agressivité (intensité des coups)", short: "agressivité" },
];
const IDS = new Set<string>(TIPS.map((t) => t.id));
export const tipOf = (id: string) => TIPS.find((t) => t.id === id) ?? null;
export function readTipIds(raw: unknown): TipId[] {
  const l = (raw as { ids?: unknown } | null)?.ids;
  return Array.isArray(l) ? [...new Set(l.filter((x): x is TipId => typeof x === "string" && IDS.has(x)))] : [];
}

// Reglage de la lecon : depuis quand l'arbitre doit donner ses pistes (null = contrainte pas cochee).
export function readCoachTips(settings: unknown): { since: number } | null {
  const o = (settings as { coachTips?: { on?: unknown; since?: unknown } } | null)?.coachTips;
  return o && o.on === true ? { since: Number(o.since) || 0 } : null;
}

// Les pistes d'un match : la derniere ligne de chaque arbitre pour chaque joueur.
export type MatchTips = { by: string; target: string; ids: TipId[]; at: number }[];
export function tipsOfMatch(m: Pick<BmMatch, "events">): MatchTips {
  const last = new Map<string, MatchTips[number]>();
  for (const e of [...m.events].filter((x) => x.kind === "TIPS" && x.targetId).sort((x, y) => x.at - y.at)) {
    last.set(`${e.authorId}|${e.targetId}`, { by: e.authorId, target: e.targetId as string, ids: readTipIds(e.data), at: e.at });
  }
  return [...last.values()].filter((t) => t.ids.length > 0);
}
// L'arbitre doit-il encore donner ses pistes pour ce match ? Il l'a arbitre (pas joue), le score est donne (ni en direct, ni
// annule) depuis l'activation de la contrainte, et il manque ses pistes pour au moins un des deux joueurs.
export function tipsDue(m: BmMatch, refereeId: string, since: number, status: string): boolean {
  if (m.createdById !== refereeId || m.playerAId === refereeId || m.playerBId === refereeId) return false;
  if (status === "LIVE" || status === "CANCELLED") return false;
  const scored = m.events.filter((e) => e.kind === "SCORE").sort((x, y) => x.at - y.at)[0];
  if (!scored || scored.at < since) return false;
  const mine = tipsOfMatch(m).filter((t) => t.by === refereeId);
  return !mine.some((t) => t.target === m.playerAId) || !mine.some((t) => t.target === m.playerBId);
}
