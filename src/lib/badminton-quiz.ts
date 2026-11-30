// INTERRO BADMINTON « les criteres de reussite » (Sartay 30/11 matin : « une interro pour ma classe de maintenant : chaque
// eleve recoit les criteres d'un coup et doit completer les mots-cles manquants »). Les criteres sont ceux de Sartay
// (STROKES, badminton-scout.ts, 26/11 soir) ; ici chacun a ses mots-cles entre crochets : 6 trous par coup, le meme bareme
// pour tous. [mot|autre] = autres reponses acceptees. Le coup de l'eleve depend de (seance, eleve) : toujours le meme.
// Correction tolerante : majuscules, accents, ponctuation ignores ; une faute de frappe d'une lettre passe (mots de 4
// lettres et plus). Module PUR.
import { STROKES, type StrokeId } from "@/lib/badminton-scout";

const TEMPLATES: Record<StrokeId, string[]> = {
  SS: [
    "Le volant [frôle|rase|effleure] le [filet].",
    "Le volant entame sa [descente] après avoir passé le filet.",
    "Le volant tombe proche de la [ligne] de [service].",
    "La [prise] de raquette est correcte.",
  ],
  SL: [
    "Volant frappé sous le [nombril].",
    "Le volant [lobe|lob] l'adversaire.",
    "Le volant devrait atterrir dans le [couloir] du [fond].",
    "Le serveur sert au plus [proche|près] de la [ligne] de service.",
  ],
  CL: [
    "Frappe [haute], bras [tendu], au-dessus et devant la tête.",
    "Trajectoire haute et [longue].",
    "Il retombe au [fond] du terrain adverse.",
    "Le joueur entame un [déplacement|replacement] après sa frappe et ne [recule] pas en frappant.",
  ],
  SM: [
    "Frappe au point le plus [haut], [devant] le corps.",
    "Trajectoire [descendante] et [rapide].",
    "Le joueur entame un [déplacement|replacement] après sa frappe.",
    "Le smash atterrit dans le [terrain] adverse.",
  ],
  DR: [
    "Même [préparation] qu'un [clear] : le coup ne se devine pas.",
    "Frappe [freinée|ralentie] au dernier moment.",
    "Le volant passe juste au-dessus du [filet] et retombe [vite|rapidement].",
    "Il tombe à [50|cinquante] cm maximum du filet adverse.",
  ],
  LO: [
    "[Fente] avant, pied du côté de la raquette devant.",
    "Frappe [sous] le volant, de [bas] en [haut], le bras accompagne.",
    "Trajectoire [haute], lob, au-dessus de la raquette adverse.",
    "Il retombe au [fond] du terrain adverse.",
  ],
};

export type FillPart = string | { blank: number };
export type FillQuiz = { stroke: StrokeId; name: string; emoji: string; lines: FillPart[][]; key: string[][] };

export const FILL_KIND = "BM_FILL";

export function buildFill(stroke: StrokeId): FillQuiz {
  const meta = STROKES.find((s) => s.id === stroke)!;
  const key: string[][] = [];
  const lines = TEMPLATES[stroke].map((t) => {
    const parts: FillPart[] = [];
    let rest = t;
    for (let m = /\[([^\]]+)\]/.exec(rest); m; m = /\[([^\]]+)\]/.exec(rest)) {
      if (m.index > 0) parts.push(rest.slice(0, m.index));
      parts.push({ blank: key.length });
      key.push(m[1].split("|"));
      rest = rest.slice(m.index + m[0].length);
    }
    if (rest) parts.push(rest);
    return parts;
  });
  return { stroke, name: meta.name, emoji: meta.emoji, lines, key };
}

// Le critere en clair (premiere reponse dans chaque trou) : doit redonner le texte de STROKES (verifie a l'ecriture).
export function fillText(q: FillQuiz, line: number): string {
  return q.lines[line].map((p) => (typeof p === "string" ? p : q.key[p.blank][0])).join("");
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function strokeForStudent(sessionId: string, studentId: string): StrokeId {
  return STROKES[hash(`${sessionId}:${studentId}:interro`) % STROKES.length].id;
}

export function normWord(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
function lev(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return d[b.length];
}
export function blankOk(typed: string, accepted: string[]): boolean {
  const t = normWord(typed);
  if (!t) return false;
  return accepted.some((a) => { const n = normWord(a); return t === n || (n.length >= 4 && lev(t, n) <= 1); });
}

export function gradeFill(q: FillQuiz, typed: string[]): { ok: boolean[]; score: number; total: number } {
  const ok = q.key.map((acc, i) => blankOk(typed[i] ?? "", acc));
  return { ok, score: ok.filter(Boolean).length, total: q.key.length };
}

// Ce qui est enregistre dans QuizAnswer.answers pour une seance de badminton.
export type FillAnswers = { kind: typeof FILL_KIND; stroke: StrokeId; typed: string[]; ok: boolean[]; key: string[][] };
export function readFillAnswers(raw: unknown): FillAnswers | null {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!o || o.kind !== FILL_KIND || !STROKES.some((s) => s.id === o.stroke)) return null;
  const typed = Array.isArray(o.typed) ? o.typed.map((x) => String(x ?? "")) : [];
  const ok = Array.isArray(o.ok) ? o.ok.map((x) => x === true) : [];
  const key = Array.isArray(o.key) ? (o.key as unknown[]).map((k) => (Array.isArray(k) ? k.map(String) : [])) : [];
  return { kind: FILL_KIND, stroke: o.stroke as StrokeId, typed, ok, key };
}

export const FILL_MAX_CHARS = 40;
