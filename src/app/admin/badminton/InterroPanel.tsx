import { db } from "@/lib/db";
import { readQuizOpen } from "@/lib/session-roles";
import { STROKES } from "@/lib/badminton-scout";
import { buildFill, readFillAnswers } from "@/lib/badminton-quiz";
import type { BmPerson } from "@/lib/badminton-server";
import { setBmInterroOpenAction, setSelfEvalAllAction } from "./interro-actions";
import { btn, cx, ui } from "@/lib/ui";

// Interro des criteres de reussite (Sartay 30/11) : ouvrir / fermer, et les resultats (le prof seul : caches sur le PC
// projete du greffier). Chaque eleve a eu UN coup ; on montre ce qu'il a tape a chaque trou.
export async function InterroPanel({ sessionId, settings, pupils, showResults }: { sessionId: string; settings: unknown; pupils: BmPerson[]; showResults: boolean }) {
  const open = readQuizOpen(settings);
  const all = (await db.orm.public.QuizAnswer.where({ sessionId }).all()).map((a) => ({ a, f: readFillAnswers(a.answers) })).filter((x) => x.f);
  const byId = new Map(pupils.map((p) => [p.id, p]));
  const missing = all.filter((x) => !byId.has(x.a.studentId)).map((x) => x.a.studentId);
  if (missing.length) for (const u of await db.orm.public.User.where((x) => x.id.in(missing)).all()) byId.set(u.id, { id: u.id, name: `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() || "?", firstName: u.firstName ?? "", lastName: u.lastName ?? "", className: u.className ?? null, sex: null, staff: false });
  const sent = new Set(all.map((x) => x.a.studentId));
  const rows = all
    .map(({ a, f }) => ({ id: a.studentId, p: byId.get(a.studentId), f: f!, score: a.score, total: a.total }))
    .sort((x, y) => (x.p?.className ?? "").localeCompare(y.p?.className ?? "") || (x.p?.lastName ?? "").localeCompare(y.p?.lastName ?? "", "fr"));
  const notYet = pupils.filter((p) => !sent.has(p.id)).sort((x, y) => (x.className ?? "").localeCompare(y.className ?? "") || x.lastName.localeCompare(y.lastName, "fr"));
  const mean = rows.length ? rows.reduce((s, r) => s + r.score / Math.max(1, r.total), 0) / rows.length : null;

  const seAll = (settings as { selfEvalAll?: unknown } | null)?.selfEvalAll === true;
  return (
    <>
    {/* Auto-evaluation (30/11) : ouverte quand l'eleve a joue 75 % de ses matchs (l'aller des poules), ou a tous d'un clic. */}
    <form action={setSelfEvalAllAction} className={`${ui.card} p-3 flex flex-wrap items-center justify-between gap-2`}>
      <p className="text-sm"><b>📝 Auto-évaluation</b> <span className="text-ink-2">· {seAll ? "ouverte à tous pour ce cours" : "s'ouvre quand l'élève a joué 75 % de ses matchs (aller des poules, sans les revanches) ; à tous à la fin du cours"}</span></p>
      <input type="hidden" name="id" value={sessionId} />
      <input type="hidden" name="on" value={seAll ? "0" : "1"} />
      <button type="submit" className={seAll ? btn.smGhost : btn.smSuccess}>{seAll ? "Revenir à la règle des 75 %" : "🔓 Ouvrir l'auto-éval à tous maintenant"}</button>
    </form>
    <section className={`${ui.card} p-4 space-y-3`} aria-labelledby="interro-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p id="interro-title" className="font-display font-extrabold text-ink">📝 Interro : critères de réussite des coups</p>
          <p className="text-xs text-ink-2">Chaque élève reçoit un coup tiré au sort et complète les 6 mots-clés manquants de ses 4 critères. Une seule tentative ; il ne voit ni sa note ni la correction.</p>
        </div>
        <form action={setBmInterroOpenAction} className="flex items-center gap-2">
          <span className={cx(ui.chip, open ? ui.chipOk : ui.chipMuted)}>{open ? "ouverte" : "fermée"} · {sent.size}/{pupils.length} envoyée{sent.size > 1 ? "s" : ""}</span>
          <input type="hidden" name="id" value={sessionId} />
          <input type="hidden" name="open" value={open ? "0" : "1"} />
          <button type="submit" className={open ? btn.smDanger : btn.smSuccess}>{open ? "Fermer l'interro" : "Ouvrir l'interro"}</button>
        </form>
      </div>
      {showResults && (rows.length > 0 || open) && (
        <details className="rounded-xl border border-line p-2">
          <summary className="cursor-pointer select-none text-sm font-bold">
            🔎 Résultats ({rows.length}){mean !== null ? ` · moyenne ${(mean * 6).toLocaleString("fr-BE", { maximumFractionDigits: 1 })} / 6` : ""}
          </summary>
          {rows.length > 0 && (
            <div className="overflow-x-auto mt-2">
              <table className="w-full text-sm">
                <thead>
                  <tr><th className={ui.th}>Élève</th><th className={ui.th}>Coup</th><th className={ui.th}>Note</th><th className={ui.th}>Ce qu&apos;il a tapé (✗ = attendu)</th></tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const s = STROKES.find((x) => x.id === r.f.stroke);
                    return (
                      <tr key={r.id} className={ui.tr}>
                        <td className="p-2 align-top whitespace-nowrap"><b>{r.p?.name ?? "?"}</b><div className="text-xs text-ink-3">{r.p?.className ?? ""}</div></td>
                        <td className="p-2 align-top whitespace-nowrap">{s?.emoji} {s?.name}</td>
                        <td className="p-2 align-top font-extrabold whitespace-nowrap">{r.score} / {r.total}</td>
                        <td className="p-2 align-top">
                          <span className="flex flex-wrap gap-1">
                            {r.f.key.map((k, i) => (
                              <span key={i} className={cx(ui.chip, r.f.ok[i] ? ui.chipOk : ui.chipErr)} title={`Attendu : ${k.join(" / ")}`}>
                                {r.f.ok[i] ? "✓" : "✗"} {r.f.typed[i] || "—"}{!r.f.ok[i] && <span className="font-normal"> → {k[0]}</span>}
                              </span>
                            ))}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {notYet.length > 0 && <p className="text-xs text-ink-2 mt-2">Pas encore envoyé : {notYet.map((p) => p.name).join(", ")}.</p>}
          <details className="mt-2 text-xs text-ink-2">
            <summary className="cursor-pointer select-none">Les 6 textes à trous (les crochets = les mots-clés)</summary>
            <ul className="mt-1 space-y-1">
              {STROKES.map((s) => {
                const q = buildFill(s.id);
                return <li key={s.id}><b>{s.emoji} {s.name}</b> : {q.lines.map((_, i) => q.lines[i].map((p) => (typeof p === "string" ? p : `[${q.key[p.blank][0]}]`)).join("")).join(" · ")}</li>;
              })}
            </ul>
          </details>
        </details>
      )}
    </section>
    </>
  );
}
