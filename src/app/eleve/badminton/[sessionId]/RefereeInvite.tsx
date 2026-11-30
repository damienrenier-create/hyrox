"use client";

import { useEffect, useState } from "react";
import type { BmPersonRef } from "@/lib/badminton";
import { btn, cx, ui } from "@/lib/ui";

// Proposer d'arbitrer (Sartay 30/11 : « les eleves au repos : un petit pop up pour leur proposer d'aller arbitrer un match
// de leur poule ; on suggere et s'il clique sur accepter il se retrouve direct au bon endroit »). La fenetre s'ouvre une
// fois par match propose (retenu sur ce telephone) ; « Pas maintenant » la ferme, la proposition reste en petit sur la page.
// « J'y vais » ouvre « J'ai arbitré · En direct » avec les deux joueurs deja choisis.
export type RefInviteData = { a: BmPersonRef; b: BmPersonRef; court: string | null; label: string; coach?: boolean }; // coach : arbitre-coach (pistes a donner a la fin)

export function RefereeInvite({ sessionId, invite, hidden, onAccept }: { sessionId: string; invite: RefInviteData; hidden: boolean; onAccept: () => void }) {
  const key = `repsRefInvite:${sessionId}:${[invite.a.id, invite.b.id].sort().join("|")}`;
  const [modal, setModal] = useState(false);
  useEffect(() => {
    if (hidden) return;
    let seen = false;
    try { seen = localStorage.getItem(key) === "1"; localStorage.setItem(key, "1"); } catch { /* stockage indisponible : on montre la fenetre */ }
    if (!seen) {
      try { navigator.vibrate?.(150); } catch { /* vibreur absent */ }
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setModal(true);
    }
  }, [key, hidden]);
  const first = (p: BmPersonRef) => p.name.split(" ")[0];
  const accept = () => { setModal(false); onAccept(); };
  const where = invite.court ? <>sur le <b>terrain {invite.court}</b></> : <>dès qu&apos;un terrain se libère</>;
  return (
    <>
      {modal && !hidden && (
        <div className="fixed inset-0 z-[80] bg-black/50 flex items-center justify-center p-4" role="dialog" aria-label="Proposition d'arbitrage">
          <div className="max-w-sm w-full rounded-3xl bg-card border-4 border-brand shadow-2xl p-5 space-y-3 text-center">
            <p className="text-5xl">🧑‍⚖️</p>
            <p className="font-display text-xl font-extrabold">Tu ne joues pas : viens arbitrer{invite.coach ? " et coacher" : ""} !</p>
            <p className="text-sm"><b>{invite.a.name}</b> contre <b>{invite.b.name}</b>, {where}.</p>
            <p className={ui.hint}>{invite.label}. Tu comptes les points en direct, avec +1 à chaque point.{invite.coach ? " À la fin, tu donneras au moins une piste d’amélioration à chaque joueur : observe bien leur jeu." : ""}</p>
            <button type="button" onClick={accept} className={cx(btn.primary, "w-full py-3 text-base")}>✅ J&apos;y vais : arbitrer {first(invite.a)} – {first(invite.b)}</button>
            <button type="button" onClick={() => setModal(false)} className="text-sm text-ink-2 underline">Pas maintenant</button>
          </div>
        </div>
      )}
      {!hidden && (
        <section className={cx(ui.card, "p-3 space-y-2 border-2 border-brand/50")} aria-label="Match à arbitrer">
          <p className="text-sm">🧑‍⚖️ <b>Tu ne joues pas en ce moment</b> : arbitre <b>{invite.a.name}</b> – <b>{invite.b.name}</b>, {where}. <span className="text-ink-3 text-xs">{invite.label}</span></p>
          <button type="button" onClick={accept} className={cx(btn.ghost, "w-full border-2 border-brand font-extrabold")}>Arbitrer {first(invite.a)} – {first(invite.b)}</button>
        </section>
      )}
    </>
  );
}
