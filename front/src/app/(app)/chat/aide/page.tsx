"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import Accordion from "@mui/material/Accordion";
import AccordionDetails from "@mui/material/AccordionDetails";
import AccordionSummary from "@mui/material/AccordionSummary";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import InputAdornment from "@mui/material/InputAdornment";
import Paper from "@mui/material/Paper";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { alpha } from "@mui/material/styles";
import {
  ArrowRightIcon,
  BriefcaseIcon,
  ChartBarIcon,
  ChatBubbleLeftRightIcon,
  ChevronDownIcon,
  DocumentMagnifyingGlassIcon,
  MagnifyingGlassIcon,
  MapIcon
} from "@heroicons/react/24/outline";
import { ADMIN_EMAIL } from "@/lib/adminConfig";

const FEATURES = [
  {
    icon: DocumentMagnifyingGlassIcon,
    title: "Analyse CV",
    text: "Importe ton CV : Apex repère tes compétences et les compare à ce que demandent les recruteurs.",
    href: "/chat/analyse-cv"
  },
  {
    icon: BriefcaseIcon,
    title: "Offres d'emploi",
    text: "Offres collectées sur les sites d'emploi d'Afrique de l'Ouest, et celles publiées par la communauté.",
    href: "/chat/offres-emploi"
  },
  {
    icon: ChatBubbleLeftRightIcon,
    title: "Chat avec Apex",
    text: "Pose tes questions, prépare une candidature, génère un CV et une lettre adaptés à une offre.",
    href: "/chat"
  },
  {
    icon: MapIcon,
    title: "Progression",
    text: "Un plan de formation sur mesure pour combler les compétences qui te manquent.",
    href: "/chat/progression"
  },
  {
    icon: ChartBarIcon,
    title: "Tendances marché",
    text: "Les compétences, pays et secteurs qui recrutent le plus en ce moment.",
    href: "/chat/tendances-marche"
  }
];

const FAQ: { q: string; a: string; tags: string }[] = [
  {
    q: "Quels formats de CV sont acceptés ?",
    a: "PDF (recommandé) ou image (JPG, PNG, WebP), 5 Mo maximum. Les CV en français, en anglais et au format Europass sont pris en charge. Un PDF exporté depuis Word ou Google Docs donne les meilleurs résultats ; un scan flou peut être mal lu.",
    tags: "pdf image europass anglais format upload importer"
  },
  {
    q: "Comment préparer une candidature à une offre ?",
    a: "Dans « Offres d'emploi », clique sur « Préparer ma candidature ». Apex compare ton CV à l'offre (score, points forts, lacunes) puis te propose un CV et une lettre de motivation adaptés, en français et en anglais, à télécharger en PDF. Pour postuler réellement, utilise « Voir l'offre » qui ouvre l'annonce sur le site d'origine.",
    tags: "postuler candidature lettre motivation cv pdf offre matching"
  },
  {
    q: "D'où viennent les offres et les tendances du marché ?",
    a: "Elles sont collectées automatiquement sur des sites d'emploi d'Afrique de l'Ouest (senjob.com, emploi.ci), puis analysées par l'IA pour en extraire les compétences demandées. Les chiffres sont indicatifs et mis à jour régulièrement.",
    tags: "source scraper tendances données marché sites"
  },
  {
    q: "Apex me répond « très sollicité, patiente une minute ». Pourquoi ?",
    a: "L'IA utilisée a une limite de volume par minute. Si plusieurs longues demandes s'enchaînent (analyse de CV, génération de documents…), il faut attendre environ une minute avant de renvoyer ton message. Rien n'est perdu.",
    tags: "erreur limite quota lent sollicité attendre"
  },
  {
    q: "Le PDF de mon CV ou de ma lettre ne se télécharge pas.",
    a: "Vérifie que ton navigateur n'a pas bloqué le téléchargement, puis réessaie. Si ton CV ne contient ni e-mail ni téléphone, Apex te les demandera avant de générer les documents : réponds-lui dans le chat.",
    tags: "pdf télécharger téléchargement lettre cv bloqué"
  },
  {
    q: "Mes données sont-elles privées ?",
    a: "Ton CV et ton profil ne sont visibles que par toi. Ils servent uniquement à personnaliser les réponses d'Apex et tes documents. Les offres que tu publies dans l'onglet Communauté sont visibles par tous les utilisateurs.",
    tags: "confidentialité données privées sécurité rgpd"
  },
  {
    q: "Comment modifier mon profil ou mes coordonnées ?",
    a: "Dans « Paramètres » : poste visé, pays, secteur, téléphone, LinkedIn, portfolio. Ces informations sont reprises dans tes CV et lettres générés.",
    tags: "profil paramètres téléphone linkedin modifier"
  },
  {
    q: "Comment publier une offre pour la communauté ?",
    a: "Dans « Offres d'emploi », onglet Communauté, clique sur « Publier une offre ». Tu peux supprimer à tout moment les offres que tu as publiées.",
    tags: "publier offre communauté recruteur supprimer"
  }
];

