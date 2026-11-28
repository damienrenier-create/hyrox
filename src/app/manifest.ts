import type { MetadataRoute } from "next";

// Manifeste de l'app (Sartay 28/11 : « installer REPS sur l'écran du téléphone »). Icônes : le « R » à l'œil rouge du
// logo sur le fond papier (public/icons, refaites par un petit script sharp). L'app démarre TOUJOURS sur l'accueil : un
// téléphone qui a ouvert un lien d'école garde son cookie « ecole » (page de connexion de cette école, avec « Pas ton
// école ? » pour en sortir). Avant (28/11 matin) le départ suivait ce cookie : un lien ouvert par erreur collait à l'app.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "REPS · EPS",
    short_name: "REPS",
    description: "Séances du cours d'éducation physique : matchs, arbitrage, résultats et auto-évaluation.",
    lang: "fr",
    id: "/",
    start_url: "/",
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
