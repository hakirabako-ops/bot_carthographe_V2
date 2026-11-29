"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Paper from "@mui/material/Paper";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import { alpha } from "@mui/material/styles";
import { ArrowRightIcon, ArrowTrendingUpIcon, ChartBarIcon } from "@heroicons/react/24/outline";
import BarList from "@/components/charts/BarList";
import type { MarketSkill, MarketStats } from "@/lib/api";

const COUNTRY_LABELS: Record<string, string> = {
  SN: "Sénégal",
  CI: "Côte d'Ivoire",
  BF: "Burkina Faso",
  ML: "Mali",
  TG: "Togo",
  BJ: "Bénin",
  GN: "Guinée",
  NE: "Niger",
  MR: "Mauritanie",
  GH: "Ghana",
  NG: "Nigeria",
  CM: "Cameroun",
  MA: "Maroc",
  DZ: "Algérie",
  TN: "Tunisie",
  REMOTE: "Télétravail"
};

const pct = (n: number, total: number) => (total ? Math.round((n / total) * 100) : 0);

function StatTile(props: { value: string | number; label: string; hint?: string }) {
  return (
    <Paper elevation={0} sx={{ p: 2, borderRadius: 3 }}>
      <Typography sx={{ fontSize: 28, fontWeight: 800, lineHeight: 1.1, fontVariantNumeric: "tabular-nums" }}>
        {props.value}
      </Typography>
      <Typography variant="body2" sx={{ fontWeight: 600, mt: 0.5 }}>
        {props.label}
      </Typography>
      {props.hint ? (
        <Typography variant="caption" color="text.secondary">
          {props.hint}
        </Typography>
      ) : null}
    </Paper>
  );
}

function Card(props: { title: string; subtitle?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Paper elevation={0} sx={{ p: { xs: 2, sm: 2.5 }, borderRadius: 3, minWidth: 0 }}>
      <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 1, mb: 1.5 }}>
        <Box>
          <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
            {props.title}
          </Typography>
          {props.subtitle ? (
            <Typography variant="caption" color="text.secondary">
              {props.subtitle}
            </Typography>
          ) : null}
        </Box>
        {props.action}
      </Box>
      {props.children}
    </Paper>
  );
}

