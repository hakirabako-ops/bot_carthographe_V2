"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import Paper from "@mui/material/Paper";
import Step from "@mui/material/Step";
import StepLabel from "@mui/material/StepLabel";
import Stepper from "@mui/material/Stepper";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { alpha, type Theme } from "@mui/material/styles";
import {
  ArrowRightIcon,
  ArrowUpTrayIcon,
  BriefcaseIcon,
  ChatBubbleLeftRightIcon,
  CheckCircleIcon,
  DocumentTextIcon,
  FireIcon,
  MapIcon,
  SparklesIcon,
  XMarkIcon
} from "@heroicons/react/24/outline";
import type { MarketSkill } from "@/lib/api";

// ─── Types & constantes ───────────────────────────────────────────────────────

type Phase = "upload" | "analyzing" | "quiz" | "results";
type Kind = "hard" | "tool" | "soft";
type SkillRow = { name: string; kind: Kind };

const KIND_LABEL: Record<Kind, string> = { hard: "Compétences techniques", tool: "Outils & logiciels", soft: "Savoir-être" };
const KIND_SHORT: Record<Kind, string> = { hard: "Technique", tool: "Outil", soft: "Savoir-être" };

const LEVELS = [
  { value: 1, label: "Débutant", hint: "Notions, jamais utilisé en situation réelle" },
  { value: 2, label: "Intermédiaire", hint: "Utilisé en projet ou en stage, avec de l'aide" },
  { value: 3, label: "Avancé", hint: "Autonome, utilisé régulièrement" },
  { value: 4, label: "Expert", hint: "Je pourrais le former à quelqu'un" }
] as const;
const SKIPPED = 0;

const STEPS = ["Import", "Analyse", "Auto-évaluation", "Bilan"];
const PHASE_STEP: Record<Phase, number> = { upload: 0, analyzing: 1, quiz: 2, results: 3 };

/** 'Power BI' / 'power-bi' / 'Excel avancé' → clé comparable (minuscules, sans accents ni ponctuation). */
function normKey(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9+#]/g, "");
}

function findMarket(name: string, market: MarketSkill[]): MarketSkill | undefined {
  const k = normKey(name);
  if (!k) return undefined;
  const exact = market.find((m) => normKey(m.skill) === k || (m.normalized_name && normKey(m.normalized_name) === k));
  if (exact) return exact;
  // « Excel avancé » ↔ « Excel », « Gestion de projets » ↔ « Gestion de projet »
  return market.find((m) => {
    const mk = normKey(m.skill);
    return mk.length >= 4 && k.length >= 4 && (k.startsWith(mk) || mk.startsWith(k));
  });
}

function share(m: MarketSkill | undefined, totalJobs: number): number {
  return m && totalJobs ? Math.round((m.frequency / totalJobs) * 100) : 0;
}

function demandOf(pct: number): { label: string; tone: "high" | "medium" | "low" | "none" } {
  if (pct >= 10) return { label: "Très demandée", tone: "high" };
  if (pct >= 3) return { label: "Demandée", tone: "medium" };
  if (pct > 0) return { label: "Peu citée", tone: "low" };
  return { label: "Rare dans les offres", tone: "none" };
}

const toneColor = (t: Theme, tone: "high" | "medium" | "low" | "none") =>
  tone === "high" ? t.palette.primary.main : tone === "medium" ? t.palette.warning.main : t.palette.text.secondary;

// ─── Petits composants ────────────────────────────────────────────────────────

function PageHeader({ phase, subtitle }: { phase: Phase; subtitle?: string }) {
  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <Box>
        <Typography variant="h6" sx={{ fontWeight: 800 }}>
          Analyse de CV
        </Typography>
        {subtitle ? (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {subtitle}
          </Typography>
        ) : null}
      </Box>
      <Stepper activeStep={PHASE_STEP[phase]} alternativeLabel sx={{ "& .MuiStepLabel-label": { fontSize: 12.5, mt: 0.75 } }}>
        {STEPS.map((s) => (
          <Step key={s}>
            <StepLabel>{s}</StepLabel>
          </Step>
        ))}
      </Stepper>
    </Box>
  );
}

