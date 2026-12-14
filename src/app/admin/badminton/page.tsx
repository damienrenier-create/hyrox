import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session-server";
import { db } from "@/lib/db";
import { sportTitle } from "@/lib/badminton-sport";
import { sessionSport, sessionEndMs, activeTournament, badmintonRoster, handicapSamples, freeRoster, loadEloBoard, pickleballGroup, sportGames, loadMatches, loadScoutingMatches, loadScoutConfigs, loadTournamentMatches, loadTournaments, peopleOf, pickerRef, BM_STAFF_ROLES, type BmPerson, type BmTournament, type EloBoard } from "@/lib/badminton-server";
import { TIMING_LABEL, selfEvalTiming } from "@/lib/self-eval-timing";
import { readSessionConstraints } from "@/lib/badminton-constraints";
import { readCoachTips, tipsDue, tipsOfMatch, type TipId } from "@/lib/badminton-tips";
import { tourCourts } from "@/lib/badminton-courts";
import { readStrokeTap, strokeScoutOf } from "@/lib/badminton-strokes";
import { VOTE_NONE, latestVotes, readCoachVotes, tallyVotes, votesReceived } from "@/lib/badminton-vote";
import { noteIcon } from "@/lib/student-notes";
import { TOUR_POINTS, bracketOf, calibrateHandicap, formatText, liveRuleOf, playersNow, poolsOf } from "@/lib/badminton-tournament";
import { teamFormatText, teamsOf } from "@/lib/badminton-teams";
import { chainAfterDuo } from "@/lib/badminton-chain";
import { doublesLocks } from "@/lib/badminton-doubles";
import { sessionTheme } from "@/lib/badminton-themes";
import { readScoutConfig, scoutTargetOf, sessionScoutRows, studentOwnLayer } from "@/lib/badminton-scout";
import { ELO_START, eloUnsure, formElo } from "@/lib/badminton-elo";
import { rankElo } from "@/lib/badminton-elo";
import { SELF_EVAL_GRIDS } from "@/lib/wod-engines/core/self-eval";
import { SELF_EVAL_SHORT } from "@/lib/student-self-evals";
import { gradeOfAnswers } from "@/lib/carnet";
import { BM_FREE, matchState, pupilStats, viewOf, type BmMatch, type BmPersonRef } from "@/lib/badminton";
import { isTestClass, notDeleted, readCoTeachers, readSessionClasses, readSessionGuests } from "@/lib/session-roles";
import { isOnePClass, isSessionOpen, linkedClassesFor, toMs } from "@/lib/scheduling";
import { TopBar } from "../../_components/TopBar";
import { BadmintonStaff, type BmEloRow, type BmPupilRow, type BmSelfEvalRow, type BmTourProps } from "./BadmintonStaff";
import type { TourView } from "./TournamentPanel";
import { cx, ui } from "@/lib/ui";
import { NotesPopup } from "../../_components/NotesPopup";
import { InterroPanel } from "./InterroPanel";
import { notedIdsOf, notesForSessions, notesOf } from "@/lib/student-notes-server";

export const dynamic = "force-dynamic";
// Heure de la lecture (hors du rendu, regle react-hooks/purity) : le chrono du tournoi par equipes s'y recale.
function currentTime(): number {
  return Date.now();
}

