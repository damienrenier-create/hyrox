// Notes perso d'un prof sur ses eleves (Sartay 13/11 : « des notes perso qui pop en debut de cours, jusqu'a ce que je
// clique sur me le rappeler au prochain cours ou je ne veux plus voir cette notification ; l'app garde en memoire toutes
// les notifs et me les remontre a chaque fin de periode »). Module PUR (importable cote client). Donnees : tables
// StudentNote et NotePeriod ; chargement : student-notes-server.ts ; actions : app/admin/notes/actions.ts.
// Regles : seul l'AUTEUR voit ses notes ; rien n'est jamais efface (masquer = hiddenAt, reactivable).

export const NOTE_CATEGORIES = [
  { id: "MEDICAL", icon: "🩺", name: "Médical" },
  { id: "ADMIN", icon: "📋", name: "Administratif" },
  { id: "TENUE", icon: "👕", name: "Tenue" },
  { id: "AUTRE", icon: "📝", name: "Autre" },
] as const;
export type NoteCategory = (typeof NOTE_CATEGORIES)[number]["id"];
// Niveaux de TENUE (Sartay 30/11 : « si j'encode tenue, il me faut un bouton : tenue parfaite, incomplete, inadaptee, pas de
// tenue ») : la categorie de la note devient le niveau (TENUE_OK…) ; « TENUE » seul (notes d'avant) = pas de tenue.
export const TENUE_LEVELS = [
  { id: "TENUE_OK", icon: "✅", name: "Tenue parfaite" },
  { id: "TENUE_INCOMPLETE", icon: "🟠", name: "Tenue incomplète" },
  { id: "TENUE_INADAPTEE", icon: "⚠️", name: "Tenue inadaptée" },
  { id: "TENUE_NONE", icon: "❌", name: "Pas de tenue" },
] as const;
export type TenueLevel = (typeof TENUE_LEVELS)[number]["id"];
export const isTenue = (c: string | null | undefined) => typeof c === "string" && c.startsWith("TENUE");
export const tenueLevelOf = (c: string | null | undefined): TenueLevel | null => (c === "TENUE" ? "TENUE_NONE" : TENUE_LEVELS.some((l) => l.id === c) ? (c as TenueLevel) : null);
export const tenueInfo = (c: string | null | undefined) => TENUE_LEVELS.find((l) => l.id === tenueLevelOf(c)) ?? null;
export const noteIcon = (c: string | null) => (isTenue(c) ? "👕" : NOTE_CATEGORIES.find((x) => x.id === c)?.icon ?? "📝");
export const readCategory = (c: unknown): NoteCategory | TenueLevel | null => (NOTE_CATEGORIES.some((x) => x.id === c) || TENUE_LEVELS.some((x) => x.id === c) ? (c as NoteCategory | TenueLevel) : null);
export const isDateKey = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
export const fmtDay = (key: string) => `${key.slice(8, 10)}/${key.slice(5, 7)}/${key.slice(0, 4)}`;

// Une note s'affiche en debut de cours si elle n'est pas masquee et que sa date de fin (s'il y en a une) n'est pas passee.
export function noteActive(n: { hiddenAt: unknown; until: string | null }, today: string): boolean {
  return !n.hiddenAt && (!n.until || n.until >= today);
}

// sessionId : la seance pour laquelle la note s'affiche (« Me le rappeler au prochain cours » = vue pour CETTE seance).
export type NoteView = { id: string; studentId: string; studentName: string; className: string | null; category: string | null; text: string; until: string | null; createdAt: number; hiddenAt: number | null; sessionId?: string };
export type PeriodView = { id: string; endDate: string; label: string | null; seen: boolean };

// Rappel de fin de periode : des REMIND_DAYS jours avant la date, jusqu'a ce que le recapitulatif soit ouvert (au plus
// REMIND_AFTER jours apres la date).
export const REMIND_DAYS = 7;
export const REMIND_AFTER = 30;

// TENUE OUBLIEE (Sartay 30/11 : « un eleve qui n'a pas sa tenue est sanctionne pour le cours du jour ; garder sur l'annee le
// nombre de fois, et meme sur l'entierete de sa scolarite ») : nombre de JOURS distincts avec une note 👕 Tenue (les notes ne
// s'effacent jamais : masquees ou passees, elles comptent). Annee scolaire : a partir du 15 aout.
export function schoolYearStart(today: string): string {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  return `${m >= 8 && today.slice(5) >= "08-15" ? y : y - 1}-08-15`;
}
// Par jour, la DERNIERE note de tenue compte (une correction le meme jour remplace la precedente). year / total : par niveau.
export type TenueTally = Record<TenueLevel, number>;
export function tenueStats(notes: { category: string | null; createdAt: number }[], today: string): { year: TenueTally; total: TenueTally; days: { day: string; level: TenueLevel }[] } {
  const byDay = new Map<string, { at: number; level: TenueLevel }>();
  for (const n of notes) {
    const level = tenueLevelOf(n.category);
    if (!level) continue;
    const day = new Date(n.createdAt).toLocaleDateString("fr-CA", { timeZone: "Europe/Brussels" });
    const cur = byDay.get(day);
    if (!cur || cur.at < n.createdAt) byDay.set(day, { at: n.createdAt, level });
  }
  const days = [...byDay].map(([day, v]) => ({ day, level: v.level })).sort((a, b) => a.day.localeCompare(b.day));
  const from = schoolYearStart(today);
  const zero = (): TenueTally => ({ TENUE_OK: 0, TENUE_INCOMPLETE: 0, TENUE_INADAPTEE: 0, TENUE_NONE: 0 });
  const year = zero(), total = zero();
  for (const d of days) { total[d.level]++; if (d.day >= from) year[d.level]++; }
  return { year, total, days };
}
// Texte court : « 2 ❌ · 1 ⚠️ · 0 🟠 · 5 ✅ » (les niveaux a zero sont omis).
export const tenueText = (t: TenueTally) => TENUE_LEVELS.filter((l) => t[l.id] > 0).map((l) => `${t[l.id]} ${l.icon}`).join(" · ") || "rien";