/** Jauge en 4 segments : niveau déclaré (pas un score calculé). */
function LevelMeter({ level }: { level: number }) {
  return (
    <Box sx={{ display: "flex", gap: 0.5 }} aria-label={`Niveau ${level} sur 4`}>
      {[1, 2, 3, 4].map((i) => (
        <Box
          key={i}
          sx={(t) => ({
            width: 18,
            height: 6,
            borderRadius: 3,
            bgcolor: i <= level ? t.palette.primary.main : alpha(t.palette.text.primary, 0.12)
          })}
        />
      ))}
    </Box>
  );
}

function SectionCard(props: { title: string; subtitle?: React.ReactNode; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Paper elevation={0} sx={{ p: { xs: 2, sm: 3 }, borderRadius: 3 }}>
      <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1.25, mb: 2 }}>
        {props.icon ? (
          <Box
            sx={(t) => ({
              width: 34,
              height: 34,
              flexShrink: 0,
              borderRadius: "10px",
              display: "grid",
              placeItems: "center",
              color: t.palette.primary.main,
              bgcolor: alpha(t.palette.primary.main, 0.1)
            })}
          >
            {props.icon}
          </Box>
        ) : null}
        <Box>
          <Typography variant="subtitle1" sx={{ fontWeight: 800, lineHeight: 1.3 }}>
            {props.title}
          </Typography>
          {props.subtitle ? (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
              {props.subtitle}
            </Typography>
          ) : null}
        </Box>
      </Box>
      {props.children}
    </Paper>
  );
}

