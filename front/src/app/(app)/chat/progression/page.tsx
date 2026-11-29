"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import Chip from "@mui/material/Chip";
import IconButton from "@mui/material/IconButton";
import LinearProgress from "@mui/material/LinearProgress";
import Paper from "@mui/material/Paper";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { alpha, darken, lighten, type Theme } from "@mui/material/styles";
import {
  ArrowPathIcon,
  ArrowTopRightOnSquareIcon,
  BoltIcon,
  ChatBubbleLeftRightIcon,
  CheckCircleIcon,
  ClockIcon,
  CpuChipIcon,
  DocumentMagnifyingGlassIcon,
  MagnifyingGlassIcon,
  MapIcon,
  PlusIcon,
  RocketLaunchIcon,
  SparklesIcon,
  TrophyIcon,
  ViewfinderCircleIcon,
  WrenchScrewdriverIcon
} from "@heroicons/react/24/outline";

const TEAL = "#10A37F";
const PURPLE = "#6366F1";

const ROADMAP_STORAGE_KEY = "apex_ai_roadmap_v1";
const DONE_STORAGE_KEY = "apex_roadmap_done_v1";

// ─── Modèle de données (produit par l'outil generate_roadmap du service IA) ──────

export type AiRoadmapCourseItem = {
  badge: string;
  badgeColor: string;
  title: string;
  url?: string | null;
  /** "direct" : lien vérifié ; "search" : recherche sur la plateforme (lien d'origine mort ou absent) */
  urlKind?: "direct" | "search";
  duration: string;
  costLabel: string;
  checked?: boolean;
  progressPct?: number | null;
  locked?: boolean;
  highlightRight?: boolean;
  heroImage?: boolean;
  heroSubtitle?: string;
};

export type AiRoadmapColumn = {
  key: "quick_wins" | "core" | "long_term";
  title: string;
  icon: "bolt" | "target" | "rocket";
  accent: string;
  items: AiRoadmapCourseItem[];
};

export type AiRoadmapExercise = {
  title: string;
  platform: string;
  badgeColor: string;
  url: string;
  urlKind?: "direct" | "search";
  description: string;
  difficulty: "debutant" | "intermediaire" | "avance";
};

export type AiRoadmapProject = {
  title: string;
  description: string;
  skills_used: string[];
  difficulty: "debutant" | "intermediaire" | "avance";
  inspiration_url?: string | null;
};

export type AiRoadmapV1 = {
  version: 1;
  source: "preview" | "stored";
  generatedAt: string;
  targetRole: string;
  profileBasis: string;
  prepIndexPct: number;
  totalHoursRecommended: number;
  hardSkills?: string[];
  softSkills?: string[];
  certifications?: string[];
  columns: AiRoadmapColumn[];
  exercises?: AiRoadmapExercise[];
  projects?: AiRoadmapProject[];
};

const ROADMAP_CHAT_PROMPT = "Salut ! Je veux que tu m'aides à construire ma roadmap de formation personnalisée.";

const COLUMN_META: Record<AiRoadmapColumn["key"], { title: string; subtitle: string; Icon: typeof BoltIcon }> = {
  quick_wins: { title: "Gains rapides", subtitle: "À commencer cette semaine", Icon: BoltIcon },
  core: { title: "Compétences clés", subtitle: "Le cœur de ta montée en compétences", Icon: ViewfinderCircleIcon },
  long_term: { title: "Long terme", subtitle: "Certifications et objectifs ambitieux", Icon: RocketLaunchIcon }
};

const DIFFICULTY_LABEL: Record<string, string> = { debutant: "Débutant", intermediaire: "Intermédiaire", avance: "Avancé" };

// ─── Utilitaires ─────────────────────────────────────────────────────────────────

const PLATFORM_SEARCH: Record<string, string> = {
  COURSERA: "https://www.coursera.org/search?query=",
  UDEMY: "https://www.udemy.com/courses/search/?q=",
  YOUTUBE: "https://www.youtube.com/results?search_query=",
  KAGGLE: "https://www.kaggle.com/search?q=",
  EDX: "https://www.edx.org/search?q=",
  DATACAMP: "https://www.datacamp.com/search?q=",
  LINKEDIN: "https://www.linkedin.com/learning/search?keywords=",
  OPENCLASSROOMS: "https://openclassrooms.com/fr/search?query=",
  MICROSOFT: "https://learn.microsoft.com/fr-fr/search/?terms=",
  FREECODECAMP: "https://www.freecodecamp.org/news/search/?query=",
  LEETCODE: "https://leetcode.com/problemset/?search="
};

