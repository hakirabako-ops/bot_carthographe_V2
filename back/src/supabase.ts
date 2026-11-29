import dotenv from "dotenv";
import { existsSync } from "fs";
import { resolve } from "path";
import { createClient } from "@supabase/supabase-js";
import ws from "ws";

// Charge d’abord back/.env si présent, sinon la .env racine du repo
const backEnv = resolve(process.cwd(), ".env");
const rootEnv = resolve(process.cwd(), "..", ".env");
dotenv.config({ path: existsSync(backEnv) ? backEnv : rootEnv });

// Accepte aussi une URL copiée avec "/rest/v1/" (erreur fréquente) : on ne garde que le domaine.
const url = process.env.SUPABASE_URL?.trim().replace(/\/(rest|auth)\/v1\/?.*$/, "").replace(/\/+$/, "");
const key = process.env.SUPABASE_SERVICE_KEY;

if (!url || !key) {
  throw new Error("SUPABASE_URL et SUPABASE_SERVICE_KEY doivent être définis (back/.env ou .env racine).");
}

/**
 * Client jetable pour signInWithPassword / signUp.
 * IMPORTANT : ne jamais connecter un utilisateur avec le client partagé `supabase` ci-dessous —
 * il mémoriserait la session de cet utilisateur et enverrait ensuite TOUTES les requêtes
 * du back avec ses droits (au lieu de la clé secrète) → « permission denied » avec la RLS.
 */
export function createAuthClient() {
  return createClient(url!, key!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    realtime: { transport: ws as never }
  });
}

export const supabase = createClient(url, key, {
  auth: {
    persistSession: false,
    autoRefreshToken: false
  },
  // Node < 22 n'a pas de WebSocket natif : supabase-js plante au démarrage sans ce transport.
  realtime: {
    transport: ws as never
  }
});