// Bilan par eleve : stats sur les matchs donnes, tries par classe puis par nom (les profs ne sont pas listes).
function pupilRows(ids: string[], people: Map<string, BmPerson>, matches: BmMatch[]): BmPupilRow[] {
  const states = matches.map((m) => ({ match: m, state: matchState(m) }));
  return ids
    .map((id) => { const p = people.get(id); return { id, name: p?.name ?? "?", lastName: p?.lastName ?? "", firstName: p?.firstName ?? "", className: p?.className ?? null, staff: p?.staff ?? false, stats: pupilStats(id, states) }; })
    .filter((r) => !r.staff)
    .sort((a, b) => (a.className ?? "").localeCompare(b.className ?? "", "fr", { numeric: true }) || a.lastName.localeCompare(b.lastName, "fr") || a.firstName.localeCompare(b.firstName, "fr"))
    .map(({ id, name, className, stats }) => ({ id, name, className, stats }));
}
// Classement ELO (tous les matchs de toutes les seances + matchs libres officiels, inter-classes). `test` : la classe de
// test, son monde a part.
// only (pickleball, 04/12) : les eleves du pickleball seulement ; `games` = leurs matchs de pickleball.
function eloRows(board: EloBoard, test: boolean, only?: Set<string>): BmEloRow[] {
  return rankElo([...board.entries.values()].filter((e) => board.test.has(e.id) === test && (!only || only.has(e.id)))).map((e) => {
    const p = board.people.get(e.id);
    return { id: e.id, name: p?.name ?? "?", className: p?.className ?? null, rating: e.rating, games: sportGames(board, e), won: e.won, draws: e.draws, lost: e.lost, provisional: e.provisional };
  });
}

