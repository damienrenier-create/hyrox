import { WodTemplate, WodEngineResult } from "../core/types";

// Sports collectifs (Sartay 24/12, src/lib/sport.ts) : pas d'equipes du greffier ni de chrono ; les eleves choisissent leurs
// equipes sur leur telephone a chaque cours (/eleve/sport), le prof les gere dans /admin/sport.
const base = {
  exercises: [],
  raceDefaults: { rep0: 5, peak: 10, step: 1, capMin: 50, afterMin: 0, penMin: 1 },
  defaultTeams: 1,
  noTeams: true,
  calculateScores(): WodEngineResult {
    return { teamScores: {}, runnerScores: {} };
  },
};
export const VolleyWod: WodTemplate = { ...base, id: "VOLLEY", name: "Volley (équipes choisies par les élèves, ELO par joueur)" };
export const BaseballWod: WodTemplate = { ...base, id: "BASEBALL", name: "Baseball (attaque / défense / repos, stats des joueurs)" };