/** Lien à ouvrir : direct s'il existe, sinon recherche du titre sur la plateforme (anciennes roadmaps). */
function courseLink(platform: string, title: string, url?: string | null, urlKind?: string) {
  if (url) return { href: url, isSearch: urlKind === "search" };
  const base = PLATFORM_SEARCH[platform.toUpperCase()];
  const q = encodeURIComponent(title);
  return {
    href: base ? `${base}${q}` : `https://www.google.com/search?q=${q}+${encodeURIComponent(platform)}`,
    isSearch: true
  };
}

function platformName(p: string) {
  const s = p.trim();
  return s.length <= 3 ? s : s.charAt(0) + s.slice(1).toLowerCase();
}

function hoursOf(duration: string): number {
  const m = /(\d+(?:[.,]\d+)?)/.exec(duration || "");
  return m ? Number(m[1].replace(",", ".")) : 0;
}

function parseStoredRoadmap(raw: string | null): AiRoadmapV1 | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    if (!o || o.version !== 1 || o.source !== "stored") return null;
    if (typeof o.targetRole !== "string" || !Array.isArray(o.columns)) return null;
    return o as unknown as AiRoadmapV1;
  } catch {
    return null;
  }
}

function itemKey(r: AiRoadmapV1, col: string, title: string) {
  return `${r.generatedAt}::${col}::${title}`;
}

function readDone(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(DONE_STORAGE_KEY) || "{}") as Record<string, boolean>;
  } catch {
    return {};
  }
}

const badgeSx = (color: string) => (t: Theme) => ({
  height: 22,
  fontSize: 10.5,
  fontWeight: 800,
  letterSpacing: 0.4,
  bgcolor: alpha(color, t.palette.mode === "dark" ? 0.2 : 0.1),
  // Couleurs de marque parfois très claires (DataCamp…) : foncées en thème clair pour rester lisibles
  color: t.palette.mode === "dark" ? lighten(color, 0.2) : darken(color, 0.35),
  border: `1px solid ${alpha(color, 0.35)}`
});

// ─── Cartes ──────────────────────────────────────────────────────────────────────

