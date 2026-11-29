"use client";

// Par défaut : proxy same-origin "/backend" (voir next.config.ts) → fonctionne en local ET depuis le réseau.
// NEXT_PUBLIC_BACKEND_URL permet de viser directement un back public (ex. en production).
const API_BASE = (process.env.NEXT_PUBLIC_BACKEND_URL || "/backend").replace(/\/$/, "");


/** Skill par défaut côté Flask — aligné sur `index.html` (pas de champ `skill` dans le JSON). */
export const DEFAULT_LLM_SKILL = "apex_conversationalist";

/** Ex. `chat`, `summarize` — même contrat que `llm/index.html`. */
function llmEndpoint(path: string): string {
  // Toujours via le proxy serveur /api/llm/* : il authentifie l'utilisateur et protège le service IA.
  return `/api/llm/${path.replace(/^\//, "")}`;
}

export type LlmChatMessage = { role: "user" | "assistant"; content: string };

/** Événement SSE émis par Flask (`type: status`, recherche Tavily, etc.) — comme dans `index.html`. */
export type ChatStatusEvent = {
  type?: string;
  phase?: string;
  message?: string;
  icon?: string;
  source?: string;
  slug?: string;
};

/**
 * Corps de requête comme dans `llm/index.html` : `{ messages, stream: true }`,
 * avec `skill` / `cvText` / `student_id` seulement si disponibles.
 */
export type OfferContext = { offerId: string; title: string; company: string; description: string };

export function buildLlmChatBody(
  messages: LlmChatMessage[],
  options: { skill?: string; cvText?: string; offerContext?: OfferContext } = {}
): Record<string, unknown> {
  const body: Record<string, unknown> = { messages, stream: true };
  const sk = options.skill ?? DEFAULT_LLM_SKILL;
  if (sk !== DEFAULT_LLM_SKILL) body.skill = sk;
  if (options.cvText?.trim()) body.cvText = options.cvText.trim();
  if (options.offerContext) body.offer_context = options.offerContext;
  const studentId = resolveStudentIdForLlm();
  if (studentId) body.student_id = studentId;
  return body;
}

export const ROADMAP_STORAGE_KEY = "apex_ai_roadmap_v1";

/**
 * Consomme le flux SSE du Flask (même logique que la boucle dans `index.html`).
 */
export type CvMatchSseResult = {
  offer: { id: string; title: string; company: string; location: string };
  score: number;
  strengths: string[];
  gaps: string[];
  reorg_suggestions: string[];
  explanation: string;
  cv_fr: CvContent;
  cv_en: CvContent;
  cover_letter_fr: string[];
  cover_letter_en: string[];
};

export type CvGeneratedSseResult = {
  cv_fr: CvContent;
  cv_en: CvContent;
};

export async function consumeLlmChatSse(
  res: Response,
  handlers: {
    onToken?: (token: string) => void;
    onStatus?: (evt: ChatStatusEvent) => void;
    onRoadmap?: (data: unknown) => void;
    onCvMatchResult?: (data: CvMatchSseResult) => void;
    onCvGenerated?: (data: CvGeneratedSseResult) => void;
    onDone?: () => void;
  }
): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) throw new Error("Réponse vide");

  const decoder = new TextDecoder();
  let buffer = "";
  let assistantText = "";
  let finished = false;

  const handleParsed = (data: unknown): boolean => {
    if (data === "[DONE]") {
      finished = true;
      handlers.onDone?.();
      return true;
    }
    if (!data || typeof data !== "object") return false;
    const rec = data as Record<string, unknown>;
    if (typeof rec.error === "string") {
      throw new Error(rec.error);
    }
    if (rec.type === "status") {
      handlers.onStatus?.(rec as ChatStatusEvent);
      return false;
    }
    if (rec.type === "roadmap" && rec.data) {
      handlers.onRoadmap?.(rec.data);
      return false;
    }
    if (rec.type === "cv_match_result" && rec.data) {
      handlers.onCvMatchResult?.(rec.data as CvMatchSseResult);
      return false;
    }
    if (rec.type === "cv_generated" && rec.data) {
      handlers.onCvGenerated?.(rec.data as CvGeneratedSseResult);
      return false;
    }
    if (typeof rec.token === "string") {
      assistantText += rec.token;
      handlers.onToken?.(rec.token);
      return false;
    }
    if (rec.done === true) {
      finished = true;
      handlers.onDone?.();
      return true;
    }
    return false;
  };

  readLoop: while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sep: number;
    while ((sep = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      for (const line of block.split("\n")) {
        if (!line.startsWith("data: ")) continue;
        try {
          const raw = line.slice(6).trim();
          const data = JSON.parse(raw) as unknown;
          if (handleParsed(data)) {
            await reader.cancel().catch(() => {});
            break readLoop;
          }
        } catch (e) {
          if (e instanceof SyntaxError || (e instanceof Error && e.name === "SyntaxError")) continue;
          throw e;
        }
      }
    }
  }

  if (buffer.trim()) {
    for (const line of buffer.split("\n")) {
      if (!line.startsWith("data: ")) continue;
      try {
        const data = JSON.parse(line.slice(6).trim()) as unknown;
        if (handleParsed(data)) break;
      } catch (e) {
        if (e instanceof SyntaxError || (e instanceof Error && e.name === "SyntaxError")) continue;
        throw e;
      }
    }
  }

  if (!finished) handlers.onDone?.();
  return assistantText;
}

