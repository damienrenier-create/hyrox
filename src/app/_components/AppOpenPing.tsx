"use client";

import { useEffect } from "react";
import { appOpenAction } from "../app-open-actions";

// Signale au serveur que REPS est ouvert depuis l'icone installee (mode app), une fois par jour, par compte et par
// telephone (Sartay 30/11 : compter qui a installe l'app). Rien a l'ecran.
export function AppOpenPing({ userId }: { userId: string }) {
  useEffect(() => {
    const standalone = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (!standalone) return;
    const key = `repsAppOpen:${userId}`;
    const today = new Date().toISOString().slice(0, 10);
    try {
      if (localStorage.getItem(key) === today) return;
      localStorage.setItem(key, today);
    } catch { /* stockage bloque : on signale quand meme */ }
    const ua = navigator.userAgent;
    const platform = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? "ios" : /Android/.test(ua) ? "android" : "autre";
    appOpenAction(platform).catch(() => {});
  }, [userId]);
  return null;
}
