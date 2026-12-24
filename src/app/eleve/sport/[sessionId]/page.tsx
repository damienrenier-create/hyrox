import { redirect } from "next/navigation";
import { getSession } from "@/lib/session-server";
import { db } from "@/lib/db";
import { pupilWindowOpen } from "@/lib/badminton-server";
import { loadSportSession, SPORT_STAFF_ROLES, studentInSportSession } from "@/lib/sport-server";
import { isSport, keptRuleOf, sportHeading, sportStaffHref, type Sport } from "@/lib/sport";
import { readSessionClasses } from "@/lib/session-roles";
import { toMs } from "@/lib/scheduling";
import { TopBar } from "../../../_components/TopBar";
import { SportClient, type SportTeamCard } from "./SportClient";
import { baseballView } from "@/lib/sport-baseball-server";
import { volleyView } from "@/lib/sport-volley-server";

export const dynamic = "force-dynamic";
// Heure de la lecture (hors du rendu, regle react-hooks/purity).
function currentTime(): number {
  return Date.now();
}

// Sport collectif, cote eleve (Sartay 24/12) : choisir son equipe (2 au maximum), en changer, y inscrire des camarades.
export default async function SportPupilPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params;
  const user = await getSession();
  if (!user) redirect("/");
  if (SPORT_STAFF_ROLES.includes(user.role)) redirect(sportStaffHref(sessionId));
  const session = await db.orm.public.Session.where({ id: sessionId }).first();
  if (!session || session.deletedAt || !isSport(session.wodType)) redirect("/eleve");
  const me = await db.orm.public.User.where({ id: user.id }).first();
  if (!me || !studentInSportSession(session, me.id, me.className ?? null)) redirect("/eleve");
  const sport = session.wodType as Sport;

  const data = await loadSportSession(session);
  const byId = new Map(data.roster.map((p) => [p.id, p]));
  const nm = (id: string) => byId.get(id)?.name ?? "?";
  const first = (id: string) => byId.get(id)?.firstName ?? "?";
  const teams: SportTeamCard[] = Array.from({ length: Math.max(data.cfg.teams, ...data.views.map((t) => t.number)) }, (_, i) => i + 1).map((n) => {
    const t = data.views.find((x) => x.number === n);
    return {
      id: t?.id ?? null,
      number: n,
      name: t?.name ?? null,
      extra: n > data.cfg.teams,
      members: (t?.members ?? []).map((m) => ({
        id: m.userId,
        name: nm(m.userId),
        className: byId.get(m.userId)?.className ?? null,
        by: keptRuleOf(m.addedById) ? "📌 équipe gardée par le prof" : m.addedById === m.userId ? null : byId.has(m.addedById) ? `inscrit par ${first(m.addedById)}` : "placé par le prof",
        mine: m.addedById === me.id && m.userId !== me.id,
      })),
    };
  });
  const nowMs = currentTime();
  const baseball = sport === "BASEBALL" ? await baseballView(session, data.views, new Map(data.roster.map((p) => [p.id, p.name])), me.id, nowMs) : null;
  const volley = sport === "VOLLEY" ? await volleyView(session, data.views, new Map(data.roster.map((p) => [p.id, p.name])), data.roster.map((p) => p.id), me.id, data.cfg.min) : null;
  const placed = new Set(data.views.flatMap((t) => t.members.map((m) => m.userId)));
  const closes = session.closesAt ? new Date(toMs(session.closesAt)).toLocaleTimeString("fr-BE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Brussels" }) : null;

  return (
    <div className="min-h-dvh bg-paper">
      <TopBar title={sportHeading(sport)} subtitle={`${readSessionClasses(session.settings).join(" + ")}${session.isActive && closes ? ` · jusqu'à ${closes}` : ""}`} back={{ href: "/eleve", label: "Mon espace" }} />
      <SportClient
        sessionId={sessionId}
        sport={sport}
        meId={me.id}
        writable={pupilWindowOpen(session)}
        cfg={data.cfg}
        teams={teams}
        roster={data.roster.filter((p) => p.id !== me.id).map((p) => ({ id: p.id, name: p.name, className: p.className }))}
        teamCount={Object.fromEntries(data.roster.map((p) => [p.id, data.views.filter((t) => t.members.some((m) => m.userId === p.id)).length]))}
        noTeam={data.roster.filter((p) => !placed.has(p.id)).map((p) => p.name)}
        baseball={baseball}
        volley={volley}
        serverNow={nowMs}
      />
    </div>
  );
}