function ActionCard(props: { icon: React.ReactNode; title: string; text: string; onClick: () => void; primary?: boolean }) {
  return (
    <Paper
      elevation={0}
      component="button"
      onClick={props.onClick}
      sx={(t) => ({
        p: 2,
        textAlign: "left",
        cursor: "pointer",
        font: "inherit",
        color: "inherit",
        borderRadius: 3,
        display: "flex",
        flexDirection: "column",
        gap: 0.75,
        bgcolor: props.primary ? alpha(t.palette.primary.main, 0.08) : "background.paper",
        borderColor: props.primary ? alpha(t.palette.primary.main, 0.4) : undefined,
        transition: "border-color .15s, transform .15s",
        "&:hover": { borderColor: t.palette.primary.main, transform: "translateY(-1px)" },
        "&:focus-visible": { outline: `2px solid ${t.palette.primary.main}`, outlineOffset: 2 }
      })}
    >
      <Box sx={{ color: "primary.main", display: "flex" }}>{props.icon}</Box>
      <Typography variant="subtitle2" sx={{ fontWeight: 800, display: "flex", alignItems: "center", gap: 0.5 }}>
        {props.title}
        <ArrowRightIcon style={{ width: 14, height: 14 }} />
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ fontSize: 13 }}>
        {props.text}
      </Typography>
    </Paper>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function AnalyseCvPage() {
  const router = useRouter();
  const [phase, setPhase] = React.useState<Phase>("upload");
  const [dragging, setDragging] = React.useState(false);
  const [file, setFile] = React.useState<File | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [progress, setProgress] = React.useState("");
  const [skills, setSkills] = React.useState<SkillRow[]>([]);
  const [ratings, setRatings] = React.useState<Record<string, number>>({});
  const [targetRole, setTargetRole] = React.useState<string | null>(null);
  const [market, setMarket] = React.useState<MarketSkill[]>([]);
  const [totalJobs, setTotalJobs] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement>(null);

  function pickFile(f: File | undefined) {
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) {
      setError("Fichier trop lourd (5 Mo maximum).");
      return;
    }
    setFile(f);
    setError(null);
  }

  async function handleAnalyze() {
    if (!file) return;
    setPhase("analyzing");
    setError(null);
    try {
      const api = await import("@/lib/api");
      setProgress("Lecture du document…");
      const { cvText } = await api.uploadCvPdf(file);

      setProgress("Apex identifie tes compétences…");
      const [extracted, marketData] = await Promise.all([
        api.analyzeCvWithLlm(cvText),
        api.listMarketSkills(150).catch(() => ({ skills: [] as MarketSkill[], totalJobs: 0 }))
      ]);
      setMarket(marketData.skills);
      setTotalJobs(marketData.totalJobs);

      try {
        const { profile } = await api.getMyProfile();
        setTargetRole(profile?.target_role ?? null);
      } catch {
        /* facultatif */
      }

      // Compétences de CE CV uniquement (pas celles d'anciens imports), dédoublonnées.
      const seen = new Set<string>();
      const take = (names: string[], kind: Kind, n: number): SkillRow[] =>
        names
          .filter((s) => s && !seen.has(normKey(s)) && !!seen.add(normKey(s)))
          .slice(0, n)
          .map((name) => ({ name, kind }));
      const rows = [
        ...take(extracted.hard_skills, "hard", 6),
        ...take(extracted.tools, "tool", 5),
        ...take(extracted.soft_skills, "soft", 3)
      ];

      if (rows.length === 0) {
        setError("Aucune compétence trouvée dans ce document. Vérifie qu'il s'agit bien d'un CV lisible (pas une image floue).");
        setPhase("upload");
        return;
      }
      setSkills(rows);
      setRatings({});
      setPhase("quiz");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur lors de l'analyse.");
      setPhase("upload");
    }
  }

  async function startChat(message: string, skill?: string) {
    try {
      const { createMyChat } = await import("@/lib/api");
      const out = await createMyChat();
      sessionStorage.setItem(`apex_init_msg_${out.chat.id}`, message);
      if (skill) sessionStorage.setItem(`apex_chat_skill_${out.chat.id}`, skill);
      router.push(`/chat/c/${out.chat.id}`);
    } catch {
      router.push("/chat");
    }
  }

  function reset() {
    setPhase("upload");
    setFile(null);
    setSkills([]);
    setRatings({});
    setError(null);
  }

  // ── BILAN ────────────────────────────────────────────────────────────────────
  if (phase === "results") {
    const rows = skills.map((s) => {
      const m = findMarket(s.name, market);
      const pct = share(m, totalJobs);
      const level = ratings[s.name] ?? SKIPPED;
      const demand = demandOf(pct);
      const priority = level > 0 && level <= 2 && (demand.tone === "high" || demand.tone === "medium");
      return { ...s, level, pct, demand, priority };
    });
    rows.sort((a, b) => Number(b.priority) - Number(a.priority) || b.pct - a.pct || a.level - b.level);

    const priorities = rows.filter((r) => r.priority);
    const demanded = rows.filter((r) => r.pct >= 3);
    const strengths = rows.filter((r) => r.level >= 3);

    // Compétences recherchées absentes du CV : domaines proches du profil + compétences transverses.
    const mine = new Set(skills.map((s) => normKey(s.name)));
    const myDomains = new Set(rows.map((r) => findMarket(r.name, market)?.domain).filter(Boolean) as string[]);
    ["Gestion de projet", "Bureautique"].forEach((d) => myDomains.add(d));
    const missing = market
      .filter((m) => !mine.has(normKey(m.skill)) && !skills.some((s) => findMarket(s.name, [m])))
      .filter((m) => (m.domain && myDomains.has(m.domain)) || ["anglais", "francais"].includes(normKey(m.skill)))
      .filter((m) => share(m, totalJobs) >= 2)
      .slice(0, 10);

    const roleText = targetRole ? `pour un poste de ${targetRole}` : "";

    return (
      <Box sx={{ maxWidth: 820, mx: "auto", display: "flex", flexDirection: "column", gap: 2.5, pb: 6 }}>
        <PageHeader phase="results" />

        {/* Résumé */}
        <Paper
          elevation={0}
          sx={(t) => ({
            p: { xs: 2.5, sm: 3 },
            borderRadius: 3,
            background: `linear-gradient(135deg, ${alpha(t.palette.primary.main, 0.1)} 0%, ${alpha(
              t.palette.primary.main,
              0.02
            )} 100%)`,
            borderColor: alpha(t.palette.primary.main, 0.25)
          })}
        >
          <Typography variant="h6" sx={{ fontWeight: 800, mb: 0.5 }}>
            Ton bilan {roleText}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
            {totalJobs > 0
              ? `Ton auto-évaluation comparée à ${totalJobs} offres d'emploi récentes en Afrique de l'Ouest.`
              : "Ton auto-évaluation. Les données du marché ne sont pas encore disponibles (lance le scraper)."}
          </Typography>
          <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 1.5 }}>
            {[
              { n: skills.length, l: "compétences identifiées" },
              { n: demanded.length, l: "demandées par le marché" },
              { n: priorities.length, l: "à renforcer en priorité" }
            ].map((s) => (
              <Box key={s.l} sx={{ p: 1.5, borderRadius: 2, bgcolor: "background.paper", border: 1, borderColor: "divider" }}>
                <Typography sx={{ fontSize: 26, fontWeight: 800, lineHeight: 1.1 }}>{s.n}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.3, display: "block" }}>
                  {s.l}
                </Typography>
              </Box>
            ))}
          </Box>
        </Paper>

        {/* Compétences face au marché */}
        <SectionCard
          icon={<SparklesIcon style={{ width: 18, height: 18 }} />}
          title="Tes compétences face au marché"
          subtitle="Ton niveau déclaré, et la part des offres qui demandent chaque compétence."
        >
          <Box sx={{ display: "flex", flexDirection: "column" }}>
            {rows.map((r) => (
              <Box
                key={r.name}
                sx={{
                  display: "grid",
                  gridTemplateColumns: { xs: "1fr auto", sm: "minmax(0, 1.4fr) auto minmax(0, 1fr)" },
                  alignItems: "center",
                  columnGap: 2,
                  rowGap: 0.75,
                  py: 1.5,
                  borderBottom: 1,
                  borderColor: "divider",
                  "&:last-of-type": { borderBottom: 0 }
                }}
              >
                <Box sx={{ minWidth: 0 }}>
                  <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, flexWrap: "wrap" }}>
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>
                      {r.name}
                    </Typography>
                    {r.priority ? (
                      <Chip
                        icon={<FireIcon style={{ width: 12, height: 12 }} />}
                        label="Priorité"
                        size="small"
                        color="warning"
                        variant="outlined"
                        sx={{ height: 20, fontSize: 11, fontWeight: 700 }}
                      />
                    ) : null}
                  </Box>
                  <Typography variant="caption" color="text.secondary">
                    {KIND_SHORT[r.kind]}
                  </Typography>
                </Box>

                <Box sx={{ display: "flex", flexDirection: "column", alignItems: { xs: "flex-end", sm: "flex-start" }, gap: 0.5 }}>
                  {r.level > 0 ? (
                    <>
                      <LevelMeter level={r.level} />
                      <Typography variant="caption" color="text.secondary">
                        {LEVELS[r.level - 1].label}
                      </Typography>
                    </>
                  ) : (
                    <Typography variant="caption" color="text.secondary">
                      Non évalué
                    </Typography>
                  )}
                </Box>

                <Box sx={{ gridColumn: { xs: "1 / -1", sm: "auto" }, display: "flex", alignItems: "center", gap: 1 }}>
                  <Box
                    sx={(t) => ({
                      flex: 1,
                      height: 6,
                      borderRadius: 3,
                      bgcolor: alpha(t.palette.text.primary, 0.08),
                      overflow: "hidden"
                    })}
                  >
                    <Box
                      sx={(t) => ({
                        width: `${Math.min(100, r.pct * 3)}%`,
                        height: "100%",
                        borderRadius: 3,
                        bgcolor: toneColor(t, r.demand.tone)
                      })}
                    />
                  </Box>
                  <Tooltip title={r.pct ? `Citée dans ${r.pct} % des offres analysées` : "Absente des offres analysées"}>
                    <Typography
                      variant="caption"
                      sx={(t) => ({ fontWeight: 700, color: toneColor(t, r.demand.tone), minWidth: 128, textAlign: "right" })}
                    >
                      {r.demand.label}
                      {r.pct ? ` · ${r.pct} %` : ""}
                    </Typography>
                  </Tooltip>
                </Box>
              </Box>
            ))}
          </Box>
          {strengths.length ? (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
              <strong>Tes atouts :</strong> {strengths.map((s) => s.name).join(", ")}.
            </Typography>
          ) : null}
        </SectionCard>

        {/* Manquantes */}
        {missing.length ? (
          <SectionCard
            icon={<BriefcaseIcon style={{ width: 18, height: 18 }} />}
            title="Recherchées par les recruteurs, absentes de ton CV"
            subtitle="Si tu les maîtrises, ajoute-les à ton CV. Sinon, ce sont de bonnes pistes de formation."
          >
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
              {missing.map((m) => (
                <Chip
                  key={m.skill}
                  label={`${m.skill} · ${share(m, totalJobs)} %`}
                  variant="outlined"
                  sx={{ fontWeight: 600 }}
                />
              ))}
            </Box>
          </SectionCard>
        ) : null}

        {/* Suite */}
        <Box>
          <Typography variant="subtitle1" sx={{ fontWeight: 800, mb: 1.25 }}>
            Et maintenant ?
          </Typography>
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(3, 1fr)" }, gap: 1.5 }}>
            <ActionCard
              primary
              icon={<MapIcon style={{ width: 22, height: 22 }} />}
              title="Mon plan de formation"
              text="Une roadmap concrète pour combler tes priorités."
              onClick={() =>
                startChat(
                  `Je viens de faire mon auto-évaluation. Compétences à renforcer en priorité : ${
                    priorities.map((p) => p.name).join(", ") || "aucune identifiée"
                  }. Compétences recherchées absentes de mon CV : ${
                    missing.map((m) => m.skill).join(", ") || "aucune"
                  }. Génère-moi une roadmap de formation personnalisée.`,
                  "apex_progression"
                )
              }
            />
            <ActionCard
              icon={<BriefcaseIcon style={{ width: 22, height: 22 }} />}
              title="Trouver des offres"
              text="Les offres du marché qui correspondent à ton profil."
              onClick={() => router.push("/chat/offres-emploi")}
            />
            <ActionCard
              icon={<ChatBubbleLeftRightIcon style={{ width: 22, height: 22 }} />}
              title="Améliorer mon CV"
              text="Apex te conseille pour mieux valoriser ton parcours."
              onClick={() =>
                startChat(
                  `Aide-moi à améliorer mon CV${targetRole ? ` pour un poste de ${targetRole}` : ""}. Mes compétences : ${skills
                    .map((s) => s.name)
                    .join(", ")}.`
                )
              }
            />
          </Box>
        </Box>

        <Button variant="text" onClick={reset} sx={{ alignSelf: "flex-start", textTransform: "none", fontWeight: 700 }}>
          ← Analyser un autre CV
        </Button>
      </Box>
    );
  }

  // ── AUTO-ÉVALUATION ─────────────────────────────────────────────────────────
  if (phase === "quiz") {
    const answered = skills.filter((s) => ratings[s.name] !== undefined).length;
    const groups = (["hard", "tool", "soft"] as Kind[])
      .map((k) => ({ kind: k, items: skills.filter((s) => s.kind === k) }))
      .filter((g) => g.items.length);

    return (
      <Box sx={{ maxWidth: 820, mx: "auto", display: "flex", flexDirection: "column", gap: 2.5, pb: 12 }}>
        <PageHeader
          phase="quiz"
          subtitle={`Apex a trouvé ${skills.length} compétences dans ton CV. Indique ton niveau réel pour chacune — c'est rapide et ça rend le bilan bien plus juste.`}
        />

        {groups.map((g) => (
          <Paper key={g.kind} elevation={0} sx={{ p: { xs: 2, sm: 2.5 }, borderRadius: 3 }}>
            <Typography variant="overline" color="text.secondary" sx={{ fontWeight: 800, letterSpacing: 0.8 }}>
              {KIND_LABEL[g.kind]}
            </Typography>
            {g.items.map((sk) => {
              const selected = ratings[sk.name];
              return (
                <Box
                  key={sk.name}
                  sx={{
                    display: "flex",
                    alignItems: { xs: "flex-start", sm: "center" },
                    flexDirection: { xs: "column", sm: "row" },
                    justifyContent: "space-between",
                    gap: 1,
                    py: 1.5,
                    borderTop: 1,
                    borderColor: "divider"
                  }}
                >
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    {sk.name}
                  </Typography>
                  <Box role="radiogroup" aria-label={`Niveau en ${sk.name}`} sx={{ display: "flex", gap: 0.75, flexWrap: "wrap" }}>
                    {LEVELS.map((opt) => (
                      <Tooltip key={opt.value} title={opt.hint} enterDelay={400}>
                        <Chip
                          role="radio"
                          aria-checked={selected === opt.value}
                          label={opt.label}
                          size="small"
                          clickable
                          color={selected === opt.value ? "primary" : "default"}
                          variant={selected === opt.value ? "filled" : "outlined"}
                          onClick={() => setRatings((p) => ({ ...p, [sk.name]: opt.value }))}
                          sx={{ fontWeight: selected === opt.value ? 700 : 500, height: 30 }}
                        />
                      </Tooltip>
                    ))}
                    <Chip
                      role="radio"
                      aria-checked={selected === SKIPPED}
                      label="Passer"
                      size="small"
                      clickable
                      variant={selected === SKIPPED ? "filled" : "outlined"}
                      onClick={() => setRatings((p) => ({ ...p, [sk.name]: SKIPPED }))}
                      sx={{ height: 30, color: "text.secondary" }}
                    />
                  </Box>
                </Box>
              );
            })}
          </Paper>
        ))}

        {/* Barre d'action collante */}
        <Paper
          elevation={0}
          sx={(t) => ({
            position: "sticky",
            bottom: 16,
            p: 1.5,
            pl: 2.5,
            borderRadius: 3,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 2,
            boxShadow: `0 8px 30px ${alpha(t.palette.common.black, 0.15)}`
          })}
        >
          <Typography variant="body2" color="text.secondary">
            <strong>{answered}</strong> / {skills.length} évaluées
          </Typography>
          <Box sx={{ display: "flex", gap: 1 }}>
            {answered < skills.length ? (
              <Button
                onClick={() => setPhase("results")}
                sx={{ textTransform: "none", fontWeight: 600, color: "text.secondary" }}
              >
                Voir le bilan quand même
              </Button>
            ) : null}
            <Button
              variant="contained"
              disabled={answered === 0}
              onClick={() => setPhase("results")}
              endIcon={<ArrowRightIcon style={{ width: 16, height: 16 }} />}
              sx={{ textTransform: "none", fontWeight: 800, px: 3 }}
            >
              Voir mon bilan
            </Button>
          </Box>
        </Paper>
      </Box>
    );
  }

  // ── ANALYSE EN COURS ────────────────────────────────────────────────────────
  if (phase === "analyzing") {
    return (
      <Box sx={{ maxWidth: 820, mx: "auto", display: "flex", flexDirection: "column", gap: 2.5 }}>
        <PageHeader phase="analyzing" />
        <Paper
          elevation={0}
          sx={{ p: 5, borderRadius: 3, display: "flex", flexDirection: "column", alignItems: "center", gap: 2, textAlign: "center" }}
          aria-live="polite"
        >
          <CircularProgress size={44} />
          <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
            {progress || "Analyse en cours…"}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Ça prend généralement 10 à 20 secondes.
          </Typography>
        </Paper>
      </Box>
    );
  }

  // ── IMPORT ──────────────────────────────────────────────────────────────────
  return (
    <Box sx={{ maxWidth: 820, mx: "auto", display: "flex", flexDirection: "column", gap: 2.5 }}>
      <PageHeader
        phase="upload"
        subtitle="Importe ton CV (français, anglais, Europass…) : Apex identifie tes compétences et les compare à la demande réelle des recruteurs."
      />

      {error ? (
        <Alert severity="error" onClose={() => setError(null)}>
          {error}
        </Alert>
      ) : null}

      <Paper
        elevation={0}
        role="button"
        tabIndex={0}
        aria-label="Importer un CV"
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && inputRef.current?.click()}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          pickFile(e.dataTransfer.files[0]);
        }}
        sx={(t) => ({
          p: { xs: 4, sm: 6 },
          borderRadius: 3,
          borderStyle: "dashed",
          borderWidth: 2,
          borderColor: dragging || file ? "primary.main" : "divider",
          bgcolor: dragging || file ? alpha(t.palette.primary.main, 0.05) : "background.paper",
          textAlign: "center",
          cursor: "pointer",
          transition: "border-color .2s, background-color .2s",
          "&:hover, &:focus-visible": { borderColor: "primary.main", outline: "none" }
        })}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,.webp"
          hidden
          onChange={(e) => pickFile(e.target.files?.[0])}
        />
        {file ? (
          <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 1.5 }}>
            <Box sx={{ color: "primary.main", display: "flex" }}>
              <CheckCircleIcon style={{ width: 44, height: 44 }} />
            </Box>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, maxWidth: "100%" }}>
              <Box sx={{ color: "text.secondary", display: "flex" }}>
                <DocumentTextIcon style={{ width: 18, height: 18 }} />
              </Box>
              <Typography variant="body2" sx={{ fontWeight: 700, overflowWrap: "anywhere" }}>
                {file.name}
              </Typography>
            </Box>
            <Chip
              icon={<XMarkIcon style={{ width: 13, height: 13 }} />}
              label="Changer de fichier"
              size="small"
              variant="outlined"
              onClick={(e) => {
                e.stopPropagation();
                setFile(null);
              }}
            />
          </Box>
        ) : (
          <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 1.5 }}>
            <Box
              sx={(t) => ({
                width: 56,
                height: 56,
                borderRadius: "16px",
                display: "grid",
                placeItems: "center",
                color: "primary.main",
                bgcolor: alpha(t.palette.primary.main, 0.1)
              })}
            >
              <ArrowUpTrayIcon style={{ width: 26, height: 26 }} />
            </Box>
            <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
              Glisse ton CV ici
            </Typography>
            <Typography variant="body2" color="text.secondary">
              ou clique pour choisir un fichier — PDF ou image, 5 Mo max
            </Typography>
          </Box>
        )}
      </Paper>

      <Button
        variant="contained"
        size="large"
        disabled={!file}
        onClick={handleAnalyze}
        endIcon={<ArrowRightIcon style={{ width: 16, height: 16 }} />}
        sx={{ alignSelf: "flex-start", textTransform: "none", fontWeight: 800, px: 4 }}
      >
        Analyser mon CV
      </Button>
    </Box>
  );
}