function CourseCard(props: {
  item: AiRoadmapCourseItem;
  done: boolean;
  onToggle: () => void;
  accent: string;
}) {
  const { item, done, onToggle, accent } = props;
  const link = courseLink(item.badge, item.title, item.url, item.urlKind);
  const isCert = Boolean(item.heroImage);

  return (
    <Paper
      elevation={0}
      component="a"
      href={link.href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${item.title} — ouvrir sur ${platformName(item.badge)} (nouvel onglet)`}
      sx={(t) => ({
        position: "relative",
        display: "flex",
        flexDirection: "column",
        gap: 1,
        p: 2,
        pr: 5,
        borderRadius: 3,
        textDecoration: "none",
        color: "inherit",
        opacity: done ? 0.62 : 1,
        borderLeft: item.highlightRight && !done ? `3px solid ${t.palette.primary.main}` : undefined,
        background: isCert && !done ? `linear-gradient(135deg, ${alpha(accent, 0.1)} 0%, transparent 70%)` : undefined,
        transition: "border-color .15s, transform .15s, box-shadow .15s, opacity .2s",
        "&:hover": {
          borderColor: accent,
          transform: "translateY(-2px)",
          boxShadow: `0 10px 28px ${alpha(t.palette.common.black, t.palette.mode === "dark" ? 0.35 : 0.08)}`
        },
        "&:hover .open-link": { color: accent },
        "&:focus-visible": { outline: `2px solid ${accent}`, outlineOffset: 2 }
      })}
    >
      <Tooltip title={done ? "Marquer comme non terminé" : "Marquer comme terminé"}>
        <Checkbox
          checked={done}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onToggle();
          }}
          icon={<Box sx={{ width: 20, height: 20, borderRadius: "50%", border: 2, borderColor: "divider" }} />}
          checkedIcon={<CheckCircleIcon style={{ width: 22, height: 22, color: TEAL }} />}
          slotProps={{ input: { "aria-label": `${item.title} terminé` } }}
          sx={{ position: "absolute", top: 8, right: 8, p: 0.5 }}
        />
      </Tooltip>

      <Box sx={{ display: "flex", gap: 0.75, flexWrap: "wrap", alignItems: "center" }}>
        <Chip label={platformName(item.badge)} size="small" sx={badgeSx(item.badgeColor || accent)} />
        {isCert ? (
          <Chip
            icon={<TrophyIcon style={{ width: 12, height: 12 }} />}
            label="Certification"
            size="small"
            sx={{ height: 22, fontSize: 10.5, fontWeight: 700 }}
          />
        ) : null}
        {done ? <Chip label="Terminé" size="small" color="primary" sx={{ height: 22, fontSize: 10.5, fontWeight: 700 }} /> : null}
      </Box>

      <Typography variant="subtitle2" sx={{ fontWeight: 800, fontSize: 14.5, lineHeight: 1.4 }}>
        {item.title}
      </Typography>
      {isCert && item.heroSubtitle ? (
        <Typography variant="caption" color="text.secondary">
          {item.heroSubtitle}
        </Typography>
      ) : null}

      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, flexWrap: "wrap", color: "text.secondary" }}>
        {item.duration && item.duration !== "0 h" ? (
          <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
            <ClockIcon style={{ width: 14, height: 14 }} />
            <Typography variant="caption">{item.duration}</Typography>
          </Box>
        ) : null}
        <Typography
          variant="caption"
          sx={(t) => ({
            px: 0.75,
            py: 0.1,
            borderRadius: 1,
            fontWeight: 700,
            bgcolor: /gratuit/i.test(item.costLabel) ? alpha(t.palette.primary.main, 0.1) : alpha(t.palette.text.primary, 0.06),
            color: /gratuit/i.test(item.costLabel) ? "primary.main" : "text.secondary"
          })}
        >
          {item.costLabel}
        </Typography>
      </Box>

      <Box
        className="open-link"
        sx={{ display: "flex", alignItems: "center", gap: 0.5, mt: 0.25, color: "text.secondary", transition: "color .15s" }}
      >
        {link.isSearch ? (
          <MagnifyingGlassIcon style={{ width: 14, height: 14 }} />
        ) : (
          <ArrowTopRightOnSquareIcon style={{ width: 14, height: 14 }} />
        )}
        <Typography variant="caption" sx={{ fontWeight: 700 }}>
          {link.isSearch ? `Rechercher sur ${platformName(item.badge)}` : `Ouvrir sur ${platformName(item.badge)}`}
        </Typography>
      </Box>
    </Paper>
  );
}

function ExerciseCard({ title, platform, badgeColor, url, urlKind, description, difficulty }: AiRoadmapExercise) {
  const link = courseLink(platform, title, url, urlKind);
  return (
    <Paper
      elevation={0}
      component="a"
      href={link.href}
      target="_blank"
      rel="noopener noreferrer"
      sx={(t) => ({
        p: 2,
        borderRadius: 3,
        display: "flex",
        flexDirection: "column",
        gap: 1,
        textDecoration: "none",
        color: "inherit",
        transition: "border-color .15s, transform .15s",
        "&:hover": { borderColor: t.palette.primary.main, transform: "translateY(-2px)" }
      })}
    >
      <Box sx={{ display: "flex", gap: 0.75, flexWrap: "wrap" }}>
        <Chip label={platformName(platform)} size="small" sx={badgeSx(badgeColor || TEAL)} />
        <Chip label={DIFFICULTY_LABEL[difficulty] ?? difficulty} size="small" variant="outlined" sx={{ height: 22, fontSize: 10.5 }} />
      </Box>
      <Typography variant="subtitle2" sx={{ fontWeight: 800, lineHeight: 1.4 }}>
        {title}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ fontSize: 13, lineHeight: 1.55, flex: 1 }}>
        {description}
      </Typography>
      <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, color: "primary.main" }}>
        <ArrowTopRightOnSquareIcon style={{ width: 14, height: 14 }} />
        <Typography variant="caption" sx={{ fontWeight: 700 }}>
          {link.isSearch ? `Rechercher sur ${platformName(platform)}` : "Pratiquer"}
        </Typography>
      </Box>
    </Paper>
  );
}

function ProjectCard({ title, description, skills_used, difficulty, inspiration_url }: AiRoadmapProject) {
  return (
    <Paper elevation={0} sx={{ p: 2.25, borderRadius: 3, display: "flex", flexDirection: "column", gap: 1.25 }}>
      <Box sx={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 1 }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 800, fontSize: 15, lineHeight: 1.35 }}>
          {title}
        </Typography>
        <Chip label={DIFFICULTY_LABEL[difficulty] ?? difficulty} size="small" variant="outlined" sx={{ flexShrink: 0, height: 22, fontSize: 10.5 }} />
      </Box>
      <Typography variant="body2" color="text.secondary" sx={{ fontSize: 13.5, lineHeight: 1.65 }}>
        {description}
      </Typography>
      {skills_used.length ? (
        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.75 }}>
          {skills_used.map((s) => (
            <Chip key={s} label={s} size="small" sx={{ height: 22, fontSize: 11, fontWeight: 600 }} />
          ))}
        </Box>
      ) : null}
      {inspiration_url ? (
        <Button
          component="a"
          href={inspiration_url}
          target="_blank"
          rel="noopener noreferrer"
          size="small"
          endIcon={<ArrowTopRightOnSquareIcon style={{ width: 13, height: 13 }} />}
          sx={{ alignSelf: "flex-start", textTransform: "none", fontWeight: 700, px: 0 }}
        >
          Voir un exemple / tutoriel
        </Button>
      ) : null}
    </Paper>
  );
}

function StatCard(props: { label: string; value: React.ReactNode; hint?: string; progress?: number; tone?: "primary" | "warning" }) {
  return (
    <Paper elevation={0} sx={{ p: 2.25, borderRadius: 3, display: "flex", flexDirection: "column", gap: 0.75 }}>
      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 800, letterSpacing: 0.8, textTransform: "uppercase", fontSize: 10.5 }}>
        {props.label}
      </Typography>
      <Typography sx={{ fontWeight: 800, fontSize: 24, lineHeight: 1.15, fontVariantNumeric: "tabular-nums" }}>{props.value}</Typography>
      {props.progress !== undefined ? (
        <LinearProgress
          variant="determinate"
          value={Math.max(0, Math.min(100, props.progress))}
          color={props.tone ?? "primary"}
          sx={{ height: 8, borderRadius: 4, "& .MuiLinearProgress-bar": { borderRadius: 4 } }}
        />
      ) : null}
      {props.hint ? (
        <Typography variant="caption" color="text.secondary">
          {props.hint}
        </Typography>
      ) : null}
    </Paper>
  );
}

function SectionTitle(props: { icon: React.ReactNode; title: string; count?: number; subtitle?: string }) {
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1.25, mb: 2 }}>
      <Box sx={{ color: "primary.main", display: "flex" }}>{props.icon}</Box>
      <Box>
        <Typography variant="subtitle1" sx={{ fontWeight: 800, lineHeight: 1.2 }}>
          {props.title}
          {props.count !== undefined ? (
            <Typography component="span" color="text.secondary" sx={{ fontWeight: 600, ml: 0.75, fontSize: 14 }}>
              {props.count}
            </Typography>
          ) : null}
        </Typography>
        {props.subtitle ? (
          <Typography variant="caption" color="text.secondary">
            {props.subtitle}
          </Typography>
        ) : null}
      </Box>
    </Box>
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────────

export default function ProgressionPage() {
  const router = useRouter();
  const [roadmap, setRoadmap] = React.useState<AiRoadmapV1 | null>(null);
  const [loaded, setLoaded] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);
  // Lu à l'initialisation : n'influence le rendu qu'une fois la roadmap chargée (pas de décalage d'hydratation)
  const [done, setDone] = React.useState<Record<string, boolean>>(() => (typeof window === "undefined" ? {} : readDone()));

  const loadFromServer = React.useCallback(async () => {
    setRefreshing(true);
    try {
      const { getMyRoadmap } = await import("@/lib/api");
      const out = await getMyRoadmap();
      const parsed = out.roadmap ? parseStoredRoadmap(JSON.stringify(out.roadmap)) : null;
      if (parsed) {
        try {
          localStorage.setItem(ROADMAP_STORAGE_KEY, JSON.stringify(out.roadmap));
        } catch {
          /* stockage indisponible */
        }
        setRoadmap(parsed);
      }
    } catch {
      /* hors ligne : on garde la version locale */
    } finally {
      setRefreshing(false);
      setLoaded(true);
    }
  }, []);

  React.useEffect(() => {
    let local: AiRoadmapV1 | null = null;
    try {
      local = parseStoredRoadmap(localStorage.getItem(ROADMAP_STORAGE_KEY));
    } catch {
      /* stockage indisponible */
    }
    if (local) {
      setRoadmap(local);
      setLoaded(true);
    }
    void loadFromServer();

    const onStorage = (e: StorageEvent) => {
      if (e.key === ROADMAP_STORAGE_KEY && e.newValue) {
        const p = parseStoredRoadmap(e.newValue);
        if (p) setRoadmap(p);
      }
    };
    const onUpdate = (e: Event) => setRoadmap((e as CustomEvent<AiRoadmapV1>).detail);
    window.addEventListener("storage", onStorage);
    window.addEventListener("apex:roadmap-updated", onUpdate);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("apex:roadmap-updated", onUpdate);
    };
  }, [loadFromServer]);

  function toggle(key: string) {
    setDone((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      if (!next[key]) delete next[key];
      try {
        localStorage.setItem(DONE_STORAGE_KEY, JSON.stringify(next));
      } catch {
        /* stockage indisponible */
      }
      return next;
    });
  }

  async function openChat(message = ROADMAP_CHAT_PROMPT) {
    try {
      const { createMyChat } = await import("@/lib/api");
      const out = await createMyChat();
      sessionStorage.setItem(`apex_init_msg_${out.chat.id}`, message);
      sessionStorage.setItem(`apex_chat_skill_${out.chat.id}`, "apex_progression");
      router.push(`/chat/c/${out.chat.id}`);
    } catch {
      router.push("/chat");
    }
  }

  // ── Pas encore de roadmap : écran d'accueil (plus de fausses données) ──────────
  if (!roadmap) {
    return (
      <Box sx={{ maxWidth: 860, mx: "auto", pb: 6 }}>
        <Paper
          elevation={0}
          sx={(t) => ({
            p: { xs: 3, sm: 5 },
            borderRadius: 4,
            textAlign: "center",
            background: `radial-gradient(600px 240px at 50% 0%, ${alpha(t.palette.primary.main, 0.14)}, transparent 70%)`
          })}
        >
          <Box
            sx={(t) => ({
              width: 56,
              height: 56,
              mx: "auto",
              mb: 2,
              borderRadius: "16px",
              display: "grid",
              placeItems: "center",
              color: "primary.main",
              bgcolor: alpha(t.palette.primary.main, 0.12)
            })}
          >
            <MapIcon style={{ width: 28, height: 28 }} />
          </Box>
          <Typography variant="h5" sx={{ fontWeight: 800, mb: 1 }}>
            {loaded ? "Construis ton plan de formation" : "Chargement de ton plan…"}
          </Typography>
          <Typography variant="body1" color="text.secondary" sx={{ maxWidth: 560, mx: "auto", mb: 3 }}>
            Apex part de ton profil et de ton CV pour te proposer des cours concrets — gratuits en priorité — classés du
            plus rapide au plus ambitieux, avec des exercices et des projets pour ton portfolio.
          </Typography>
          <Box sx={{ display: "flex", gap: 1.5, justifyContent: "center", flexWrap: "wrap" }}>
            <Button
              variant="contained"
              size="large"
              disabled={!loaded}
              startIcon={<SparklesIcon style={{ width: 18, height: 18 }} />}
              onClick={() => openChat()}
              sx={{ textTransform: "none", fontWeight: 800, px: 3 }}
            >
              Générer ma roadmap
            </Button>
            <Button
              variant="outlined"
              size="large"
              startIcon={<DocumentMagnifyingGlassIcon style={{ width: 18, height: 18 }} />}
              onClick={() => router.push("/chat/analyse-cv")}
              sx={{ textTransform: "none", fontWeight: 700 }}
            >
              Analyser mon CV d&apos;abord
            </Button>
          </Box>
        </Paper>

        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(3, 1fr)" }, gap: 1.5, mt: 2 }}>
          {(["quick_wins", "core", "long_term"] as const).map((k, i) => {
            const m = COLUMN_META[k];
            return (
              <Paper key={k} elevation={0} sx={{ p: 2, borderRadius: 3 }}>
                <Box sx={{ color: "primary.main", display: "flex", mb: 1 }}>
                  <m.Icon style={{ width: 20, height: 20 }} />
                </Box>
                <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                  {i + 1}. {m.title}
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ fontSize: 13 }}>
                  {m.subtitle}
                </Typography>
              </Paper>
            );
          })}
        </Box>
      </Box>
    );
  }

  // ── Roadmap ───────────────────────────────────────────────────────────────────
  const allItems = roadmap.columns.flatMap((c) => c.items.map((it) => ({ col: c.key, it })));
  const total = allItems.length;
  const doneItems = allItems.filter(({ col, it }) => done[itemKey(roadmap, col, it.title)]);
  const totalHours = allItems.reduce((s, x) => s + hoursOf(x.it.duration), 0) || roadmap.totalHoursRecommended;
  const doneHours = doneItems.reduce((s, x) => s + hoursOf(x.it.duration), 0);
  const progress = total ? Math.round((doneItems.length / total) * 100) : 0;
  const generated = new Date(roadmap.generatedAt).toLocaleDateString("fr-FR", { day: "numeric", month: "long" });
  const targeted = [...(roadmap.hardSkills ?? []), ...(roadmap.softSkills ?? [])];

  return (
    <Box sx={{ maxWidth: 1120, mx: "auto", pb: 6, display: "flex", flexDirection: "column", gap: 3 }}>
      {/* En-tête */}
      <Paper
        elevation={0}
        sx={(t) => ({
          p: { xs: 2.5, sm: 3 },
          borderRadius: 4,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: 2,
          flexWrap: "wrap",
          background: `linear-gradient(135deg, ${alpha(t.palette.primary.main, 0.12)} 0%, ${alpha(PURPLE, 0.06)} 100%)`,
          borderColor: alpha(t.palette.primary.main, 0.25)
        })}
      >
        <Box sx={{ minWidth: 0, flex: "1 1 320px" }}>
          <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 800, letterSpacing: 0.8, textTransform: "uppercase" }}>
            Ton objectif
          </Typography>
          <Typography variant="h5" sx={{ fontWeight: 800, lineHeight: 1.2, mt: 0.25 }}>
            {roadmap.targetRole}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
            {roadmap.profileBasis}
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
            Plan généré par Apex le {generated}
          </Typography>
        </Box>
        <Box sx={{ display: "flex", gap: 1, alignItems: "center" }}>
          <Tooltip title="Actualiser depuis le serveur">
            <span>
              <IconButton onClick={() => loadFromServer()} disabled={refreshing} aria-label="Actualiser">
                <ArrowPathIcon style={{ width: 18, height: 18 }} />
              </IconButton>
            </span>
          </Tooltip>
          <Button
            variant="contained"
            startIcon={<ChatBubbleLeftRightIcon style={{ width: 18, height: 18 }} />}
            onClick={() => openChat("Mets à jour ma roadmap de formation en tenant compte de mon profil actuel.")}
            sx={{ textTransform: "none", fontWeight: 800 }}
          >
            Mettre à jour avec Apex
          </Button>
        </Box>
      </Paper>

      {/* Indicateurs */}
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(3, 1fr)" }, gap: 1.5 }}>
        <StatCard
          label="Ta progression"
          value={`${doneItems.length} / ${total} cours`}
          progress={progress}
          hint={progress === 100 ? "Bravo, plan terminé ! Demande à Apex la suite." : "Coche les cours au fur et à mesure."}
        />
        <StatCard
          label="Temps restant"
          value={`${Math.max(0, Math.round(totalHours - doneHours))} h`}
          hint={`sur ${Math.round(totalHours)} h au total — environ ${Math.max(1, Math.ceil((totalHours - doneHours) / 5))} semaines à 5 h/semaine`}
        />
        <StatCard
          label="Préparation au poste"
          value={`${roadmap.prepIndexPct} %`}
          progress={roadmap.prepIndexPct}
          tone="warning"
          hint="Estimation d'Apex avant ce plan"
        />
      </Box>

      {targeted.length ? (
        <Box>
          <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 800, letterSpacing: 0.8, textTransform: "uppercase" }}>
            Compétences visées
          </Typography>
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.75, mt: 1 }}>
            {targeted.map((s) => (
              <Chip key={s} label={s} size="small" variant="outlined" sx={{ fontWeight: 600 }} />
            ))}
          </Box>
        </Box>
      ) : null}

      {/* Colonnes */}
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "repeat(3, 1fr)" }, gap: 2.5, alignItems: "start" }}>
        {roadmap.columns.map((col) => {
          const meta = COLUMN_META[col.key] ?? { title: col.title, subtitle: "", Icon: BoltIcon };
          const colDone = col.items.filter((it) => done[itemKey(roadmap, col.key, it.title)]).length;
          return (
            <Box key={col.key} sx={{ minWidth: 0 }}>
              <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", mb: 1.5 }}>
                <SectionTitle icon={<meta.Icon style={{ width: 20, height: 20 }} />} title={meta.title} subtitle={meta.subtitle} />
                <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, mb: 2, whiteSpace: "nowrap" }}>
                  {colDone}/{col.items.length}
                </Typography>
              </Box>
              <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
                {col.items.map((it) => {
                  const k = itemKey(roadmap, col.key, it.title);
                  return <CourseCard key={k} item={it} accent={col.accent || TEAL} done={!!done[k]} onToggle={() => toggle(k)} />;
                })}
                {col.key === "long_term" ? (
                  <Paper
                    elevation={0}
                    component="button"
                    onClick={() => openChat("Ajoute un nouvel objectif à ma roadmap de formation.")}
                    sx={(t) => ({
                      p: 2,
                      borderRadius: 3,
                      borderStyle: "dashed",
                      borderWidth: 2,
                      font: "inherit",
                      color: "text.secondary",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 1,
                      bgcolor: "transparent",
                      "&:hover": { borderColor: t.palette.primary.main, color: t.palette.primary.main }
                    })}
                  >
                    <PlusIcon style={{ width: 18, height: 18 }} />
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>
                      Ajouter un objectif avec Apex
                    </Typography>
                  </Paper>
                ) : null}
              </Box>
            </Box>
          );
        })}
      </Box>

      {roadmap.exercises?.length ? (
        <Box>
          <SectionTitle
            icon={<WrenchScrewdriverIcon style={{ width: 20, height: 20 }} />}
            title="Exercices pratiques"
            count={roadmap.exercises.length}
            subtitle="Pour pratiquer en parallèle des cours"
          />
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr", lg: "repeat(3, 1fr)" }, gap: 1.5 }}>
            {roadmap.exercises.map((ex, i) => (
              <ExerciseCard key={i} {...ex} />
            ))}
          </Box>
        </Box>
      ) : null}

      {roadmap.projects?.length ? (
        <Box>
          <SectionTitle
            icon={<CpuChipIcon style={{ width: 20, height: 20 }} />}
            title="Projets pour ton portfolio"
            count={roadmap.projects.length}
            subtitle="À montrer aux recruteurs (GitHub, CV, LinkedIn)"
          />
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" }, gap: 1.5 }}>
            {roadmap.projects.map((p, i) => (
              <ProjectCard key={i} {...p} />
            ))}
          </Box>
        </Box>
      ) : (
        <Paper elevation={0} sx={{ p: 2, borderRadius: 3, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 2, flexWrap: "wrap" }}>
          <Typography variant="body2" color="text.secondary">
            Cette roadmap n&apos;a pas encore d&apos;exercices ni de projets portfolio.
          </Typography>
          <Button size="small" onClick={() => openChat("Ajoute des exercices pratiques et des projets portfolio à ma roadmap.")} sx={{ textTransform: "none", fontWeight: 700 }}>
            Les demander à Apex
          </Button>
        </Paper>
      )}

      <Typography variant="caption" color="text.secondary" sx={{ maxWidth: 760, lineHeight: 1.65 }}>
        Durées et coûts indicatifs. Les liens sont vérifiés à la génération ; quand un cours n&apos;est plus en ligne, Apex
        propose une recherche sur la plateforme. Ta progression est enregistrée sur cet appareil.
      </Typography>
    </Box>
  );
}
