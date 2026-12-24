import { WodTemplate } from "./core/types";
import { PyramideClassique } from "./templates/pyramide";
import { FeteForaine } from "./templates/fete-foraine";
import { LevelWod } from "./templates/level";
import { HyroxWod } from "./templates/hyrox";
import { AmrapWod } from "./templates/amrap";
import { BadmintonWod } from "./templates/badminton";
import { BaseballWod, VolleyWod } from "./templates/sport";

const templates: Record<string, WodTemplate> = {
  [PyramideClassique.id]: PyramideClassique,
  [FeteForaine.id]: FeteForaine,
  [LevelWod.id]: LevelWod,
  [HyroxWod.id]: HyroxWod,
  [AmrapWod.id]: AmrapWod, // Sartay 08/10 : le plus de tours possible en 20 minutes
  [BadmintonWod.id]: BadmintonWod, // Sartay 20/10 : matchs encodes par les eleves, signes par l'adversaire
  [VolleyWod.id]: VolleyWod, // Sartay 24/12 : volley des 3e-6e, equipes choisies par les eleves
  [BaseballWod.id]: BaseballWod, // Sartay 24/12 : baseball des options sport de 2e
  // Prochaines seances du cycle Hyrox (AMRAP, EMOM, Cindy, Intro, Eval) et autres cycles : ajouter ici.
};

export function getWodEngine(id: string): WodTemplate {
  const engine = templates[id];
  if (!engine) {
    throw new Error(`WOD Engine template for id "${id}" not found.`);
  }
  return engine;
}

// Seances-types disponibles pour la console (seuls les moteurs reellement codes sont proposes).
export function listWodEngines(): { id: string; name: string; teamSize: number | null; noTeams: boolean }[] {
  return Object.values(templates).map((t) => ({ id: t.id, name: (t as { name?: string }).name ?? t.id, teamSize: t.teamSize ?? null, noTeams: !!t.noTeams }));
}

export * from "./core/types";
export { PyramideClassique };
