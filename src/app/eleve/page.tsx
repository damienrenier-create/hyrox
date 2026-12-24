import { isPickleball, sportTitle } from "@/lib/badminton-sport";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session-server";
import { db } from "@/lib/db";
import { sessionsForStudent, wodLabel, fmtDate, type StudentSessionRow } from "@/lib/student-sessions";
import { openSessionsForStudent, toMs } from "@/lib/scheduling";
import { refereeAccess } from "@/lib/referee-access";
import { LogoutButton } from "../_components/LogoutButton";
import { RefereeRequest } from "./RefereeRequest";
import { EleveTabs } from "./EleveTabs";
import { InstallButton } from "../_components/InstallButton";
import { AppOpenPing } from "../_components/AppOpenPing";
import { loadSelfEvalHistory } from "@/lib/student-self-evals";
import { evalBaremeVisible } from "@/lib/eval-bareme-server";
import { TopBar } from "../_components/TopBar";
import { cx, ui } from "@/lib/ui";
import { isBirthdayToday } from "@/lib/birthday";
import { isWinterArc } from "@/lib/winter-arc";
import { notDeleted, readQuizOpen, readSessionSex } from "@/lib/session-roles";
import { sexLabel } from "@/lib/journal";
import { badmintonTabVisible, loadMatches, loadTournaments, preferTournamentSessions, selfEvalEnd, sessionEndMs } from "@/lib/badminton-server";
import { BM_FREE, matchState, mustSign, pupilStats, viewOf, type BmMatch } from "@/lib/badminton";
import { readCoachVotes, voteKindsFor, voteOpen, votesLeft } from "@/lib/badminton-vote";
import { SelfEvalNudge } from "../_components/SelfEvalNudge";
import { isSport, sportHeading, type Sport } from "@/lib/sport";

// Heure de la lecture (hors du rendu, regle react-hooks/purity) : le rappel d'auto-evaluation s'y recale.
function currentTime(): number {
  return Date.now();
}

