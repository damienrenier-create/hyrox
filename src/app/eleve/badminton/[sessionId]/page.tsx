import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session-server";
import { db } from "@/lib/db";
import { chainAfterDuo } from "@/lib/badminton-chain";
import { activeTournament, badmintonRoster, loadSessionMatches, loadPlayerScouting, loadScoutConfigs, loadTournamentMatches, loadTournaments, peopleOf, pickerRef, pupilWindowOpen, selfEvalEnd, selfEvalGate, selfEvalOpen, sessionEndMs, studentInSession, BM_STAFF_ROLES } from "@/lib/badminton-server";
import { BM_SELF_EVAL_DAYS, selfEvalTiming, timingComment } from "@/lib/self-eval-timing";
import { AfterMatchPrompt, FormeQuick } from "./SelfEvalPrompts";
import { doublesCaptain, doublesPartner, pairKey } from "@/lib/badminton-tournament";
import { tourCourts } from "@/lib/badminton-courts";
import { VOTE_NONE, latestVotes, opponentsToday, readCoachVotes, voteChangeable, voteGroup, voteOpen } from "@/lib/badminton-vote";
import type { VoteData } from "./VoteBox";
import { betPair, headStartOf, myPendingBet, readPendingBets, readSessionConstraints } from "@/lib/badminton-constraints";
import { ELO_START, kFactor } from "@/lib/badminton-elo";
import { THEME_ELO_WEIGHT } from "@/lib/badminton-themes";
import { loadEloBoard, sessionSport } from "@/lib/badminton-server";
import { sportTitle } from "@/lib/badminton-sport";
import type { BetData } from "./BetBox";
import { readStrokeTap, strokeScoutOf } from "@/lib/badminton-strokes";
import { bracketMineOf, bracketOf, formatText, liveRuleOf, mineOf, playersNow, poolsOf, ruleFor } from "@/lib/badminton-tournament";
import { moneyLabel, moneyStakes, scaleStakes, scaledText, marginFor, readyState, renfortCallFor, scoreFor, teamFormatText, teamMineOf, teamStakes, teamsOf, duoMineOf, type TeamPairing } from "@/lib/badminton-teams";
import { sessionTheme } from "@/lib/badminton-themes";
import { readScoutConfig, scoutTargetOf, scoutUnlocked, studentLayer } from "@/lib/badminton-scout";
import { dueNow, scoutInProgress, scoutQueue } from "@/lib/badminton-scout-queue";
import { ScoutView } from "../../../_components/ScoutView";
import { swapSets, type BmSet } from "@/lib/badminton";
import type { TourCardData } from "./BadmintonClient";
import { matchState, viewOf, type BmMatch, type BmPersonRef } from "@/lib/badminton";
import { refereeInvites } from "@/lib/badminton-ref-invite";
import type { RefInviteData } from "./RefereeInvite";
import type { TipsDueData } from "./TipsBox";
import { readCoachTips, tipsDue } from "@/lib/badminton-tips";
import { readQuizOpen, readSessionClasses } from "@/lib/session-roles";
import { toMs } from "@/lib/scheduling";
import { TopBar } from "../../../_components/TopBar";
import { BadmintonClient } from "./BadmintonClient";
import { SelfEvalNudge } from "../../../_components/SelfEvalNudge";
import { SelfEvalGrid } from "../../SelfEvalGrid";
import { SELF_EVAL_GRIDS } from "@/lib/wod-engines/core/self-eval";
import { cx, ui } from "@/lib/ui";

export const dynamic = "force-dynamic";
// Heure de la lecture (hors du rendu, regle react-hooks/purity) : le chrono du tournoi par equipes s'y recale.
function currentTime(): number {
  return Date.now();
}

