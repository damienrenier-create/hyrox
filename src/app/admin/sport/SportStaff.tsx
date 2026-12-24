"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { usePulse } from "../../_components/usePulse";
import { PersonPicker } from "../../_components/BadmintonParts";
import { addRuleAction, endRuleAction, keepTeamAction, renameTeamAction, setTeamsConfigAction, sportPulseAction, staffPlaceAction, type SportResult } from "../../eleve/sport-actions";
import { MAX_TEAMS, MAX_TEAMS_PER_STUDENT, RULE_TEXT, SPORT_NAME, type RuleKind, type Sport, type TeamsConfig } from "@/lib/sport";
import type { BmPersonRef } from "@/lib/badminton";
import { btn, cx, ui } from "@/lib/ui";

export type StaffTeam = { id: string | null; number: number; name: string | null; members: { id: string; name: string; className: string | null; kept: boolean; self: boolean }[] };
type RuleRow = { id: string; kind: RuleKind; names: string[]; note: string | null; sport: Sport | null };
// Un eleve tenu (glisse ou touche) : d'ou il vient (null = sans equipe).
type Held = { userId: string; name: string; from: string | null };

const title = (t: { number: number; name: string | null }) => t.name || `Équipe ${t.number}`;

export function SportStaff({ sessionId, sport, cfg, teams, roster, problems, rules, canRule }: { sessionId: string; sport: Sport; cfg: TeamsConfig; teams: StaffTeam[]; roster: BmPersonRef[]; problems: { hard: boolean; text: string }[]; rules: RuleRow[]; canRule: boolean }) {
  const router = useRouter();
  const pulse = useCallback(() => sportPulseAction(sessionId), [sessionId]);
  // busy seulement pendant l'action (le rafraichissement de la page suit sans bloquer les boutons).
  const [busy, setBusy] = useState(false);
  const [held, setHeld] = useState<Held | null>(null);
  const [also, setAlso] = useState(false); // « ajouter aussi » (2e equipe) au lieu de deplacer
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  usePulse(pulse, 5000, !held);

  const run = (f: () => Promise<SportResult>, after?: () => void) => {
    setMsg(null);
    setBusy(true);
    void (async () => {
      try {
        const r = await f();
        if ("error" in r) setMsg({ ok: false, text: r.error });
        else { setMsg(r.warnings?.length ? { ok: false, text: `Fait, mais : ${r.warnings.join(" ")}` } : r.info ? { ok: true, text: r.info } : null); after?.(); }
      } catch {
        setMsg({ ok: false, text: "Pas de réseau ? Réessaie." });
      } finally {
        setBusy(false);
        router.refresh();
      }
    })();
  };
  const place = (h: Held, to: number | null, keep = false) => {
    if (to === null && !h.from) return;
    run(() => staffPlaceAction(sessionId, h.userId, keep ? null : h.from, to), () => setHeld(null));
  };
  const count = (id: string) => teams.filter((t) => t.members.some((m) => m.id === id)).length;
  const placed = new Set(teams.flatMap((t) => t.members.map((m) => m.id)));
  const free = roster.filter((p) => !placed.has(p.id));

  const chip = (p: { id: string; name: string; className: string | null; kept?: boolean }, from: string | null) => {
    const on = held?.userId === p.id && held.from === from;
    return (
      <button
        key={`${from}|${p.id}`}
        type="button"
        draggable
        onDragStart={(e) => { e.dataTransfer.setData("text/plain", JSON.stringify({ userId: p.id, name: p.name, from })); setHeld({ userId: p.id, name: p.name, from }); }}
        onDragEnd={() => setTimeout(() => setHeld((h) => (h && h.userId === p.id ? null : h)), 0)}
        onClick={() => setHeld(on ? null : { userId: p.id, name: p.name, from })}
        className={cx("inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-semibold cursor-grab", on ? "border-brand bg-brand text-white" : "border-line bg-card hover:border-brand")}
        title={p.className ?? undefined}
      >
        {p.kept && "📌"}{p.name}{count(p.id) > 1 && <span className={cx("text-[10px]", on ? "text-white/80" : "text-ink-3")}>×2</span>}
      </button>
    );
  };
  const dropProps = (to: number | null) => ({
    onDragOver: (e: React.DragEvent) => e.preventDefault(),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      try { const h = JSON.parse(e.dataTransfer.getData("text/plain")) as Held; place(h, to, also && to !== null); } catch { /* rien */ }
    },
  });

  return (
    <div className="space-y-4">
      <TeamsSettings sessionId={sessionId} sport={sport} cfg={cfg} run={run} busy={busy} />

      {held && (
        <div className={cx(ui.alertInfo, "sticky top-2 z-10 flex flex-wrap items-center gap-2")}>
          <span>Touchez une équipe pour <b>{also ? "ajouter aussi" : "y mettre"}</b> {held.name}{held.from ? "" : " (sans équipe)"}.</span>
          {held.from && <button type="button" onClick={() => setAlso(!also)} className={btn.smGhost}>{also ? "⇄ Déplacer plutôt" : `＋ Garder aussi son équipe (${MAX_TEAMS_PER_STUDENT} max)`}</button>}
          {held.from && <button type="button" disabled={busy} onClick={() => place(held, null)} className={btn.smDanger}>Retirer de son équipe</button>}
          <button type="button" onClick={() => setHeld(null)} className={btn.smGhost}>Annuler</button>
        </div>
      )}
      {msg && <p className={msg.ok ? ui.alertOk : ui.alertWarn}>{msg.text}</p>}
      {problems.length > 0 && (
        <div className={ui.alertWarn}>
          <p className="font-bold">Restrictions pas respectées</p>
          <ul className="list-disc pl-5">{problems.map((p, i) => <li key={i}>{p.hard ? "" : "(si possible) "}{p.text}</li>)}</ul>
        </div>
      )}

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {teams.map((t) => {
          const extra = t.number > cfg.teams;
          return (
            <div key={t.number} {...dropProps(t.number)} onClick={() => held && place(held, t.number, also)} className={cx(ui.card, "p-3 space-y-2 min-h-24", held && "ring-2 ring-brand/40 cursor-pointer", extra && "opacity-70")}>
              <div className="flex items-baseline justify-between gap-2">
                <TeamName sessionId={sessionId} team={t} run={run} busy={busy} />
                <span className={cx(ui.chip, t.members.length > cfg.max ? ui.chipErr : t.members.length >= cfg.min ? ui.chipOk : ui.chipMuted)}>{t.members.length}/{cfg.max}</span>
              </div>
              <div className="flex flex-wrap gap-1" onClick={(e) => e.stopPropagation()}>
                {t.members.length ? t.members.map((m) => chip(m, t.id)) : <span className={ui.hint}>Vide</span>}
              </div>
              {extra && <p className={ui.hint}>Au-delà des {cfg.teams} équipes.</p>}
              {t.id && t.members.length >= 2 && canRule && (
                <button type="button" disabled={busy} onClick={(e) => { e.stopPropagation(); run(() => keepTeamAction(sessionId, t.id!), undefined); }} className="text-xs font-bold text-ink-2 underline">📌 Garder cette équipe aux prochains cours</button>
              )}
            </div>
          );
        })}
        <div {...dropProps(null)} onClick={() => held?.from && place(held, null)} className={cx(ui.inset, "p-3 space-y-2", held?.from && "ring-2 ring-danger/40 cursor-pointer")}>
          <p className="font-bold text-sm">Sans équipe · {free.length}</p>
          <div className="flex flex-wrap gap-1" onClick={(e) => e.stopPropagation()}>{free.map((p) => chip(p, null))}</div>
          <p className={ui.hint}>Tous les élèves des classes du cours (les absents aussi). Glissez un nom sur une équipe, ou touchez-le puis touchez l&apos;équipe.</p>
        </div>
      </section>

      {canRule && <Rules sessionId={sessionId} sport={sport} rules={rules} roster={roster} run={run} busy={busy} />}
    </div>
  );
}