export default async function ElevePage() {
  const user = await getSession();
  if (!user) redirect("/");
  if (user.role !== "STUDENT") redirect(user.role === "GREFFIER" ? "/greffier" : user.role === "MASTER_ADMIN" ? "/admin" : "/touche-coule");

  // Les seances de ma classe s'ouvrent automatiquement pendant mon creneau (voir scheduling.ts).
  const me = await db.orm.public.User.where({ id: user.id }).first();
  const birthday = isBirthdayToday(me?.dateOfBirth);
  const winterArc = isWinterArc(me?.winterArcUntil); // oui a l'interrupteur du greffier (Sartay 01/10)
  // Deux seances de badminton ouvertes (26/11) : celle ou un tournoi est lance passe seule (voir preferTournamentSessions).
  const { sessions: openSessions, tour: bmTour } = await preferTournamentSessions(await openSessionsForStudent(user.id, user.className ?? null), user.id);
  const mine = await sessionsForStudent(user.id);
  const openIds = new Set(openSessions.map((s) => s.id));
  // Sartay 29/09 nuit : l'eleve ne voit que les WOD qu'il a vraiment faits (equipe avec au moins un resultat),
  // ranges par cycle puis par type de WOD ; rien d'autre.
  const history = mine.filter((r) => !openIds.has(r.sessionId) && r.recorded);
  const byCycle = groupHistory(history);
  const { todo } = await loadSelfEvalHistory(user.id, mine);
  // Onglet « Baremes » : pour les classes qui font le WOD Eval (05/10).
  const bareme = await evalBaremeVisible(user.className, [...openSessions, ...mine].some((s) => s.wodType === "HYROX"));
  const classement = await badmintonTabVisible(user.id, user.className ?? null);
  // QCM bonus du Hyrox (01/10) : ouvert par le prof, une reponse par eleve.
  const quizDone = new Set((await db.orm.public.QuizAnswer.where({ studentId: user.id }).all()).map((a) => a.sessionId));
  const hyroxIds = [...new Set([...openSessions, ...history.map((r) => ({ id: r.sessionId, wodType: r.wodType }))].filter((s) => s.wodType === "HYROX").map((s) => s.id))];
  const quizOpenIds = new Set(hyroxIds.length ? (await db.orm.public.Session.where((s) => s.id.in(hyroxIds)).all()).filter((s) => readQuizOpen(s.settings)).map((s) => s.id) : []);
  const quizLink = (id: string) => (quizOpenIds.has(id) || quizDone.has(id) ? { href: `/eleve/${id}/qcm`, label: quizDone.has(id) ? "📝 QCM répondu" : "📝 QCM bonus ouvert" } : null);

  // Badminton (Sartay 20/10) : pour chaque seance ouverte, les matchs que l'eleve doit encore signer ; et ses seances de
  // badminton passees (il n'est dans aucune equipe : elles n'apparaissent pas dans « Mes WOD »).
  const toSignBy = new Map<string, number>();
  // Auto-evaluations deja envoyees (rappel des 10 dernieres minutes sur la carte Badminton, 24/11).
  const selfSent = new Set((await db.orm.public.SelfEvaluation.where({ studentId: user.id }).all()).map((r) => r.sessionId));
  // Votes de fin de cours (27/11, Sartay : « je voudrais que les votes soient systematiques apres un cours tournoi ») : tant
  // que le vote est ouvert (fin -10 min -> fin +3 jours, 30/11), la carte du cours dit combien il en reste a faire.
  const votesTodo = new Map<string, number>();
  const countVotes = async (s: { id: string; settings: unknown; closesAt?: unknown; raceEndedAt?: unknown; createdAt: unknown }, ms: BmMatch[]) => {
    if (!voteOpen(sessionEndMs(s as Parameters<typeof sessionEndMs>[0]), currentTime())) return;
    const last = (await loadTournaments(s.id)).sort((x, y) => y.createdAt - x.createdAt)[0] ?? null;
    const n = votesLeft(voteKindsFor(last, ms, user.id), readCoachVotes(s.settings), user.id).length;
    if (n > 0) votesTodo.set(s.id, n);
  };
  for (const s of openSessions.filter((x) => x.wodType === "BADMINTON")) {
    const ms = await loadMatches(s.id);
    toSignBy.set(s.id, ms.filter((m) => mustSign(m, matchState(m), user.id)).length);
    await countVotes(s, ms);
  }
  const myMatchRows = [
    ...(await db.orm.public.BadmintonMatch.where({ playerAId: user.id }).all()),
    ...(await db.orm.public.BadmintonMatch.where({ playerBId: user.id }).all()),
    ...(await db.orm.public.BadmintonMatch.where({ createdById: user.id }).all()),
  ];
  const bmSessionIds = [...new Set(myMatchRows.map((m) => m.sessionId))].filter((id): id is string => !!id && !openIds.has(id));
  const bmPast = bmSessionIds.length ? (await db.orm.public.Session.where((s) => s.id.in(bmSessionIds)).all()).filter(notDeleted).sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)) : [];
  const bmHistory = [];
  for (const s of bmPast) {
    const ms = await loadMatches(s.id);
    const st = pupilStats(user.id, ms.map((m) => ({ match: m, state: matchState(m) })));
    await countVotes(s, ms);
    bmHistory.push({ id: s.id, dateMs: toMs(s.createdAt), st, toSign: ms.filter((m) => mustSign(m, matchState(m), user.id)).length });
  }

  // Matchs libres (03/11, entre classes, hors cours) : ce que l'eleve doit signer ou attester.
  const free = classement ? (await loadMatches(BM_FREE)).map((m) => viewOf(m, user.id, false, (id) => ({ id, name: "", className: null }))) : [];
  const freeToSign = free.filter((v) => v.status === "PENDING" && v.can.validate).length;
  const freeToAttest = free.filter((v) => v.can.attest).length;

  // Sports collectifs (24/12) : mes equipes du cours sur la carte.
  const sportOpen = openSessions.filter((x) => isSport(x.wodType)).map((x) => x.id);
  const sportTeams = new Map<string, string[]>();
  if (sportOpen.length) {
    const rows = (await db.orm.public.SportTeamMember.where({ userId: user.id }).all()).filter((m) => !m.leftAt && sportOpen.includes(m.sessionId));
    const teams = rows.length ? await db.orm.public.SportTeam.where((t) => t.id.in(rows.map((m) => m.teamId))).all() : [];
    for (const m of rows) { const t = teams.find((x) => x.id === m.teamId); if (t) sportTeams.set(m.sessionId, [...(sportTeams.get(m.sessionId) ?? []), t.name || `Équipe ${t.number}`]); }
  }
  const cards = [];
  for (const s of openSessions) {
    const membership = mine.find((r) => r.sessionId === s.id) ?? null;
    // Arbitrage uniquement si autorise (encode par le greffier, ou demande acceptee) : voir referee-access.ts
    const access = await refereeAccess(s.id, user);
    cards.push({ s, membership, access });
  }

  return (
    <div className={ui.page}>
      <TopBar title={birthday ? `${user.name} 🎂` : user.name} subtitle={`${birthday ? `${user.className ?? ""} · joyeux anniversaire !` : (user.className ?? "")}${winterArc ? " · ❄️ winter arc jusqu'au 30 décembre" : ""}`} right={<LogoutButton />} />

      <main className="max-w-2xl mx-auto p-4 space-y-6">
        <EleveTabs active="wods" todo={todo.length} bareme={bareme} classement={classement} />
        <InstallButton dismissible />
        <AppOpenPing userId={user.id} />

        <section>
          <h2 className={`${ui.eyebrow} mb-2`}>{cards.length > 0 && cards.every((c) => c.s.wodType === "BADMINTON" || isSport(c.s.wodType)) ? "Cours en ce moment" : "WOD en cours"}</h2>
          {cards.length === 0 ? (
            <p className={`${ui.cardPad} ${ui.muted}`}>
              Aucune séance ouverte pour ta classe en ce moment. Elle s&apos;ouvrira automatiquement pendant ton cours d&apos;EP (ou quand le prof l&apos;ouvrira).
            </p>
          ) : (
            <div className="space-y-3">
              {cards.map(({ s, membership, access }) => isSport(s.wodType) ? (
                <Link key={s.id} href={`/eleve/sport/${s.id}`} className={`${ui.card} border-brand/40 p-4 block hover:border-brand transition`}>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div>
                      <div className="font-display font-extrabold text-lg">{sportHeading(s.wodType as Sport)}</div>
                      <div className="text-xs text-ink-2">{fmtDate(s.createdAt)} · ouvert{s.closesAt ? ` jusqu'à ${new Date(toMs(s.closesAt)).toLocaleTimeString("fr-BE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Brussels" })}` : ""}</div>
                    </div>
                    {sportTeams.get(s.id)?.length ? <span className={`${ui.chip} ${ui.chipOk}`}>{sportTeams.get(s.id)!.join(" + ")}</span> : null}
                  </div>
                  <div className="bg-brand text-white font-extrabold text-center rounded-xl py-4 px-2 leading-tight shadow-sm">
                    {sportTeams.get(s.id)?.length ? "Mon équipe, nos matchs" : "Choisir mon équipe"}
                    <span className="block text-[11px] font-normal text-white/85 mt-1">rejoindre une équipe, y inscrire des camarades</span>
                  </div>
                </Link>
              ) : s.wodType === "BADMINTON" ? (
                <Link key={s.id} href={`/eleve/badminton/${s.id}`} className={`${ui.card} border-brand/40 p-4 block hover:border-brand transition`}>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div>
                      <div className="font-display font-extrabold text-lg">{sportTitle(isPickleball((s as { label?: string | null }).label) ? "PICKLEBALL" : "BADMINTON")}</div>
                      <div className="text-xs text-ink-2">{fmtDate(s.createdAt)} · ouvert{s.closesAt ? ` jusqu'à ${new Date(toMs(s.closesAt)).toLocaleTimeString("fr-BE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Brussels" })}` : ""}</div>
                    </div>
                    <span className="flex flex-col items-end gap-1">
                      {(toSignBy.get(s.id) ?? 0) > 0 && <span className={`${ui.chip} ${ui.chipWarn}`}>✍️ {toSignBy.get(s.id)} à signer</span>}
                      {(votesTodo.get(s.id) ?? 0) > 0 && <span className={`${ui.chip} ${ui.chipWarn}`}>🗳️ {votesTodo.get(s.id)} vote{(votesTodo.get(s.id) ?? 0) > 1 ? "s" : ""} à faire</span>}
                      <SelfEvalNudge chip closesAt={s.closesAt ? toMs(s.closesAt) : null} windowEnd={selfEvalEnd(s)} serverNow={currentTime()} sent={selfSent.has(s.id)} />
                    </span>
                  </div>
                  {/* Sartay 26/11 : « encoder mes matchs est trompeur » pendant un tournoi -> « Participer au tournoi ». */}
                  {bmTour.get(s.id)?.inTour ? (
                    <div className="bg-brand text-white font-extrabold text-center rounded-xl py-4 px-2 leading-tight shadow-sm">
                      🏆 Participer au tournoi
                      <span className="block text-[11px] font-normal text-white/85 mt-1">{bmTour.get(s.id)!.label} · mon prochain match, l&apos;horaire · encoder, signer, arbitrer</span>
                    </div>
                  ) : bmTour.has(s.id) ? (
                    <div className="bg-brand text-white font-extrabold text-center rounded-xl py-4 px-2 leading-tight shadow-sm">
                      🏆 Le tournoi du cours
                      <span className="block text-[11px] font-normal text-white/85 mt-1">{bmTour.get(s.id)!.label} · demande à ton prof de t&apos;y ajouter · arbitrer, signer</span>
                    </div>
                  ) : (
                    <div className="bg-brand text-white font-extrabold text-center rounded-xl py-4 px-2 leading-tight shadow-sm">
                      Encoder mes matchs
                      <span className="block text-[11px] font-normal text-white/85 mt-1">contre qui, le score · signer les matchs de mes adversaires · arbitrer</span>
                    </div>
                  )}
                </Link>
              ) : (
                <div key={s.id} className={`${ui.card} border-brand/40 p-4`}>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div>
                      <div className="font-display font-extrabold text-lg">{wodLabel(s.wodType)}</div>
                      <div className="text-xs text-ink-2">
                        {fmtDate(s.createdAt)}
                        {s.raceEndedAt ? " · terminé" : " · ouvert"}
                        {s.closesAt ? ` jusqu'à ${new Date(toMs(s.closesAt)).toLocaleTimeString("fr-BE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Brussels" })}` : ""}
                        {readSessionSex(s.settings) ? ` · ${sexLabel(readSessionSex(s.settings))}` : ""}
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      {membership && (
                        <span className={`${ui.chip} ${ui.chipOk}`}>{membership.teamName}</span>
                      )}
                      {access.status === "APPROVED" && (
                        <span className={`${ui.chip} ${ui.chipSea}`}>🏴‍☠️ arbitre{access.note ? ` · ${access.note}` : ""}</span>
                      )}
                    </div>
                  </div>
                  <p className={`${ui.muted} mb-3`}>
                    {access.status === "APPROVED"
                      ? "Tu es autorisé à arbitrer sur ce WOD."
                      : membership
                        ? "Tu es participant sur ce WOD."
                        : "Quel est ton rôle sur ce WOD ?"}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {!s.refereeMode ? (
                      <div className="bg-paper text-ink-3 font-bold text-center rounded-xl py-4 px-2 text-sm">Pas d&apos;arbitrage sur ce WOD</div>
                    ) : access.allowed ? (
                      <Link href={`/touche-coule?session=${s.id}`} className="bg-sea hover:bg-sea-hover text-white font-extrabold text-center rounded-xl py-4 px-2 leading-tight shadow-sm transition">
                        {s.wodType === "HYROX" ? "👁 Arbitre" : "🏴‍☠️ Arbitre"}
                        <span className="block text-[11px] font-normal text-white/80 mt-1">{s.wodType === "HYROX" ? "Suivre un élève 5 min" : "Touché-Coulé"}</span>
                      </Link>
                    ) : (
                      <RefereeRequest
                        sessionId={s.id}
                        status={access.status === "PENDING" || access.status === "REFUSED" ? access.status : null}
                        note={access.note}
                        inTeam={membership?.teamName ?? null}
                      />
                    )}
                    {membership ? (
                      <Link href={`/eleve/${s.id}`} className="bg-success hover:bg-success/90 text-white font-extrabold text-center rounded-xl py-4 px-2 leading-tight shadow-sm transition">
                        💪 Participant
                        <span className="block text-[11px] font-normal text-white/85 mt-1">Résultats · arbitrages · auto-éval</span>
                      </Link>
                    ) : (
                      <div className="bg-paper text-ink-2 rounded-xl py-3 px-3 text-xs leading-snug">
                        <span className="font-extrabold text-ink block mb-1">💪 Participant</span>
                        Le greffier doit d&apos;abord t&apos;encoder dans une équipe. Reviens ici ensuite : tes résultats et ton auto-évaluation apparaîtront.
                      </div>
                    )}
                  </div>
                  {membership && quizLink(s.id) && (
                    <Link href={quizLink(s.id)!.href} className={cx("block mt-2 rounded-xl border px-3 py-2 text-sm font-bold text-center transition", quizDone.has(s.id) ? "border-line bg-paper text-ink-2" : "border-brand bg-brand-soft text-brand-ink")}>{quizLink(s.id)!.label} ›</Link>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {classement && (
          <Link href={`/eleve/badminton/${BM_FREE}`} className={`flex items-center justify-between gap-3 ${ui.card} hover:border-brand p-3 transition`}>
            <span>
              <span className="block font-display font-extrabold text-ink">🏸 Matchs libres</span>
              <span className="block text-xs text-ink-2">Affronte un élève de n&apos;importe quelle classe, en dehors des cours. Officiel avec 2 témoins ou ton prof.</span>
            </span>
            <span className="flex items-center gap-1.5">
              {freeToSign > 0 && <span className={`${ui.chip} ${ui.chipWarn}`}>✍️ {freeToSign}</span>}
              {freeToAttest > 0 && <span className={`${ui.chip} ${ui.chipSea}`}>🖊️ {freeToAttest}</span>}
              <span className="text-ink-3 font-black">›</span>
            </span>
          </Link>
        )}

        {bmHistory.length > 0 && (
          <section className="space-y-2">
            <h2 className={ui.eyebrow}>🏸 Mes matchs de badminton</h2>
            <ul className="space-y-1.5">
              {bmHistory.map((h) => (
                <li key={h.id}>
                  <Link href={`/eleve/badminton/${h.id}`} className="flex items-center justify-between gap-2 rounded-xl border border-line bg-card hover:border-brand px-3 py-2 transition">
                    <span>
                      <span className="block font-bold text-sm capitalize">{fmtDate(new Date(h.dateMs).toISOString())}</span>
                      <span className="block text-xs text-ink-2">{h.st.played} match{h.st.played > 1 ? "s" : ""} validé{h.st.played > 1 ? "s" : ""} · {h.st.won} victoire{h.st.won > 1 ? "s" : ""}{h.st.refereed ? ` · ${h.st.refereed} arbitré${h.st.refereed > 1 ? "s" : ""}` : ""}</span>
                    </span>
                    <span className="flex items-center gap-2">{(votesTodo.get(h.id) ?? 0) > 0 && <span className={`${ui.chip} ${ui.chipWarn}`}>🗳️ {votesTodo.get(h.id)} à voter</span>}{h.toSign > 0 && <span className={`${ui.chip} ${ui.chipWarn}`}>✍️ {h.toSign}</span>}<span className="text-ink-3 font-black">›</span></span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        {byCycle.map((c) => (
          <section key={c.key} className="space-y-3">
            <h2 className={`${ui.eyebrow}`}>{c.name ? `Cycle ${c.name}` : "Mes WOD"} · {c.count} WOD fait{c.count > 1 ? "s" : ""}</h2>
            {c.types.map((t) => (
              <div key={t.wodType} className={`${ui.card} p-3 space-y-2`}>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display font-extrabold text-ink">{t.name} <span className="text-ink-3 font-sans text-sm font-semibold">· {t.rows.length} séance{t.rows.length > 1 ? "s" : ""}</span></h3>
                  {RECORDS_WOD[t.wodType] && <Link href={`/eleve/records?wod=${RECORDS_WOD[t.wodType]}`} className="text-xs font-bold text-accent-ink hover:underline whitespace-nowrap">🏆 Records</Link>}
                </div>
                <ul className="space-y-1.5">
                  {t.rows.map((r) => (
                    <li key={r.sessionId}>
                      <Link href={`/eleve/${r.sessionId}`} className="flex items-center justify-between gap-2 rounded-xl border border-line bg-paper hover:border-brand px-3 py-2 transition">
                        <span>
                          <span className="block font-bold text-sm capitalize">{fmtDate(new Date(r.dateMs).toISOString())}</span>
                          <span className="block text-xs text-ink-2">{r.teamName} · résultats, arbitrages, auto-éval</span>
                          {quizLink(r.sessionId) && <span className={cx(ui.chip, quizDone.has(r.sessionId) ? ui.chipMuted : ui.chipBrand, "mt-1")}>{quizLink(r.sessionId)!.label}</span>}
                        </span>
                        <span className="text-ink-3 font-black">›</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        ))}
      </main>
    </div>
  );
}

// Records existants par type de WOD (lien depuis un WOD fait par l'eleve).
const RECORDS_WOD: Record<string, string> = { PYRAMIDE_CLASSIQUE: "pyramide", LEVEL: "level" };
const WOD_ORDER = ["LEVEL", "PYRAMIDE_CLASSIQUE", "FETE_FORAINE", "AMRAP"];

// Historique de l'eleve : un bloc par cycle (le plus recent d'abord), puis un par type de WOD.
function groupHistory(rows: StudentSessionRow[]) {
  const cycles: { key: string; name: string | null; count: number; last: number; types: { wodType: string; name: string; rows: StudentSessionRow[] }[] }[] = [];
  for (const r of rows) {
    const key = r.cycleId ?? "none";
    let c = cycles.find((x) => x.key === key);
    if (!c) { c = { key, name: r.cycleName, count: 0, last: r.dateMs, types: [] }; cycles.push(c); }
    c.count++;
    c.last = Math.max(c.last, r.dateMs);
    let t = c.types.find((x) => x.wodType === r.wodType);
    if (!t) { t = { wodType: r.wodType, name: r.wodName, rows: [] }; c.types.push(t); }
    t.rows.push(r);
  }
  const rank = (w: string) => { const i = WOD_ORDER.indexOf(w); return i < 0 ? WOD_ORDER.length : i; };
  for (const c of cycles) c.types.sort((a, b) => rank(a.wodType) - rank(b.wodType) || a.name.localeCompare(b.name, "fr"));
  return cycles.sort((a, b) => b.last - a.last);
}
