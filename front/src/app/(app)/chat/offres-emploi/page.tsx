"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import MenuItem from "@mui/material/MenuItem";
import Pagination from "@mui/material/Pagination";
import Paper from "@mui/material/Paper";
import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import {
  ArrowTopRightOnSquareIcon,
  BriefcaseIcon,
  MagnifyingGlassIcon,
  MapPinIcon,
  PlusIcon,
  TrashIcon
} from "@heroicons/react/24/outline";
import type { JobOffer, MarketJob } from "@/lib/api";

const TEAL = "#10A37F";

const CONTRACT_TYPES: JobOffer["contract_type"][] = ["stage", "alternance", "emploi", "CDI", "CDD"];

function contractLabel(type: JobOffer["contract_type"]): string {
  return type;
}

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
  CM: "Cameroun",
  MA: "Maroc",
  REMOTE: "Télétravail"
};

const SOURCE_LABELS: Record<string, string> = { senjob: "Senjob", emploi_ci: "Emploi.ci" };
const MARKET_PAGE_SIZE = 20;

type ApplyTarget = { id: string; title: string; company: string | null; description: string };

function formatDate(d: string | null): string | null {
  if (!d) return null;
  const date = new Date(d);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}

const emptyForm = {
  title: "",
  company: "",
  contract_type: "stage" as JobOffer["contract_type"],
  location: "",
  country: "",
  description: ""
};