/** Résumé de conversation — équivalent au bouton « Résumer » de `index.html`. */
export async function summarizeThread(messages: { role: string; content: string }[]): Promise<string> {
  const res = await fetch(llmEndpoint("summarize"), {
    method: "POST",
    headers: llmHeaders(),
    body: JSON.stringify({ messages })
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string; summary?: string };
  if (!res.ok) {
    throw new Error(String(data.error || `HTTP ${res.status}`));
  }
  return String(data.summary ?? "");
}

/** Même clé côté client : le back accepte cookie HttpOnly OU Bearer (voir requireUser). */
export const ACCESS_TOKEN_STORAGE_KEY = "apexai_access_token";
export const STUDENT_ID_STORAGE_KEY = "apexai_student_id";
export const USER_EMAIL_STORAGE_KEY = "apexai_user_email";

function getStoredAccessToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY);
}

export function getStoredStudentId(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(STUDENT_ID_STORAGE_KEY);
}

/** Décode le `sub` du JWT access (sans vérifier la signature) pour retrouver l'UUID si la sessionStorage a été vidée. */
function decodeJwtSub(token: string | null): string | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length < 2) return null;
  try {
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const pad = b64.length % 4 ? "=".repeat(4 - (b64.length % 4)) : "";
    const json = JSON.parse(atob(b64 + pad)) as { sub?: string };
    return typeof json.sub === "string" ? json.sub : null;
  } catch {
    return null;
  }
}

function resolveStudentIdForLlm(): string | null {
  if (typeof window === "undefined") return null;
  let id = getStoredStudentId();
  if (id) return id;
  id = decodeJwtSub(getStoredAccessToken());
  if (id) localStorage.setItem(STUDENT_ID_STORAGE_KEY, id);
  return id;
}

/** En-têtes des appels au service IA : le proxy serveur exige le token de connexion. */
function llmHeaders(): Headers {
  const h = new Headers({ "Content-Type": "application/json" });
  applyAuthHeaders(h);
  return h;
}

function applyAuthHeaders(headers: Headers) {
  const t = getStoredAccessToken();
  if (t) headers.set("Authorization", `Bearer ${t}`);
}

function persistSessionToken(session: { access_token?: string } | null | undefined) {
  if (typeof window === "undefined") return;
  const t = session?.access_token;
  if (t) localStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, t);
  else localStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY);
}

function persistStudentId(userId: string | null | undefined) {
  if (typeof window === "undefined") return;
  if (userId) localStorage.setItem(STUDENT_ID_STORAGE_KEY, userId);
  else localStorage.removeItem(STUDENT_ID_STORAGE_KEY);
}

function persistUserEmail(email: string | null | undefined) {
  if (typeof window === "undefined") return;
  if (email) localStorage.setItem(USER_EMAIL_STORAGE_KEY, email);
  else localStorage.removeItem(USER_EMAIL_STORAGE_KEY);
}

