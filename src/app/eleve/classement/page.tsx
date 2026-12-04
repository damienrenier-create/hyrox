import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session-server";
import { loadSelfEvalHistory } from "@/lib/student-self-evals";
import { evalBaremeVisible } from "@/lib/eval-bareme-server";
import { sessionsForStudent } from "@/lib/student-sessions";
import { badmintonGroupOf, badmintonTabVisible, eloGate, loadEloBoard, pickleballGroup, sportGames } from "@/lib/badminton-server";
import { sportEmoji } from "@/lib/badminton-sport";
import { BM_SELF_EVAL_WINDOW_MS, timingComment } from "@/lib/self-eval-timing";
import { ELO_PROVISIONAL_GAMES, ELO_START, fmtDelta, fmtElo, rankElo } from "@/lib/badminton-elo";
import { setsText } from "@/lib/badminton";
import { perfReport } from "@/lib/badminton-perf";
import { BadmintonPerf } from "../../_components/BadmintonPerf";
import { TopBar } from "../../_components/TopBar";
import { LogoutButton } from "../../_components/LogoutButton";
import { EleveTabs } from "../EleveTabs";
import { btn, cx, ui } from "@/lib/ui";

export const dynamic = "force-dynamic";

const shortDate = (ms: number) => new Date(ms).toLocaleDateString("fr-BE", { day: "2-digit", month: "2-digit", timeZone: "Europe/Brussels" });

