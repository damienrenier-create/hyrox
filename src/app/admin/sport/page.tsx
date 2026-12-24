import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session-server";
import { db } from "@/lib/db";
import { isSessionOpen, toMs } from "@/lib/scheduling";
import { notDeleted, readSessionClasses } from "@/lib/session-roles";
import { loadSportSession, SPORT_STAFF_ROLES } from "@/lib/sport-server";
import { isSport, keptRuleOf, problemText, ruleProblems, SPORTS, sportHeading, type Sport } from "@/lib/sport";
import { TopBar } from "../../_components/TopBar";
import { SportStaff, type StaffTeam } from "./SportStaff";
import { BaseballStaff } from "./BaseballStaff";
import { baseballView } from "@/lib/sport-baseball-server";
import { volleyView } from "@/lib/sport-volley-server";
import { VolleyStaff } from "./VolleyStaff";
import { cx, ui } from "@/lib/ui";

export const dynamic = "force-dynamic";
function currentTime(): number {
  return Date.now();
}

// Sports collectifs, console du prof (Sartay 24/12 : « comme en hyrox, il y a une console pour le prof qui peut tout modifier
// et eventuellement creer des restrictions »).
export default async function AdminSportPage({ searchParams }: { searchParams: Promise<{ session?: string }> }) {
  const user = await getSession();
  if (!user || !SPORT_STAFF_ROLES.includes(user.role)) redirect("/");
  const { session: wanted } = await searchParams;
  const all = (await Promise.all(SPORTS.map((w) => db.orm.public.Session.where({ wodType: w }).all()))).flat().filter(notDeleted).sort((a, b) => toMs(b.opensAt ?? b.createdAt) - toMs(a.opensAt ?? a.createdAt));
  const session = all.find((s) => s.id === wanted) ?? all.find((s) => isSessionOpen(s)) ?? all[0] ?? null;
  const back = user.role === "GREFFIER" ? undefined : { href: "/admin", label: "Console" };
  const label = (s: (typeof all)[number]) => `${isSport(s.wodType) ? sportHeading(s.wodType as Sport).split(" ")[0] : ""} ${new Date(toMs(s.opensAt ?? s.createdAt)).toLocaleDateString("fr-BE", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "Europe/Brussels" })} · ${readSessionClasses(s.settings).join("+")}`;
  const nav = (
    <nav className="flex flex-wrap gap-1.5">
      {all.slice(0, 12).map((s) => (
        <Link key={s.id} href={`/admin/sport?session=${s.id}`} className={cx(ui.chip, s.id === session?.id ? ui.chipBrand : ui.chipMuted, "text-sm py-1")}>{isSessionOpen(s) ? "● " : ""}{label(s)}</Link>
      ))}
    </nav>
  );
  if (!session) {
    return (
      <div className={ui.page}>
        <TopBar title="🏐 Volley · ⚾ Baseball" subtitle="Équipes choisies par les élèves" back={back} />
        <main className={`${ui.container} py-6 space-y-4`}>
          <p className={`${ui.cardPad} ${ui.muted}`}>Aucune séance de volley ou de baseball pour l&apos;instant. Dans la console, ajoutez une séance-type « Volley » ou « Baseball » à un cycle : les séances s&apos;ouvriront ensuite toutes seules pendant les créneaux de ses classes.</p>
        </main>
      </div>
    );
  }
  const sport = session.wodType as Sport;
  const data = await loadSportSession(session);
  const byId = new Map(data.roster.map((p) => [p.id, p]));
  const nm = (id: string) => byId.get(id)?.name ?? "?";
  const teams: StaffTeam[] = Array.from({ length: Math.max(data.cfg.teams, ...data.views.map((t) => t.number)) }, (_, i) => i + 1).map((n) => {
    const t = data.views.find((x) => x.number === n);
    return {
      id: t?.id ?? null,
      number: n,
      name: t?.name ?? null,
      members: (t?.members ?? []).map((m) => ({ id: m.userId, name: nm(m.userId), className: byId.get(m.userId)?.className ?? null, kept: !!keptRuleOf(m.addedById), self: m.addedById === m.userId })),
    };
  });
  const first = (id: string) => byId.get(id)?.firstName ?? "?";
  const problems = ruleProblems(data.views, data.rules).map((p) => ({ hard: p.hard, text: problemText(p, nm) }));
  const baseball = sport === "BASEBALL" ? await baseballView(session, data.views, new Map(data.roster.map((p) => [p.id, p.name])), null, currentTime()) : null;
  const volley = sport === "VOLLEY" ? await volleyView(session, data.views, new Map(data.roster.map((p) => [p.id, p.name])), data.roster.map((p) => p.id), null, data.cfg.min) : null;
  const rules = data.rules.map((r) => ({ id: r.id, kind: r.kind, names: r.userIds.map(first), note: r.note, sport: r.sport }));

  return (
    <div className={ui.page}>
      <TopBar title={sportHeading(sport)} subtitle={`${readSessionClasses(session.settings).join(" + ")} · ${isSessionOpen(session) ? "en cours" : "terminée"}`} back={back} />
      <main className={`${ui.container} py-5 space-y-4`}>
        {nav}
        {baseball && <BaseballStaff sessionId={session.id} view={baseball} teamCount={data.cfg.teams} />}
        {volley && <VolleyStaff sessionId={session.id} view={volley} teamCount={data.cfg.teams} />}
        <SportStaff
          sessionId={session.id}
          sport={sport}
          cfg={data.cfg}
          teams={teams}
          roster={data.roster.map((p) => ({ id: p.id, name: p.name, className: p.className }))}
          problems={problems}
          rules={rules}
          canRule={user.role !== "GREFFIER"}
        />
      </main>
    </div>
  );
}