/** Remplace le dump Zod brut (invalid_payload — {...}) par un message compréhensible. */
export function friendlyAuthError(e: unknown, fallback: string): string {
  if (!(e instanceof Error)) return fallback;
  const m = e.message || "";
  if (m.startsWith("invalid_payload")) {
    return "Email invalide ou mot de passe trop court (6 caractères minimum).";
  }
  if (/invalid login credentials/i.test(m)) return "Email ou mot de passe incorrect.";
  if (/email not confirmed/i.test(m)) return "Votre email n'est pas encore confirmé. Vérifiez votre boîte mail.";
  if (/already (been )?registered|already exists/i.test(m)) return "Un compte existe déjà avec cet email. Connectez-vous.";
  if (/rate limit/i.test(m)) return "Trop de tentatives. Réessayez dans quelques minutes.";
  if (/password should be at least/i.test(m)) return "Mot de passe trop court (6 caractères minimum).";
  if (/failed to fetch|networkerror|load failed/i.test(m)) {
    return `Serveur injoignable (${API_BASE}). Vérifiez que le back est lancé et que NEXT_PUBLIC_BACKEND_URL est correct.`;
  }
  return m || fallback;
}

/** Utilisé par AppShell : ne rediriger vers /connexion que sur 401 réel, pas sur erreur réseau / 502. */
export function isUnauthorizedError(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  const m = e.message;
  return m.includes("Session expirée") || m.includes("non connecté") || m.includes("Reconnectez-vous");
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers || {});
  headers.set("Content-Type", "application/json");
  applyAuthHeaders(headers);

  const res = await fetch(`${API_BASE}${path}`, { ...init, headers, credentials: "include" });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Sur /auth/* un 401 = identifiants refusés : on garde le vrai message (ex. "Invalid login credentials").
    if (res.status === 401 && !path.startsWith("/auth/")) {
      if (typeof window !== "undefined") localStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY);
      throw new Error("Session expirée ou non connecté(e). Reconnectez-vous.");
    }
    const baseMsg = (json && (json.error || json.message)) || `HTTP ${res.status}`;
    const details = json?.details ? ` — ${JSON.stringify(json.details)}` : "";
    throw new Error(String(baseMsg) + details);
  }
  return json as T;
}

export type AuthResponse = {
  user: { id: string; email?: string } | null;
  session: { access_token: string } | null;
};

export async function signup(payload: {
  email: string;
  password: string;
  full_name?: string;
  country?: string;
  city?: string;
  preferred_lang?: string;
}) {
  const out = await request<AuthResponse>("/auth/signup", {
    method: "POST",
    body: JSON.stringify(payload)
  });
  persistSessionToken(out.session);
  persistStudentId(out.user?.id ?? null);
  persistUserEmail(out.user?.email ?? payload.email);
  return out;
}

export async function login(payload: { email: string; password: string }) {
  const out = await request<AuthResponse>("/auth/login", {
    method: "POST",
    body: JSON.stringify(payload)
  });
  persistSessionToken(out.session);
  persistStudentId(out.user?.id ?? null);
  persistUserEmail(out.user?.email ?? payload.email);
  return out;
}

export async function logout() {
  if (typeof window !== "undefined") {
    localStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY);
    localStorage.removeItem(STUDENT_ID_STORAGE_KEY);
    localStorage.removeItem(USER_EMAIL_STORAGE_KEY);
  }
  return request<{ ok: true }>("/auth/logout", { method: "POST" });
}

export type ChatSession = {
  id: string;
  session_ref: string;
  title: string | null;
  last_active: string;
};

export async function listMyChats() {
  return request<{ chats: ChatSession[] }>("/api/my/chats");
}

export async function updateChatTitle(sessionId: string, title: string) {
  return request<{ chat: ChatSession }>(`/api/my/chats/${sessionId}`, {
    method: "PATCH",
    body: JSON.stringify({ title })
  });
}

export async function deleteChat(sessionId: string) {
  return request<{ ok: true }>(`/api/my/chats/${sessionId}`, { method: "DELETE" });
}

export async function createMyChat(session_ref?: string) {
  return request<{ chat: ChatSession }>("/api/my/chats", {
    method: "POST",
    body: JSON.stringify({ session_ref })
  });
}

export type ChatMessage = {
  id: string;
  session_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  created_at: string;
};

export type StudentProfile = {
  id: string;
  full_name: string | null;
  email: string | null;
  country: string | null;
  city: string | null;
  field_of_study: string | null;
  school: string | null;
  graduation_year: number | null;
  target_role: string | null;
  target_country: string | null;
  target_sector: string | null;
  willing_to_relocate: boolean | null;
  preferred_lang: string | null;
  cv_text: string | null;
  phone: string | null;
  linkedin: string | null;
  portfolio: string | null;
  updated_at?: string;
};

export async function getMyProfile() {
  const out = await request<{ profile: StudentProfile | null }>("/api/profile");
  if (out.profile?.id) persistStudentId(out.profile.id);
  return out;
}

export async function updateMyProfile(patch: Partial<StudentProfile>) {
  return request<{ profile: StudentProfile }>("/api/profile", {
    method: "PUT",
    body: JSON.stringify(patch)
  });
}

export type JobOffer = {
  id: string;
  posted_by: string;
  title: string;
  company: string;
  contract_type: "stage" | "alternance" | "emploi" | "CDI" | "CDD";
  location: string | null;
  country: string | null;
  description: string;
  created_at: string;
};

export async function listJobOffers() {
  return request<{ offers: JobOffer[] }>("/api/job-offers");
}

export type MarketSkill = {
  skill: string;
  normalized_name: string | null;
  domain: string | null;
  frequency: number;
  demand_level: "high" | "medium" | "low" | null;
  is_trending: boolean | null;
  growth_rate: string | null;
};

export async function listMarketSkills(limit = 80) {
  return request<{ skills: MarketSkill[]; totalJobs: number }>(`/api/market-skills?limit=${limit}`);
}

export type CountItem = { label: string; count: number };
export type MarketStats = {
  totalJobs: number;
  newThisWeek: number;
  lastUpdate: string | null;
  countries: CountItem[];
  sectors: CountItem[];
  contracts: CountItem[];
};

export async function getMarketStats() {
  return request<MarketStats>("/api/market-stats");
}

/** Offre collectée par le scraper sur un site d'emploi (raw_jobs). */
export type MarketJob = {
  id: string;
  title: string;
  company: string | null;
  location: string | null;
  country: string | null;
  contract_type: string | null;
  sector: string | null;
  url: string;
  source: string;
  date_posted: string | null;
  description: string;
};

