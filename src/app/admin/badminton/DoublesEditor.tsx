"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { editDoublesAction, launchDoublesAction } from "@/app/eleve/badminton-actions";
import { applyDoublesEdit, balancedDoubles, type DoublesEdit, type DoublesRow } from "@/lib/badminton-doubles";
import { btn, cx, ui } from "@/lib/ui";

// Equipes et poules des DOUBLES, cote prof (Sartay 11/12 : « ajoute moi la possibilite de modifier les duos en drag and
// drop. certains seront contents de jouer avec ou contre leurs amis »). Glisser un JOUEUR sur un joueur d'une autre equipe =
// les echanger (jouer avec son ami) ; glisser une EQUIPE (poignee ⠿) sur une equipe d'une autre poule = les echanger de
// poule, ou sur une poule = l'y deplacer (jouer contre son ami). Telephone / tablette : toucher, puis toucher la cible.
// Chaque geste s'applique tout de suite ; les verrous sont verifies par le serveur (src/lib/badminton-doubles.ts).
// compose (Sartay 11/12 15:27 : « mets l'outil en place pour que je puisse creer les equipes de mon choix a la fin des matchs
// de poules ») : le MEME editeur, sans verrou, sur une copie locale des equipes et poules d'un tournoi de doubles ; rien
// n'est enregistre avant « Lancer ces doubles » (nouveau tournoi, l'ancien est clos : launchDoublesAction).
export type DoublesEditTeam = { captain: string; partner: string | null; names: [string, string]; elos: [number, number]; pool: string; seed: number; locked: boolean };
export type DoublesEditData = { teams: DoublesEditTeam[]; lockedPools: string[] };
type Held = { kind: "player"; id: string } | { kind: "team"; id: string } | null;

