import express from "express";
import cors from "cors";
import multer from "multer";
import { randomUUID } from "crypto";
import { fileURLToPath } from "url";
import path from "path";
import jwt, { type SignOptions } from "jsonwebtoken";
import rateLimit from "express-rate-limit";
import { PDFParse } from "pdf-parse";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// Chemin vers les fichiers traineddata pré-téléchargés (évite le fetch réseau)
const TESSDATA_PATH = path.join(__dirname, "..", "tessdata");

import { createAuthClient, supabase } from "./supabase.js";
import {
  zAuthLogin,
  zAuthSignup,
  zCreateJobOffer,
  zCreateMessage,
  zDevCreateUser,
  zUpsertProfile,
  zUserId
} from "./validators.js";

const app = express();
app.disable("x-powered-by");

// ── Limites de requêtes (anti force brute / abus) ──────────────────────────────
// Les requêtes passent par le proxy du front (Next / Vercel) : l'IP réelle est le 1er élément
// de X-Forwarded-For. Pour un utilisateur connecté, on compte par compte (sub du token).
function clientIp(req: express.Request): string {
  const xff = req.headers["x-forwarded-for"];
  const first = (Array.isArray(xff) ? xff[0] : xff)?.split(",")[0]?.trim();
  return first || req.socket.remoteAddress || "unknown";
}
function userOrIp(req: express.Request): string {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || "");
  const sub = m ? (jwt.decode(m[1]) as { sub?: string } | null)?.sub : undefined;
  return sub ? `u:${sub}` : `ip:${clientIp(req)}`;
}
const limitMessage = (msg: string) => ({ error: msg });
const commonLimit = { standardHeaders: "draft-7" as const, legacyHeaders: false, validate: { xForwardedForHeader: false } };

const authLimiter = rateLimit({
  ...commonLimit,
  windowMs: 15 * 60_000,
  limit: 20,
  keyGenerator: (req) => `ip:${clientIp(req)}`,
  message: limitMessage("Trop de tentatives. Réessaie dans quelques minutes.")
});
const loginPerAccountLimiter = rateLimit({
  ...commonLimit,
  windowMs: 15 * 60_000,
  limit: 8,
  keyGenerator: (req) => `mail:${String((req.body as { email?: string })?.email || "").trim().toLowerCase()}`,
  message: limitMessage("Trop de tentatives sur ce compte. Réessaie dans 15 minutes.")
});
const uploadLimiter = rateLimit({
  ...commonLimit,
  windowMs: 60 * 60_000,
  limit: 20,
  keyGenerator: userOrIp,
  message: limitMessage("Trop d'imports de fichiers. Réessaie dans une heure.")
});
const generalLimiter = rateLimit({
  ...commonLimit,
  windowMs: 15 * 60_000,
  limit: 600,
  keyGenerator: userOrIp,
  message: limitMessage("Trop de requêtes. Patiente un instant.")
});

app.use(generalLimiter);
app.use(["/api/upload-cv", "/api/extract-text"], uploadLimiter);

app.use(express.json({ limit: "1mb" }));
app.use(["/auth/login", "/auth/signup"], authLimiter);
app.use("/auth/login", loginPerAccountLimiter);
app.use((req, _res, next) => {
  // eslint-disable-next-line no-console
  console.log(`${req.method} ${req.url}`);
  next();
});

app.use(
  cors({
    origin: (requestOrigin, cb) => {
      const allow = new Set(
        (process.env.FRONTEND_ORIGINS ||
          process.env.FRONTEND_ORIGIN ||
          "http://localhost:3000,http://localhost:3001,http://localhost:3002")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      );

      // Autorise aussi localhost/127.0.0.1 sur n'importe quel port en dev
      if (!requestOrigin) return cb(null, true);
      if (allow.has(requestOrigin)) return cb(null, true);
      if (/^https?:\/\/localhost:\d+$/.test(requestOrigin)) return cb(null, true);
      if (/^https?:\/\/127\.0\.0\.1:\d+$/.test(requestOrigin)) return cb(null, true);
      // Réseau local (front ouvert via http://192.168.x.x:3000 ou 10.x.x.x) — hors production
      if (
        process.env.NODE_ENV !== "production" &&
        /^https?:\/\/(192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/.test(requestOrigin)
      ) {
        return cb(null, true);
      }

      // Origine non autorisée : on n'ajoute simplement pas les en-têtes CORS (le navigateur bloquera).
      // Ne pas lever d'erreur : ça renvoyait un 500 HTML, y compris aux requêtes relayées par le proxy du front.
      // eslint-disable-next-line no-console
      console.warn(`[cors] origine non autorisée: ${requestOrigin}`);
      return cb(null, false);
    },
    credentials: true,
    allowedHeaders: ["Content-Type", "Authorization"],
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]
  })
);