export async function listMarketJobs(params: { q?: string; country?: string; page?: number; pageSize?: number } = {}) {
  const sp = new URLSearchParams();
  if (params.q?.trim()) sp.set("q", params.q.trim());
  if (params.country) sp.set("country", params.country);
  sp.set("page", String(params.page ?? 1));
  sp.set("pageSize", String(params.pageSize ?? 20));
  return request<{ jobs: MarketJob[]; total: number; page: number; pageSize: number }>(`/api/market-jobs?${sp}`);
}

export async function createJobOffer(payload: {
  title: string;
  company: string;
  contract_type: JobOffer["contract_type"];
  location?: string | null;
  country?: string | null;
  description: string;
}) {
  return request<{ offer: JobOffer }>("/api/job-offers", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function deleteJobOffer(id: string) {
  return request<{ ok: true }>(`/api/job-offers/${id}`, { method: "DELETE" });
}

export type AdminMetrics = {
  users_total: number;
  users_new_last_7d: number;
  conversations_total: number;
  messages_total: number;
  job_offers_active: number;
  documents: {
    cv_fr: number;
    cv_en: number;
    letter_fr: number;
    letter_en: number;
  };
};

export async function getAdminMetrics() {
  return request<{ metrics: AdminMetrics }>("/api/admin/metrics");
}

export async function listMessages(sessionId: string) {
  return request<{ messages: ChatMessage[] }>(`/api/chats/${sessionId}/messages`);
}

/** PDF uniquement — extraction côté back et mise à jour `student_profiles.cv_text`. */
export async function uploadCvPdf(file: File): Promise<{
  cvText: string;
  charCount: number;
  status: string;
}> {
  const fd = new FormData();
  fd.append("file", file);
  const headers = new Headers();
  applyAuthHeaders(headers);

  const res = await fetch(`${API_BASE}/api/upload-cv`, {
    method: "POST",
    headers,
    body: fd,
    credentials: "include"
  });
  const json = (await res.json().catch(() => ({}))) as {
    error?: string;
    cvText?: string;
    charCount?: number;
    status?: string;
  };
  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined") {
      localStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY);
    }
    throw new Error(json.error || `HTTP ${res.status}`);
  }
  if (!json.cvText) throw new Error("Réponse upload invalide");
  return {
    cvText: json.cvText,
    charCount: Number(json.charCount ?? json.cvText.length),
    status: String(json.status ?? "ready")
  };
}