// Badminton, cote eleve (Sartay 20/10) : encoder ses matchs (contre qui, le score), signer ou corriger ceux que
// l'adversaire a encodes, encoder comme arbitre le match de deux autres eleves. Tout ce qui a ete encode reste visible.
export default async function BadmintonPupilPage({ params, searchParams }: { params: Promise<{ sessionId: string }>; searchParams: Promise<{ autoeval?: string }> }) {
  const { sessionId } = await params;
  const { autoeval } = await searchParams;
  const user = await getSession();
  if (!user) redirect("/");
  if (BM_STAFF_ROLES.includes(user.role)) redirect(`/admin/badminton?session=${sessionId}`);
  const session = await db.orm.public.Session.where({ id: sessionId }).first();
  if (!session || session.deletedAt || session.wodType !== "BADMINTON") redirect("/eleve");
  const me = await db.orm.public.User.where({ id: user.id }).first();
  if (!me || !(await studentInSession(session, me.id, me.className ?? null))) redirect("/eleve");

  // Observations de scouting (26/11) : pas des matchs ; seulement pour le scouting et son analyse. Une seule lecture des matchs
  // de la seance, en meme temps que la liste et les tournois (01/12, rapidite).
  const [{ matches, scouting: scoutingObs }, roster, tours0] = await Promise.all([loadSessionMatches(sessionId), badmintonRoster(session), loadTournaments(sessionId)]);
  // Equipes de 2 suivies d'un grand tableau (07/12) : il se lance tout seul quand toutes les rencontres sont jouees.
  const tours = (await chainAfterDuo(session, tours0)) ? await loadTournaments(sessionId) : tours0;
  const people = await peopleOf(matches, roster.map((p) => p.id));
  const ref = (id: string): BmPersonRef => { const p = people.get(id); return { id, name: p?.name ?? "?", className: p?.className ?? null }; };
  const views = matches.map((m) => viewOf(m, me.id, false, ref));
  const involved = views.filter((v) => v.meSide !== null || v.createdBy.id === me.id);
  const toSign = involved.filter((v) => v.status === "PENDING" && v.can.validate);
  const mine = involved.filter((v) => v.meSide !== null && !toSign.includes(v));
  const refereed = involved.filter((v) => v.meSide === null);
  // Auto-evaluation de la seance (grille « AUTO-ÉVALUATION – CYCLE BADMINTON », Sartay 03/11) : ouverte tant que l'eleve
  // peut encoder ses matchs (seance ouverte, ou terminee depuis moins de 24 h).
  const writable = pupilWindowOpen(session);
  // Contraintes de la lecon (26/11 soir) : handicap et mises ; l'ELO de chacun (avances et mises) seulement si besoin.
  const cons = readSessionConstraints(session.settings);
  const sport = await sessionSport(session); // pickleball (03/12) : son ELO, son nom
  // Le prof peut aussi regler un match du tournoi a part (pairRules) : la regle du match passe avant celle de la lecon.
  const tour0 = activeTournament(tours);
  // Equipes de 2 (06/12) : handicap a chaque match, scouting ouvert a tous pendant le tournoi.
  const duoTour = tour0?.kind === "TEAMS" && !!tour0.settings.team?.duo;
  // DOUBLES (11/12, src/lib/badminton-tournament.ts) : le tournoi ne connait que les capitaines ; un partenaire suit le tournoi
  // comme son capitaine (prochain match, terrain, poule) ; handicap toujours, sur la somme des ELO de chaque equipe ; pas de mise.
  const dblTour = !!tour0?.settings.doubles;
  const tme = (tour0 && doublesCaptain(tour0.settings, me.id)) || me.id;
  const pairRule = (opp: string) => tour0?.settings.pairRules[pairKey(tme, opp)];
  const handicapWith = (opp: string) => pairRule(opp)?.handicap ?? (duoTour || dblTour || !!cons.handicap);
  const betWith = (opp: string) => (dblTour ? false : pairRule(opp)?.bet ?? cons.bet);
  const board = cons.handicap || cons.bet || duoTour || dblTour || (tour0 && Object.keys(tour0.settings.pairRules).length) ? await loadEloBoard(sport) : null;
  const ratingOf = (id: string) => board?.entries.get(id)?.rating ?? ELO_START;
  const teamRating = (id: string) => { const p = tour0 && dblTour ? doublesPartner(tour0.settings, id) : null; return ratingOf(id) + (p ? ratingOf(p) : 0); };
  // Tournoi en cours (09/11) : mon prochain adversaire (poule ou tableau), le handicap, mon classement.
  const tour = tour0;
  let tourCard: TourCardData | null = null;
  // Regle de chaque match de tournoi de la seance (pour reprendre un arbitrage en direct avec le bon objectif).
  const tm = tour ? await loadTournamentMatches(tour.id) : [];
  // Championnat a handicap : ELO du moment (13/11), recalcule apres chaque match joue.
  const tourNow = tour && tour.kind === "HANDICAP" ? { ...tour, players: playersNow(tour.players, tm, tour.settings) } : tour;
  const liveRules = Object.fromEntries(tourNow ? matches.filter((m) => m.tournamentId === tourNow.id).map((m) => [m.id, liveRuleOf(tourNow, m)]) : []);
  if (tour && tourNow) {
    const tp = await peopleOf(tm, [...tour.players.map((p) => p.studentId), ...Object.values(tour.settings.doubles ?? {})]);
    const tref = (id: string): BmPersonRef => { const p = tp.get(id) ?? people.get(id); return { id, name: p?.name ?? "?", className: p?.className ?? null }; };
    // Double : « Capitaine & Partenaire ».
    const tname = (id: string): BmPersonRef => { const p = doublesPartner(tour.settings, id); return p ? { id, name: `${tref(id).name} & ${tref(p).name}`, className: null } : tref(id); };
    // Format affiche : celui de MON prochain match (objectif du match, de la poule ou du tournoi).
    const fmt = (a: string | null | undefined, b: string | null | undefined) => (a && b ? formatText(tour.settings, ruleFor(tour.settings, tour.players, a, b).points) : formatText(tour.settings));
    const base = { kind: tour.kind, label: tour.label, format: `${dblTour ? "Doubles · " : ""}${formatText(tour.settings)}`, ...(dblTour ? { doubles: true } : {}) };
    if (tour.kind === "TEAMS") {
      // Tournoi par equipes (24/11) : mon equipe, mon prochain match, la rencontre en cours, le chrono, le classement.
      const st = teamsOf(tour.players, tm, tour.settings);
      // 01/12 16h : un duel de la ronde suivante qui a recu un terrain en avance se joue tout de suite (badminton-courts.ts).
      let plan0 = new Map<string, string | null>();
      try { plan0 = tourCourts(tour, tm); } catch { /* sans terrains : la ronde suivante attend */ }
      // Equipes de 2 (06/12) : ma rencontre en cours, son match en cours et MON role (badminton-teams.ts duoMineOf) ; mon
      // prochain match a jouer sert pour l'adversaire, le terrain, le handicap et ce qui se joue.
      const dm = duoTour ? duoMineOf(st, me.id, (a, b) => !!plan0.get(pairKey(a, b))) : null;
      const mine = dm ? { team: dm.team, round: dm.round, rencontre: dm.rencontre, pairing: dm.next, side: dm.side, waiting: dm.waiting, resting: dm.resting, finished: dm.finished, held: dm.held, sub: false } : teamMineOf(st, me.id, (a, b) => !!plan0.get(pairKey(a, b)));
      const duoCard = dm ? (() => {
        const rc0 = dm.rencontre && !dm.outside && dm.rencontre.status !== "bye" && dm.rencontre.status !== "wait" ? dm.rencontre : null;
        const oppL = dm.rencontre && !dm.outside ? (dm.side === 0 ? dm.rencontre.y : dm.rencontre.x) ?? null : null;
        const oppRow = oppL ? st.teams.find((x) => x.letter === oppL) ?? null : null;
        const cur = dm.current;
        const roleOf = (p: TeamPairing): "play" | "scout" | "ref" | null => (p.a === me.id || p.b === me.id ? "play" : p.duo?.scout === me.id ? "scout" : p.duo?.ref === me.id ? "ref" : null);
        const liveM = cur?.matchId ? matches.find((m) => m.id === cur.matchId) : undefined;
        const k = cur ? pairKey(cur.a, cur.b) : "";
        return {
          partner: dm.team.members.filter((m) => m.id !== me.id && !m.away).map((m) => tref(m.id).name).join(", ") || "personne pour l’instant",
          role: dm.role,
          // Parti du tournoi (06/12 soir) : il ne tient plus de place dans aucune equipe (quelqu un l a remplace).
          left: !st.teams.some((x) => x.members.some((m) => m.id === me.id && !m.away)),
          oppTeam: oppRow ? { letter: oppRow.letter, names: oppRow.members.filter((m) => !m.away).map((m) => tref(m.id).name).join(" + ") || "équipe arrêtée" } : null,
          now: cur && cur.duo ? { n: cur.duo.n, a: tref(cur.a), b: tref(cur.b), target: tref(cur.duo.target || cur.b), scout: cur.duo.scout ? tref(cur.duo.scout).name : "", ref: tref(cur.duo.ref).name, status: cur.status, ...(plan0.has(k) ? { court: plan0.get(k) ?? null } : {}), liveId: cur.status === "live" ? cur.matchId : null, myLive: !!liveM && liveM.createdById === me.id } : null,
          steps: rc0 ? rc0.matches.map((p) => {
            const ours = dm.side === 0 ? p.a : p.b, theirs = dm.side === 0 ? p.b : p.a;
            const sets = p.sets ? (dm.side === 0 ? p.sets : swapSets(p.sets)) : null;
            return { n: p.duo?.n ?? 0, ours: tref(ours).name, theirs: tref(theirs).name, status: p.status, score: sets ? sets.map(([s1, s2]) => `${s1}-${s2}`).join(" ") : null, pts: (dm.side === 0 ? p.pts : [p.pts[1], p.pts[0]]) as [number, number], scout: p.duo?.scout ? tref(p.duo.scout).name : "", ref: p.duo?.ref ? tref(p.duo.ref).name : "", mine: roleOf(p), now: p === cur };
          }) : [],
          scoutObs: null as { id: string; sets: BmSet[]; focus: 0 | 1 | null } | null,
          then: tour.settings.team?.duoThen?.points ?? null,
          thenDoubles: !!tour.settings.team?.duoThen?.doubles,
          // Poule de 3 equipes (08/12) : il attend son tour (son prochain match n est pas encore pret).
          turn: dm.turn ? { n: dm.next?.duo?.n ?? 0, theirs: dm.next ? tref(dm.side === 0 ? dm.next.b : dm.next.a).name : "?" } : null,
          trio: !!dm.rencontre?.trio,
        };
      })() : undefined;
      const ts = tour.settings.team!;
      if (mine) {
        const p = mine.pairing;
        const meA = mine.side === 0;
        const opp = p ? (meA ? p.b : p.a) : null;
        const oppLetter = mine.rencontre ? (mine.side === 0 ? mine.rencontre.y : mine.rencontre.x) ?? null : null;
        const coachName = (l: string) => tref(st.teams.find((t) => t.letter === l)?.coach ?? "").name;
        const rc = mine.rencontre && mine.rencontre.status !== "bye" && mine.rencontre.status !== "wait" ? mine.rencontre : null;
        // Ce qui se joue dans mon prochain match (26/11) : ce qu'il rapporte selon le score, et ce qu'il faut pour passer devant.
        const stk0 = p && opp && (p.status === "todo" || p.status === "live") ? teamStakes(tour.players, tm, tour.settings, me.id, opp, !!sessionTheme(session.settings) && pairRule(opp)?.theme !== false, handicapWith(opp)) : null;
        const stk = stk0 && p?.money ? (p.moneyWin ? moneyStakes(stk0) : scaleStakes(stk0, p.moneyX ?? 2)) : stk0; // money time : victoire +20 (avant : ×1,5, ×2)
        // Renforts (30/11) : un nom vide = renfort pas encore choisi (fin de ronde) ; 🔁 devant le nom d'un renfort.
        const poolOf = (id: string) => tour.players.find((q) => q.studentId === id)?.pool ?? null;
        const nameIn = (x: { x?: string | null; y?: string | null }, id: string) => (!id ? "🦸 renfort (en fin de ronde)" : poolOf(id) !== x.x && poolOf(id) !== x.y ? `🦸 ${tref(id).name}` : tref(id).name);
        let need: string | null = null;
        if (stk && rc) {
          const ours = mine.side === 0 ? rc.pts[0] : rc.pts[1], theirs = mine.side === 0 ? rc.pts[1] : rc.pts[0];
          const others = rc.matches.filter((x) => x !== p && x.status !== "played" && x.status !== "gone").length;
          const gap = theirs - ours;
          if (gap < 0) need = `Ton équipe mène de ${-gap} point${-gap > 1 ? "s" : ""} dans la rencontre : ${stk.scoring === "POINTS" ? "chaque point que tu marques creuse l'écart, même en perdant." : "une victoire creuse l'écart."}`;
          else if (stk.scoring === "POINTS") {
            const lead = gap === 0 ? "Les deux équipes sont à égalité" : `Ton équipe est menée de ${gap} point${gap > 1 ? "s" : ""}`;
            const x = scoreFor(stk, gap + 1);
            need = !stk.target ? `${lead} : chaque point que tu marques compte (×${stk.coef.toFixed(1).replace(".", ",")}), et la victoire ajoute un bonus.` : x !== null ? `${lead} : gagne ${stk.target}-${x} ou mieux pour la faire passer devant ; et même si tu perds, chaque point marqué compte.` : others ? `${lead} : même une large victoire ne suffit pas seule, il faudra aussi tes coéquipiers (${others} match${others > 1 ? "s" : ""} restant${others > 1 ? "s" : ""}) ; chaque point compte.` : `${lead} : même une large victoire ne suffira pas à passer devant, mais chaque point marqué compte${st.format === "BRACKET" ? "" : " au classement"}.`;
          } else {
            const m = marginFor(stk, gap + 1);
            const lead = gap === 0 ? "Les deux équipes sont à égalité" : `Ton équipe est menée de ${gap} point${gap > 1 ? "s" : ""}`;
            need = m === 0 ? `${lead} : une victoire suffit pour la faire passer devant.` : m !== null ? `${lead} : gagne avec au moins ${m} point${m > 1 ? "s" : ""} d'écart pour la faire passer devant.` : others ? `${lead} : même une large victoire ne suffit pas seule, il faudra aussi des victoires de tes coéquipiers (${others} match${others > 1 ? "s" : ""} restant${others > 1 ? "s" : ""}).` : `${lead} : même une large victoire ne suffira pas à passer devant${st.format === "BRACKET" ? "" : ", mais chaque point compte au classement"}.`;
          }
        }
        tourCard = {
          ...base,
          format: teamFormatText(tour.settings, st.teams.length),
          where: mine.sub ? `remplaçant · équipe ${mine.team.letter}` : `équipe ${mine.team.letter}`,
          round: mine.round?.n ?? null,
          rounds: st.rounds.length,
          status: p ? p.status : mine.held ? "wait" : mine.finished ? "done" : mine.waiting ? "wait" : mine.resting ? "bye" : "done",
          opponent: opp ? tref(opp) : null,
          sets: p?.sets ? (meA ? p.sets : swapSets(p.sets)) : null,
          rank: mine.team.rank, of: st.teams.length, table: null, headStart: null, late: false, extra: [], poolDone: st.done, order: null,
          team: {
            letter: mine.team.letter,
            coach: coachName(mine.team.letter),
            meCoach: mine.team.coach === me.id,
            pts: mine.team.pts,
            myPts: mine.team.members.find((m) => m.id === me.id)?.pts ?? 0,
            bracket: st.format === "BRACKET",
            time: ts.mode === "TIME",
            minutes: ts.minutes,
            timer: ts.timer,
            now: currentTime(),
            wave: p?.wave ?? null,
            roundLabel: mine.round ? `${mine.round.label}${mine.rencontre?.stage ? ` · ${mine.rencontre.stage}` : ""}` : "",
            oppTeam: oppLetter ? { letter: oppLetter, coach: coachName(oppLetter) } : null,
            sub: !!mine.sub,
            scoring: ts.scoring,
            tourId: tour.id,
            // Renfort (30/11) : mon adversaire en est un (et de quelle equipe), ou je le suis moi-meme ; pas encore choisi.
            guestWait: !!p?.guest && p.status === "wait",
            // Ronde par ronde (01/12) : sa prochaine rencontre attend la fin de la ronde en cours pour toutes les equipes.
            held: mine.held ? { round: st.next?.round ?? null } : null,
            mercenary: p?.guest && opp && mine.rencontre && poolOf(opp) !== mine.rencontre.x && poolOf(opp) !== mine.rencontre.y ? { name: tref(opp).name, from: poolOf(opp) ?? "?" } : null,
            iAmMercenary: !!mine.sub && !!p?.guest,
            renfortHow: p?.renfort ?? null,
            // Appel aux renforts (30/11) : je suis l'un des 3 invites ; ou des nouvelles du renfort de mon equipe incomplete.
            renfortCall: (() => { const call = renfortCallFor(st, me.id); return call ? { tourId: tour.id, round: call.round, extra: call.extra, team: call.team, coach: coachName(call.team), opponent: tref(call.extra).name, until: call.until, now: currentTime() } : null; })(),
            // Fin d'un appel en cours : la page se recharge (personne n'encode rien a ce moment-la).
            renfortRefresh: (() => { const us = st.rounds.flatMap((r) => r.rencontres.flatMap((x) => x.matches.flatMap((q) => (q.call ? [q.call.until] : [])))); return us.length ? { at: Math.min(...us), now: currentTime() } : null; })(),
            renfortNews: (() => {
              for (const r of st.rounds) for (const x of r.rencontres) {
                if (x.x !== mine.team.letter && x.y !== mine.team.letter) continue;
                for (const q of x.matches) {
                  if (!q.guest || !["wait", "todo", "live", "disputed"].includes(q.status)) continue;
                  const bigX = !!q.a && poolOf(q.a) === x.x;
                  const small = bigX ? x.y : x.x;
                  if (small !== mine.team.letter) continue;
                  const rid = bigX ? q.b : q.a;
                  if (rid === me.id) continue;
                  if (!rid) return q.call ? { kind: "calling" as const, until: q.call.until, now: currentTime() } : null;
                  return { kind: (q.renfort ?? "designated") as "accepted" | "designated", name: tref(rid).name, from: poolOf(rid) ?? "?" };
                }
              }
              return null;
            })(),
            money: !!p?.money && (p.status === "todo" || p.status === "live"),
            moneyX: p ? moneyLabel(p) : moneyLabel({}),
            moneyTime: !!ts.moneyTime,
            // Recap (30/11) : toutes les rencontres de mon equipe, chaque duel vu de notre cote (nous, puis eux).
            recap: st.rounds.flatMap((r) => r.rencontres.filter((x) => x.x === mine.team.letter || x.y === mine.team.letter).map((x) => {
              const us0 = x.x === mine.team.letter;
              const opp = us0 ? x.y : x.x;
              const flip = (v: [number, number]): [number, number] => (us0 ? v : [v[1], v[0]]);
              return {
                key: x.key, round: r.n, label: r.label, stage: x.stage, status: x.status,
                opp: opp ? { letter: opp, coach: coachName(opp) } : null,
                pts: flip(x.pts), wins: flip(x.wins), ...(x.scaled ? { scaled: { pts: flip(x.scaled.pts), text: scaledText(x.scaled) } } : {}),
                result: x.winner === null ? null : x.winner === "DRAW" ? ("DRAW" as const) : (x.winner === "X") === us0 ? ("WIN" as const) : ("LOSS" as const),
                matches: x.matches.map((p) => {
                  const ours = us0 ? p.a : p.b, theirs = us0 ? p.b : p.a;
                  const sets = p.sets ? (us0 ? p.sets : swapSets(p.sets)) : null;
                  return { ours: nameIn(x, ours), theirs: nameIn(x, theirs), wave: p.wave, status: p.status, score: sets ? sets.map(([s1, s2]) => `${s1}-${s2}`).join(" ") : null, pts: flip(p.pts), me: ours === me.id, guest: !!p.guest, money: !!p.money, moneyX: moneyLabel(p) };
                }),
              };
            })),
            members: mine.team.members.map((m) => ({ id: m.id, name: tref(m.id).name, coach: !dm && m.id === mine.team.coach, me: m.id === me.id, pts: m.pts, played: m.played, won: m.won, away: m.away, late: m.late })),
            // « Pret » (26/11) : seulement si je joue dans la prochaine vague au temps et que son chrono n'est pas lance.
            ready: (() => { const rs = readyState(st, ts); return rs && rs.expected.includes(me.id) ? { me: rs.ready.includes(me.id), count: rs.ready.length, total: rs.expected.length } : null; })(),
            stakes: stk ? { win: stk.win, lose: stk.lose, draw: stk.draw, chance: Math.round(stk.chance * 100), need, scoring: stk.scoring, coef: Math.round(stk.coef * 10) / 10, target: stk.target } : null,
            current: rc ? {
              pts: mine.side === 0 ? rc.pts : [rc.pts[1], rc.pts[0]],
              status: rc.status,
              matches: rc.matches.map((x) => {
                const ours = mine.side === 0 ? x.a : x.b, theirs = mine.side === 0 ? x.b : x.a;
                const sets = x.sets ? (mine.side === 0 ? x.sets : swapSets(x.sets)) : null;
                return { ours: nameIn(rc, ours), theirs: nameIn(rc, theirs), wave: x.wave, status: x.status, score: sets ? sets.map(([s1, s2]) => `${s1}-${s2}`).join(" ") : null, pts: (mine.side === 0 ? x.pts : [x.pts[1], x.pts[0]]) as [number, number], me: ours === me.id, guest: !!x.guest, money: !!x.money, moneyX: moneyLabel(x) };
              }),
            } : null,
            table: [...st.teams].sort((x, y) => x.group - y.group || (x.rank ?? 99) - (y.rank ?? 99) || x.lo - y.lo).map((t) => ({ letter: t.letter, coach: coachName(t.letter), ...(dm ? { names: t.members.map((m) => tref(m.id).name.split(" ")[0]).join(" + ") } : {}), pts: t.pts, rank: t.rank, lo: t.lo, hi: t.hi, group: t.group, record: `${t.won}-${t.drawn}-${t.lost}`, me: t.letter === mine.team.letter })),
            groups: st.groups,
            ...(duoCard ? { duo: duoCard } : {}),
          },
        };
      }
    } else if (tour.kind === "BRACKET") {
      const mine = bracketMineOf(bracketOf(tour.players, tm), me.id);
      if (mine) {
        const p = mine.pairing;
        const meA = p?.a === me.id;
        const opp = p ? (meA ? p.b : p.a) : null;
        tourCard = { ...base, format: fmt(p?.a, p?.b), where: mine.lo === mine.hi ? `place ${mine.lo}` : `places ${mine.lo} à ${mine.hi}`, round: mine.round, rounds: mine.rounds, status: mine.finished ? "done" : p?.status ?? "wait", opponent: opp ? tref(opp) : null, sets: p?.sets ? (meA ? p.sets : swapSets(p.sets)) : null, rank: mine.rank, of: mine.of, table: null, headStart: null, late: false, extra: [], poolDone: !!mine.rank, order: null };
      }
    } else {
      const mine = mineOf(poolsOf(tourNow.players, tm, tour.kind === "HANDICAP" ? tour.settings : null, tour.settings.poolLegs), tme);
      if (mine) {
        const p = mine.pairing;
        const meA = p?.a === tme;
        const opp = p ? (meA ? p.b : p.a) : null;
        const h = p?.handicap;
        tourCard = {
          ...base,
          format: `${dblTour ? "Doubles · " : ""}${fmt(p?.a, p?.b)}`,
          where: mine.pool.players.length === tour.players.length ? "tous contre tous" : `poule ${mine.pool.name}`,
          round: mine.round?.n ?? null,
          rounds: mine.pool.rounds.length,
          // Mon prochain match (rattrapage pour un retardataire) ; plus aucun : j'ai fini (rattrapages des autres a part).
          status: p?.status ?? "done",
          opponent: opp ? tname(opp) : null,
          sets: p?.sets ? (meA ? p.sets : swapSets(p.sets)) : null,
          rank: mine.rank,
          of: mine.of,
          table: mine.pool.standings.map((s) => ({ name: tname(s.id).name, score: s.score, rank: s.rank, me: s.id === tme })),
          headStart: h ? { mine: meA ? h[0] : h[1], theirs: meA ? h[1] : h[0] } : null,
          late: mine.late,
          extra: mine.extra.map((x) => tname(x.a)),
          poolDone: mine.pool.done,
          // L'ordre de tous les matchs de ma poule, pour que chacun s'organise sur les terrains.
          order: [...mine.pool.rounds.flatMap((r) => r.pairings.map((x) => ({ round: r.n as number | null, x }))), ...mine.pool.catchUp.map((x) => ({ round: null as number | null, x }))].map(({ round, x }) => ({
            round,
            a: tname(x.a).name,
            b: x.b ? tname(x.b).name : null,
            status: x.status,
            score: x.sets ? x.sets.map(([s1, s2]) => `${s1}-${s2}`).join(" ") : null,
            mine: x.a === tme || x.b === tme,
            // objectif a part (match ou poule) : affiche a cote de la rencontre
            points: x.b && ruleFor(tour.settings, tour.players, x.a, x.b).points !== tour.settings.points ? ruleFor(tour.settings, tour.players, x.a, x.b).points : null,
          })),
        };
      }
    }
  }
  // Terrain de mon prochain match (27/11, src/lib/badminton-courts.ts).
  if (tourCard && tourNow && tourCard.opponent && (tourCard.status === "todo" || tourCard.status === "live")) {
    const k = pairKey(tme, tourCard.opponent.id);
    try { const plan = tourCourts(tourNow, tm); if (plan.has(k)) tourCard = { ...tourCard, court: plan.get(k) ?? null }; } catch { /* sans terrains plutot qu une page en panne */ }
  }
  // Handicap de la lecon (hors championnat a handicap, qui a le sien) : mon avance (ou la sienne) pour mon prochain match.
  if (tourCard && tour && tour.kind !== "HANDICAP" && tourCard.opponent && tourCard.status === "todo" && handicapWith(tourCard.opponent.id)) {
    const pts = tour.kind === "TEAMS" ? (tour.settings.team?.mode === "TIME" ? 15 : tour.settings.points) : ruleFor(tour.settings, tour.players, me.id, tourCard.opponent.id).points;
    const h = headStartOf(teamRating(tme), teamRating(tourCard.opponent.id), (duoTour || dblTour ? tour.settings.eloPerPoint : cons.handicap?.eloPerPoint) ?? tour.settings.eloPerPoint, pts); // double : sommes des ELO
    tourCard = { ...tourCard, headStart: { mine: h[0], theirs: h[1] } };
  }
  // Mises (26/11 soir) : mes mises en cours (posees depuis notre dernier match) et l'ELO de chacun pour le tableau +/−.
  const nextOpp = tourCard?.opponent && tourCard.status === "todo" ? tourCard.opponent.id : null;
  const betTour = !!nextOpp && betWith(nextOpp); // mise sur mon prochain match du tournoi
  const pending = cons.bet || betTour ? readPendingBets(session.settings) : [];
  const since = (opp: string) => Math.max(0, ...matches.filter((m) => betPair(m.playerAId, m.playerBId) === betPair(me.id, opp)).map((m) => m.createdAt));
  const others = roster.filter((p) => p.id !== me.id);
  const bet: BetData | null = (cons.bet || betTour) && writable ? {
    k: kFactor(board?.entries.get(me.id)?.games ?? 0),
    even: nextOpp ? handicapWith(nextOpp) : !!cons.handicap,
    weight: sessionTheme(session.settings) ? THEME_ELO_WEIGHT : 1,
    me: Math.round(ratingOf(me.id)),
    opps: Object.fromEntries(others.map((p) => [p.id, Math.round(ratingOf(p.id))])),
    mine: Object.fromEntries(others.flatMap((p) => { const c = myPendingBet(pending, me.id, p.id, since(p.id)); return c === null ? [] : [[p.id, c]]; })),
  } : null;
  // Vote du meilleur coach (27/11) : dernier tournoi de la seance, des 10 min avant la fin et jusqu'a 3 jours apres (30/11).
  // + 💪 / 🤝 (meme jour) : parmi mes adversaires du jour, s'il y en a au moins 2.
  const lastTour = [...tours].sort((x, y) => y.createdAt - x.createdAt)[0] ?? null;
  const open = voteOpen(sessionEndMs(session), currentTime());
  const coachIds = open && lastTour ? voteGroup(lastTour, me.id) ?? [] : [];
  const oppIds = open ? opponentsToday(matches, me.id) : [];
  const votePeople = coachIds.length || oppIds.length >= 2 ? await peopleOf([], [...coachIds, ...oppIds]) : null;
  const allVotes = readCoachVotes(session.settings);
  const frozen = !voteChangeable(sessionEndMs(session), currentTime()); // 24 h apres : les votes donnes sont definitifs
  const refs = (ids: string[]) => ids.map((id) => ({ id, name: votePeople?.get(id)?.name ?? "?", className: votePeople?.get(id)?.className ?? null })).sort((x, y) => x.name.localeCompare(y.name, "fr"));
  const vote: VoteData[] | null = votePeople ? [
    ...(coachIds.length && lastTour ? [{ kind: "COACH" as const, where: lastTour.kind === "TEAMS" ? "ton équipe" : lastTour.kind === "BRACKET" ? "ton tableau" : "ta poule", candidates: [...refs(coachIds), { id: me.id, name: "🙋 Moi", className: null }, { id: VOTE_NONE, name: "🚫 Personne", className: null }], mine: latestVotes(allVotes, "COACH").get(me.id) ?? null, locked: frozen && latestVotes(allVotes, "COACH").has(me.id) }] : []),
    ...(oppIds.length >= 2 ? (["HARD", "NICE"] as const).map((k) => ({ kind: k, candidates: refs(oppIds), mine: latestVotes(allVotes, k).get(me.id) ?? null, locked: frozen && latestVotes(allVotes, k).has(me.id) })) : []),
  ] : null;
  const selfEval = await db.orm.public.SelfEvaluation.where({ sessionId, studentId: me.id }).first();
  const grid = SELF_EVAL_GRIDS.badminton;
  // Auto-evaluation (26/11 soir) : ouverte pendant le cours et 3 jours apres ; le petit mot selon le moment du PREMIER envoi ;
  // fermee sans auto-eval : le mot « trop tard » (et pas de classement ELO jusqu'a la prochaine).
  const nowMs = currentTime();
  const endMs = sessionEndMs(session);
  const seOpen = selfEvalOpen(session, nowMs);
  // 30/11 : pas d'auto-evaluation avant 2 matchs joues (sauf un eleve qui ne joue pas) ; le verrou tombe a la fin du cours.
  const gate = seOpen ? await selfEvalGate(session, me.id, nowMs) : { played: 0, need: 0, blocked: false };
  const gateText = `Tu pourras t'auto-évaluer quand tu auras joué ${gate.need} match${gate.need > 1 ? "s" : ""} (les trois quarts de tes matchs) : ${gate.played}/${gate.need} pour l'instant. Ta forme du jour notée au début reste gardée.`;
  const sentMs = selfEval ? new Date(String(selfEval.submittedAt)).getTime() : null;
  const timing = sentMs !== null ? selfEvalTiming(sentMs, endMs) : !seOpen && nowMs > endMs ? "CLOSED" : null;
  const timingText = timing ? timingComment(timing, me.id, sessionId) : null;
  // Mes matchs de ce cours qui ont un score (pour « Tu veux t'auto-evaluer maintenant ? » apres chaque match).
  const played = involved.filter((v) => v.meSide !== null && (v.status === "PENDING" || v.status === "VALIDATED")).length;
  // Scouting (24/11) : mes couches quand j'arbitre en direct ; les matchs que je peux observer (en direct d'abord).
  // Verrouille par defaut (26/11) : seulement si le prof l'a deverrouille pour toute la classe ou pour moi, pendant ce cours.
  const scoutCfg = readScoutConfig(session.settings);
  const scoutOpen = scoutUnlocked(scoutCfg, me.id) || duoTour || dblTour; // equipes de 2 (06/12) : chacun scoute a son tour ; puis les doubles (11/12)
  // Doubles en cours (11/12, Sartay : « adapter le scouting des doubles pour afficher les terrains de double ») : terrain de double.
  const scoutMine = scoutOpen ? { court: dblTour ? ("DOUBLE" as const) : scoutCfg.court, level: studentLayer(me.id, scoutCfg, await loadScoutConfigs()) } : null;
  // Pendant un tournoi, le scout recoit le PROCHAIN match pas encore commence (26/11, voir badminton-scout-queue.ts).
  // Seules les observations d'IMPACTS « prennent » un match ; les scouts de coups (26/11 soir) suivent un joueur chacun.
  // Coups : un joueur deja suivi par un scout de coups n'est plus propose pour ses coups. 14/12 : le scout d'impacts note le MATCH
  // (les deux joueurs), il ne prend plus le joueur de personne.
  const liveObs = scoutingObs.filter((m) => matchState(m).status === "LIVE" && m.createdById !== me.id);
  const strokeTaken = liveObs.flatMap((m) => { const pr = [m.playerAId, m.playerBId].sort().join("|"); const tg = strokeScoutOf(m); return tg ? [`${pr}|${tg}`] : []; });
  // 30/11 (Sartay : « proposer le scouting aux joueurs qui ont fini leurs matchs : certains eleves scoutent au lieu de jouer » ;
  // « pas grave si plusieurs joueurs scoutent le meme match ») : pendant le tournoi, un joueur qui a encore un match a jouer
  // ne recoit pas de match a scouter (sauf deverrouille par le prof pour lui seul) ; plus d'exclusion des matchs deja suivis.
  const meTour = tourNow?.players.find((p) => p.studentId === tme) ?? null; // double : mon capitaine
  // Puis (30/11) : bloque seulement s'il doit jouer MAINTENANT (vague / ronde en cours) ; son match fini, il peut scouter.
  // Scouting immediat (04/12, reglage du prof pour ce cours) : jamais bloque.
  const playFirst = scoutOpen && !scoutCfg.now && !scoutCfg.unlocked.includes(me.id) && !!meTour && !meTour.gone && !!tourNow && dueNow(tourNow, tm, tme);
  // Doubles (11/12) : le partenaire suit le tournoi comme son capitaine (jamais son propre double a scouter).
  // 14/12 : un match qu'un autre eleve scoute deja (impacts) passe apres les autres, pour repartir les scouts ; il reste propose
  // s'il n'y a rien d'autre.
  const impactBusy = new Set(liveObs.filter((m) => !strokeScoutOf(m)).map((m) => pairKey(m.playerAId, m.playerBId)));
  const freeFirst = <P extends { a: string; b: string; label: string }>(xs: P[]): P[] => [...xs.filter((p) => !impactBusy.has(pairKey(p.a, p.b))), ...xs.filter((p) => impactBusy.has(pairKey(p.a, p.b))).map((p) => ({ ...p, label: `${p.label} · déjà un scout dessus` }))];
  let scoutNext = scoutOpen && tourNow && !playFirst ? freeFirst(scoutQueue(tourNow, tm, tme)).slice(0, 4) : null;
  // 01/12 soir (Sartay : « il doit toujours avoir une proposition de scout : soit le prochain match, soit celui qui a commence le
  // plus recemment ») : pas de match sur a venir → les matchs en cours, le plus recent d'abord.
  if (scoutNext && !scoutNext.length && tourNow) scoutNext = freeFirst(scoutInProgress(tourNow, tm, matches, tme)).slice(0, 4);
  let pickCourts = new Map<string, string | null>();
  if (scoutNext?.length && tourNow) { try { pickCourts = tourCourts(tourNow, tm); } catch { /* sans terrains */ } }
  // Mes observations en cours (a reprendre).
  const myAll = scoutOpen ? scoutingObs.filter((m) => m.createdById === me.id && matchState(m).status === "LIVE") : [];
  const myObs = myAll.filter((m) => !strokeScoutOf(m));
  const myStrokeObs = myAll.filter((m) => !!strokeScoutOf(m));
  const obsNames = myAll.length ? await peopleOf(myAll) : new Map();
  const scoutResume = myObs.map((m) => { const tg = scoutTargetOf(m); return { id: m.id, aName: obsNames.get(m.playerAId)?.name ?? "?", bName: obsNames.get(m.playerBId)?.name ?? "?", sets: matchState(m).sets ?? [[0, 0]], focus: tg === m.playerAId ? (0 as const) : tg === m.playerBId ? (1 as const) : null }; });
  // Mes scoutings de coups en cours : a reprendre avec les coups deja notes (et leur ligne, pour « annuler le dernier »).
  const strokeResume = myStrokeObs.map((m) => {
    const pid = strokeScoutOf(m)!;
    const undone = new Set(m.events.filter((e) => e.kind === "UNRALLY" && e.targetId).map((e) => e.targetId as string));
    const taps = m.events.filter((e) => e.kind === "STROKE" && e.targetId === pid && !undone.has(e.id)).sort((x, y) => x.at - y.at).flatMap((e) => { const t = readStrokeTap(e.data); return t ? [{ id: e.id, tap: t }] : []; });
    return { id: m.id, playerId: pid, playerName: obsNames.get(pid)?.name ?? "?", oppName: obsNames.get(pid === m.playerAId ? m.playerBId : m.playerAId)?.name ?? "?", taps };
  });
  // Equipes de 2 (06/12) : mon scouting deja ouvert sur le match que je dois scouter (a reprendre plutot qu'en ouvrir un 2e).
  const duoData = tourCard?.team?.duo;
  if (duoData?.now && duoData.role === "scout") {
    const dn = duoData.now;
    const o = myObs.find((m) => pairKey(m.playerAId, m.playerBId) === pairKey(dn.a.id, dn.b.id));
    if (o) { const tg = scoutTargetOf(o); duoData.scoutObs = { id: o.id, sets: matchState(o).sets ?? [[0, 0]], focus: tg === o.playerAId ? 0 : tg === o.playerBId ? 1 : null }; }
  }
  const dblOf = (id: string) => (tourNow && dblTour ? doublesPartner(tourNow.settings, id) : null);
  const scoutNames = scoutNext?.length ? await peopleOf([], scoutNext.flatMap((p) => [p.a, p.b, dblOf(p.a), dblOf(p.b)].filter((x): x is string => !!x))) : new Map();
  // Double : l'equipe (« Dylan & Bilal ») ; le scout suit une EQUIPE (son capitaine dans l'observation).
  const pickName = (id: string) => { const p = dblOf(id); const n = scoutNames.get(id)?.name ?? "?"; return p ? `${n.split(" ")[0]} & ${(scoutNames.get(p)?.name ?? "?").split(" ")[0]}` : n; };
  const scoutPicks = scoutNext ? scoutNext.map((p) => ({ a: { id: p.a, name: pickName(p.a) }, b: { id: p.b, name: pickName(p.b) }, label: p.label, court: pickCourts.get(pairKey(p.a, p.b)) ?? null, started: !!p.started, ...(dblTour ? { doubles: true } : {}) })) : null;
  const scoutable = scoutOpen ? views.filter((v) => v.meSide === null && v.status !== "CANCELLED").sort((x, y) => Number(y.status === "LIVE") - Number(x.status === "LIVE") || y.createdAt - x.createdAt).slice(0, 15) : null;
  // Proposer d'arbitrer (30/11, Sartay : « les eleves au repos : un petit pop up pour leur proposer d'aller arbitrer un match
  // de leur poule ») : un match « a jouer » de ma poule (equipes : d'une autre rencontre), un arbitre par match. Present = une
  // trace dans ce cours ; occupe = arbitre ou scoute deja en direct ; les profs ne sont jamais sollicites. Voir badminton-ref-invite.ts.
  let refInvite: RefInviteData | null = null;
  if (tourNow && writable && session.isActive && nowMs < endMs && meTour && !meTour.gone) {
    const isLive = (m: BmMatch) => matchState(m).status === "LIVE";
    const present = new Set([me.id, ...matches.flatMap((m) => [m.playerAId, m.playerBId, m.createdById]), ...scoutingObs.map((m) => m.createdById)].filter((id) => id === me.id || !people.get(id)?.staff));
    const busy = new Set([...matches.filter((m) => isLive(m) && m.createdById !== m.playerAId && m.createdById !== m.playerBId).map((m) => m.createdById), ...scoutingObs.filter(isLive).map((m) => m.createdById)]);
    let courts = new Map<string, string | null>();
    try { courts = tourCourts(tourNow, tm); } catch { /* sans terrains plutot qu une page en panne */ }
    const inv = refereeInvites(tourNow, tm, present, busy, courts).get(me.id);
    if (inv) refInvite = { a: ref(inv.a), b: ref(inv.b), court: courts.get(pairKey(inv.a, inv.b)) ?? null, label: inv.label, coach: !!readCoachTips(session.settings) };
  }
  // Arbitre-coach (30/11) : les matchs que j'ai arbitres (score donne depuis que le prof a coche la contrainte) sans mes pistes.
  const coachTips = readCoachTips(session.settings);
  const myTipsDue: TipsDueData[] = coachTips && writable ? matches.flatMap((m) => {
    const st = matchState(m);
    return tipsDue(m, me.id, coachTips.since, st.status) ? [{ matchId: m.id, a: ref(m.playerAId), b: ref(m.playerBId), score: (st.sets ?? []).map(([x, y]) => `${x}-${y}`).join(" ") }] : [];
  }) : [];
  // Analyse de MON scouting (Sartay 24/11 : « a la fin de chaque cours, l'eleve pourra, s'il a rempli son auto-eval,
  // demander a recevoir l'analyse de son scouting ») : ce cours, et tous mes cours ; seulement apres l'auto-evaluation.
  const myScout = selfEval ? await loadPlayerScouting(me.id) : null;
  const here = new Set([...matches, ...scoutingObs].map((m) => m.id));
  const scoutHere = myScout ? { rallies: myScout.rallies.filter((r) => here.has(r.matchId)), sheets: myScout.sheets.filter((s) => here.has(s.matchId)), strokes: myScout.strokes.filter((s) => here.has(s.matchId)) } : null;
  const closes = session.closesAt ? new Date(toMs(session.closesAt)).toLocaleTimeString("fr-BE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Brussels" }) : null;

  // Interro des criteres de reussite (30/11) : seulement ici, et seulement tant que le prof la laisse ouverte (rien sur
  // l accueil ni le profil de l eleve, Sartay : « on fera ca une autre fois »).
  const interroOpen = readQuizOpen(session.settings);
  const interroSent = interroOpen ? !!(await db.orm.public.QuizAnswer.where({ sessionId, studentId: me.id }).first()) : false;

  return (
    <div className="min-h-dvh bg-paper">
      <TopBar title={sportTitle(sport)} subtitle={`${readSessionClasses(session.settings).join(" + ")}${session.isActive && closes ? ` · jusqu'à ${closes}` : ""}`} back={{ href: "/eleve", label: "Mon espace" }} />
      {interroOpen && (
        <div className="max-w-xl mx-auto px-4 pt-4">
          <Link href={`/eleve/badminton/${sessionId}/interro`} className={cx("block rounded-2xl border-2 px-4 py-3 text-center font-display font-extrabold transition", interroSent ? "border-line bg-paper text-ink-2" : "border-brand bg-brand-soft text-brand-ink hover:border-brand")}>
            {interroSent ? "📝 Interro envoyée ✅" : "📝 Interro : complète les critères de réussite →"}
          </Link>
        </div>
      )}
      {/* Rappel de l'auto-evaluation, 10 min avant la fin du cours (24/11). */}
      <div className="max-w-xl mx-auto px-4 pt-4 empty:hidden">
        <SelfEvalNudge closesAt={session.closesAt ? toMs(session.closesAt) : null} windowEnd={selfEvalEnd(session)} serverNow={nowMs} sent={!!selfEval} modalKey={`reps_bm_nudge_modal_${sessionId}`} />
      </div>
      {/* Avant le premier match : la forme du jour (une ligne de l'auto-eval) ; apres chaque match : « maintenant ? ». */}
      {!selfEval && writable && nowMs < endMs && <div className="max-w-xl mx-auto px-4 pt-3"><FormeQuick sessionId={sessionId} /></div>}
      {!selfEval && seOpen && !gate.blocked && <AfterMatchPrompt sessionId={sessionId} played={played} closesAt={session.closesAt ? toMs(session.closesAt) : null} serverNow={nowMs} />}
      <BadmintonClient
        sessionId={sessionId}
        meId={me.id}
        writable={writable}
        roster={roster.filter((p) => p.id !== me.id).map(pickerRef)}
        toSign={toSign}
        mine={mine}
        refereed={refereed}
        tour={tourCard}
        liveRules={liveRules}
        theme={sessionTheme(session.settings)}
        scout={scoutMine}
        scoutable={scoutable}
        scoutPicks={scoutPicks}
        scoutPlayFirst={playFirst}
        scoutPick={scoutMine && scoutCfg.pick.includes(me.id) ? scoutMine.level : null}
        scoutAnyone={scoutCfg.anyone}
        scoutResume={scoutResume}
        bet={bet}
        vote={vote}
        strokesOn={scoutOpen && scoutCfg.strokes}
        betTour={betTour}
        betLesson={cons.bet}
        strokeResume={strokeResume}
        strokeTaken={strokeTaken}
        handicapOn={!!cons.handicap}
        refInvite={refInvite}
        tipsDue={myTipsDue}
      />
      <section id="auto-eval" className="max-w-xl mx-auto px-4 pb-10">
        <details open={autoeval === "1"} className={`${ui.card} p-3`}>
          <summary className="cursor-pointer select-none flex items-center justify-between gap-2">
            <span className="font-display font-extrabold text-ink">📝 Mon auto-évaluation</span>
            <span className={cx(ui.chip, selfEval ? ui.chipOk : seOpen ? ui.chipWarn : ui.chipMuted)}>{selfEval ? "envoyée ✅" : seOpen ? (gate.blocked ? `après ${gate.need} match${gate.need > 1 ? "s" : ""} (${gate.played}/${gate.need})` : "à remplir") : "non remplie"}</span>
          </summary>
          <div className="mt-3">
            {selfEval && timingText && <p className={cx("mb-3 rounded-xl px-3 py-2 text-sm font-semibold", timing === "TOP" || timing === "SUPER" ? "bg-success-soft text-success-ink" : timing === "HOMEWORK" || timing === "NEXT_DAY" ? "bg-warn-soft text-warn-ink" : "bg-danger-soft text-danger-ink")}>💬 {timingText}</p>}
            <p className={`${ui.hint} mb-2`}>{grid.title}. À remplir à la fin du cours (au plus tard {BM_SELF_EVAL_DAYS} jours après). Sans elle, pas de classement ELO.</p>
            <SelfEvalGrid
              sessionId={sessionId}
              criteria={grid.criteria}
              instruction={grid.instruction}
              initial={selfEval ? (selfEval.answers as Record<string, string>) : null}
              state={seOpen ? (gate.blocked ? "notYet" : "open") : "expired"}
              notYetText={gateText}
              closesAt={selfEvalEnd(session)}
              submittedAt={sentMs}
              draft
              firstSent
              expiredText={!selfEval && timingText ? timingText : `Le délai de ${BM_SELF_EVAL_DAYS} jours est écoulé.`}
            />
          </div>
        </details>
      </section>
      <section id="analyse" className="max-w-xl mx-auto px-4 pb-10 -mt-6">
        {!myScout ? (
          <div className={cx(ui.card, "p-3 opacity-80")}>
            <p className="font-display font-extrabold text-ink">📊 Analyse de mon scouting 🔒</p>
            <p className={ui.hint}>Remplis d&apos;abord ton auto-évaluation : tu pourras ensuite recevoir l&apos;analyse de ton scouting (où tu gagnes et perds tes points, ta technique vue par les scouts).</p>
          </div>
        ) : (
          <details className={`${ui.card} p-3`}>
            <summary className="cursor-pointer select-none font-display font-extrabold text-ink">📊 Recevoir l&apos;analyse de mon scouting</summary>
            <div className="mt-3 space-y-4">
              {scoutHere && (scoutHere.rallies.length || scoutHere.sheets.length || scoutHere.strokes.length) ? (
                <div>
                  <p className="font-bold mb-1">Ce cours</p>
                  <ScoutView rallies={scoutHere.rallies} sheets={scoutHere.sheets} strokes={scoutHere.strokes} me />
                </div>
              ) : <p className={ui.muted}>Pas encore de scouting sur toi dans ce cours : aucun arbitre n&apos;a noté les impacts de tes matchs, aucun scout n&apos;a rempli ta fiche technique.</p>}
              {(myScout.rallies.length > (scoutHere?.rallies.length ?? 0) || myScout.sheets.length > (scoutHere?.sheets.length ?? 0) || myScout.strokes.length > (scoutHere?.strokes.length ?? 0)) && (
                <details>
                  <summary className="cursor-pointer font-bold">Tous mes cours</summary>
                  <div className="mt-2"><ScoutView rallies={myScout.rallies} sheets={myScout.sheets} strokes={myScout.strokes} me /></div>
                </details>
              )}
            </div>
          </details>
        )}
      </section>
    </div>
  );
}
