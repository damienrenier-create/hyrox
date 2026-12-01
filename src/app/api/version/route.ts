// La version en ligne de l'app (01/12) : lue par le pouls des pages ouvertes (src/app/_components/usePulse.ts), qui se
// rechargent quand une nouvelle version est en ligne. Un simple fetch (sans l'en-tete de version de Next) arrive toujours
// sur la derniere version, meme depuis une page restee ouverte sur l'ancienne.
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ v: process.env.REPS_BUILD ?? "" }, { headers: { "Cache-Control": "no-store, max-age=0" } });
}