function TeamsSettings({ sessionId, sport, cfg, run, busy }: { sessionId: string; sport: Sport; cfg: TeamsConfig; run: (f: () => Promise<SportResult>) => void; busy: boolean }) {
  const set = (patch: Partial<TeamsConfig>) => run(() => setTeamsConfigAction(sessionId, patch));
  const stepper = (label: string, v: number, lo: number, hi: number, key: "teams" | "min" | "max") => (
    <label className="flex items-center gap-1.5 text-sm">
      <span className="text-ink-2">{label}</span>
      <button type="button" disabled={busy || v <= lo} onClick={() => set({ [key]: v - 1 })} className={btn.smGhost}>−</button>
      <b className="w-6 text-center">{v}</b>
      <button type="button" disabled={busy || v >= hi} onClick={() => set({ [key]: v + 1 })} className={btn.smGhost}>＋</button>
    </label>
  );
  return (
    <section className={cx(ui.card, "p-3 flex flex-wrap items-center gap-x-5 gap-y-2")}>
      <b className="font-display">⚙️ Équipes du cours</b>
      {stepper("Équipes", cfg.teams, 2, MAX_TEAMS, "teams")}
      {stepper("Taille min.", cfg.min, 1, cfg.max, "min")}
      {stepper("max.", cfg.max, cfg.min, 20, "max")}
      <button type="button" disabled={busy} onClick={() => set({ locked: !cfg.locked })} className={cfg.locked ? btn.smPrimary : btn.smGhost}>{cfg.locked ? "🔒 Équipes figées (les élèves ne changent plus)" : "🔓 Les élèves choisissent"}</button>
      <span className={ui.hint}>{SPORT_NAME[sport]} : les élèves rejoignent une équipe, en changent, y inscrivent des camarades ({MAX_TEAMS_PER_STUDENT} équipes max). Refaites à chaque cours.</span>
    </section>
  );
}

