"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { acceptRenfortAction } from "../../badminton-actions";
import { RENFORT_BONUS_TEXT } from "@/lib/badminton-elo";
import { btn, cx, ui } from "@/lib/ui";

// APPEL AUX RENFORTS (Sartay 30/11 : « envoyer la notif aux 3 eleves qui sont les meilleurs candidats ; le premier qui repond
// present en validant l'invit prend la place ; si dans les 30 secondes aucun n'a valide, l'app designe le joueur et c'est
// l'equipe qui sera responsable d'aller le demarcher »). Une fenetre plein ecran, une vibration, un compte a rebours (heure
// du serveur) ; « 🦸 Je viens ! » : le premier des 3 qui repond prend la place.
export type RenfortCallData = { tourId: string; round: number; extra: string; team: string; coach: string; opponent: string; until: number; now: number };

// Trois bips courts (30/11) : le navigateur ne les joue que si l'eleve a deja touche la page (presque toujours).
function beep() {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    void ctx.resume?.();
    [0, 0.25, 0.5].forEach((t) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.18);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + t);
      o.stop(ctx.currentTime + t + 0.2);
    });
    setTimeout(() => void ctx.close?.(), 1500);
  } catch { /* pas de son : la vibration et la fenetre suffisent */ }
}

export function RenfortCallBox({ call }: { call: RenfortCallData }) {
  const router = useRouter();
  const [offset] = useState(() => call.now - Date.now());
  const [now, setNow] = useState(() => Date.now() + offset);
  const [closed, setClosed] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  useEffect(() => {
    try { navigator.vibrate?.([250, 120, 250, 120, 250]); } catch { /* vibreur absent */ }
    beep();
    const h = setInterval(() => setNow(Date.now() + offset), 500);
    return () => clearInterval(h);
  }, [offset, call.until]);
  const left = Math.max(0, Math.ceil((call.until - now) / 1000));
  // Fin de l'appel : la page se recharge (le renfort designe s'affiche).
  useEffect(() => { if (left <= 0) { const h = setTimeout(() => router.refresh(), 1200); return () => clearTimeout(h); } }, [left, router]);
  if (closed || left <= 0) return null;
  const accept = () => {
    setError("");
    start(async () => {
      const r = await acceptRenfortAction(call.tourId, call.round, call.extra);
      if ("error" in r) { setError(r.error); setTimeout(() => setClosed(true), 3500); return; }
      setClosed(true); // la reponse de l'action contient deja la page a jour (revalidatePath)
    });
  };
  return (
    <div className="fixed inset-0 z-[90] bg-black/55 flex items-center justify-center p-4" role="dialog" aria-label="Appel aux renforts">
      <div className="max-w-sm w-full rounded-3xl bg-card border-4 border-brand shadow-2xl p-5 space-y-3 text-center">
        <p className="text-5xl">🦸</p>
        <p className="font-display text-xl font-extrabold">Appel aux renforts !</p>
        <p className="text-sm">L&apos;équipe <b>{call.team}</b> (👑 {call.coach}) a besoin d&apos;un joueur pour son dernier match, contre <b>{call.opponent}</b>, de ton niveau.</p>
        <p className="text-sm">Tu es l&apos;un des 3 joueurs appelés : <b>le premier qui répond présent prend la place.</b> Si tu gagnes : <b>{RENFORT_BONUS_TEXT} de points ELO</b> en bonus.</p>
        <p className="font-display text-4xl font-extrabold tabular-nums text-brand-ink" aria-live="polite">⏱️ {left} s</p>
        {error && <p className={ui.alertErr}>{error}</p>}
        <button type="button" disabled={pending} onClick={accept} className={cx(btn.primary, "w-full py-3 text-lg")}>{pending ? "…" : "🦸 Je viens !"}</button>
        <button type="button" onClick={() => setClosed(true)} className="text-sm text-ink-2 underline">Pas cette fois</button>
      </div>
    </div>
  );
}
