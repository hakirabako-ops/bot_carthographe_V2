import type { NextRequest } from "next/server";

export const LLM_UPSTREAM = (
  process.env.LLM_SERVICE_URL || process.env.LLM_INTERNAL_URL || "http://127.0.0.1:8007"
).replace(/\/$/, "");

const BACKEND = (process.env.BACKEND_INTERNAL_URL || "http://127.0.0.1:8090").replace(/\/$/, "");

/** Secret partagé avec le service IA : seul ce proxy (côté serveur) peut l'appeler. */
const INTERNAL_SECRET = process.env.LLM_INTERNAL_SECRET || "";

/** Seules routes du service IA accessibles depuis le navigateur. */
const ALLOWED = new Set(["chat", "summarize", "extract-cv-skills", "cv-match", "generate-cv-pdf", "generate-letter-pdf"]);

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** Vérifie le token auprès du back et renvoie l'identifiant réel de l'utilisateur. */
async function authenticate(request: NextRequest): Promise<string | null> {
  const auth = request.headers.get("authorization");
  const cookie = request.headers.get("cookie");
  if (!auth && !cookie) return null;
  try {
    const r = await fetch(`${BACKEND}/auth/me`, {
      headers: { ...(auth ? { Authorization: auth } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      cache: "no-store"
    });
    if (!r.ok) return null;
    const me = (await r.json()) as { id?: string };
    return me.id ?? null;
  } catch {
    return null;
  }
}

/**
 * Relaie une requête du navigateur vers le service IA (Flask), après authentification.
 * Le `student_id` envoyé au service IA est TOUJOURS celui de l'utilisateur connecté :
 * celui fourni par le navigateur est écrasé (sinon on pourrait lire le CV d'un autre).
 */
export async function forwardRequestToLlm(pathSegments: string[], request: NextRequest): Promise<Response> {
  const path = pathSegments.join("/");
  if (!ALLOWED.has(path)) return json(404, { error: "Route inconnue." });
  if (request.method !== "POST") return json(405, { error: "Méthode non autorisée." });

  const userId = await authenticate(request);
  if (!userId) return json(401, { error: "Session expirée ou non connecté(e). Reconnectez-vous." });

  let payload: Record<string, unknown>;
  try {
    const parsed = JSON.parse((await request.text()) || "{}") as unknown;
    payload = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return json(400, { error: "Requête invalide." });
  }
  payload.student_id = userId;

  const headers = new Headers({ "Content-Type": "application/json" });
  const accept = request.headers.get("accept");
  if (accept) headers.set("Accept", accept);
  if (INTERNAL_SECRET) headers.set("X-Internal-Secret", INTERNAL_SECRET);

  let upstream: Response;
  try {
    upstream = await fetch(`${LLM_UPSTREAM}/${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: request.signal
    });
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error("[llm proxy] service IA injoignable:", LLM_UPSTREAM, e);
    return json(502, { error: "Le service IA est momentanément indisponible. Réessaie dans un instant." });
  }

  const outHeaders = new Headers();
  for (const h of ["content-type", "cache-control", "content-disposition", "retry-after"]) {
    const v = upstream.headers.get(h);
    if (v) outHeaders.set(h, v);
  }
  outHeaders.set("X-Accel-Buffering", "no");
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: outHeaders });
}
