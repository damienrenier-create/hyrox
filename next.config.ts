import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Version de l'app (01/12, Sartay : l'app de plus en plus lente) : une page ouverte avant une mise en ligne continue
  // d'appeler l'ANCIENNE version (protection Vercel contre les versions melangees, 12 h) ; le pouls compare cette valeur a
  // /api/version et recharge la page quand une nouvelle version est en ligne (src/app/_components/usePulse.ts).
  env: { REPS_BUILD: process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || "dev" },
};

export default nextConfig;
