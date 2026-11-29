# Scraper Cartographe

Récupère les offres d'emploi d'Afrique de l'Ouest, en extrait les compétences avec Groq
et met à jour les statistiques du marché (`skills_market`) utilisées par le chat.

```
sites (senjob, emploi.ci) ─► raw_jobs ─► Groq ─► structured_jobs ─► agrégation ─► skills_market
```

## Installation (une fois)

```bash
cd ~/Apex/bot_cartographe-main/scraper
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

Utilise le `.env` de la racine du repo (`SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `GROQ_API_KEY`).
Optionnel : `SCRAPER_GROQ_MODEL` (défaut `openai/gpt-oss-20b`).

## Utilisation

```bash
.venv/bin/python run_all.py                          # run complet (incrémental)
.venv/bin/python run_all.py --dry-run --max-pages 1  # aperçu, n'écrit rien
.venv/bin/python run_all.py --sources senjob         # un seul site
.venv/bin/python run_all.py --max-pages 2 --max-extract 30   # test rapide
.venv/bin/python run_all.py --schedule               # chaque lundi 6h (laisser tourner)
```

## Sources

| Site | Couverture | Notes |
|---|---|---|
| senjob.com | SN, CI, BF, ML, TG, BJ, GN, NE | pays lu sur chaque fiche |
| emploi.ci | Côte d'Ivoire (~500 offres) | protégé par Cloudflare : 3 s entre requêtes, cartes de liste uniquement |

Les anciens scrapers (afrique-it, cdemploi, emploi.bf, malivore, talent.com, rapport WEF) sont dans
`sites/_archive/` : sites fermés, redirigés vers du spam ou bloquant les robots.

## Fonctionnement

- **Incrémental** : seules les offres inconnues sont téléchargées ; arrêt après 2 pages sans nouveauté.
- **Poli** : délai entre requêtes, pauses sur 429/503, pas de contournement des protections anti-robot.
- **Robuste** : une erreur Groq passagère laisse l'offre en attente pour le run suivant.
- **Suivi** : chaque run est journalisé dans `scraper_runs` (`completed`, `partial`, `blocked`, `error`).

## Ajouter un site

Créer `sites/<nom>.py` avec `list_url(page)`, `parse_list(soup, url)`, `parse_detail(soup, job)` et un
`SPEC = SiteSpec(...)` (voir `sites/senjob.py`), puis l'ajouter à `SITES` dans `run_all.py`.
La valeur `source` doit figurer dans la contrainte `check_source` de `schema.sql`.
