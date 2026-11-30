"use server";

import { db } from "@/lib/db";
import { getSession } from "@/lib/session-server";
import { inPreview } from "@/lib/preview";

// App installee (Sartay 30/11 : « enregistrer qui ouvre REPS depuis l'icone installee ») : appele par AppOpenPing quand
// REPS tourne en mode app (ecran d'accueil), au plus une fois par jour et par telephone. Une ligne par compte (AppOpen).
// Jamais bloquant : une erreur ici ne doit rien casser.
export async function appOpenAction(platform: string): Promise<void> {
  try {
    if (await inPreview()) return; // le prof qui regarde le compte d'un eleve ne compte pas
    const user = await getSession();
    if (!user) return;
    const p = platform === "ios" || platform === "android" ? platform : "autre";
    const row = await db.orm.public.AppOpen.where({ userId: user.id }).first();
    if (row) {
      await db.orm.public.AppOpen.where({ id: row.id }).update({ lastAt: Temporal.Now.instant(), opens: (row.opens ?? 0) + 1, platform: p });
    } else {
      await db.orm.public.AppOpen.create({ userId: user.id, platform: p });
    }
  } catch {
    /* table absente, double appel (contrainte unique), base endormie : on ignore */
  }
}