// Onglet « Classement » (Sartay 03/11 : « le classement ELO ne s'affiche pas dans chaque match mais plutôt dans un onglet
// de leur profil ») : mon ELO, mes derniers matchs (+/−), le classement de mon groupe de cours, ou de toutes les classes.
// Pickleball (04/12, Sartay : « un classement pickleball juste pour S. Baugnee et ses eleves ») : `?sport=pickleball`, et le
// bouton 🏸 / 🏓, seulement pour les eleves du pickleball (pickleballGroup) ; leur classement ne montre qu'eux.
export default async function ClassementPage({ searchParams }: { searchParams: Promise<{ vue?: string; sport?: string }> }) {
  const user = await getSession();
  if (!user) redirect("/");
  if (user.role !== "STUDENT") redirect("/eleve");
  const { vue, sport } = await searchParams;
  const pickle = sport === "pickleball";
  const all = vue === "tout" && !pickle;
  const mine = await sessionsForStudent(user.id);
  const [{ todo }, bareme, visible, board, group, gate, pk] = await Promise.all([
    loadSelfEvalHistory(user.id, mine),
    evalBaremeVisible(user.className, mine.some((s) => s.wodType === "HYROX")),
    badmintonTabVisible(user.id, user.className ?? null),
    loadEloBoard(pickle ? "PICKLEBALL" : "BADMINTON"),
    badmintonGroupOf(user.className ?? null),
    eloGate(user.id),
    pickleballGroup(),
  ]);
  const inPickle = pk.ids.has(user.id);
  if (pickle && !inPickle) redirect("/eleve/classement");
  if (!visible && !inPickle) redirect("/eleve");
  const em = pickle ? sportEmoji("PICKLEBALL") : sportEmoji("BADMINTON");
  const sportSwitch = inPickle ? (
    <div className={cx(ui.segmented, "w-full")}>
      <Link href="/eleve/classement" className={cx("flex-1 text-center text-sm font-bold px-3 py-1.5 rounded-lg", !pickle ? ui.segOn : ui.segOff)}>🏸 Badminton</Link>
      <Link href="/eleve/classement?sport=pickleball" className={cx("flex-1 text-center text-sm font-bold px-3 py-1.5 rounded-lg", pickle ? ui.segOn : ui.segOff)}>🏓 Pickleball</Link>
    </div>
  ) : null;
  // Classement reserve a ceux qui ont rempli l'auto-evaluation de leur dernier cours (Sartay 26/11 soir).
  if (gate) {
    const day = (ms: number) => new Date(ms).toLocaleDateString("fr-BE", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Brussels" });
    return (
      <div className={ui.page}>
        <TopBar title={user.name} subtitle={user.className ?? ""} right={<LogoutButton />} />
        <main className="max-w-2xl mx-auto p-4 space-y-4">
          <EleveTabs active="classement" todo={todo.length} bareme={bareme} classement />
          {sportSwitch}
          <section className={cx(ui.card, "p-4 space-y-3 border-2", gate.open ? "border-amber-400" : "border-danger")}>
            <p className={ui.eyebrow}>{em} Mon classement ELO{pickle ? " de pickleball" : ""} 🔒</p>
            {gate.open ? (
              <>
                <p className="text-sm">Pour voir ton classement, remplis d&apos;abord ton <b>auto-évaluation du cours du {day(gate.dateMs)}</b>. Elle débloque tout de suite ton ELO, ta progression et le classement.</p>
                <Link href={`/eleve/badminton/${gate.sessionId}?autoeval=1#auto-eval`} className={cx(btn.primary, "w-full")}>📝 Remplir mon auto-évaluation</Link>
                <p className={ui.hint}>Ouverte jusqu&apos;au {day(gate.endMs + BM_SELF_EVAL_WINDOW_MS)}. Plus tu la remplis tôt après le cours, mieux c&apos;est !</p>
              </>
            ) : (
              <>
                <p className="text-sm font-semibold text-danger-ink">💬 {timingComment("CLOSED", user.id, gate.sessionId)}</p>
                <p className={ui.hint}>L&apos;auto-évaluation du cours du {day(gate.dateMs)} est fermée. Ton classement reviendra quand tu auras rempli celle de ton prochain cours.</p>
              </>
            )}
          </section>
        </main>
      </div>
    );
  }

  // Les eleves de test (7A) ne se melangent jamais aux vraies classes : chacun ne voit que son propre monde.
  const iAmTest = board.test.has(user.id) || /^7/.test(user.className ?? "");
  const me = board.entries.get(user.id) ?? null;
  const pool = [...board.entries.values()].filter((e) => board.test.has(e.id) === iAmTest && (!pickle || pk.ids.has(e.id)));
  // Pickleball : a-t-il deja joue un match de pickleball ? Sinon son ELO est encore celui du badminton (pas de matchs a montrer).
  const pkPlayed = !pickle || (!!me && !!board.sport?.has(me.id));
  const nGames = (e: (typeof pool)[number]) => sportGames(board, e);
  const inGroup = (id: string) => {
    const p = board.people.get(id);
    return !!p && !!p.className && group.classes.includes(p.className) && (!group.sex || !p.sex || p.sex === group.sex);
  };
  const ranking = rankElo(all || pickle ? pool : pool.filter((e) => inGroup(e.id)));
  const myRank = me ? ranking.findIndex((e) => e.id === me.id) + 1 : 0;
  const nameOf = (id: string) => board.people.get(id)?.name ?? "?";
  const classOf = (id: string) => board.people.get(id)?.className ?? "";
  const groupLabel = pickle ? `pickleball · ${pk.classes.join(" + ")}` : group.classes.length ? group.classes.join(" + ") : "ma classe";
  const steps = me && pkPlayed ? [...me.steps].reverse().slice(0, 10) : [];
  // Ma progression (24/11) : courbe, cours par cours, mes meilleures et moins bonnes perfs.
  const report = me && me.games && pkPlayed ? perfReport(me, board.entries) : null;
  const oppNames = report ? Object.fromEntries([...new Set(report.rows.map((x) => x.opponentId))].map((o) => [o, { name: nameOf(o), className: board.people.get(o)?.staff ? "prof" : classOf(o) || null }])) : {};

  return (
    <div className={ui.page}>
      <TopBar title={user.name} subtitle={user.className ?? ""} right={<LogoutButton />} />
      <main className="max-w-2xl mx-auto p-4 space-y-4">
        <EleveTabs active="classement" todo={todo.length} bareme={bareme} classement />
        {sportSwitch}

        <section className={`${ui.card} p-4`}>
          <p className={ui.eyebrow}>{em} Mon classement ELO{pickle ? " de pickleball" : ""}</p>
          {me ? (
            <>
              <div className="flex items-end justify-between gap-3 mt-1">
                <div className="font-display text-5xl font-extrabold tabular-nums text-ink">{fmtElo(me.rating)}</div>
                <div className="text-right text-sm text-ink-2">
                  {myRank > 0 && <div className="font-bold text-ink">{myRank}<sup>{myRank === 1 ? "er" : "e"}</sup> sur {ranking.length} {all ? "(toutes classes)" : `(${groupLabel})`}</div>}
                  {pkPlayed ? <div>{nGames(me)} match{nGames(me) > 1 ? "s" : ""}{pickle ? " de pickleball" : ""} · {me.won} V · {me.draws} N · {me.lost} D</div> : <div>Pas encore de match de pickleball</div>}
                </div>
              </div>
              {!pkPlayed && <p className={`${ui.hint} mt-2`}>🏓 Ton ELO de pickleball part de ton ELO de badminton. Il bougera dès ton premier match de pickleball.</p>}
              {me.provisional && pkPlayed && <p className={`${ui.hint} mt-2`}>Classement provisoire : il se stabilise après {ELO_PROVISIONAL_GAMES} matchs (encore {ELO_PROVISIONAL_GAMES - me.games}).</p>}
            </>
          ) : (
            <p className="text-sm text-ink-2 mt-1">Tu n&apos;as pas encore de match qui compte. {pickle ? "Sans ELO de badminton, tu pars" : "Tout le monde part"} à {ELO_START} : joue ton premier match pour entrer dans le classement.</p>
          )}
        </section>

        {report && (
          <section className={`${ui.card} p-3`}>
            <h2 className={`${ui.eyebrow} mb-2`}>📈 Ma progression</h2>
            <BadmintonPerf report={report} names={oppNames} me />
          </section>
        )}

        {!pickle && <Link href="/eleve/badminton/libre" className={`flex items-center justify-between gap-3 ${ui.card} hover:border-brand p-3 transition`}>
          <span>
            <span className="block font-display font-extrabold text-ink">🏸 Matchs libres</span>
            <span className="block text-xs text-ink-2">Défie un élève de n&apos;importe quelle classe, en dehors des cours.</span>
          </span>
          <span className="text-ink-3 font-black">›</span>
        </Link>}

        {steps.length > 0 && (
          <section className={`${ui.card} p-3`}>
            <h2 className={`${ui.eyebrow} mb-2`}>Mes derniers matchs</h2>
            <ul className="divide-y divide-line">
              {steps.map((s) => (
                <li key={s.matchId} className="flex items-center justify-between gap-2 py-1.5 text-sm">
                  <span className="min-w-0">
                    <span className={cx("font-black mr-1.5", s.outcome === "W" ? "text-success-ink" : s.outcome === "L" ? "text-danger-ink" : "text-ink-2")}>{s.outcome === "W" ? "V" : s.outcome === "L" ? "D" : "N"}</span>
                    <span className="font-bold">{nameOf(s.opponentId)}</span> <span className="text-ink-3 text-xs">{classOf(s.opponentId)}</span>
                    <span className="block text-xs text-ink-2 tabular-nums">{shortDate(s.at)} · {setsText(s.sets)}{s.bonus ? <span className="text-success-ink font-bold"> · 🦸 bonus renfort +25 % (+{Math.round(s.bonus * 10) / 10})</span> : null}</span>
                  </span>
                  <span className={cx("font-display font-extrabold tabular-nums whitespace-nowrap", s.after >= s.before ? "text-success-ink" : "text-danger-ink")}>{fmtDelta(s.before, s.after)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className={`${ui.card} p-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h2 className={ui.eyebrow}>Classement {all ? "toutes classes" : groupLabel}</h2>
            {!pickle && <div className={ui.segmented}>
              <Link href="/eleve/classement" className={cx("text-xs font-bold px-2.5 py-1 rounded-lg", !all ? ui.segOn : ui.segOff)}>Mon groupe</Link>
              <Link href="/eleve/classement?vue=tout" className={cx("text-xs font-bold px-2.5 py-1 rounded-lg", all ? ui.segOn : ui.segOff)}>Toutes classes</Link>
            </div>}
          </div>
          {ranking.length === 0 ? (
            <p className={ui.muted}>Personne n&apos;a encore de match qui compte.</p>
          ) : (
            <ol className="text-sm">
              {ranking.map((e, i) => (
                <li key={e.id} className={cx("flex items-center gap-2 rounded-lg px-2 py-1", e.id === user.id && "bg-brand-soft font-bold")}>
                  <span className="w-7 text-right tabular-nums text-ink-3">{i + 1}</span>
                  <span className="flex-1 min-w-0 truncate">{nameOf(e.id)} <span className="text-xs text-ink-3 font-normal">{classOf(e.id)}</span></span>
                  <span className="text-xs text-ink-3 tabular-nums whitespace-nowrap">{nGames(e)} m.{e.provisional ? " · prov." : ""}</span>
                  <span className="w-12 text-right font-display font-extrabold tabular-nums">{fmtElo(e.rating)}</span>
                </li>
              ))}
            </ol>
          )}
        </section>

        <details className={`${ui.card} p-3 text-sm text-ink-2`}>
          <summary className="cursor-pointer font-bold text-ink">Comment ça marche ?</summary>
          <ul className="list-disc pl-5 mt-2 space-y-1">
            {pickle && <li><b>🏓 Pickleball :</b> chacun part de son ELO de badminton. Les matchs de pickleball ne comptent que pour le pickleball : ton classement de badminton ne bouge pas. Ce classement ne montre que les élèves du pickleball, et « m. » compte tes matchs de pickleball.</li>}
            {!pickle && <li>Tout le monde commence à {ELO_START} points.</li>}
            <li>Un match de cours compte dès qu&apos;il a un score et que personne ne l&apos;a contesté (pas besoin qu&apos;il soit signé).</li>
            {!pickle && <li>Un <Link href="/eleve/badminton/libre" className="underline">match libre</Link> (contre n&apos;importe quelle classe, en dehors des cours) compte quand il est officiel : 2 autres élèves l&apos;ont attesté (l&apos;arbitre en est un), ou ton prof l&apos;a validé.</li>}
            <li>Gagner contre plus fort que toi rapporte beaucoup ; perdre contre plus fort coûte peu. Une égalité compte pour un demi-match gagné.</li>
            <li>Un match d&apos;un championnat à handicap compte comme entre deux joueurs de même niveau : le handicap a déjà égalisé vos chances.</li>
            <li>Un large écart au score (par exemple 21-5) compte jusqu&apos;à une fois et demie plus qu&apos;un match serré.</li>
            <li>Sur tes 10 premiers matchs, ton classement bouge plus vite, pour trouver ta place. Avant {ELO_PROVISIONAL_GAMES} matchs, il est « provisoire ».</li>
          </ul>
        </details>
      </main>
    </div>
  );
}
