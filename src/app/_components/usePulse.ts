"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

// NOUVELLE VERSION EN LIGNE (01/12) : une page ouverte avant une mise en ligne continue d'appeler l'ancienne version de l'app
// (Vercel la garde 12 h pour les pages deja ouvertes) : ses boutons gardent les anciennes regles (le 01/12 a 15:14, un
// tournoi lance depuis une console ouverte le matin a garde le money time ×2). Au plus une fois par minute, le pouls lit la
// version en ligne ; si elle a change, la page se recharge (une seule tentative par version).
const VERSION_EVERY_MS = 60_000;
let versionAt = 0;
async function reloadIfNewVersion(): Promise<boolean> {
  const mine = process.env.REPS_BUILD;
  if (!mine || mine === "dev" || Date.now() - versionAt < VERSION_EVERY_MS) return false;
  versionAt = Date.now();
  try {
    const res = await fetch(`/api/version?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) return false;
    const { v } = (await res.json()) as { v?: string };
    if (!v || v === mine || v === "dev") return false;
    try { if (sessionStorage.getItem("reps_reload_to") === v) return false; sessionStorage.setItem("reps_reload_to", v); } catch { /* stockage indisponible : on recharge quand meme */ }
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}

// Interroge un « pouls » serveur (quelques compteurs) et ne recharge la page QUE s'il a change.
// Une page inactive ne declenche plus aucun rendu, un onglet cache ne sonde rien, et la base n'est
// reveillee que par des requetes minuscules. Voir src/lib/pulse.ts.
export function usePulse(fetchPulse: () => Promise<string>, intervalMs: number, enabled = true, onChange?: () => void) {
  const router = useRouter();
  const last = useRef<string | null>(null);
  const busy = useRef(false);
  const cb = useRef(onChange);
  cb.current = onChange;

  useEffect(() => {
    if (!enabled) return;
    let stop = false;
    const tick = async () => {
      if (stop || busy.current) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      busy.current = true;
      try {
        if (await reloadIfNewVersion()) return;
        const p = await fetchPulse();
        if (stop || !p) return;
        if (last.current === null) last.current = p;
        else if (p !== last.current) {
          last.current = p;
          if (cb.current) cb.current();
          else router.refresh();
        }
      } catch {
        /* reseau : on retentera au prochain tick */
      } finally {
        busy.current = false;
      }
    };
    const t = setInterval(tick, intervalMs);
    // 30/11 (Sartay, appel aux renforts : « juste un pop-up si l'ecran est allume ») : l'ecran se rallume, ou l'eleve revient
    // sur REPS : on sonde TOUT DE SUITE, sans attendre le prochain tick (jusqu'a 8 s).
    const wake = () => { if (document.visibilityState === "visible") void tick(); };
    document.addEventListener("visibilitychange", wake);
    return () => {
      stop = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [fetchPulse, intervalMs, enabled, router]);
}
