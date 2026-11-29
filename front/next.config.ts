import type { NextConfig } from "next";

// Racine du projet = dossier front/ (là où `npm run dev` est lancé).
// Sans ça, Turbopack peut prendre le dossier parent comme racine, ne trouve plus `tailwindcss`,
// et relance des processus node en boucle jusqu'à saturer la RAM.
const FRONT_ROOT = process.cwd();

// URL du back vue depuis le serveur Next (même machine). Le navigateur, lui, appelle /backend/*
// sur l'adresse du front : ça marche aussi depuis un autre appareil (http://192.168.x.x:3000).
const BACKEND_INTERNAL_URL = (process.env.BACKEND_INTERNAL_URL || "http://127.0.0.1:8090").replace(/\/$/, "");

const nextConfig: NextConfig = {
  async rewrites() {
    return [{ source: "/backend/:path*", destination: `${BACKEND_INTERNAL_URL}/:path*` }];
  },
  turbopack: {
    root: FRONT_ROOT,
  },
  // En dev, Next bloque son JS si la page est ouverte via une autre adresse que localhost
  // (127.0.0.1, IP du réseau local…) : la page s'affiche mais aucun bouton ne réagit.
  // Indicateur Next.js (mode dev uniquement) : en bas à droite pour ne pas masquer le menu latéral.
  devIndicators: { position: "bottom-right" },
  allowedDevOrigins: ["127.0.0.1", "192.168.*.*", "10.*.*.*"],
};

export default nextConfig;
