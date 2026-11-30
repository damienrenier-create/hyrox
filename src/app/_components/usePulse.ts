"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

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