app.get("/health", (_req, res) => res.json({ ok: true }));

const cvUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }
});

const AUTH_COOKIE = "apexai_token";

function cleanCvExtractedText(s: string): string {
  return String(s || "")
    .replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\uFFFF]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function extractPdfTextBuffer(buf: Buffer): Promise<string> {
  const parser = new PDFParse({ data: new Uint8Array(buf) });
  try {
    const tr = await parser.getText();
    return cleanCvExtractedText(tr?.text || "");
  } finally {
    await parser.destroy().catch(() => {});
  }
}

// Singleton Tesseract worker — évite de recharger les modèles à chaque upload
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _tesseractWorker: any = null;
let _tesseractBusy = false;
const _tesseractQueue: Array<() => void> = [];

async function _getTesseractWorker() {
  if (!_tesseractWorker) {
    const { createWorker } = await import("tesseract.js");
    _tesseractWorker = await createWorker(["fra", "eng"], undefined, {
      langPath: TESSDATA_PATH,
    });
  }
  return _tesseractWorker;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function _runWithTesseract<T>(fn: (w: any) => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const execute = async () => {
      _tesseractBusy = true;
      try {
        const w = await _getTesseractWorker();
        resolve(await fn(w));
      } catch (e) {
        try { await _tesseractWorker?.terminate(); } catch { /* ignore */ }
        _tesseractWorker = null;
        reject(e);
      } finally {
        _tesseractBusy = false;
        const next = _tesseractQueue.shift();
        if (next) next();
      }
    };
    if (_tesseractBusy) {
      _tesseractQueue.push(execute);
    } else {
      void execute();
    }
  });
}

async function extractImageText(buf: Buffer): Promise<string> {
  return _runWithTesseract(async (worker) => {
    const result = await worker.recognize(buf);
    return cleanCvExtractedText(result.data.text || "");
  });
}

// Pré-chauffe le worker au démarrage (non-bloquant)
_getTesseractWorker().catch((e: unknown) => {
  // eslint-disable-next-line no-console
  console.warn("[tesseract] warmup:", e instanceof Error ? e.message : String(e));
});

function getBearerToken(req: express.Request) {
  const h = req.headers.authorization;
  if (!h) return null;
  const m = /^Bearer\s+(.+)$/i.exec(h);
  return m?.[1] ?? null;
}

function getCookie(req: express.Request, name: string) {
  const raw = req.headers.cookie;
  if (!raw) return null;
  const parts = raw.split(";").map((p) => p.trim());
  for (const p of parts) {
    const eq = p.indexOf("=");
    if (eq === -1) continue;
    const k = p.slice(0, eq).trim();
    if (k !== name) continue;
    return decodeURIComponent(p.slice(eq + 1));
  }
  return null;
}

function setAuthCookie(res: express.Response, token: string) {
  const isProd = process.env.NODE_ENV === "production";
  const maxAgeSec = 60 * 60 * 24 * 7; // 7 jours (cookie), même si access token expire avant
  const attrs = [
    `${AUTH_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSec}`
  ];
  if (isProd) attrs.push("Secure");
  res.setHeader("Set-Cookie", attrs.join("; "));
}