export default function OffresEmploiPage() {
  const router = useRouter();
  const [offers, setOffers] = React.useState<JobOffer[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [myId, setMyId] = React.useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [form, setForm] = React.useState(emptyForm);
  const [submitting, setSubmitting] = React.useState(false);
  const [applyingId, setApplyingId] = React.useState<string | null>(null);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);

  const [tab, setTab] = React.useState<"market" | "community">("market");
  const [market, setMarket] = React.useState<MarketJob[]>([]);
  const [marketTotal, setMarketTotal] = React.useState(0);
  const [marketPage, setMarketPage] = React.useState(1);
  const [marketLoading, setMarketLoading] = React.useState(true);
  const [search, setSearch] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [country, setCountry] = React.useState("");

  // Recherche : on attend 400 ms après la dernière frappe
  React.useEffect(() => {
    const t = setTimeout(() => {
      setQuery(search);
      setMarketPage(1);
    }, 400);
    return () => clearTimeout(t);
  }, [search]);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      setMarketLoading(true);
      try {
        const { listMarketJobs } = await import("@/lib/api");
        const out = await listMarketJobs({ q: query, country, page: marketPage, pageSize: MARKET_PAGE_SIZE });
        if (cancelled) return;
        setMarket(out.jobs);
        setMarketTotal(out.total);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Impossible de charger les offres du marché.");
      } finally {
        if (!cancelled) setMarketLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [query, country, marketPage]);

  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      const { listJobOffers } = await import("@/lib/api");
      const { offers: rows } = await listJobOffers();
      setOffers(rows);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Impossible de charger les offres.");
    } finally {
      setLoading(false);
    }
  }

  React.useEffect(() => {
    (async () => {
      try {
        const { getMyProfile } = await import("@/lib/api");
        const { profile } = await getMyProfile();
        setMyId(profile?.id ?? null);
      } catch {
        setMyId(null);
      }
    })();
    refresh();
  }, []);

  async function handleCreate() {
    if (!form.title.trim() || !form.company.trim() || !form.description.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const { createJobOffer } = await import("@/lib/api");
      await createJobOffer({
        title: form.title.trim(),
        company: form.company.trim(),
        contract_type: form.contract_type,
        location: form.location.trim() || null,
        country: form.country.trim() || null,
        description: form.description.trim()
      });
      setDialogOpen(false);
      setForm(emptyForm);
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Publication impossible.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(offer: JobOffer) {
    if (!window.confirm(`Supprimer l'offre "${offer.title}" ?`)) return;
    setDeletingId(offer.id);
    setError(null);
    try {
      const { deleteJobOffer } = await import("@/lib/api");
      await deleteJobOffer(offer.id);
      setOffers((prev) => prev.filter((o) => o.id !== offer.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Suppression impossible.");
    } finally {
      setDeletingId(null);
    }
  }

  async function handleApply(offer: ApplyTarget) {
    setApplyingId(offer.id);
    setError(null);
    try {
      const { createMyChat } = await import("@/lib/api");
      const out = await createMyChat();
      sessionStorage.setItem(
        `apex_init_msg_${out.chat.id}`,
        `Je veux postuler à cette offre : ${offer.title}${offer.company ? ` chez ${offer.company}` : ""}.`
      );
      sessionStorage.setItem(
        `apex_init_offer_${out.chat.id}`,
        JSON.stringify({
          offerId: offer.id,
          title: offer.title,
          company: offer.company ?? "",
          description: offer.description
        })
      );
      router.push(`/chat/c/${out.chat.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Impossible de démarrer la conversation.");
      setApplyingId(null);
    }
  }

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 2.5, maxWidth: 860, mx: "auto" }}>
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 1 }}>
        <Box>
          <Typography variant="h6" sx={{ fontWeight: 800, mb: 0.5 }}>
            Offres d&apos;emploi
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Offres collectées sur les sites d&apos;emploi d&apos;Afrique de l&apos;Ouest et publiées par la communauté.
          </Typography>
        </Box>
        <Button
          variant="contained"
          startIcon={<PlusIcon style={{ width: 16, height: 16 }} />}
          onClick={() => setDialogOpen(true)}
          sx={{ textTransform: "none", fontWeight: 700, borderRadius: 2.5, bgcolor: TEAL, "&:hover": { bgcolor: "#0d8f6a" }, boxShadow: "none" }}
        >
          Publier une offre
        </Button>
      </Box>

      {error ? <Alert severity="error" onClose={() => setError(null)}>{error}</Alert> : null}

      <Tabs
        value={tab}
        onChange={(_, v) => setTab(v)}
        sx={{ borderBottom: 1, borderColor: "divider", "& .MuiTab-root": { textTransform: "none", fontWeight: 700 } }}
      >
        <Tab value="market" label={`Offres du marché${marketTotal ? ` (${marketTotal})` : ""}`} />
        <Tab value="community" label={`Communauté${offers.length ? ` (${offers.length})` : ""}`} />
      </Tabs>

      {tab === "market" ? (
        <>
          <Box sx={{ display: "flex", gap: 1.5, flexWrap: "wrap" }}>
            <TextField
              size="small"
              placeholder="Rechercher : comptable, data, commercial…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              sx={{ flex: "1 1 260px" }}
              slotProps={{
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <MagnifyingGlassIcon style={{ width: 16, height: 16 }} />
                    </InputAdornment>
                  )
                }
              }}
            />
            <TextField
              select
              size="small"
              label="Pays"
              value={country}
              onChange={(e) => {
                setCountry(e.target.value);
                setMarketPage(1);
              }}
              sx={{ minWidth: 180 }}
            >
              <MenuItem value="">Tous les pays</MenuItem>
              {Object.entries(COUNTRY_LABELS).map(([code, label]) => (
                <MenuItem key={code} value={code}>
                  {label}
                </MenuItem>
              ))}
            </TextField>
          </Box>

          {marketLoading ? (
            <Box sx={{ display: "flex", justifyContent: "center", py: 6 }}>
              <CircularProgress size={32} sx={{ color: TEAL }} />
            </Box>
          ) : market.length === 0 ? (
            <Paper elevation={0} sx={{ p: 4, textAlign: "center", borderStyle: "dashed" }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                {query || country ? "Aucune offre ne correspond à ta recherche" : "Aucune offre collectée pour l'instant"}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {query || country
                  ? "Essaie un autre mot-clé ou un autre pays."
                  : "Lance le scraper (scraper/run_all.py) pour récupérer les offres des sites d'emploi."}
              </Typography>
            </Paper>
          ) : (
            <>
              {market.map((job) => (
                <Paper key={job.id} elevation={0} sx={{ p: 2.5, display: "flex", flexDirection: "column", gap: 1 }}>
                  <Box>
                    <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                      {job.title}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {[job.company, job.location || (job.country ? COUNTRY_LABELS[job.country] : null)]
                        .filter(Boolean)
                        .join(" — ")}
                    </Typography>
                  </Box>

                  <Box sx={{ display: "flex", gap: 0.75, flexWrap: "wrap" }}>
                    {job.contract_type ? (
                      <Chip label={job.contract_type} size="small" variant="outlined" sx={{ fontWeight: 600, fontSize: 12 }} />
                    ) : null}
                    {job.country ? (
                      <Chip
                        icon={<MapPinIcon style={{ width: 13, height: 13 }} />}
                        label={COUNTRY_LABELS[job.country] ?? job.country}
                        size="small"
                        variant="outlined"
                        sx={{ fontSize: 12, "& .MuiChip-icon": { color: "inherit" } }}
                      />
                    ) : null}
                    {job.sector ? <Chip label={job.sector} size="small" variant="outlined" sx={{ fontSize: 12 }} /> : null}
                    <Chip
                      label={`${SOURCE_LABELS[job.source] ?? job.source}${formatDate(job.date_posted) ? ` · ${formatDate(job.date_posted)}` : ""}`}
                      size="small"
                      sx={{ fontSize: 12, bgcolor: "action.hover" }}
                    />
                  </Box>

                  <Typography variant="body2" sx={{ fontSize: 13.5, color: "text.secondary" }}>
                    {job.description.length > 260 ? `${job.description.slice(0, 260)}…` : job.description}
                  </Typography>

                  <Box sx={{ display: "flex", justifyContent: "flex-end", gap: 1, mt: 0.5, flexWrap: "wrap" }}>
                    <Button
                      size="small"
                      component="a"
                      href={job.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      endIcon={<ArrowTopRightOnSquareIcon style={{ width: 14, height: 14 }} />}
                      sx={{ textTransform: "none", fontWeight: 600 }}
                    >
                      Voir l&apos;offre
                    </Button>
                    <Button
                      variant="outlined"
                      size="small"
                      onClick={() =>
                        handleApply({ id: job.id, title: job.title, company: job.company, description: job.description })
                      }
                      disabled={applyingId === job.id}
                      startIcon={applyingId === job.id ? <CircularProgress size={14} /> : null}
                      sx={{ textTransform: "none", fontWeight: 700 }}
                    >
                      Préparer ma candidature
                    </Button>
                  </Box>
                </Paper>
              ))}
              {marketTotal > MARKET_PAGE_SIZE ? (
                <Box sx={{ display: "flex", justifyContent: "center", py: 1 }}>
                  <Pagination
                    count={Math.ceil(marketTotal / MARKET_PAGE_SIZE)}
                    page={marketPage}
                    onChange={(_, p) => {
                      setMarketPage(p);
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                  />
                </Box>
              ) : null}
            </>
          )}
        </>
      ) : loading ? (
        <Box sx={{ display: "flex", justifyContent: "center", py: 6 }}>
          <CircularProgress size={32} sx={{ color: TEAL }} />
        </Box>
      ) : offers.length === 0 ? (
        <Paper
          elevation={0}
          sx={{
            p: 4,
            textAlign: "center",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 1.5,
            bgcolor: "action.hover",
            borderStyle: "dashed"
          }}
        >
          <Box
            sx={{
              width: 48,
              height: 48,
              borderRadius: "14px",
              bgcolor: "rgba(99,102,241,0.10)",
              border: "1px solid rgba(99,102,241,0.20)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center"
            }}
          >
            <BriefcaseIcon style={{ width: 24, height: 24, color: "#6366F1" }} />
          </Box>
          <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
            Aucune offre pour l&apos;instant
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 420 }}>
            Sois le premier à publier un stage, une alternance ou un emploi pour la communauté.
          </Typography>
        </Paper>
      ) : (
        offers.map((offer) => (
          <Paper key={offer.id} elevation={0} sx={{ p: 2.5, display: "flex", flexDirection: "column", gap: 1 }}>
            <Box sx={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 1 }}>
              <Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                  {offer.title}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {offer.company}
                  {offer.location ? ` — ${offer.location}` : ""}
                  {offer.country ? `, ${offer.country}` : ""}
                </Typography>
              </Box>
              {myId && offer.posted_by === myId ? (
                <IconButton
                  size="small"
                  aria-label="Supprimer cette offre"
                  onClick={() => handleDelete(offer)}
                  disabled={deletingId === offer.id}
                  sx={{ color: "text.secondary", "&:hover": { color: "error.main" } }}
                >
                  {deletingId === offer.id ? <CircularProgress size={16} /> : <TrashIcon style={{ width: 16, height: 16 }} />}
                </IconButton>
              ) : null}
            </Box>

            <Box sx={{ display: "flex", gap: 0.75, flexWrap: "wrap" }}>
              <Chip
                icon={<MapPinIcon style={{ width: 13, height: 13 }} />}
                label={contractLabel(offer.contract_type)}
                size="small"
                variant="outlined"
                sx={{ fontWeight: 600, fontSize: 12, "& .MuiChip-icon": { color: "inherit" } }}
              />
            </Box>

            <Typography variant="body2" sx={{ fontSize: 13.5, color: "text.secondary" }}>
              {offer.description.length > 220 ? `${offer.description.slice(0, 220)}…` : offer.description}
            </Typography>

            <Box sx={{ display: "flex", justifyContent: "flex-end", mt: 0.5 }}>
              <Button
                variant="outlined"
                size="small"
                onClick={() => handleApply(offer)}
                disabled={applyingId === offer.id}
                startIcon={applyingId === offer.id ? <CircularProgress size={14} /> : null}
                sx={{ textTransform: "none", fontWeight: 700 }}
              >
                Postuler
              </Button>
            </Box>
          </Paper>
        ))
      )}

      <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>Publier une offre</DialogTitle>
        <DialogContent sx={{ display: "flex", flexDirection: "column", gap: 2, pt: 1 }}>
          <TextField
            label="Titre du poste"
            value={form.title}
            onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
            fullWidth
            size="small"
          />
          <TextField
            label="Entreprise"
            value={form.company}
            onChange={(e) => setForm((f) => ({ ...f, company: e.target.value }))}
            fullWidth
            size="small"
          />
          <TextField
            select
            label="Type de contrat"
            value={form.contract_type}
            onChange={(e) => setForm((f) => ({ ...f, contract_type: e.target.value as JobOffer["contract_type"] }))}
            fullWidth
            size="small"
          >
            {CONTRACT_TYPES.map((t) => (
              <MenuItem key={t} value={t}>
                {t}
              </MenuItem>
            ))}
          </TextField>
          <Box sx={{ display: "flex", gap: 2 }}>
            <TextField
              label="Lieu"
              value={form.location}
              onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))}
              fullWidth
              size="small"
            />
            <TextField
              label="Pays"
              value={form.country}
              onChange={(e) => setForm((f) => ({ ...f, country: e.target.value }))}
              fullWidth
              size="small"
            />
          </Box>
          <TextField
            label="Description"
            value={form.description}
            onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
            fullWidth
            required
            multiline
            minRows={5}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDialogOpen(false)} sx={{ textTransform: "none" }}>
            Annuler
          </Button>
          <Button
            variant="contained"
            onClick={handleCreate}
            disabled={submitting || !form.title.trim() || !form.company.trim() || !form.description.trim()}
            sx={{ textTransform: "none", fontWeight: 700, bgcolor: TEAL, "&:hover": { bgcolor: "#0d8f6a" }, boxShadow: "none" }}
          >
            {submitting ? <CircularProgress size={18} sx={{ color: "#fff" }} /> : "Publier"}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