/** PDF/image générique — extraction de texte côté back, sans écriture Supabase (ex. offre d'emploi importée). */
export async function extractTextFromFile(file: File): Promise<{
  text: string;
  charCount: number;
}> {
  const fd = new FormData();
  fd.append("file", file);
  const headers = new Headers();
  applyAuthHeaders(headers);

  const res = await fetch(`${API_BASE}/api/extract-text`, {
    method: "POST",
    headers,
    body: fd,
    credentials: "include"
  });
  const json = (await res.json().catch(() => ({}))) as {
    error?: string;
    text?: string;
    charCount?: number;
  };
  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined") {
      localStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY);
    }
    throw new Error(json.error || `HTTP ${res.status}`);
  }
  if (!json.text) throw new Error("Réponse d'extraction invalide");
  return { text: json.text, charCount: Number(json.charCount ?? json.text.length) };
}

export async function sendMessage(sessionId: string, content: string) {
  return request<{ message: ChatMessage }>(`/api/chats/${sessionId}/messages`, {
    method: "POST",
    body: JSON.stringify({ role: "user", content })
  });
}

export async function getMyRoadmap() {
  return request<{ roadmap: unknown | null }>("/api/roadmap");
}

export async function saveAssistantMessage(sessionId: string, content: string) {
  const max = 8000;
  const body = content.length > max ? content.slice(0, max) : content;
  return request<{ message: ChatMessage }>(`/api/chats/${sessionId}/messages`, {
    method: "POST",
    body: JSON.stringify({ role: "assistant", content: body })
  });
}

export type StudentSkill = {
  id: string;
  skill: string;
  level: string | null;
  source: string;
  confirmed: boolean;
  detected_at: string;
};

export async function getMySkills() {
  return request<{ skills: StudentSkill[] }>("/api/my/skills");
}

/**
 * Extrait les compétences du CV (toutes langues, Europass inclus) et les enregistre dans student_skills.
 * Route dédiée et déterministe : ne dépend plus d'un appel d'outil décidé par le chat.
 */
export async function analyzeCvWithLlm(
  cvText: string
): Promise<{ hard_skills: string[]; tools: string[]; soft_skills: string[] }> {
  const student_id = resolveStudentIdForLlm();
  const res = await fetch(llmEndpoint("extract-cv-skills"), {
    method: "POST",
    headers: llmHeaders(),
    body: JSON.stringify({ cvText, ...(student_id ? { student_id } : {}) })
  });
  const json = (await res.json().catch(() => ({}))) as {
    error?: string;
    hard_skills?: string[];
    tools?: string[];
    soft_skills?: string[];
  };
  if (!res.ok) throw new Error(json.error || `Service IA indisponible (HTTP ${res.status})`);
  return { hard_skills: json.hard_skills ?? [], tools: json.tools ?? [], soft_skills: json.soft_skills ?? [] };
}

export type CvContent = {
  personal_info: {
    full_name: string;
    email: string | null;
    phone: string | null;
    location: string | null;
    linkedin: string | null;
    portfolio: string | null;
  };
  target_title: string;
  summary: string;
  experience: {
    title: string;
    company: string;
    location: string;
    start_date: string;
    end_date: string;
    bullets: string[];
  }[];
  education: {
    degree: string;
    school: string;
    location: string;
    start_date: string;
    end_date: string;
    details: string | null;
  }[];
  skills: { hard: string[]; soft: string[]; tools: string[]; highlighted?: string[] };
  certifications: string[];
  languages: { name: string; level: string }[];
};