function clearAuthCookie(res: express.Response) {
  res.setHeader("Set-Cookie", `${AUTH_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function signAccessToken(params: { userId: string; email?: string | null }) {
  const secret = process.env.JWT_ACCESS_SECRET;
  if (!secret) throw new Error("JWT_ACCESS_SECRET manquant");
  // Pas de refresh token côté front : une durée courte déconnectait l'utilisateur toutes les 20 min.
  const expiresIn = process.env.JWT_ACCESS_EXPIRES_IN || "7d";
  const signOpts = { expiresIn } as SignOptions;
  return jwt.sign(
    { sub: params.userId, email: params.email ?? undefined, typ: "access" },
    secret,
    signOpts
  );
}

function verifyAccessToken(token: string): { userId: string; email?: string } | null {
  const secret = process.env.JWT_ACCESS_SECRET;
  if (!secret) return null;
  try {
    const decoded = jwt.verify(token, secret) as { sub?: string; email?: string; typ?: string };
    if (!decoded?.sub) return null;
    if (decoded.typ && decoded.typ !== "access") return null;
    return { userId: decoded.sub, email: decoded.email };
  } catch {
    return null;
  }
}

async function requireUser(req: express.Request, res: express.Response) {
  const token = getBearerToken(req) || getCookie(req, AUTH_COOKIE);
  if (!token) {
    res.status(401).json({ error: "missing_bearer_token" });
    return null;
  }

  // 1) Essaie d'abord ton JWT (custom)
  const jwtUser = verifyAccessToken(token);
  if (jwtUser) {
    return { id: jwtUser.userId, email: jwtUser.email ?? undefined } as unknown as { id: string; email?: string };
  }

  // 2) Fallback: token Supabase (si besoin)
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) {
    res.status(401).json({ error: "invalid_token" });
    return null;
  }
  return data.user;
}

function isAdminEmail(email: string | undefined | null): boolean {
  const adminEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  return !!adminEmail && (email || "").toLowerCase() === adminEmail;
}

async function requireAdmin(req: express.Request, res: express.Response) {
  const user = await requireUser(req, res);
  if (!user) return null; // requireUser a déjà répondu 401
  if (!isAdminEmail(user.email)) {
    res.status(403).json({ error: "forbidden" });
    return null;
  }
  return user;
}

// ---------- Upload CV (PDF) — extraction texte locale ; le LLM (Groq/Tavily) vit dans llm/ ----------
app.post(
  "/api/upload-cv",
  (req, res, next) => {
    cvUpload.single("file")(req, res, (err: unknown) => {
      if (err) {
        const msg = err instanceof Error ? err.message : "Upload invalide";
        return res.status(400).json({ error: msg });
      }
      next();
    });
  },
  async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;

    const f = (req as express.Request & { file?: Express.Multer.File }).file;
    if (!f?.buffer) return res.status(400).json({ error: "Fichier requis (PDF)" });

    const name = (f.originalname || "").toLowerCase();
    const mt = (f.mimetype || "").toLowerCase();
    const isPdf =
      name.endsWith(".pdf") ||
      mt === "application/pdf" ||
      mt === "application/x-pdf" ||
      (mt === "application/octet-stream" && name.endsWith(".pdf")) ||
      (mt === "binary/octet-stream" && name.endsWith(".pdf"));
    const isImage = mt.startsWith("image/") || /\.(jpe?g|png|webp)$/.test(name);
    if (!isPdf && !isImage) return res.status(400).json({ error: "Formats acceptés : PDF ou image (JPG, PNG, WebP)" });

    try {
      const cleanedText = isPdf
        ? await extractPdfTextBuffer(f.buffer)
        : await extractImageText(f.buffer);
      if (!cleanedText) {
        return res.status(500).json({ error: "Impossible de lire le PDF" });
      }
      const { data: updated, error: upErr } = await supabase
        .from("student_profiles")
        .update({ cv_text: cleanedText })
        .eq("id", user.id)
        .select("id");
      if (upErr) return res.status(500).json({ error: upErr.message });
      if (!updated?.length) {
        const email = "email" in user && user.email ? user.email : null;
        const { error: insErr } = await supabase.from("student_profiles").insert({
          id: user.id,
          email,
          cv_text: cleanedText
        });
        if (insErr) return res.status(500).json({ error: insErr.message });
      }
      return res.json({ cvText: cleanedText, charCount: cleanedText.length, status: "ready" });
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error("[upload-cv] error:", e);
      return res.status(500).json({ error: "Impossible de lire le PDF" });
    }
  }
);

// ---------- Extraction de texte générique (PDF/image) — pas de persistance Supabase ----------
app.post(
  "/api/extract-text",
  (req, res, next) => {
    cvUpload.single("file")(req, res, (err: unknown) => {
      if (err) {
        const msg = err instanceof Error ? err.message : "Upload invalide";
        return res.status(400).json({ error: msg });
      }
      next();
    });
  },
  async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;

    const f = (req as express.Request & { file?: Express.Multer.File }).file;
    if (!f?.buffer) return res.status(400).json({ error: "Fichier requis (PDF ou image)" });

    const name = (f.originalname || "").toLowerCase();
    const mt = (f.mimetype || "").toLowerCase();
    const isPdf =
      name.endsWith(".pdf") ||
      mt === "application/pdf" ||
      mt === "application/x-pdf" ||
      (mt === "application/octet-stream" && name.endsWith(".pdf")) ||
      (mt === "binary/octet-stream" && name.endsWith(".pdf"));
    const isImage = mt.startsWith("image/") || /\.(jpe?g|png|webp)$/.test(name);
    if (!isPdf && !isImage) return res.status(400).json({ error: "Formats acceptés : PDF ou image (JPG, PNG, WebP)" });

    try {
      const cleanedText = isPdf
        ? await extractPdfTextBuffer(f.buffer)
        : await extractImageText(f.buffer);
      if (!cleanedText) {
        return res.status(500).json({ error: "Impossible de lire le fichier" });
      }
      return res.json({ text: cleanedText, charCount: cleanedText.length });
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error("[extract-text] error:", e);
      return res.status(500).json({ error: "Impossible de lire le fichier" });
    }
  }
);

/** Retrouve l'utilisateur Supabase par email (profil applicatif d'abord, puis liste admin) et confirme son email. */
async function findAuthUserIdByEmail(email: string): Promise<string | null> {
  const { data: prof } = await supabase.from("student_profiles").select("id").eq("email", email).maybeSingle();
  if (prof?.id) return prof.id as string;
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    if (error || !data?.users?.length) return null;
    const u = data.users.find((x) => (x.email || "").toLowerCase() === email);
    if (u) return u.id;
    if (data.users.length < 200) return null;
  }
  return null;
}

async function confirmEmailByAddress(email: string): Promise<boolean> {
  const id = await findAuthUserIdByEmail(email);
  if (!id) return false;
  const { error } = await supabase.auth.admin.updateUserById(id, { email_confirm: true });
  if (error) {
    // eslint-disable-next-line no-console
    console.error("[auth] confirmation email impossible:", error.message);
    return false;
  }
  // eslint-disable-next-line no-console
  console.log(`[auth] email confirmé automatiquement pour ${email}`);
  return true;
}

// ---------- Auth (sans LLM) ----------
app.post("/auth/signup", async (req, res) => {
  const body = zAuthSignup.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "invalid_payload", details: body.error.flatten() });

  const email = body.data.email.trim().replace(/^"+|"+$/g, "").toLowerCase();
  const password = body.data.password;
  const preferred_lang =
    body.data.preferred_lang ||
    (typeof req.headers["accept-language"] === "string" && req.headers["accept-language"].slice(0, 2)) ||
    "fr";
  const country = body.data.country ?? null;
  const city = body.data.city ?? null;

  // Dev mode: bypass email send + rate limits by using admin createUser
  if (process.env.DEV_BYPASS_EMAIL_SIGNUP === "1") {
    // eslint-disable-next-line no-console
    console.log("[auth] DEV_BYPASS_EMAIL_SIGNUP=1 -> admin.createUser + login");
    const created = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: body.data.full_name ?? null }
    });

    if (created.error) {
      // eslint-disable-next-line no-console
      console.log("signup(admin) error:", created.error);
      return res.status(400).json({ error: created.error.message });
    }

    if (created.data.user) {
      const { error: profileErr } = await supabase
        .from("student_profiles")
        .upsert(
          {
            id: created.data.user.id,
            email,
            full_name: body.data.full_name ?? null,
            preferred_lang,
            country,
            city,
            willing_to_relocate: true
          },
          { onConflict: "id" }
        );
      if (profileErr) {
        // eslint-disable-next-line no-console
        console.error("[signup(admin)] échec création student_profiles:", profileErr);
      }
    }

    // return a real session by logging in
    const login = await createAuthClient().auth.signInWithPassword({ email, password });
    if (login.error) return res.status(401).json({ error: login.error.message });
    const access_token = signAccessToken({ userId: login.data.user!.id, email: login.data.user?.email ?? email });
    setAuthCookie(res, access_token);
    return res.status(201).json({ user: login.data.user, session: { access_token } });
  }

  const { data, error } = await createAuthClient().auth.signUp({ email, password });
  if (error) {
    // eslint-disable-next-line no-console
    console.log("signup error:", error);
    return res.status(400).json({ error: error.message });
  }

  // Crée/maj profil applicatif (FK sur auth.users.id)
  if (data.user) {
    const { error: profileErr } = await supabase
      .from("student_profiles")
      .upsert(
        {
          id: data.user.id,
          email,
          full_name: body.data.full_name ?? null,
          preferred_lang,
          country,
          city,
          willing_to_relocate: true
        },
        { onConflict: "id" }
      )
      .select("id");
    if (profileErr) {
      // eslint-disable-next-line no-console
      console.error("[signup] échec création student_profiles:", profileErr);
    }
  }

  return res.status(201).json({
    user: data.user,
    session: { access_token: data.user ? signAccessToken({ userId: data.user.id, email }) : null }
  });
});

app.post("/auth/login", async (req, res) => {
  const body = zAuthLogin.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "invalid_payload", details: body.error.flatten() });

  const email = body.data.email.trim().replace(/^"+|"+$/g, "").toLowerCase();

  let { data, error } = await createAuthClient().auth.signInWithPassword({
    email,
    password: body.data.password
  });

  // Comptes créés via signUp() sans confirmation d'email : l'appli les laissait entrer à l'inscription
  // mais Supabase refusait ensuite la reconnexion ("Email not confirmed"). On confirme et on réessaie,
  // sauf si REQUIRE_EMAIL_CONFIRMATION=1.
  if (error && /email not confirmed/i.test(error.message) && process.env.REQUIRE_EMAIL_CONFIRMATION !== "1") {
    const confirmed = await confirmEmailByAddress(email);
    if (confirmed) {
      ({ data, error } = await createAuthClient().auth.signInWithPassword({ email, password: body.data.password }));
    }
  }

  if (error) {
    // eslint-disable-next-line no-console
    console.log(`[auth/login] échec pour ${email}: ${error.message}`);
    return res.status(401).json({ error: error.message });
  }

  const access_token = signAccessToken({ userId: data.user!.id, email: data.user?.email ?? email });
  setAuthCookie(res, access_token);
  return res.json({ user: data.user, session: { access_token } });
});

// Identité de l'appelant — utilisé par le proxy IA du front pour ne jamais faire confiance au student_id du navigateur.
app.get("/auth/me", async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;
  return res.json({ id: user.id, email: (user as { email?: string }).email ?? null });
});

app.post("/auth/logout", async (_req, res) => {
  clearAuthCookie(res);
  return res.json({ ok: true });
});

// Dev helper: créer un user sans email (bypass rate-limit email).
app.post("/auth/dev-create-user", async (req, res) => {
  const body = zDevCreateUser.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "invalid_payload", details: body.error.flatten() });

  const expected = process.env.DEV_ADMIN_SECRET;
  if (!expected || body.data.secret !== expected) return res.status(403).json({ error: "forbidden" });

  const email = body.data.email.trim().replace(/^"+|"+$/g, "").toLowerCase();
  const password = body.data.password;

  const { data, error } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: body.data.full_name ?? null }
  });

  if (error) return res.status(400).json({ error: error.message });

  if (data.user) {
    const { error: profileErr } = await supabase
      .from("student_profiles")
      .upsert({ id: data.user.id, email, full_name: body.data.full_name ?? null }, { onConflict: "id" });
    if (profileErr) {
      // eslint-disable-next-line no-console
      console.error("[dev-create-user] échec création student_profiles:", profileErr);
    }
  }

  return res.status(201).json({ user: data.user });
});

// ---------- Profiles ----------
app.get("/api/profiles/:id", async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;

  const parsed = zUserId.safeParse(req.params.id);
  if (!parsed.success) return res.status(400).json({ error: "invalid_user_id" });

  // Un étudiant ne peut consulter que son propre profil
  if (user.id !== parsed.data) return res.status(403).json({ error: "forbidden" });

  const { data, error } = await supabase
    .from("student_profiles")
    .select("*")
    .eq("id", parsed.data)
    .maybeSingle();

  if (error) return res.status(500).json({ error: error.message });
  return res.json({ profile: data ?? null });
});

app.put("/api/profiles/:id", async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;

  const id = zUserId.safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ error: "invalid_user_id" });

  if (user.id !== id.data) return res.status(403).json({ error: "forbidden" });

  const body = zUpsertProfile.safeParse({ ...req.body, id: id.data });
  if (!body.success) return res.status(400).json({ error: "invalid_payload", details: body.error.flatten() });

  const { data, error } = await supabase
    .from("student_profiles")
    .upsert(body.data, { onConflict: "id" })
    .select("*")
    .single();

  if (error) return res.status(500).json({ error: error.message });
  return res.json({ profile: data });
});

// Auth-based profile (recommandé côté front)
app.get("/api/profile", async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;

  const { data, error } = await supabase
    .from("student_profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();
  if (error) return res.status(500).json({ error: error.message });

  if (!data) {
    const email = "email" in user && user.email ? user.email : null;
    const { data: created, error: upErr } = await supabase
      .from("student_profiles")
      .upsert({ id: user.id, email }, { onConflict: "id" })
      .select("*")
      .single();
    if (upErr) return res.status(500).json({ error: upErr.message });
    return res.json({ profile: created });
  }

  return res.json({ profile: data });
});

app.put("/api/profile", async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;

  const body = zUpsertProfile.safeParse({ ...req.body, id: user.id });
  if (!body.success) return res.status(400).json({ error: "invalid_payload", details: body.error.flatten() });

  const { data, error } = await supabase
    .from("student_profiles")
    .upsert(body.data, { onConflict: "id" })
    .select("*")
    .single();
  if (error) return res.status(500).json({ error: error.message });
  return res.json({ profile: data });
});

// ---------- Chats ----------
app.get("/api/chats", async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;

  const { data, error } = await supabase
    .from("chat_sessions")
    .select("*")
    .eq("student_id", user.id)
    .order("last_active", { ascending: false })
    .limit(50);

  if (error) return res.status(500).json({ error: error.message });
  return res.json({ chats: data ?? [] });
});

app.post("/api/chats", async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;

  const session_ref = typeof req.body?.session_ref === "string" ? req.body.session_ref : undefined;
  const finalRef = session_ref ?? `chat_${randomUUID().slice(0, 8)}`;
  const { data, error } = await supabase
    .from("chat_sessions")
    .insert({ student_id: user.id, session_ref: finalRef })
    .select("*")
    .single();

  if (error) return res.status(500).json({ error: error.message });
  return res.status(201).json({ chat: data });
});

// Auth-based chats (recommandé côté front)
app.get("/api/my/chats", async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;

  const { data, error } = await supabase
    .from("chat_sessions")
    .select("*")
    .eq("student_id", user.id)
    .order("last_active", { ascending: false })
    .limit(50);
  if (error) return res.status(500).json({ error: error.message });
  return res.json({ chats: data ?? [] });
});

app.post("/api/my/chats", async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;

  const session_ref = typeof req.body?.session_ref === "string" ? req.body.session_ref : undefined;
  const finalRef = session_ref ?? `chat_${randomUUID().slice(0, 8)}`;
  const { data, error } = await supabase
    .from("chat_sessions")
    .insert({ student_id: user.id, session_ref: finalRef })
    .select("*")
    .single();
  if (error) return res.status(500).json({ error: error.message });
  return res.status(201).json({ chat: data });
});

app.patch("/api/my/chats/:id", async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;

  const sessionId = zUserId.safeParse(req.params.id);
  if (!sessionId.success) return res.status(400).json({ error: "invalid_session_id" });

  const { data: session } = await supabase
    .from("chat_sessions")
    .select("student_id")
    .eq("id", sessionId.data)
    .maybeSingle();
  if (!session || session.student_id !== user.id) return res.status(403).json({ error: "forbidden" });

  const title = typeof req.body?.title === "string" ? req.body.title.trim().slice(0, 120) : null;
  if (!title) return res.status(400).json({ error: "title requis" });

  const { data, error } = await supabase
    .from("chat_sessions")
    .update({ title })
    .eq("id", sessionId.data)
    .select("*")
    .single();

  if (error) {
    const msg = (error.message || "").toLowerCase();
    if (msg.includes("does not exist") || msg.includes("schema cache")) {
      // eslint-disable-next-line no-console
      console.warn("[api/my/chats PATCH] colonne title absente — exécuter migration_v2.sql :", error.message);
      return res.json({ chat: null });
    }
    return res.status(500).json({ error: error.message });
  }
  return res.json({ chat: data });
});

app.delete("/api/my/chats/:id", async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;

  const sessionId = zUserId.safeParse(req.params.id);
  if (!sessionId.success) return res.status(400).json({ error: "invalid_session_id" });

  const { data: session } = await supabase
    .from("chat_sessions")
    .select("student_id")
    .eq("id", sessionId.data)
    .maybeSingle();
  if (!session || session.student_id !== user.id) return res.status(403).json({ error: "forbidden" });

  const { error } = await supabase.from("chat_sessions").delete().eq("id", sessionId.data);
  if (error) return res.status(500).json({ error: error.message });
  return res.json({ ok: true });
});

app.get("/api/chats/:sessionId/messages", async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;

  const sessionId = zUserId.safeParse(req.params.sessionId);
  if (!sessionId.success) return res.status(400).json({ error: "invalid_session_id" });

  // Vérifie que la session appartient à l'utilisateur
  const { data: session } = await supabase
    .from("chat_sessions")
    .select("student_id")
    .eq("id", sessionId.data)
    .maybeSingle();
  if (!session || session.student_id !== user.id) return res.status(403).json({ error: "forbidden" });

  const { data, error } = await supabase
    .from("chat_messages")
    .select("*")
    .eq("session_id", sessionId.data)
    .order("created_at", { ascending: true })
    .limit(200);

  if (error) return res.status(500).json({ error: error.message });
  return res.json({ messages: data ?? [] });
});

app.post("/api/chats/:sessionId/messages", async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;

  const sessionId = zUserId.safeParse(req.params.sessionId);
  if (!sessionId.success) return res.status(400).json({ error: "invalid_session_id" });

  const { data: session } = await supabase
    .from("chat_sessions")
    .select("student_id")
    .eq("id", sessionId.data)
    .maybeSingle();
  if (!session || session.student_id !== user.id) return res.status(403).json({ error: "forbidden" });

  const body = zCreateMessage.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "invalid_payload", details: body.error.flatten() });

  const { data, error } = await supabase
    .from("chat_messages")
    .insert({ session_id: sessionId.data, role: body.data.role, content: body.data.content })
    .select("*")
    .single();

  if (error) return res.status(500).json({ error: error.message });

  await supabase.from("chat_sessions").update({ last_active: new Date().toISOString() }).eq("id", sessionId.data);

  return res.status(201).json({ message: data });
});

// ---------- Skills ----------
app.get("/api/my/skills", async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;

  const { data, error } = await supabase
    .from("student_skills")
    .select("id, skill, level, source, confirmed, detected_at")
    .eq("student_id", user.id)
    .order("detected_at", { ascending: false });

  if (error) return res.status(500).json({ error: error.message });
  return res.json({ skills: data ?? [] });
});

// ---------- Roadmap ----------
app.get("/api/roadmap", async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;

  const { data, error } = await supabase
    .from("student_profiles")
    .select("roadmap_json")
    .eq("id", user.id)
    .maybeSingle();
  if (error) {
    const msg = error.message?.toLowerCase() ?? "";
    const missingColumn =
      msg.includes("roadmap_json") ||
      msg.includes("column") && msg.includes("does not exist") ||
      msg.includes("schema cache");
    if (missingColumn) {
      // eslint-disable-next-line no-console
      console.warn("[api/roadmap] colonne roadmap_json absente — exécuter migration_v2.sql sur Supabase :", error.message);
      return res.json({ roadmap: null });
    }
    return res.status(500).json({ error: error.message });
  }
  return res.json({ roadmap: data?.roadmap_json ?? null });
});

const JOB_OFFER_TTL_DAYS = 60;

// ---------- Job offers ----------
// Compétences les plus demandées (skills_market, alimentée par le scraper) + nb d'offres analysées.
app.get("/api/market-skills", async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 80));
  const [skills, jobs] = await Promise.all([
    supabase
      .from("skills_market")
      .select("skill,normalized_name,domain,frequency,demand_level,is_trending,growth_rate")
      .order("frequency", { ascending: false })
      .limit(limit),
    supabase.from("structured_jobs").select("id", { count: "exact", head: true })
  ]);
  if (skills.error) return res.status(500).json({ error: skills.error.message });
  return res.json({ skills: skills.data ?? [], totalJobs: jobs.count ?? 0 });
});

// Statistiques des offres collectées (page « Tendances marché ») : répartition pays / secteur / contrat.
app.get("/api/market-stats", async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;

  type Row = { country: string | null; sector: string | null; contract_type: string | null; created_at: string };
  const rows: Row[] = [];
  for (let from = 0; from < 20000; from += 1000) {
    const { data, error } = await supabase
      .from("raw_jobs")
      .select("country,sector,contract_type,created_at")
      .range(from, from + 999);
    if (error) return res.status(500).json({ error: error.message });
    rows.push(...((data ?? []) as Row[]));
    if (!data || data.length < 1000) break;
  }

  const tally = (pick: (r: Row) => string | null | undefined, normalize?: (s: string) => string) => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const raw = pick(r)?.trim();
      if (!raw) continue;
      const k = normalize ? normalize(raw) : raw;
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return [...m.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
  };
  // « CDI & CDD », « cdi », « Stage » → libellés courts et homogènes
  const contract = (s: string) => {
    const l = s.toLowerCase();
    if (l.includes("stage")) return "Stage";
    if (l.includes("altern")) return "Alternance";
    if (l.includes("cdi")) return "CDI";
    if (l.includes("cdd")) return "CDD";
    if (l.includes("freelance") || l.includes("consult")) return "Consultance / Freelance";
    return "Autre";
  };
  const sector = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const weekAgo = Date.now() - 7 * 86_400_000;
  const last = rows.reduce((max, r) => (r.created_at > max ? r.created_at : max), "");

  return res.json({
    totalJobs: rows.length,
    newThisWeek: rows.filter((r) => Date.parse(r.created_at) >= weekAgo).length,
    lastUpdate: last || null,
    countries: tally((r) => r.country),
    sectors: tally((r) => r.sector, sector).slice(0, 12),
    contracts: tally((r) => r.contract_type, contract)
  });
});

// Offres du marché collectées par le scraper (table raw_jobs) — lecture seule, paginée.
app.get("/api/market-jobs", async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;

  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(50, Math.max(1, Number(req.query.pageSize) || 20));
  // Caractères qui cassent la syntaxe des filtres PostgREST or()
  const q = String(req.query.q || "").replace(/[,()%*\\]/g, " ").trim().slice(0, 60);
  const country = String(req.query.country || "").trim().toUpperCase();

  let query = supabase
    .from("raw_jobs")
    .select("id,title,company,location,country,contract_type,sector,url,source,date_posted,raw_description", {
      count: "exact"
    })
    .order("date_posted", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .range((page - 1) * pageSize, page * pageSize - 1);
  if (q) query = query.or(`title.ilike.%${q}%,company.ilike.%${q}%,raw_description.ilike.%${q}%`);
  if (/^[A-Z]{2,6}$/.test(country)) query = query.eq("country", country);

  const { data, error, count } = await query;
  if (error) return res.status(500).json({ error: error.message });
  const jobs = (data ?? []).map(({ raw_description, ...j }) => ({
    ...j,
    description: String(raw_description || "").slice(0, 700)
  }));
  return res.json({ jobs, total: count ?? jobs.length, page, pageSize });
});

app.get("/api/job-offers", async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;

  const { data, error } = await supabase
    .from("job_offers")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) return res.status(500).json({ error: error.message });
  return res.json({ offers: data ?? [] });
});

app.post("/api/job-offers", async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;

  const body = zCreateJobOffer.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: "invalid_payload", details: body.error.flatten() });

  const { data, error } = await supabase
    .from("job_offers")
    .insert({ posted_by: user.id, ...body.data })
    .select("*")
    .single();
  if (error) return res.status(500).json({ error: error.message });
  return res.status(201).json({ offer: data });
});

app.delete("/api/job-offers/:id", async (req, res) => {
  const user = await requireUser(req, res);
  if (!user) return;

  const offerId = zUserId.safeParse(req.params.id);
  if (!offerId.success) return res.status(400).json({ error: "invalid_offer_id" });

  const { data: offer } = await supabase
    .from("job_offers")
    .select("posted_by")
    .eq("id", offerId.data)
    .maybeSingle();
  if (!offer || (offer.posted_by !== user.id && !isAdminEmail(user.email))) {
    return res.status(403).json({ error: "forbidden" });
  }

  const { error } = await supabase.from("job_offers").delete().eq("id", offerId.data);
  if (error) return res.status(500).json({ error: error.message });
  return res.json({ ok: true });
});

// ---------- Admin ----------
app.get("/api/admin/metrics", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const jobOfferCutoff = new Date(Date.now() - JOB_OFFER_TTL_DAYS * 86_400_000).toISOString();
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const count = async (table: string, apply?: (q: any) => any) => {
    let query = supabase.from(table).select("*", { count: "exact", head: true });
    if (apply) query = apply(query);
    const { count: n, error } = await query;
    if (error) throw new Error(`${table}: ${error.message}`);
    return n ?? 0;
  };

  try {
    const [
      usersTotal,
      usersNewLast7d,
      conversationsTotal,
      messagesTotal,
      jobOffersActive,
      cvFr,
      cvEn,
      letterFr,
      letterEn,
    ] = await Promise.all([
      count("student_profiles"),
      count("student_profiles", (q) => q.gte("created_at", weekAgo)),
      count("chat_sessions"),
      count("chat_messages"),
      count("job_offers", (q) => q.gte("created_at", jobOfferCutoff)),
      count("document_generations", (q) => q.eq("doc_type", "cv").eq("lang", "fr")),
      count("document_generations", (q) => q.eq("doc_type", "cv").eq("lang", "en")),
      count("document_generations", (q) => q.eq("doc_type", "letter").eq("lang", "fr")),
      count("document_generations", (q) => q.eq("doc_type", "letter").eq("lang", "en")),
    ]);

    return res.json({
      metrics: {
        users_total: usersTotal,
        users_new_last_7d: usersNewLast7d,
        conversations_total: conversationsTotal,
        messages_total: messagesTotal,
        job_offers_active: jobOffersActive,
        documents: { cv_fr: cvFr, cv_en: cvEn, letter_fr: letterFr, letter_en: letterEn },
      },
    });
  } catch (e) {
    return res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

async function cleanupExpiredJobOffers() {
  const cutoff = new Date(Date.now() - JOB_OFFER_TTL_DAYS * 86_400_000).toISOString();
  const { error } = await supabase.from("job_offers").delete().lt("created_at", cutoff);
  if (error) {
    // eslint-disable-next-line no-console
    console.error("[cleanup] job_offers:", error.message);
  }
}

const port = Number(process.env.PORT || process.env.BACKEND_PORT || 8090);
app.listen(port, () => {
  // eslint-disable-next-line no-console
  console.log(`[apexai-back] listening on http://localhost:${port}`);
  // eslint-disable-next-line no-console
  console.log(`[apexai-back] DEV_BYPASS_EMAIL_SIGNUP=${process.env.DEV_BYPASS_EMAIL_SIGNUP ?? "0"}`);
  cleanupExpiredJobOffers();
  setInterval(cleanupExpiredJobOffers, 6 * 60 * 60 * 1000);
});

async function checkSupabaseConnection() {
  try {
    const { data, error } = await supabase.from("student_profiles").select("id").limit(1);
    if (error) {
      // eslint-disable-next-line no-console
      console.log("[supabase] connection error:", error.message);
      return;
    }
    // eslint-disable-next-line no-console
    console.log("[supabase] connected ✅ (student_profiles sample rows:", (data ?? []).length, ")");
  } catch (e) {
    // eslint-disable-next-line no-console
    console.log("[supabase] connection error:", e instanceof Error ? e.message : String(e));
  }
}

checkSupabaseConnection();

