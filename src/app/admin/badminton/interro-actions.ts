"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { getSession } from "@/lib/session-server";
import { BM_STAFF_ROLES } from "@/lib/badminton-server";
import { readQuizOpen } from "@/lib/session-roles";

// Interro badminton (30/11) : le prof l'ouvre et la ferme depuis l'onglet Badminton (settings.quiz.open, comme le QCM du
// Hyrox). Les reponses deja envoyees restent (regle d'or) ; fermee = plus personne ne peut repondre, et elle disparait de la
// page du cours des eleves. Ecrire, relire, recommencer si une autre ecriture des reglages est passee entre-temps.
// Auto-evaluation ouverte a TOUS (30/11) : plus de condition de matchs joues pour ce cours (settings.selfEvalAll).
export async function setSelfEvalAllAction(formData: FormData) {
  const user = await getSession();
  if (!user || !BM_STAFF_ROLES.includes(user.role)) return;
  const id = String(formData.get("id") ?? "");
  const on = formData.get("on") === "1";
  for (let i = 0; i < 6; i++) {
    const s = await db.orm.public.Session.where({ id }).first();
    if (!s || s.deletedAt || s.wodType !== "BADMINTON") return;
    const prev = (s.settings as Record<string, unknown> | null) ?? {};
    await db.orm.public.Session.where({ id }).update({ settings: { ...prev, selfEvalAll: on } });
    const back = await db.orm.public.Session.where({ id }).first();
    if (((back?.settings as { selfEvalAll?: unknown } | null)?.selfEvalAll === true) === on) break;
  }
  revalidatePath("/admin/badminton");
}

export async function setBmInterroOpenAction(formData: FormData) {
  const user = await getSession();
  if (!user || !BM_STAFF_ROLES.includes(user.role)) return;
  const id = String(formData.get("id") ?? "");
  const open = formData.get("open") === "1";
  for (let i = 0; i < 6; i++) {
    const s = await db.orm.public.Session.where({ id }).first();
    if (!s || s.deletedAt || s.wodType !== "BADMINTON") return;
    const prev = (s.settings as Record<string, unknown> | null) ?? {};
    const quiz: Record<string, string | boolean> = { ...((prev.quiz as Record<string, string | boolean> | undefined) ?? {}), open };
    quiz[open ? "openedAt" : "closedAt"] = new Date().toISOString();
    await db.orm.public.Session.where({ id }).update({ settings: { ...prev, quiz } });
    const back = await db.orm.public.Session.where({ id }).first();
    if (back && readQuizOpen(back.settings) === open) break;
  }
  revalidatePath("/admin/badminton");
}
