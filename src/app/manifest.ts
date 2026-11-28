import type { MetadataRoute } from "next";
import { cookies } from "next/headers";
import { SCHOOL_COOKIE, schoolByLink } from "@/lib/school";

// Manifeste de l'app (Sartay 28/11 : « installer REPS sur l'écran du téléphone »). Icônes : le « R » à l'œil rouge du
// logo sur le fond papier (public/icons, refaites par un petit script sharp). Un téléphone qui a ouvert un lien d'école
// (/e/<code>, cookie « ecole ») démarre l'app installée sur ce lien : sur iPhone, l'app installée n'a pas les cookies de
// Safari, sinon elle retomberait sur l'école d'origine.
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const school = schoolByLink((await cookies()).get(SCHOOL_COOKIE)?.value);
  return {
    name: "REPS · EPS",
    short_name: "REPS",
    description: "Séances du cours d'éducation physique : matchs, arbitrage, résultats et auto-évaluation.",
    lang: "fr",
    id: "/",
    start_url: school?.link ? `/e/${school.link}` : "/",
    scope: "/",
    display: "standalone",
    background_color: "#f6f4ef",
    theme_color: "#f6f4ef",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
