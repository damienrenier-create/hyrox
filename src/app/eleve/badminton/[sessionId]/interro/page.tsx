import { redirect } from "next/navigation";
import { getSession } from "@/lib/session-server";
import { db } from "@/lib/db";
import { readQuizOpen, readSessionClasses } from "@/lib/session-roles";
import { BM_STAFF_ROLES, studentInSession } from "@/lib/badminton-server";
import { FILL_MAX_CHARS, buildFill, strokeForStudent } from "@/lib/badminton-quiz";
import { TopBar } from "../../../../_components/TopBar";
import { FillClient } from "./FillClient";
import { ui } from "@/lib/ui";

export const dynamic = "force-dynamic";

// Interro badminton (30/11) : les criteres de reussite d'UN coup (tire pour l'eleve), mots-cles a completer. Visible quand
// le prof l'a ouverte (onglet Badminton de sa console) ; une seule tentative ; ni note ni correction cote eleve.
export default async function BadmintonInterroPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params;
  const user = await getSession();
  if (!user) redirect("/");
  if (BM_STAFF_ROLES.includes(user.role)) redirect(`/admin/badminton?session=${sessionId}`);
  const session = await db.orm.public.Session.where({ id: sessionId }).first();
  if (!session || session.deletedAt || session.wodType !== "BADMINTON") redirect("/eleve");
  const me = await db.orm.public.User.where({ id: user.id }).first();
  if (!me || !(await studentInSession(session, me.id, me.className ?? null))) redirect("/eleve");

  const existing = await db.orm.public.QuizAnswer.where({ sessionId, studentId: me.id }).first();
  const open = readQuizOpen(session.settings);
  const q = buildFill(strokeForStudent(sessionId, me.id));

  return (
    <div className={ui.page}>
      <TopBar brand={false} back={{ href: `/eleve/badminton/${sessionId}`, label: "Retour" }} title="📝 Interro" subtitle={`🏸 Badminton · ${readSessionClasses(session.settings).join(" + ")}`} />
      <main className="max-w-xl mx-auto p-4 space-y-3">
        {existing ? (
          <div className={`${ui.cardPad} text-center space-y-1`}>
            <p className="text-4xl">✅</p>
            <p className="font-display text-xl font-extrabold">Interro envoyée</p>
            <p className={ui.hint}>Ton prof a reçu tes réponses. Tu ne peux plus les changer.</p>
          </div>
        ) : !open ? (
          <p className={`${ui.cardPad} ${ui.muted}`}>L&apos;interro n&apos;est pas ouverte pour l&apos;instant. Ton prof l&apos;ouvre en classe ; reviens ici ensuite.</p>
        ) : (
          <>
            <div className={ui.cardPad}>
              <p className={ui.eyebrow}>Ton coup</p>
              <p className="font-display text-2xl font-extrabold">{q.emoji} {q.name}</p>
              <p className={`${ui.hint} mt-1`}>Voici ses <b>4 critères de réussite</b>, vus ensemble au cours. Complète chaque trou avec le <b>mot-clé manquant</b> ({q.key.length} trous). <b>Une seule tentative</b> : relis-toi avant d&apos;envoyer.</p>
            </div>
            <FillClient sessionId={sessionId} lines={q.lines} blanks={q.key.length} maxChars={FILL_MAX_CHARS} />
          </>
        )}
      </main>
    </div>
  );
}