function fold(s: string) {
  return s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

export default function AidePage() {
  const router = useRouter();
  const [search, setSearch] = React.useState("");
  const [open, setOpen] = React.useState<string | false>(FAQ[0].q);

  const q = fold(search.trim());
  const faq = q ? FAQ.filter((f) => fold(`${f.q} ${f.a} ${f.tags}`).includes(q)) : FAQ;

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 3, maxWidth: 900, mx: "auto", pb: 6 }}>
      <Box>
        <Typography variant="h6" sx={{ fontWeight: 800 }}>
          Centre d&apos;aide
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Tout ce qu&apos;il faut savoir pour tirer le meilleur d&apos;Apex.
        </Typography>
      </Box>

      {/* Fonctionnalités */}
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr", md: "repeat(3, 1fr)" }, gap: 1.5 }}>
        {FEATURES.map((f) => (
          <Paper
            key={f.title}
            elevation={0}
            component="button"
            onClick={() => router.push(f.href)}
            sx={(t) => ({
              p: 2,
              borderRadius: 3,
              textAlign: "left",
              font: "inherit",
              color: "inherit",
              cursor: "pointer",
              display: "flex",
              flexDirection: "column",
              gap: 0.75,
              transition: "border-color .15s, transform .15s",
              "&:hover": { borderColor: t.palette.primary.main, transform: "translateY(-1px)" },
              "&:focus-visible": { outline: `2px solid ${t.palette.primary.main}`, outlineOffset: 2 }
            })}
          >
            <Box
              sx={(t) => ({
                width: 36,
                height: 36,
                borderRadius: "10px",
                display: "grid",
                placeItems: "center",
                color: t.palette.primary.main,
                bgcolor: alpha(t.palette.primary.main, 0.1)
              })}
            >
              <f.icon style={{ width: 20, height: 20 }} />
            </Box>
            <Typography variant="subtitle2" sx={{ fontWeight: 800, display: "flex", alignItems: "center", gap: 0.5 }}>
              {f.title}
              <ArrowRightIcon style={{ width: 13, height: 13 }} />
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ fontSize: 13 }}>
              {f.text}
            </Typography>
          </Paper>
        ))}
      </Box>

      {/* FAQ */}
      <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
        <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 2, flexWrap: "wrap" }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
            Questions fréquentes
          </Typography>
          <TextField
            placeholder="Rechercher : PDF, offre, données…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            sx={{ width: { xs: "100%", sm: 300 } }}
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
        </Box>

        {faq.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            Aucune réponse pour « {search} ». Pose directement ta question à Apex dans le chat.
          </Typography>
        ) : (
          <Box>
            {faq.map((f) => (
              <Accordion
                key={f.q}
                disableGutters
                elevation={0}
                expanded={q ? true : open === f.q}
                onChange={(_, exp) => setOpen(exp ? f.q : false)}
                sx={{ "&:before": { display: "none" }, mb: 1, borderRadius: "12px !important", overflow: "hidden" }}
              >
                <AccordionSummary expandIcon={<ChevronDownIcon style={{ width: 18, height: 18 }} />}>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    {f.q}
                  </Typography>
                </AccordionSummary>
                <AccordionDetails sx={{ pt: 0 }}>
                  <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.7 }}>
                    {f.a}
                  </Typography>
                </AccordionDetails>
              </Accordion>
            ))}
          </Box>
        )}
      </Box>

      {/* Contact */}
      <Paper
        elevation={0}
        sx={(t) => ({
          p: { xs: 2.5, sm: 3 },
          borderRadius: 3,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 2,
          flexWrap: "wrap",
          bgcolor: alpha(t.palette.primary.main, 0.06),
          borderColor: alpha(t.palette.primary.main, 0.25)
        })}
      >
        <Box>
          <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
            Tu n&apos;as pas trouvé ta réponse ?
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Pose ta question à Apex
            {ADMIN_EMAIL ? (
              <>
                {" "}
                ou écris à l&apos;équipe : <strong>{ADMIN_EMAIL}</strong>
              </>
            ) : null}
            .
          </Typography>
        </Box>
        <Button
          variant="contained"
          endIcon={<ArrowRightIcon style={{ width: 16, height: 16 }} />}
          onClick={() => router.push("/chat")}
          sx={{ textTransform: "none", fontWeight: 700 }}
        >
          Discuter avec Apex
        </Button>
      </Paper>
    </Box>
  );
}
