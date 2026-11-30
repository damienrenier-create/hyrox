import { db } from "@/lib/db";
import { cx, ui } from "@/lib/ui";

// Console : qui a ouvert REPS depuis l'icone installee (Sartay 30/11 : « je veux bien » le compter). Une ligne par compte
// (table AppOpen, remplie par AppOpenPing) ; par classe, avec le jour de la derniere ouverture.
const day = (v: unknown) => new Date(String(v)).toLocaleDateString("fr-BE", { day: "2-digit", month: "2-digit", timeZone: "Europe/Brussels" });

export async function AppInstalls() {
  let rows: { userId: string; platform: string | null; firstAt: unknown; lastAt: unknown; opens: number }[];
  try {
    rows = await db.orm.public.AppOpen.all();
  } catch {
    return null; // table pas encore creee : rien a montrer
  }
  const users = rows.length ? await db.orm.public.User.where((u) => u.id.in(rows.map((r) => r.userId))).all() : [];
  const byId = new Map(users.map((u) => [u.id, u]));
  const students = rows.filter((r) => byId.get(r.userId)?.role === "STUDENT");
  const staff = rows.filter((r) => { const u = byId.get(r.userId); return u && u.role !== "STUDENT"; }).length;
  const byClass = new Map<string, typeof students>();
  for (const r of students) {
    const c = byId.get(r.userId)?.className ?? "?";
    byClass.set(c, [...(byClass.get(c) ?? []), r]);
  }
  const classes = [...byClass.keys()].sort((a, b) => a.localeCompare(b, "fr"));
  const name = (id: string) => { const u = byId.get(id); return `${u?.firstName ?? ""} ${u?.lastName ?? ""}`.trim() || "?"; };
  return (
    <details className={cx(ui.card, "p-3")}>
      <summary className="cursor-pointer select-none text-sm">
        <b>📲 REPS installé : {students.length} élève{students.length > 1 ? "s" : ""}</b>
        {staff > 0 && <b> + {staff} prof{staff > 1 ? "s" : ""}</b>}
        <span className="text-ink-2"> · ouvert au moins une fois depuis l&apos;icône de l&apos;écran d&apos;accueil (compté depuis le 30/11)</span>
      </summary>
      {students.length === 0 ? (
        <p className={cx(ui.muted, "mt-2 text-sm")}>Personne pour l&apos;instant.</p>
      ) : (
        <ul className="mt-2 space-y-1.5 text-sm">
          {classes.map((c) => (
            <li key={c}>
              <b>{c}</b> <span className="text-ink-3">({byClass.get(c)!.length})</span> :{" "}
              {byClass.get(c)!.sort((x, y) => name(x.userId).localeCompare(name(y.userId), "fr")).map((r, i) => (
                <span key={r.userId}>{i > 0 && ", "}{name(r.userId)} <span className="text-ink-3 text-xs">({r.platform === "ios" ? "iPhone" : r.platform === "android" ? "Android" : "autre"}, dernier {day(r.lastAt)})</span></span>
              ))}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
