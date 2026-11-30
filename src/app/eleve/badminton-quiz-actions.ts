"use server";

import { inPreview, PREVIEW_READ_ONLY } from "@/lib/preview";
import { db } from "@/lib/db";
import { getSession } from "@/lib/session-server";
import { readQuizOpen } from "@/lib/session-roles";
import { studentInSession } from "@/lib/badminton-server";
import { FILL_KIND, FILL_MAX_CHARS, buildFill, gradeFill, strokeForStudent } from "@/lib/badminton-quiz";

// Interro badminton (30/11) : une seule tentative, corrigee cote serveur avec le meme coup que la page. L'eleve ne voit ni
// sa note ni la correction (Sartay : « ne la mets pas sur le profil des eleves, on fera ca une autre fois ») : le prof seul.
export async function submitFillAction(sessionId: string, typed: string[]): Promise<{ error: string } | { ok: true }> {
  if (await inPreview()) return { error: PREVIEW_READ_ONLY };
  const user = await getSession();
  if (!user || user.role !== "STUDENT") return { error: "Réservé aux élèves connectés." };
  const session = await db.orm.public.Session.where({ id: sessionId }).first();
  if (!session || session.deletedAt || session.wodType !== "BADMINTON") return { error: "Séance introuvable." };
  if (!readQuizOpen(session.settings)) return { error: "L'interro est fermée." };
  const me = await db.orm.public.User.where({ id: user.id }).first();
  if (!me || !(await studentInSession(session, me.id, me.className ?? null))) return { error: "Tu n'es pas inscrit à ce cours." };
  if (await db.orm.public.QuizAnswer.where({ sessionId, studentId: user.id }).first()) return { error: "Tu as déjà envoyé ton interro." };

  const q = buildFill(strokeForStudent(sessionId, user.id));
  const clean = q.key.map((_, i) => String(Array.isArray(typed) ? typed[i] ?? "" : "").slice(0, FILL_MAX_CHARS).trim());
  const { ok, score, total } = gradeFill(q, clean);
  // Le coup et les reponses attendues partent avec les reponses : la correction ne dependra plus des criteres du jour.
  const answers = JSON.parse(JSON.stringify({ kind: FILL_KIND, stroke: q.stroke, typed: clean, ok, key: q.key }));
  try {
    await db.orm.public.QuizAnswer.create({ sessionId, studentId: user.id, answers, score, total });
  } catch {
    return { error: "Tu as déjà envoyé ton interro." }; // contrainte unique : double envoi
  }
  return { ok: true };
}
