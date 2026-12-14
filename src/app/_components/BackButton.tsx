"use client";

import { useRouter } from "next/navigation";

// Fleche « ‹ » qui revient a la PAGE PRECEDENTE (Sartay 14/12, fiche eleve : « revenir a la page precedente sans passer par la
// home page ») ; ouverte sans historique (nouvel onglet, lien direct) : la page de repli `href`.
export function BackButton({ href, label, className }: { href: string; label?: string; className?: string }) {
  const router = useRouter();
  return (
    <a
      href={href}
      aria-label={label ?? "Retour"}
      title={label ? `Retour (sinon : ${label})` : "Retour"}
      className={className}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // ouvrir dans un onglet : le lien de repli
        if (window.history.length > 1) {
          e.preventDefault();
          router.back();
        }
      }}
    >
      ‹
    </a>
  );
}
