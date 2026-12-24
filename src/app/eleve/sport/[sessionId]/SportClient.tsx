"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { usePulse } from "../../../_components/usePulse";
import { PersonPicker } from "../../../_components/BadmintonParts";
import { addMateAction, joinTeamAction, leaveTeamAction, removeMateAction, renameTeamAction, sportPulseAction, type SportResult } from "../../sport-actions";
import { MAX_TEAMS_PER_STUDENT, type Sport, type TeamsConfig } from "@/lib/sport";
import type { BmPersonRef } from "@/lib/badminton";
import { btn, cx, ui } from "@/lib/ui";
import type { BaseballView } from "@/lib/sport-baseball-server";
import { BaseballPanel } from "./BaseballPanel";
import type { VolleyView } from "@/lib/sport-volley-server";
import { VolleyPanel } from "./VolleyPanel";

export type SportTeamCard = {
  id: string | null; // null : personne ne l'a encore rejointe
  number: number;
  name: string | null;
  extra: boolean; // au-dela du nombre d'equipes du prof (il l'a reduit)
  members: { id: string; name: string; className: string | null; by: string | null; mine: boolean }[];
};

const title = (t: { number: number; name: string | null }) => t.name || `Équipe ${t.number}`;

export function SportClient({ sessionId, sport, meId, writable, cfg, teams, roster, teamCount, noTeam, baseball = null, volley = null, serverNow }: { sessionId: string; sport: Sport; meId: string; writable: boolean; cfg: TeamsConfig; teams: SportTeamCard[]; roster: BmPersonRef[]; teamCount: Record<string, number>; noTeam: string[]; baseball?: BaseballView | null; volley?: VolleyView | null; serverNow: number }) {
  const router = useRouter();
  const pulse = useCallback(() => sportPulseAction(sessionId), [sessionId]);
  // busy seulement pendant l'action (le rafraichissement de la page suit sans bloquer les boutons).
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [adding, setAdding] = useState<string | null>(null); // equipe ou j'inscris un camarade
  const [naming, setNaming] = useState<string | null>(null);
  const [name, setName] = useState("");
  usePulse(pulse, 5000, !adding && !naming);

  const mine = teams.filter((t) => t.members.some((m) => m.id === meId));
  const canChange = writable && !cfg.locked;
  const run = (f: () => Promise<SportResult>, after?: () => void) => {
    setMsg(null);
    setBusy(true);
    void (async () => {
      try {
        const r = await f();
        if ("error" in r) setMsg({ ok: false, text: r.error });
        else { if (r.info) setMsg({ ok: true, text: r.info }); after?.(); }
      } catch {
        setMsg({ ok: false, text: "Pas de réseau ? Réessaie." });
      } finally {
        setBusy(false);
        router.refresh();
      }
    })();
  };

  return (
    <main className="max-w-xl mx-auto p-4 space-y-4">
      {baseball && <BaseballPanel sessionId={sessionId} view={baseball} writable={writable} serverNow={serverNow} />}
      {volley && <VolleyPanel sessionId={sessionId} meId={meId} view={volley} writable={writable} serverNow={serverNow} />}
      <section className={cx(ui.card, "p-4 space-y-2", mine.length ? "border-brand" : "border-accent")}>
        <h2 className="font-display font-extrabold text-lg">{mine.length > 1 ? "Mes équipes" : mine.length ? "Mon équipe" : "Choisis ton équipe"}</h2>
        {mine.length ? (
          <p className="text-sm">{mine.map((t) => <b key={t.number} className="mr-2">{title(t)} ({t.members.length})</b>)}</p>
        ) : (
          <p className={ui.muted}>Rejoins une équipe ci-dessous, ou demande à un camarade de t&apos;inscrire dans la sienne.</p>
        )}
        <p className={ui.hint}>
          Tu peux être dans {MAX_TEAMS_PER_STUDENT} équipes au maximum{sport === "VOLLEY" ? ` (${cfg.min} à ${cfg.max} joueurs par équipe)` : ` (${cfg.max} joueurs au maximum)`}. Si tes deux équipes jouent en même temps, tu choisis avant le match. Les équipes se refont à chaque cours.
        </p>
        {cfg.locked && <p className={ui.alertInfo}>🔒 Le prof a figé les équipes : pour changer, demande-lui.</p>}
        {!writable && <p className={ui.alertInfo}>Le cours est terminé.</p>}
        {msg && <p className={msg.ok ? ui.alertOk : ui.alertErr}>{msg.text}</p>}
      </section>

      {/* Terrains lances : la grille des equipes se replie (on peut encore changer d'equipe). */}
      <details open={!(baseball?.round || volley?.round)} className="space-y-3">
      <summary className="cursor-pointer font-bold text-sm text-ink-2">Les équipes du cours</summary>
      <div className="grid gap-3 sm:grid-cols-2 mt-3">
        {teams.map((t) => {
          const me = t.members.some((m) => m.id === meId);
          const full = t.members.length >= cfg.max;
          const key = String(t.number);
          return (
            <section key={key} className={cx(ui.card, "p-3 space-y-2", me ? "border-2 border-brand" : t.extra ? "opacity-70" : "")}>
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-display font-extrabold">{title(t)}{t.name && <span className="text-xs font-normal text-ink-3"> · équipe {t.number}</span>}</h3>
                <span className={cx(ui.chip, full ? ui.chipWarn : t.members.length >= cfg.min ? ui.chipOk : ui.chipMuted)}>{t.members.length}/{cfg.max}</span>
              </div>
              {t.members.length === 0 ? <p className={ui.hint}>Personne pour l&apos;instant.</p> : (
                <ul className="text-sm space-y-0.5">
                  {t.members.map((m) => (
                    <li key={m.id} className="flex items-center gap-1.5">
                      <span className={cx("min-w-0 truncate", m.id === meId && "font-bold")}>{m.name}{m.id === meId ? " (moi)" : ""}</span>
                      {m.by && <span className="text-[11px] text-ink-3 truncate">· {m.by}</span>}
                      {me && m.mine && canChange && <button type="button" disabled={busy} onClick={() => run(() => removeMateAction(sessionId, t.id!, m.id))} className="ml-auto text-xs font-bold text-danger-ink" aria-label={`Retirer ${m.name}`}>✕</button>}
                    </li>
                  ))}
                </ul>
              )}
              {t.extra && <p className={ui.hint}>Équipe en trop : le prof a réduit le nombre d&apos;équipes.</p>}
              {canChange && (
                me ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                      {!full && <button type="button" disabled={busy} onClick={() => { setAdding(adding === key ? null : key); setNaming(null); }} className={btn.smPrimary}>＋ Inscrire un camarade</button>}
                      <button type="button" disabled={busy} onClick={() => { setNaming(naming === key ? null : key); setName(t.name ?? ""); setAdding(null); }} className={btn.smGhost}>✏️ Nom</button>
                      <button type="button" disabled={busy} onClick={() => { if (confirm(`Quitter ${title(t)} ?`)) run(() => leaveTeamAction(sessionId, t.id!)); }} className={btn.smDanger}>Quitter</button>
                    </div>
                    {adding === key && (
                      <PersonPicker
                        people={roster.filter((p) => (teamCount[p.id] ?? 0) < MAX_TEAMS_PER_STUDENT && !t.members.some((m) => m.id === p.id))}
                        value={null}
                        onChange={(id) => { if (id) run(() => addMateAction(sessionId, t.id!, id), () => setAdding(null)); }}
                        label="Qui inscris-tu dans ton équipe ?"
                        placeholder="Tape un nom"
                      />
                    )}
                    {naming === key && (
                      <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); run(() => renameTeamAction(sessionId, t.id!, name), () => setNaming(null)); }}>
                        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={24} placeholder={`Équipe ${t.number}`} className={ui.input} autoFocus />
                        <button type="submit" disabled={busy} className={btn.smPrimary}>OK</button>
                      </form>
                    )}
                  </div>
                ) : t.extra ? null : full ? null : (
                  <div className="flex flex-wrap gap-1.5">
                    {mine.length < MAX_TEAMS_PER_STUDENT && <button type="button" disabled={busy} onClick={() => run(() => joinTeamAction(sessionId, t.number))} className={mine.length ? btn.smGhost : btn.smPrimary}>{mine.length ? "＋ Rejoindre aussi" : "Rejoindre"}</button>}
                    {mine.map((m) => <button key={m.number} type="button" disabled={busy} onClick={() => run(() => joinTeamAction(sessionId, t.number, m.id))} className={btn.smGhost}>⇄ {mine.length > 1 ? `à la place de ${title(m)}` : "Changer pour celle-ci"}</button>)}
                  </div>
                )
              )}
            </section>
          );
        })}
      </div>

      </details>

      {noTeam.length > 0 && (
        <details className={ui.hint}>
          <summary className="cursor-pointer">Sans équipe · {noTeam.length}</summary>
          <p className="mt-1">{noTeam.join(", ")} (les absents aussi).</p>
        </details>
      )}
    </main>
  );
}