// compose.fresh (14/12, Sartay : « oui ajoute un bouton double et la possibilite de creer des equipes ») : doubles lances
// DIRECTEMENT depuis « Nouveau tournoi » (pas de doubles precedents) ; la proposition (data) vient du lanceur, fresh = ses
// reglages (points, fin du set, terrains). onTouched : le prof a modifie la proposition (le lanceur le signale si les cases
// cochees changent ensuite et que la proposition est refaite).
export type DoublesFresh = { points: number; deuce: boolean; cap: number; courts: number };
export function DoublesEditor({ tournamentId, data: given, compose }: { tournamentId: string; data: DoublesEditData; compose?: { sessionId: string; startOpen?: boolean; fresh?: DoublesFresh; onTouched?: () => void } }) {
  const router = useRouter();
  // Joueurs (nom, ELO du moment) et etat local du mode composition.
  const people = useMemo(() => new Map(given.teams.flatMap((t) => [[t.captain, { name: t.names[0], elo: t.elos[0] }] as const, ...(t.partner ? [[t.partner, { name: t.names[1], elo: t.elos[1] }] as const] : [])])), [given]);
  const initial = () => {
    const teams = given.teams.filter((t) => t.partner);
    return { rows: teams.map((t): DoublesRow => ({ id: t.captain, studentId: t.captain, pool: t.pool, seed: t.seed, elo: t.elos[0] + t.elos[1] })), doubles: Object.fromEntries(teams.map((t) => [t.captain, t.partner!])) };
  };
  const [local, setLocal] = useState(initial);
  const data: DoublesEditData = compose
    ? { lockedPools: [], teams: local.rows.map((r) => { const p = local.doubles[r.studentId] ?? null; return { captain: r.studentId, partner: p, names: [people.get(r.studentId)?.name ?? "?", p ? people.get(p)?.name ?? "?" : ""] as [string, string], elos: [people.get(r.studentId)?.elo ?? 0, p ? people.get(p)?.elo ?? 0 : 0] as [number, number], pool: r.pool, seed: r.seed, locked: false }; }) }
    : given;
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [held, setHeld] = useState<Held>(null);
  const [over, setOver] = useState("");
  const [dragKind, setDragKind] = useState<"" | "player" | "team">(""); // glisser en cours (sans rien deplacer a l'ecran)
  const [open, setOpen] = useState(!!compose?.startOpen);
  const pools = [...new Set(data.teams.map((t) => t.pool))].sort();
  const teamOf = (captain: string) => data.teams.find((t) => t.captain === captain) ?? null;
  const teamOfPlayer = (id: string) => data.teams.find((t) => t.captain === id || t.partner === id) ?? null;
  const poolLocked = (p: string) => data.lockedPools.includes(p);
  const canMoveTeam = (t: DoublesEditTeam) => !t.locked && !!t.partner && !poolLocked(t.pool);
  const nameOf = (id: string) => { const t = teamOfPlayer(id); return !t ? "?" : t.captain === id ? t.names[0] : t.names[1]; };
  const first = (n: string) => n.split(" ")[0];
  const teamText = (t: DoublesEditTeam) => (t.partner ? `${first(t.names[0])} & ${first(t.names[1])}` : first(t.names[0]));

  function send(edit: DoublesEdit) {
    setError("");
    setInfo("");
    setHeld(null);
    setOver("");
    if (compose) {
      const res = applyDoublesEdit(local.rows, local.doubles, { teams: [], pools: [] }, edit, (id) => people.get(id)?.elo ?? 0, (id) => people.get(id)?.name ?? "?");
      if ("error" in res) setError(res.error);
      else { setLocal({ rows: res.rows, doubles: res.doubles }); setInfo(res.info); compose.onTouched?.(); }
      return;
    }
    start(async () => {
      const res = await editDoublesAction(tournamentId, edit);
      if ("error" in res) setError(res.error);
      else { setInfo("ok" in res && res.info ? res.info : "C'est fait."); router.refresh(); }
    });
  }
  // Cibles (glisser-deposer ET toucher-puis-toucher).
  function onPlayer(id: string, from: Held = held) {
    const t = teamOfPlayer(id);
    if (!t) return;
    if (!from) {
      if (t.locked) { setError(`${teamText(t)} : un double de cette équipe a déjà commencé ou est enregistré (ou un joueur est parti) ; ses joueurs ne changent plus.`); return; }
      setError("");
      setHeld({ kind: "player", id });
      return;
    }
    if (from.kind === "team") return onTeam(t.captain, from);
    if (from.id === id) { setHeld(null); return; }
    if (teamOfPlayer(from.id)?.captain === t.captain) { setError("Ils jouent déjà ensemble."); setHeld(null); return; }
    if (t.locked) { setError(`${teamText(t)} : un double de cette équipe a déjà commencé ou est enregistré (ou un joueur est parti) ; ses joueurs ne changent plus.`); setHeld(null); return; }
    send({ kind: "SWAP_PLAYERS", a: from.id, b: id });
  }
  function onTeam(captain: string, from: Held = held) {
    const t = teamOf(captain);
    if (!t) return;
    if (!from) {
      if (!canMoveTeam(t)) { setError(poolLocked(t.pool) ? `La poule ${t.pool} a déjà un double commencé ou enregistré : ses équipes ne changent plus de poule.` : `${teamText(t)} ne peut pas changer de poule.`); return; }
      setError("");
      setHeld({ kind: "team", id: captain });
      return;
    }
    if (from.kind === "player") return; // un joueur se pose sur un joueur
    if (from.id === captain) { setHeld(null); return; }
    const h = teamOf(from.id);
    if (h && h.pool === t.pool) { setError("Ces deux équipes sont déjà dans la même poule."); setHeld(null); return; }
    if (poolLocked(t.pool)) { setError(`La poule ${t.pool} a déjà un double commencé ou enregistré : ses équipes ne changent plus de poule.`); setHeld(null); return; }
    send({ kind: "SWAP_TEAMS", a: from.id, b: captain });
  }
  function onPool(pool: string, from: Held = held) {
    if (!from || from.kind !== "team") return;
    const h = teamOf(from.id);
    if (h && h.pool === pool) { setHeld(null); return; }
    if (poolLocked(pool)) { setError(`La poule ${pool} a déjà un double commencé ou enregistré : ses équipes ne changent plus de poule.`); setHeld(null); return; }
    send({ kind: "MOVE_TEAM", team: from.id, pool });
  }
  const payload = (e: React.DragEvent): Held => {
    try {
      const p = JSON.parse(e.dataTransfer.getData("text/plain")) as Held;
      return p && (p.kind === "player" || p.kind === "team") && typeof p.id === "string" ? p : null;
    } catch {
      return null;
    }
  };
  const drag = (e: React.DragEvent, h: Held) => {
    e.stopPropagation();
    e.dataTransfer.setData("text/plain", JSON.stringify(h));
    e.dataTransfer.effectAllowed = "move";
    setHeld(null);
    setDragKind(h?.kind ?? "");
  };
  const dragEnd = () => { setOver(""); setDragKind(""); };
  const allow = (e: React.DragEvent, key: string) => { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "move"; if (over !== key) setOver(key); };
  const drop = (e: React.DragEvent, act: (h: Held) => void) => { e.preventDefault(); e.stopPropagation(); const h = payload(e); setOver(""); if (h) act(h); };
  const heldTeam = held?.kind === "team" ? teamOf(held.id) : null;
  const heldText = held ? (held.kind === "player" ? nameOf(held.id) : heldTeam ? teamText(heldTeam) : "?") : "";
  // Equipes equilibrees dans chaque poule (11/12 ~15:35) : poules par niveau, et dans chaque poule le 1er avec le dernier… ; rien n'est lance.
  function balance() {
    const ids = given.teams.filter((t) => t.partner).flatMap((t) => [t.captain, t.partner!]);
    const res = balancedDoubles(ids, (id) => people.get(id)?.elo ?? 0, 4);
    setHeld(null);
    if ("error" in res) { setError(res.error); return; }
    setLocal(res);
    setError("");
    setInfo("Équipes équilibrées dans chaque poule : poules par niveau (ELO du moment), et dans chaque poule le 1er avec le dernier, le 2e avec l'avant-dernier… Rien n'est lancé : modifiez si besoin, puis « Lancer ces doubles ».");
  }
  // Lancer les doubles composes : poules dans l'ordre (A, B…), equipes dans l'ordre de la poule.
  function launch() {
    if (!compose) return;
    const groups = pools.map((p) => data.teams.filter((t) => t.pool === p && t.partner).sort((x, y) => x.seed - y.seed).map((t) => [t.captain, t.partner!] as [string, string]));
    if (!confirm(`Lancer ces doubles (${groups.length} poule${groups.length > 1 ? "s" : ""}, ${groups.flat().length} équipes) ?${compose.fresh ? "" : "\n\nLe tournoi de doubles en cours sera clos (il reste consultable, ses matchs restent comptés)."}`)) return;
    setError("");
    setInfo("");
    start(async () => {
      const res = compose.fresh ? await launchDoublesAction(compose.sessionId, null, groups, compose.fresh) : await launchDoublesAction(compose.sessionId, tournamentId, groups);
      if ("error" in res) setError(res.error);
      else { setInfo("ok" in res && res.info ? res.info : "Doubles lancés."); router.refresh(); }
    });
  }

  return (
    <div className={`${ui.cardPad} space-y-2`}>
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center justify-between gap-2 text-left">
        <span className="font-bold text-sm">{compose?.fresh ? "🏸🏸 Équipes et poules des doubles" : compose ? "🏸 Nouveaux doubles : composer les équipes" : "✋ Équipes et poules des doubles"}</span>
        <span className={ui.hint}>{open ? "▲ replier" : compose ? "▼ composer" : "▼ modifier (avec / contre un ami)"}</span>
      </button>
      {open && (
        <>
          {compose?.fresh && <p className={ui.hint}>Proposition : poules <b>par niveau</b> (ELO du moment, 4 équipes par poule, les dernières à 3), et dans chaque poule le 1er avec le dernier, le 2e avec l&apos;avant-dernier… Modifiez-la si besoin : rien n&apos;est enregistré avant « Lancer ces doubles ».</p>}
          {compose && !compose.fresh && <p className={ui.hint}>Un <b>nouveau</b> tournoi de doubles, avec les équipes et les poules de votre choix. Ci-dessous : celles des doubles actuels, à modifier. Rien n&apos;est enregistré avant « Lancer ces doubles » (les doubles actuels seront alors clos, ils restent consultables).</p>}
          <p className={ui.hint}>
            <b>Jouer avec un ami</b> : glissez un joueur sur un joueur d&apos;une autre équipe, ils s&apos;échangent. <b>Jouer contre un ami</b> : glissez une équipe (poignée ⠿) sur une équipe d&apos;une autre poule (elles s&apos;échangent) ou sur une poule (elle s&apos;y ajoute). Sur téléphone ou tablette : touchez, puis touchez la cible. {compose ? <>Le capitaine (le mieux classé) et le handicap (somme des ELO) se calculent au lancement.</> : <>C&apos;est appliqué tout de suite ; le capitaine (le mieux classé) et le handicap suivent. 🔒 = double déjà commencé ou joué.</>}
          </p>
          {held && (
            <div className={cx(ui.alertInfo, "flex flex-wrap items-center justify-between gap-2")}>
              <span><b>{heldText}</b> en main : {held.kind === "player" ? "touchez le joueur avec qui l'échanger." : "touchez une équipe d'une autre poule, ou « Déplacer ici » sous une poule."}</span>
              <button type="button" onClick={() => setHeld(null)} className="text-xs underline">Lâcher</button>
            </div>
          )}
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {pools.map((pool) => {
              const teams = data.teams.filter((t) => t.pool === pool).sort((x, y) => x.seed - y.seed);
              const locked = poolLocked(pool);
              const key = `pool:${pool}`;
              const target = heldTeam && heldTeam.pool !== pool && !locked;
              return (
                <div
                  key={pool}
                  onDragOver={(e) => (!locked && dragKind === "team" ? allow(e, key) : undefined)}
                  onDragLeave={() => over === key && setOver("")}
                  onDrop={(e) => drop(e, (h) => onPool(pool, h))}
                  className={cx("rounded-xl border p-2 space-y-1.5", over === key ? "border-brand bg-brand-soft" : "border-line")}
                >
                  <p className="text-sm font-bold">Poule {pool}{locked ? <span className="ml-1 font-normal text-ink-3">🔒 commencée</span> : null}</p>
                  {teams.map((t) => {
                    const tk = `team:${t.captain}`;
                    const isHeld = held?.kind === "team" && held.id === t.captain;
                    return (
                      <div
                        key={t.captain}
                        onDragOver={(e) => (dragKind === "team" ? allow(e, tk) : undefined)}
                        onDragLeave={() => over === tk && setOver("")}
                        onDrop={(e) => drop(e, (h) => (h?.kind === "team" ? onTeam(t.captain, h) : undefined))}
                        className={cx("rounded-lg border px-1.5 py-1 text-sm", isHeld ? "border-brand bg-brand-soft" : over === tk ? "border-brand" : "border-line bg-white", t.locked && "opacity-70")}
                      >
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            draggable={canMoveTeam(t) && !pending}
                            onDragStart={(e) => drag(e, { kind: "team", id: t.captain })}
                            onDragEnd={dragEnd}
                            onClick={() => onTeam(t.captain)}
                            disabled={pending}
                            title={canMoveTeam(t) ? "Glisser l'équipe vers une autre poule" : "Cette équipe ne change plus de poule"}
                            className={cx("px-1 text-ink-3", canMoveTeam(t) ? "cursor-grab" : "cursor-not-allowed opacity-40")}
                            aria-label={`Équipe ${teamText(t)}`}
                          >⠿</button>
                          <div className="flex min-w-0 flex-1 flex-wrap gap-1">
                            {([[t.captain, 0], ...(t.partner ? [[t.partner, 1]] : [])] as [string, number][]).map(([id, i]) => {
                              const pk = `player:${id}`;
                              const mine = held?.kind === "player" && held.id === id;
                              return (
                                <button
                                  key={id}
                                  type="button"
                                  draggable={!t.locked && !pending}
                                  onDragStart={(e) => drag(e, { kind: "player", id })}
                                  onDragEnd={dragEnd}
                                  onDragOver={(e) => allow(e, pk)}
                                  onDragLeave={() => over === pk && setOver("")}
                                  onDrop={(e) => drop(e, (h) => onPlayer(id, h))}
                                  onClick={() => onPlayer(id)}
                                  disabled={pending}
                                  className={cx("rounded-full border px-2 py-0.5 text-xs", mine ? "border-brand bg-brand text-white" : over === pk ? "border-brand bg-brand-soft" : "border-line bg-paper", t.locked ? "cursor-not-allowed text-ink-3" : "cursor-grab")}
                                >
                                  {t.locked ? "🔒 " : ""}{t.names[i]} <span className={mine ? "" : "text-ink-3"}>{t.elos[i]}</span>
                                </button>
                              );
                            })}
                            {!t.partner && <span className={ui.hint}>(seul)</span>}
                          </div>
                          <span className="shrink-0 text-xs text-ink-3" title="Somme des ELO de l'équipe">Σ {t.elos[0] + t.elos[1]}</span>
                        </div>
                      </div>
                    );
                  })}
                  {target && (
                    <button type="button" disabled={pending} onClick={() => onPool(pool)} className="w-full rounded-lg border border-dashed border-brand px-2 py-1 text-xs text-brand-ink">
                      ⤵ Déplacer {heldText} ici
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {compose && (
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" disabled={pending} onClick={launch} className={btn.primary}>🏸 Lancer ces doubles</button>
              <button type="button" disabled={pending} onClick={balance} className={btn.smGhost}>⚖️ Équilibrer les équipes dans chaque poule</button>
              {!compose.fresh && <button type="button" disabled={pending} onClick={() => { setLocal(initial()); setHeld(null); setError(""); setInfo(""); }} className={btn.smGhost}>↺ Repartir des équipes actuelles</button>}
            </div>
          )}
          {pending && <p className={ui.hint}>Enregistrement…</p>}
          {error && <p className={ui.alertErr}>{error}</p>}
          {info && !error && <p className={ui.alertOk}>✅ {info}</p>}
        </>
      )}
    </div>
  );
}
