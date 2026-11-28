import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Bricolage_Grotesque, Bebas_Neue } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Police display (titres, chronos, marque) : caractere sportif sans tomber dans le neon.
const display = Bricolage_Grotesque({
  variable: "--font-display",
  subsets: ["latin"],
});

// Police « panneau d'affichage » (condensee, capitales) : le nom de l'equipe sur les fiches du greffier Eval, pour le
// distinguer d'un coup d'oeil du nom de la station (Sartay 03/10 : « deux polices differentes »).
const team = Bebas_Neue({
  variable: "--font-bebas",
  weight: "400",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "REPS · EPS",
  description: "Séances du cours d'éducation physique : greffier, arbitrage Touché-Coulé, résultats et auto-évaluation.",
  // App installée sur l'écran d'accueil (28/11) : manifeste dans app/manifest.ts, icône iPhone dans app/apple-icon.png.
  appleWebApp: { capable: true, title: "REPS", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  themeColor: "#f6f4ef",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // Le clavier virtuel REDUIT la fenetre (Android Chrome ne le fait pas par defaut) : les feuilles du bas
  // (equipes, reglages, tir) et leurs champs de saisie restent visibles au-dessus du clavier.
  interactiveWidget: "resizes-content",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="fr"
      className={`${geistSans.variable} ${geistMono.variable} ${display.variable} ${team.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