function TeamName({ sessionId, team, run, busy }: { sessionId: string; team: StaffTeam; run: (f: () => Promise<SportResult>, after?: () => void) => void; busy: boolean }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState(team.name ?? "");
  if (!edit || !team.id) return <button type="button" onClick={(e) => { e.stopPropagation(); if (team.id) { setV(team.name ?? ""); setEdit(true); } }} className="font-display font-extrabold text-left">{title(team)}{team.name && <span className="text-xs font-normal text-ink-3"> · {team.number}</span>}</button>;
  return (
    <form className="flex gap-1" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); run(() => renameTeamAction(sessionId, team.id!, v), () => setEdit(false)); }}>
      <input value={v} onChange={(e) => setV(e.target.value)} maxLength={24} placeholder={`Équipe ${team.number}`} className={cx(ui.input, "py-1 text-sm")} autoFocus />
      <button type="submit" disabled={busy} className={btn.smPrimary}>OK</button>
    </form>
  );
}

function Rules({ sessionId, sport, rules, roster, run, busy }: { sessionId: string; sport: Sport; rules: RuleRow[]; roster: BmPersonRef[]; run: (f: () => Promise<SportResult>, after?: () => void) => void; busy: boolean }) {
  const [kind, setKind] = useState<RuleKind>("TOGETHER");
  const [ids, setIds] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const nm = (id: string) => roster.find((p) => p.id === id)?.name ?? "?";
  return (
    <section className={cx(ui.card, "p-3 space-y-3")}>
      <h2 className="font-display font-extrabold">🧷 Restrictions · {SPORT_NAME[sport]}</h2>
      <p className={ui.hint}>Elles valent pour tous les cours de {SPORT_NAME[sport].toLowerCase()} jusqu&apos;à ce que vous les retiriez. Un élève ne peut pas faire un choix qui les contredit (le prof, lui, passe outre : la liste ci-dessus le signale). « Garder cette équipe » la recrée au début du cours suivant avec ceux de ses joueurs qui sont dans le cours.</p>
      {rules.length > 0 ? (
        <ul className="text-sm divide-y divide-line">
          {rules.map((r) => (
            <li key={r.id} className="py-1.5 flex flex-wrap items-center gap-2">
              <span>{RULE_TEXT[r.kind].icon} <b>{RULE_TEXT[r.kind].name}</b> : {r.names.join(", ")}{r.note ? <span className="text-ink-3"> · {r.note}</span> : null}{r.sport === null ? <span className="text-ink-3"> · tous sports</span> : null}</span>
              <button type="button" disabled={busy} onClick={() => run(() => endRuleAction(sessionId, r.id))} className="ml-auto text-xs font-bold text-danger-ink underline">Retirer</button>
            </li>
          ))}
        </ul>
      ) : <p className={ui.muted}>Aucune restriction.</p>}
      <div className={cx(ui.inset, "p-3 space-y-2")}>
        <div className="flex flex-wrap gap-1.5">
          {(["TOGETHER", "APART"] as RuleKind[]).map((k) => <button key={k} type="button" onClick={() => setKind(k)} className={cx(ui.pill, kind === k ? ui.pillOn : ui.pillOff)}>{RULE_TEXT[k].icon} {RULE_TEXT[k].name}</button>)}
        </div>
        <div className="flex flex-wrap gap-1">{ids.map((id) => <button key={id} type="button" onClick={() => setIds(ids.filter((x) => x !== id))} className={cx(ui.chip, ui.chipBrand)}>{nm(id)} ✕</button>)}</div>
        <PersonPicker people={roster} value={null} exclude={ids} onChange={(id) => id && setIds([...ids, id])} label="Ajouter un élève" placeholder="Tape un nom" />
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={120} placeholder="Note (facultatif)" className={ui.input} />
        <button type="button" disabled={busy || ids.length < 2} onClick={() => run(() => addRuleAction(sessionId, kind, ids, note), () => { setIds([]); setNote(""); })} className={btn.primary}>Ajouter la restriction</button>
      </div>
    </section>
  );
}