export default function TendancesMarchePage() {
  const router = useRouter();
  const [stats, setStats] = React.useState<MarketStats | null>(null);
  const [skills, setSkills] = React.useState<MarketSkill[]>([]);
  const [totalAnalyzed, setTotalAnalyzed] = React.useState(0);
  const [domain, setDomain] = React.useState<string>("");
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    (async () => {
      try {
        const { getMarketStats, listMarketSkills } = await import("@/lib/api");
        const [s, m] = await Promise.all([getMarketStats(), listMarketSkills(200)]);
        setStats(s);
        setSkills(m.skills);
        setTotalAnalyzed(m.totalJobs);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Impossible de charger les données du marché.");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const domains = React.useMemo(() => {
    const m = new Map<string, number>();
    skills.forEach((s) => s.domain && m.set(s.domain, (m.get(s.domain) ?? 0) + s.frequency));
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([d]) => d);
  }, [skills]);

  const topSkills = skills.filter((s) => !domain || s.domain === domain).slice(0, 15);
  const trending = skills.filter((s) => s.is_trending).slice(0, 8);
  const lastUpdate = stats?.lastUpdate
    ? new Date(stats.lastUpdate).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })
    : null;

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 2.5, maxWidth: 1000, mx: "auto", pb: 6 }}>
      <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 2, flexWrap: "wrap" }}>
        <Box>
          <Typography variant="h6" sx={{ fontWeight: 800 }}>
            Tendances marché
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Ce que demandent réellement les recruteurs en Afrique de l&apos;Ouest, d&apos;après les offres publiées
            {lastUpdate ? ` — mis à jour le ${lastUpdate}` : ""}.
          </Typography>
        </Box>
        <Button
          variant="contained"
          endIcon={<ArrowRightIcon style={{ width: 16, height: 16 }} />}
          onClick={() => router.push("/chat/analyse-cv")}
          sx={{ textTransform: "none", fontWeight: 700 }}
        >
          Comparer mon CV au marché
        </Button>
      </Box>

      {error ? <Alert severity="error">{error}</Alert> : null}

      {loading ? (
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", md: "repeat(4, 1fr)" }, gap: 1.5 }}>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} variant="rounded" height={96} />
          ))}
          <Skeleton variant="rounded" height={380} sx={{ gridColumn: "1 / -1" }} />
        </Box>
      ) : !stats || stats.totalJobs === 0 ? (
        <Paper elevation={0} sx={{ p: 5, textAlign: "center", borderRadius: 3, borderStyle: "dashed" }}>
          <Box sx={{ color: "primary.main", display: "flex", justifyContent: "center", mb: 1 }}>
            <ChartBarIcon style={{ width: 32, height: 32 }} />
          </Box>
          <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
            Pas encore de données marché
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 460, mx: "auto", mt: 0.5 }}>
            Les tendances apparaîtront dès que le scraper aura collecté des offres (scraper/run_all.py).
          </Typography>
        </Paper>
      ) : (
        <>
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", md: "repeat(4, 1fr)" }, gap: 1.5 }}>
            <StatTile value={stats.totalJobs} label="offres collectées" hint={`${totalAnalyzed} analysées par l'IA`} />
            <StatTile value={stats.newThisWeek} label="nouvelles cette semaine" />
            <StatTile value={skills.length} label="compétences suivies" />
            <StatTile value={stats.countries.length} label="pays couverts" />
          </Box>

          <Card
            title="Compétences les plus demandées"
            subtitle={`Part des ${totalAnalyzed} offres analysées qui citent chaque compétence`}
          >
            {domains.length > 1 ? (
              <Box sx={{ display: "flex", gap: 0.75, flexWrap: "wrap", mb: 1.5 }} role="group" aria-label="Filtrer par domaine">
                {["", ...domains.slice(0, 10)].map((d) => (
                  <Chip
                    key={d || "all"}
                    label={d || "Tous les domaines"}
                    size="small"
                    clickable
                    color={domain === d ? "primary" : "default"}
                    variant={domain === d ? "filled" : "outlined"}
                    onClick={() => setDomain(d)}
                    aria-pressed={domain === d}
                  />
                ))}
              </Box>
            ) : null}
            <BarList
              ariaLabel="Compétences les plus demandées"
              max={topSkills[0]?.frequency}
              emptyText="Aucune compétence dans ce domaine pour l'instant."
              items={topSkills.map((s) => ({
                label: s.skill,
                value: s.frequency,
                display: `${pct(s.frequency, totalAnalyzed)} %`,
                tooltip: `${s.skill} — citée dans ${s.frequency} offres sur ${totalAnalyzed}${s.domain ? ` · ${s.domain}` : ""}`,
                badge: s.is_trending ? (
                  <Chip
                    icon={<ArrowTrendingUpIcon style={{ width: 12, height: 12 }} />}
                    label="En hausse"
                    size="small"
                    variant="outlined"
                    color="primary"
                    sx={{ height: 20, fontSize: 11 }}
                  />
                ) : null
              }))}
            />
          </Card>

          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" }, gap: 1.5 }}>
            <Card title="Offres par pays" subtitle="Où se trouvent les postes collectés">
              <BarList
                ariaLabel="Offres par pays"
                items={stats.countries.slice(0, 10).map((c) => ({
                  label: COUNTRY_LABELS[c.label] ?? c.label,
                  value: c.count,
                  display: String(c.count),
                  tooltip: `${c.count} offres · ${pct(c.count, stats.totalJobs)} % du total`
                }))}
              />
            </Card>
            <Card title="Types de contrat" subtitle="Quand le type est précisé dans l'offre">
              <BarList
                ariaLabel="Types de contrat"
                items={stats.contracts.map((c) => ({
                  label: c.label,
                  value: c.count,
                  display: String(c.count),
                  tooltip: `${c.count} offres`
                }))}
              />
            </Card>
            <Card title="Secteurs qui recrutent" subtitle="Secteur d'activité détecté par l'IA">
              <BarList
                ariaLabel="Secteurs qui recrutent"
                emptyText="Les secteurs apparaîtront après l'analyse des offres par l'IA."
                items={stats.sectors.slice(0, 8).map((c) => ({
                  label: c.label,
                  value: c.count,
                  display: String(c.count),
                  tooltip: `${c.count} offres`
                }))}
              />
            </Card>
            <Card title="En hausse sur 30 jours" subtitle="Compétences plus citées récemment que d'habitude">
              {trending.length ? (
                <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
                  {trending.map((s) => (
                    <Chip
                      key={s.skill}
                      icon={<ArrowTrendingUpIcon style={{ width: 14, height: 14 }} />}
                      label={`${s.skill}${s.growth_rate ? ` · ${s.growth_rate}` : ""}`}
                      variant="outlined"
                      sx={(t) => ({ fontWeight: 600, borderColor: alpha(t.palette.primary.main, 0.4) })}
                    />
                  ))}
                </Box>
              ) : (
                <Typography variant="body2" color="text.secondary">
                  Il faut quelques semaines de collecte pour détecter des tendances. Reviens après les prochains
                  passages du scraper.
                </Typography>
              )}
            </Card>
          </Box>

          <Typography variant="caption" color="text.secondary">
            Sources : senjob.com, emploi.ci. Les compétences sont extraites automatiquement des offres ; les chiffres
            sont indicatifs.
          </Typography>
        </>
      )}
    </Box>
  );
}