// Badminton, cote prof (Sartay 20/10) : tous les matchs d'une seance avec leur historique (qui a encode, corrige,
// signe), le bilan par eleve (y compris ceux qui n'ont encode aucun match), et les gestes du prof : valider, corriger,
// annuler, encoder un match. Ouvert aussi au compte GREFFIER (PC projete : le greffier d'une seance badminton mene ici).
// `?session=libre` (03/11) : les matchs libres (entre classes, hors cours) ; la validation du prof les rend officiels.
export default async function AdminBadmintonPage({ searchParams }: { searchParams: Promise<{ session?: string }> }) {
  const user = await getSession();
  if (!user || !BM_STAFF_ROLES.includes(user.role)) redirect("/");
  const { session: wanted } = await searchParams;
  const all = (await db.orm.public.Session.where({ wodType: "BADMINTON" }).all()).filter(notDeleted).sort((a, b) => toMs(b.opensAt ?? b.createdAt) - toMs(a.opensAt ?? a.createdAt));
  const free = wanted === BM_FREE;
  const session = free ? null : all.find((s) => s.id === wanted) ?? all.find((s) => isSessionOpen(s)) ?? all[0] ?? null;
  const back = user.role === "GREFFIER" ? undefined : { href: "/admin", label: "Console" };
  const label = (s: (typeof all)[number]) => `${new Date(toMs(s.opensAt ?? s.createdAt)).toLocaleDateString("fr-BE", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "Europe/Brussels" })} · ${readSessionClasses(s.settings).join("+")}`;
  const nav = (
    <nav className="flex flex-wrap gap-1.5">
      <Link href={`/admin/badminton?session=${BM_FREE}`} className={cx(ui.chip, free ? ui.chipBrand : ui.chipMuted, "text-sm py-1")}>🆓 Matchs libres</Link>
      {all.slice(0, 12).map((s) => (
        <Link key={s.id} href={`/admin/badminton?session=${s.id}`} className={cx(ui.chip, s.id === session?.id ? ui.chipBrand : ui.chipMuted, "text-sm py-1")}>{isSessionOpen(s) ? "● " : ""}{label(s)}</Link>
      ))}
    </nav>
  );

  if (free) {
    const [matches, roster, board] = await Promise.all([loadMatches(BM_FREE), freeRoster(false), loadEloBoard()]);
    const people = await peopleOf(matches);
    const byId = new Map(roster.map((p) => [p.id, p]));
    const ref = (id: string): BmPersonRef => { const p = people.get(id) ?? byId.get(id); return { id, name: p?.name ?? "?", className: p?.className ?? null }; };
    const views = matches.map((m) => viewOf(m, user.id, true, ref));
    const rows = pupilRows([...new Set(matches.flatMap((m) => [m.playerAId, m.playerBId]))], people, matches);
    return (
      <div className={ui.page}>
        <TopBar title="🏸 Badminton" subtitle="Matchs libres · entre classes, en dehors des cours" back={back} />
        <main className={`${ui.container} py-5 space-y-4`}>
          {nav}
          <p className={ui.hint}>Un match libre compte au classement quand il est officiel : 2 élèves l&apos;ont attesté (l&apos;arbitre en est un), ou un prof l&apos;a validé (« Valider (officiel) »).</p>
          <BadmintonStaff sessionId={BM_FREE} viewerId={user.id} views={views} rows={rows} roster={roster.map(pickerRef)} selfEvals={[]} seCols={[]} elo={eloRows(board, false)} groupClasses={[]} free noted={await notedIdsOf(user.id)} />
        </main>
      </div>
    );
  }

  if (!session) {
    return (
      <div className={ui.page}>
        <TopBar title="🏸 Badminton" subtitle="Matchs encodés par les élèves" back={back} />
        <main className={`${ui.container} py-6 space-y-4`}>
          {nav}
          <p className={`${ui.cardPad} ${ui.muted}`}>Aucune séance Badminton pour l&apos;instant. Dans la console, ajoutez une séance-type « Badminton » à un cycle : les séances s&apos;ouvriront ensuite toutes seules pendant les créneaux, comme pour l&apos;Eval.</p>
        </main>
      </div>
    );
  }

  const [matches, roster] = await Promise.all([loadMatches(session.id), badmintonRoster(session)]);
  const scoutingObs = await loadScoutingMatches(session.id); // observations de scouting (26/11) : seulement pour le scouting
  // Qui scoute quoi (27/11, Sartay : « je voudrais pouvoir voir qui scoute quoi ») : les observations en cours.
  const liveObs = scoutingObs.filter((m) => matchState(m).status === "LIVE");
  const obsPeople = liveObs.length ? await peopleOf(liveObs, liveObs.map((m) => m.createdById)) : new Map();
  const obsName = (id: string) => obsPeople.get(id)?.name ?? "?";
  const scoutLive = liveObs.map((m) => {
    const undone = new Set(m.events.filter((e) => e.kind === "UNRALLY" && e.targetId).map((e) => e.targetId as string));
    const target = strokeScoutOf(m); // 14/12 : un scout d'impacts note le match (les deux joueurs) ; un scout de coups, un joueur
    return {
      id: m.id,
      scout: obsName(m.createdById),
      player: target ? obsName(target) : null,
      opponent: target ? obsName(target === m.playerAId ? m.playerBId : m.playerAId) : null,
      match: `${obsName(m.playerAId)} – ${obsName(m.playerBId)}`,
      mode: strokeScoutOf(m) ? ("STROKES" as const) : ("IMPACTS" as const),
      n: m.events.filter((e) => (e.kind === "RALLY" || e.kind === "STROKE") && !undone.has(e.id)).length,
      since: m.createdAt,
    };
  }).sort((a, b) => a.since - b.since);
  const people = await peopleOf(matches, roster.map((p) => p.id));
  const ref = (id: string): BmPersonRef => { const p = people.get(id); return { id, name: p?.name ?? "?", className: p?.className ?? null }; };
  const views = matches.map((m) => viewOf(m, user.id, true, ref));
  // Bilan : les eleves de la seance, plus ceux qui y ont joue sans en faire partie (classe changee entre-temps).
  // (Les 1P, proposes comme adversaires, ne sont listes que s'ils ont joue.)
  const classes = readSessionClasses(session.settings);
  const rows = pupilRows([...new Set([...roster.filter((p) => p.className && classes.includes(p.className)).map((p) => p.id), ...matches.flatMap((m) => [m.playerAId, m.playerBId])])], people, matches);
  // Auto-evaluations de la seance (grille badminton, 03/11) : une ligne par eleve du bilan, remplie ou pas.
  const selfRows = await db.orm.public.SelfEvaluation.where({ sessionId: session.id }).all();
  const selfIds = [...new Set([...rows.map((r) => r.id), ...selfRows.map((r) => r.studentId)])];
  const selfPeople = await peopleOf([], selfIds);
  // Donnees pour l'eval (27/11, Sartay : « ce sont des datas qui serviront a l'eval » ; « les notes que je mets sur les eleves
  // doivent aussi servir a l'eval : une tenue manquante… ») : les voix recues aux 3 votes de fin de cours, et MES notes sur
  // l'eleve ecrites le jour du cours, plus celles qui courent encore ce jour-la (certificat jusqu'au…). Une note masquee
  // (« ne plus me la montrer ») reste un fait : elle compte.
  const allVotes = readCoachVotes(session.settings);
  const received = { coach: votesReceived(allVotes, "COACH"), hard: votesReceived(allVotes, "HARD"), nice: votesReceived(allVotes, "NICE") };
  const dayOf = (ms: number) => Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO("Europe/Brussels").toPlainDate().toString();
  const courseDay = dayOf(sessionEndMs(session));
  const myNotes = await notesOf(user.id);
  const notesFor = (id: string) => myNotes
    .filter((n) => n.studentId === id && (dayOf(n.createdAt) === courseDay || (n.until !== null && n.until >= courseDay && dayOf(n.createdAt) <= courseDay)))
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((n) => ({ icon: noteIcon(n.category), text: n.text }));
  // Arbitre-coach (30/11, Sartay : « oui, fais le recap ») : les pistes RECUES par chaque eleve a ce cours (une par arbitre et
  // par match), combien de matchs il a coaches (pistes donnees) et combien il en doit encore.
  const coachTips = readCoachTips(session.settings);
  const tipsIn = new Map<string, { ids: Map<TipId, number>; matches: Set<string> }>();
  const tipsGiven = new Map<string, Set<string>>();
  const tipsOwed = new Map<string, number>();
  for (const m of matches) {
    const st = matchState(m).status;
    if (st === "CANCELLED") continue;
    for (const t of tipsOfMatch(m)) {
      const r = tipsIn.get(t.target) ?? { ids: new Map<TipId, number>(), matches: new Set<string>() };
      for (const id of t.ids) r.ids.set(id, (r.ids.get(id) ?? 0) + 1);
      r.matches.add(m.id);
      tipsIn.set(t.target, r);
      tipsGiven.set(t.by, (tipsGiven.get(t.by) ?? new Set()).add(m.id));
    }
    if (coachTips && tipsDue(m, m.createdById, coachTips.since, st)) tipsOwed.set(m.createdById, (tipsOwed.get(m.createdById) ?? 0) + 1);
  }
  const tipsOf = (id: string) => {
    const r = tipsIn.get(id);
    const given = tipsGiven.get(id)?.size ?? 0, owed = tipsOwed.get(id) ?? 0;
    if (!r && !given && !owed) return undefined;
    return { received: r ? [...r.ids].sort((x, y) => y[1] - x[1]).map(([tip, n]) => ({ id: tip, n })) : [], matches: r?.matches.size ?? 0, given, owed };
  };
  const selfEvals: BmSelfEvalRow[] = selfIds
    .map((id) => {
      const p = selfPeople.get(id);
      const se = selfRows.find((r) => r.studentId === id);
      const answers = (se?.answers as Record<string, string> | null) ?? null;
      return { id, name: p?.name ?? "?", lastName: p?.lastName ?? "", firstName: p?.firstName ?? "", className: p?.className ?? null, answers, grade: answers ? gradeOfAnswers(answers, "BADMINTON") : null, at: se ? toMs(se.submittedAt) : null, timing: se ? TIMING_LABEL[selfEvalTiming(toMs(se.submittedAt), sessionEndMs(session))] : null };
    })
    .sort((a, b) => (a.className ?? "").localeCompare(b.className ?? "", "fr", { numeric: true }) || a.lastName.localeCompare(b.lastName, "fr") || a.firstName.localeCompare(b.firstName, "fr"))
    .map(({ id, name, className, answers, grade, at, timing }) => ({ id, name, className, answers, grade, at, timing, votes: { coach: received.coach.get(id) ?? 0, hard: received.hard.get(id) ?? 0, nice: received.nice.get(id) ?? 0 }, notes: notesFor(id), tips: tipsOf(id) }));
  const seCols = SELF_EVAL_GRIDS.badminton.criteria.map((c) => ({ id: c.id, short: SELF_EVAL_SHORT[c.id] ?? c.label, label: c.label }));
  const sport = await sessionSport(session); // pickleball (03/12) : son ELO, son nom
  const board = await loadEloBoard(sport);
  const pkGroup = sport === "PICKLEBALL" ? await pickleballGroup() : null; // classement du pickleball : ses eleves seulement (04/12)
  const elo = eloRows(board, classes.length > 0 && classes.every((c) => isTestClass(c)), pkGroup?.ids);
  // Tournois (09/11) : participants proposes = les eleves de la seance (coches : ceux qui y ont deja joue ou arbitre). Les
  // matchs d'un tournoi se lisent toutes seances confondues (il peut se continuer au cours suivant).
  let tours = await loadTournaments(session.id);
  // Equipes de 2 suivies d'un grand tableau (07/12) : il se lance tout seul quand toutes les rencontres sont jouees.
  if (await chainAfterDuo(session, tours)) tours = await loadTournaments(session.id);
  const present = new Set(matches.flatMap((m) => [m.playerAId, m.playerBId, m.createdById]));
  // Eleves de 1P rattaches a ces classes (ils y ont deja joue) : proposes et coches comme les eleves de la classe.
  const oneP = roster.filter((p) => !p.staff && isOnePClass(p.className));
  const linked = await linkedClassesFor(oneP.map((p) => p.id));
  const attached = new Set(oneP.filter((p) => [...(linked.get(p.id) ?? [])].some((c) => classes.includes(c))).map((p) => p.id));
  const tourView = async (t: BmTournament): Promise<TourView> => {
    const tm = await loadTournamentMatches(t.id);
    const tp = await peopleOf(tm, [...t.players.map((p) => p.studentId), ...Object.values(t.settings.doubles ?? {})]); // + partenaires des doubles (11/12)
    const dbl = t.settings.doubles; // double : « Capitaine & Partenaire » a la place du capitaine
    const nameOf = (id: string) => { const n = tp.get(id)?.name ?? "?"; const p = dbl?.[id]; return p ? `${n} & ${tp.get(p)?.name ?? "?"}` : n; };
    const now = t.kind === "HANDICAP" ? playersNow(t.players, tm, t.settings) : t.players; // ELO du moment (13/11)
    const teams = t.kind === "TEAMS" ? teamsOf(t.players, tm, t.settings) : null; // tournoi par equipes (24/11)
    return {
      id: t.id,
      kind: t.kind,
      label: t.label,
      format: teams ? teamFormatText(t.settings, teams.teams.length) : `${dbl ? "Doubles · " : ""}${formatText(t.settings)}`,
      pools: t.kind === "BRACKET" || teams ? null : poolsOf(now, tm, t.kind === "HANDICAP" ? t.settings : null, t.settings.poolLegs, !t.closedAt), // tournoi clos : pas de revanche automatique
      bracket: t.kind === "BRACKET" ? bracketOf(t.players, tm) : null,
      teams,
      now: currentTime(),
      names: Object.fromEntries(t.players.map((p) => [p.studentId, { name: nameOf(p.studentId), className: dbl?.[p.studentId] ? null : tp.get(p.studentId)?.staff ? "prof" : tp.get(p.studentId)?.className ?? null }])),
      gone: t.players.filter((p) => p.gone).map((p) => p.studentId),
      settings: t.settings,
      players: now,
      // Contraintes de la lecon (26/11 soir) : point de depart des pastilles ⚖️ 🎯 🎲 de chaque match.
      courts: t.closedAt ? undefined : (() => { try { return Object.fromEntries(tourCourts({ ...t, players: now }, tm)); } catch { return undefined; } })(), // terrains (27/11)
      // Doubles (11/12) : handicap toujours (somme des ELO), jamais de mise.
      lesson: { handicap: !!dbl || !!readSessionConstraints(session.settings).handicap, bet: !dbl && readSessionConstraints(session.settings).bet, theme: !!sessionTheme(session.settings) },
      // Equipes et poules des doubles modifiables (11/12, glisser-deposer) : joueurs, ELO du moment, verrous.
      doublesEdit: dbl ? (() => {
        const locks = doublesLocks(t.players, dbl, tm, t.players.filter((p) => p.gone).map((p) => p.studentId));
        const rt = (id: string) => Math.round(board.entries.get(id)?.rating ?? ELO_START);
        return {
          teams: t.players.map((p) => { const partner = dbl[p.studentId] ?? null; return { captain: p.studentId, partner, names: [tp.get(p.studentId)?.name ?? "?", partner ? tp.get(partner)?.name ?? "?" : ""] as [string, string], elos: [rt(p.studentId), partner ? rt(partner) : 0] as [number, number], pool: p.pool, seed: p.seed, locked: locks.teams.includes(p.studentId) }; }),
          lockedPools: locks.pools,
        };
      })() : undefined,
    };
  };
  const active = activeTournament(tours);
  // Vote du meilleur coach (27/11) : le dernier tournoi de la seance, groupe par groupe.
  const lastTour = [...tours].sort((x, y) => y.createdAt - x.createdAt)[0] ?? null;
  const tally = lastTour ? tallyVotes(lastTour, readCoachVotes(session.settings)) : [];
  const votePeople = tally.length ? await peopleOf([], [...new Set(tally.flatMap((g) => g.votes.map((v) => v.id)))]) : new Map();
  const coachVotes = lastTour ? tally.map((g) => ({ group: lastTour.kind === "TEAMS" ? `Équipe ${g.group}` : lastTour.kind === "BRACKET" ? "Tableau" : `Poule ${g.group}`, voters: g.voters, size: g.size, votes: g.votes.map((v) => ({ id: v.id, name: votePeople.get(v.id)?.name ?? "?", n: v.n })) })) : [];
  // Qui a vote pour qui (27/11, Sartay : « ou est-ce que je vois qui a vote pour qui ? ») : la derniere voix de chacun, pour
  // chacun des 3 votes ; puis les joueurs du tournoi qui n'ont pas encore vote.
  const lastBy = { coach: latestVotes(allVotes, "COACH"), hard: latestVotes(allVotes, "HARD"), nice: latestVotes(allVotes, "NICE") };
  const voterIds = [...new Set(allVotes.map((v) => v.by))];
  const silentIds = lastTour ? lastTour.players.map((p) => p.studentId).filter((id) => !voterIds.includes(id)) : [];
  const vp = voterIds.length || silentIds.length ? await peopleOf([], [...new Set([...allVotes.flatMap((v) => [v.by, v.for]), ...silentIds])]) : new Map();
  const vn = (id: string | undefined) => (id ? vp.get(id)?.name ?? "?" : null);
  const voteDetail = voterIds.map((id) => ({ id, name: vn(id) ?? "?", className: vp.get(id)?.className ?? null, coach: lastBy.coach.get(id) === VOTE_NONE ? "🚫 personne" : lastBy.coach.get(id) === id ? "🙋 lui-même" : vn(lastBy.coach.get(id)), hard: vn(lastBy.hard.get(id)), nice: vn(lastBy.nice.get(id)) })).sort((a, b) => a.name.localeCompare(b.name, "fr"));
  const noVote = silentIds.filter((id) => !vp.get(id)?.staff).map((id) => ({ id, name: vn(id) ?? "?" })).sort((a, b) => a.name.localeCompare(b.name, "fr"));
  const previous = tours.find((t) => t.closedAt) ?? null;
  // Eleves seulement : un prof est dans toutes les listes de joueurs, il ne doit pas faire remonter ses tournois partout.
  const rosterIds = new Set(roster.filter((p) => !p.staff).map((p) => p.id));
  const elsewhere = active ? [] : (await loadTournaments(null)).filter((t) => t.sessionId !== session.id && t.players.some((p) => rosterIds.has(p.studentId)));
  // Profs de la seance (16/11, Sartay : « par defaut dans tous les tournois de la classe, je dois pouvoir selectionner le
  // prof titulaire ») : titulaire, co-profs et le prof connecte, en tete des participants, PAS coches d'office.
  const teachers = [...new Set([session.teacherId, ...readCoTeachers(session.settings), user.id].filter((x): x is string => !!x))]
    .map((id) => roster.find((p) => p.staff && p.id === id))
    .filter((p): p is BmPerson => !!p);
  // Eleves invites d'une autre classe (17/11) : proposes et coches comme ceux de la classe.
  const guests = new Set(readSessionGuests(session.settings));
  // form / unsure (30/11) : ELO de forme et ELO incertain, pour composer les equipes « chaque duel serre ».
  const formOf = (id: string) => ({ form: Math.round(formElo(board.entries.get(id), ELO_START)), unsure: eloUnsure(board.entries.get(id)?.games ?? 0) });
  // titular (06/12) : le prof titulaire, qui complete les equipes de 2 quand le nombre de joueurs est impair.
  const teacherRow = (p: BmPerson) => ({ id: p.id, name: p.name, className: "prof", elo: Math.round(board.entries.get(p.id)?.rating ?? ELO_START), ...formOf(p.id), present: present.has(p.id), staff: true, titular: p.id === session.teacherId });
  // Regle de chaque match du tournoi en cours (le prof qui reprend un arbitrage en direct garde l'objectif du match).
  const activeNow = active && active.kind === "HANDICAP" ? { ...active, players: playersNow(active.players, await loadTournamentMatches(active.id), active.settings) } : active;
  const liveRules = Object.fromEntries(activeNow ? matches.filter((m) => m.tournamentId === activeNow.id).map((m) => [m.id, liveRuleOf(activeNow, m)]) : []);
  // Scouting (24/11) : reglages de la seance, et les couches particulieres des eleves (dernier reglage, toutes seances).
  const scoutCfg = readScoutConfig(session.settings);
  const scoutAll = await loadScoutConfigs();
  const tour: BmTourProps = {
    entrants: [
      ...teachers.map(teacherRow),
      ...roster
        .filter((p) => !p.staff && ((p.className && classes.includes(p.className)) || present.has(p.id) || attached.has(p.id) || guests.has(p.id)))
        .map((p) => ({ id: p.id, name: p.name, className: p.className, elo: Math.round(board.entries.get(p.id)?.rating ?? ELO_START), ...formOf(p.id), present: present.has(p.id) })),
    ],
    active: active ? await tourView(active) : null,
    previous: previous ? await tourView(previous) : null,
    // Retardataires possibles : les eleves de la seance pas encore dans le tournoi en cours.
    candidates: active ? [...teachers.map((p) => ({ id: p.id, name: p.name, className: "prof" })), ...roster.filter((p) => !p.staff && ((p.className && classes.includes(p.className)) || present.has(p.id) || attached.has(p.id) || guests.has(p.id))).map((p) => ({ id: p.id, name: p.name, className: p.className }))].filter((p) => !active.players.some((x) => x.studentId === p.id)) : [],
    // Bareme du handicap par longueur de set, pour l'apercu (le serveur le recalcule au lancement).
    calibrations: active ? {} : ((s) => Object.fromEntries(TOUR_POINTS.map((p) => [p, calibrateHandicap(s, p)])))(handicapSamples(board)),
    elsewhere: elsewhere.map((t) => ({ id: t.id, label: t.label, players: t.players.length, when: `le ${new Date(t.createdAt).toLocaleDateString("fr-BE", { weekday: "long", day: "2-digit", month: "2-digit", timeZone: "Europe/Brussels" })}` })),
  };

  // Scouter moi-meme (30/11) : mes observations en cours (impacts ou coups), a reprendre depuis n'importe quel appareil.
  const myObs = scoutingObs.filter((m) => m.createdById === user.id && matchState(m).status === "LIVE");
  const myScouts = {
    impacts: myObs.filter((m) => !strokeScoutOf(m)).map((m) => { const tg = scoutTargetOf(m); return { id: m.id, aName: ref(m.playerAId).name, bName: ref(m.playerBId).name, sets: matchState(m).sets ?? [[0, 0]], focus: (tg === m.playerAId ? 0 : tg === m.playerBId ? 1 : null) as 0 | 1 | null }; }),
    strokes: myObs.filter((m) => !!strokeScoutOf(m)).map((m) => {
      const pid = strokeScoutOf(m)!;
      const undone = new Set(m.events.filter((e) => e.kind === "UNRALLY" && e.targetId).map((e) => e.targetId as string));
      const taps = m.events.filter((e) => e.kind === "STROKE" && e.targetId === pid && !undone.has(e.id)).sort((x, y) => x.at - y.at).flatMap((e) => { const t = readStrokeTap(e.data); return t ? [{ id: e.id, tap: t }] : []; });
      return { id: m.id, playerId: pid, playerName: ref(pid).name, oppName: ref(pid === m.playerAId ? m.playerBId : m.playerAId).name, taps };
    }),
  };
  return (
    <div className={ui.page}>
      <TopBar title={sportTitle(sport)} subtitle={`${readSessionClasses(session.settings).join(" + ")} · ${isSessionOpen(session) ? "séance ouverte" : "séance fermée"}`} back={back} />
      <main className={`${ui.container} py-5 space-y-4`}>
        {nav}
        <NotesPopup notes={await notesForSessions(user.id, [session])} title={readSessionClasses(session.settings).join(" + ")} />
        <InterroPanel sessionId={session.id} settings={session.settings} pupils={roster.filter((p) => !p.staff && p.className && classes.includes(p.className))} showResults={user.role !== "GREFFIER"} />
        <BadmintonStaff myScouts={myScouts} coachVotes={coachVotes} voteDetail={voteDetail} noVote={noVote} scoutLive={scoutLive} sessionId={session.id} viewerId={user.id} views={views} rows={rows} roster={roster.map(pickerRef)} selfEvals={selfEvals} seCols={seCols} elo={elo} groupClasses={classes} pickle={sport === "PICKLEBALL"} tour={tour} liveRules={liveRules} noted={await notedIdsOf(user.id)} sessionTheme={sessionTheme(session.settings)} constraints={{ ...readSessionConstraints(session.settings), tips: !!readCoachTips(session.settings) }} scoutCfg={scoutCfg} scoutDoubles={!!active?.settings.doubles} scoutStudents={rows.map((r) => ({ id: r.id, name: r.name, className: r.className, own: studentOwnLayer(r.id, scoutCfg, scoutAll) }))} scoutRows={sessionScoutRows([...matches, ...scoutingObs].map((m) => ({ id: m.id, playerAId: m.playerAId, playerBId: m.playerBId, events: m.events, cancelled: matchState(m).status === "CANCELLED" })), rows.map((r) => r.id))} />
      </main>
    </div>
  );
}