export type CvMatchResult = {
  score: number;
  strengths: string[];
  gaps: string[];
  reorg_suggestions: string[];
  explanation: string;
  cv_fr: CvContent;
  cv_en: CvContent;
};

/** Compare le CV de l'étudiant à une offre d'emploi collée manuellement. */
export async function matchCvToOffer(
  cvText: string,
  jobOfferText: string
): Promise<CvMatchResult> {
  const res = await fetch(llmEndpoint("cv-match"), {
    method: "POST",
    headers: llmHeaders(),
    body: JSON.stringify({ cvText, jobOfferText })
  });
  const json = (await res.json().catch(() => ({}))) as { match?: CvMatchResult; error?: string };
  if (!res.ok || !json.match) throw new Error(json.error || `HTTP ${res.status}`);
  return json.match;
}

/** Génère un CV PDF (LaTeX compilé) à partir du contenu structuré retourné par matchCvToOffer. */
export async function generateCvPdf(cv: CvContent, lang: "fr" | "en"): Promise<Blob> {
  const student_id = resolveStudentIdForLlm();
  const res = await fetch(llmEndpoint("generate-cv-pdf"), {
    method: "POST",
    headers: llmHeaders(),
    body: JSON.stringify({ cv, lang, ...(student_id ? { student_id } : {}) })
  });
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(json.error || `HTTP ${res.status}`);
  }
  return res.blob();
}

/** Génère une lettre de motivation PDF (LaTeX compilé) personnalisée pour une offre. */
export async function generateLetterPdf(
  payload: {
    personal_info: CvContent["personal_info"];
    company: string;
    location: string;
    paragraphs: string[];
  },
  lang: "fr" | "en"
): Promise<Blob> {
  const student_id = resolveStudentIdForLlm();
  const res = await fetch(llmEndpoint("generate-letter-pdf"), {
    method: "POST",
    headers: llmHeaders(),
    body: JSON.stringify({ ...payload, lang, ...(student_id ? { student_id } : {}) })
  });
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(json.error || `HTTP ${res.status}`);
  }
  return res.blob();
}

export type StreamChatOptions = {
  cvText?: string;
  skill?: string;
  offerContext?: OfferContext;
  signal?: AbortSignal;
  onToken?: (token: string) => void;
  onStatus?: (evt: ChatStatusEvent) => void;
  onRoadmap?: (data: unknown) => void;
  onCvMatchResult?: (data: CvMatchSseResult) => void;
  onCvGenerated?: (data: CvGeneratedSseResult) => void;
  onDone?: () => void;
};

/**
 * 1) Persiste le message user via back/ (Supabase)
 * 2) Envoie l'historique + system prompt au Flask /chat (Groq + Tavily)
 * 3) Persiste la réponse assistant via back/ (Supabase)
 */
export async function streamChatMessage(
  sessionId: string,
  message: string,
  options: StreamChatOptions = {}
): Promise<void> {
  const {
    cvText,
    skill = DEFAULT_LLM_SKILL,
    offerContext,
    signal,
    onToken,
    onStatus,
    onRoadmap,
    onCvMatchResult,
    onCvGenerated,
    onDone
  } = options;

  await sendMessage(sessionId, message);
  const history = await listMessages(sessionId);
  const messages: LlmChatMessage[] = (history.messages || [])
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => ({ role: m.role as "user" | "assistant", content: m.content }));

  const res = await fetch(llmEndpoint("chat"), {
    method: "POST",
    headers: llmHeaders(),
    body: JSON.stringify(buildLlmChatBody(messages, { skill, cvText, offerContext })),
    signal
  });

  if (!res.ok) {
    const ct = res.headers.get("content-type") || "";
    if (ct.includes("application/json")) {
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      throw new Error(String(json.error || json.message || `HTTP ${res.status}`));
    }
    const txt = await res.text().catch(() => "");
    throw new Error(txt || `HTTP ${res.status}`);
  }

  const assistantText = await consumeLlmChatSse(res, {
    onToken,
    onStatus,
    onRoadmap,
    onCvMatchResult,
    onCvGenerated,
    onDone
  });
  const toSave = assistantText.trim();
  if (toSave) {
    await saveAssistantMessage(sessionId, toSave);
  }
}

