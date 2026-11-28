"use client";

import { useEffect, useState } from "react";
import { btn, cx, ui } from "@/lib/ui";

// « Installer REPS » (Sartay 28/11 : « comme pour La Marmite, un bouton qui installe l'app sur l'écran du téléphone ») :
// Chrome / Android ont leur propre fenêtre d'installation (beforeinstallprompt) ; sur iPhone il faut passer par le menu
// Partager de Safari, on explique les étapes. Caché quand REPS tourne déjà comme une app installée.
// dismissible : « Plus tard » cache la carte pendant une semaine (accueil élève, console) ; la page de connexion la garde.

type InstallPromptEvent = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
type Platform = "prompt" | "ios" | "android" | "other";

// L'événement peut arriver avant que la carte soit affichée : on l'écoute dès le chargement du module.
let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // gardé pour notre bouton
    deferred = e as InstallPromptEvent;
    listeners.forEach((f) => f());
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    try { localStorage.setItem(INSTALLED_KEY, "1"); } catch { /* stockage bloqué */ }
    listeners.forEach((f) => f());
  });
}

const LATER_KEY = "repsInstallLater";
const INSTALLED_KEY = "repsInstalled";
const WEEK = 7 * 86_400_000;

function standalone(): boolean {
  return window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}
function platformNow(): Platform {
  if (deferred) return "prompt";
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
  if (/Android/.test(ua)) return "android";
  return "other";
}
function laterChosen(): boolean {
  try {
    const at = Number(localStorage.getItem(LATER_KEY));
    return !!at && Date.now() - at < WEEK;
  } catch {
    return false;
  }
}

export function InstallButton({ dismissible = false, className }: { dismissible?: boolean; className?: string }) {
  // Tout se lit dans le navigateur : rien au rendu serveur (pas de décalage à l'hydratation).
  const [state, setState] = useState<{ platform: Platform; hidden: boolean } | null>(null);
  const [steps, setSteps] = useState(false);
  useEffect(() => {
    const read = () => {
      let installed = false;
      try { installed = localStorage.getItem(INSTALLED_KEY) === "1"; } catch { /* stockage bloqué */ }
      setState({ platform: platformNow(), hidden: standalone() || (installed && !deferred) || (dismissible && laterChosen()) });
    };
    read();
    listeners.add(read);
    return () => { listeners.delete(read); };
  }, [dismissible]);
  if (!state || state.hidden) return null;

  const go = async () => {
    if (deferred) {
      const e = deferred;
      try {
        await e.prompt();
        const { outcome } = await e.userChoice;
        deferred = null;
        if (outcome === "accepted") { try { localStorage.setItem(INSTALLED_KEY, "1"); } catch { /* stockage bloqué */ } }
        setState((s) => (s ? { ...s, platform: platformNow(), hidden: outcome === "accepted" } : s));
        return;
      } catch {
        // Le navigateur refuse sa fenêtre (déjà utilisée, pas de geste…) : on montre les étapes à la place.
        deferred = null;
        setState((s) => (s ? { ...s, platform: platformNow() } : s));
      }
    }
    setSteps((v) => !v);
  };
  const later = () => {
    try { localStorage.setItem(LATER_KEY, String(Date.now())); } catch { /* caché pour cette visite seulement */ }
    setState((s) => (s ? { ...s, hidden: true } : s));
  };

  return (
    <section className={cx(ui.card, "p-3 space-y-2", className)} aria-labelledby="install-title">
      <div className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icons/icon-192.png" alt="" width={40} height={40} className="size-10 rounded-lg border border-line" />
        <div className="min-w-0 flex-1">
          <p id="install-title" className="font-bold text-sm">Installer REPS</p>
          <p className="text-xs text-ink-2">Une icône sur l&apos;écran d&apos;accueil du téléphone, comme une vraie app.</p>
        </div>
        <button type="button" onClick={go} className={btn.smPrimary}>Installer</button>
      </div>
      {steps && (state.platform === "ios" ? (
        <ol className="list-decimal pl-5 text-sm space-y-1">
          <li>Ouvre ce site dans <b>Safari</b>.</li>
          <li>
            Touche <b>Partager</b>{" "}
            <svg className="inline size-5 align-text-bottom" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 3v12M7 8l5-5 5 5M5 12v8h14v-8" /></svg>{" "}
            en bas de l&apos;écran.
          </li>
          <li>Descends et touche <b>Sur l&apos;écran d&apos;accueil</b> ➕.</li>
          <li>Touche <b>Ajouter</b> en haut à droite.</li>
          <li>Ouvre REPS depuis la nouvelle icône : connecte-toi une dernière fois, il s&apos;en souviendra.</li>
        </ol>
      ) : state.platform === "android" ? (
        <ol className="list-decimal pl-5 text-sm space-y-1">
          <li>Ouvre ce site dans <b>Chrome</b>.</li>
          <li>Touche le menu <b>⋮</b> en haut à droite.</li>
          <li>Touche <b>Installer l&apos;application</b> (ou « Ajouter à l&apos;écran d&apos;accueil »).</li>
          <li>Confirme avec <b>Installer</b>.</li>
        </ol>
      ) : (
        <p className="text-sm">Sur ton téléphone, ouvre <b>reps-eps.vercel.app</b> : dans Safari, Partager puis « Sur l&apos;écran d&apos;accueil » ; dans Chrome, menu ⋮ puis « Installer l&apos;application ».</p>
      ))}
      {dismissible && (
        <div className="text-right">
          <button type="button" onClick={later} className="text-xs text-ink-3 underline underline-offset-2">Plus tard</button>
        </div>
      )}
    </section>
  );
}
