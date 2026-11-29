# Mise en ligne d'ApexAI

Architecture en production :

```
Navigateur ──► Vercel (front Next.js)
                 ├─ /backend/*  ──► Render « apex-back »  (Express)  ──► Supabase
                 └─ /api/llm/*  ──► Render « apex-llm »   (Flask, Docker) ──► Groq, Supabase
GitHub Actions « Scraper hebdomadaire » (lundi 6h) ──► senjob / emploi.ci ──► Supabase
```

Le navigateur ne parle qu'au front. Le front vérifie la connexion de l'utilisateur avant
chaque appel au service IA, et lui transmet un secret partagé (`LLM_INTERNAL_SECRET`).

---

## 1. Supabase — sécurité (une seule fois)

SQL Editor → coller et exécuter **`security_rls.sql`**.
La dernière requête doit renvoyer **0 ligne**.

> Sans cette étape, n'importe qui peut lire les CV et profils avec la clé publique de Supabase.

## 2. Mettre le code sur GitHub

```bash
cd ~/Apex/bot_cartographe-main
git init
git add .
git status          # vérifier qu'AUCUN fichier .env n'apparaît
git commit -m "ApexAI : version de production"
```

Créer un dépôt **privé** sur GitHub, puis :

```bash
git remote add origin https://github.com/<ton-compte>/apex-ai.git
git branch -M main
git push -u origin main
```

## 3. Render — back et service IA (offre gratuite)

1. render.com → **New → Blueprint** → choisir le dépôt. Render lit `render.yaml` et crée les 2 services
   en offre **Free** (aucune carte bancaire nécessaire). Donner un nom au Blueprint (ex. `apex-ai`).
2. Renseigner les valeurs demandées (celles de ton `.env`) :

| Variable | apex-back | apex-llm |
|---|:-:|:-:|
| `SUPABASE_URL` | ✓ | ✓ |
| `SUPABASE_SERVICE_KEY` | ✓ | ✓ |
| `GROQ_API_KEY` | | ✓ |
| `TAVILY_API_KEY` | | ✓ |
| `LLM_INTERNAL_SECRET` | | ✓ |
| `FRONTEND_ORIGINS` (URL Vercel) | ✓ | |
| `ADMIN_EMAIL` | ✓ | |

3. Noter les URL publiques des services, par ex. `https://apex-back.onrender.com` et `https://apex-llm.onrender.com`.

> La première construction d'`apex-llm` est longue (installation de TeX Live). Elle compile un CV
> d'exemple : si elle échoue, la génération de PDF est cassée — regarder le journal de construction.

## 3 bis. GitHub Actions — scraper hebdomadaire (gratuit)

Le fichier `.github/workflows/scraper.yml` lance le scraper chaque lundi à 6h (UTC).

1. GitHub → ton dépôt → **Settings → Secrets and variables → Actions → New repository secret** :
   `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `GROQ_API_KEY` (mêmes valeurs que ton `.env`).
2. Onglet **Actions** → « Scraper hebdomadaire » → **Run workflow** pour un premier passage manuel.

## 4. Vercel — front

1. vercel.com → **Add New → Project** → même dépôt → **Root Directory : `front`**.
2. Variables d'environnement (**avant** le premier déploiement) :

| Variable | Valeur |
|---|---|
| `BACKEND_INTERNAL_URL` | URL de `apex-back` |
| `LLM_SERVICE_URL` | URL de `apex-llm` |
| `LLM_INTERNAL_SECRET` | **même valeur** que sur `apex-llm` |
| `NEXT_PUBLIC_ADMIN_EMAIL` | ton email admin |

Laisser `NEXT_PUBLIC_BACKEND_URL` **vide** (le front relaie `/backend/*`).

3. Déployer, puis reporter l'URL Vercel dans `FRONTEND_ORIGINS` sur `apex-back`.

## 5. Vérifications après déploiement

- [ ] Inscription, connexion, déconnexion
- [ ] Chat : Apex répond
- [ ] Analyse CV : compétences détectées
- [ ] Offres : l'onglet « Offres du marché » est rempli (1ʳᵉ fois : GitHub → Actions → Scraper hebdomadaire → *Run workflow*)
- [ ] Préparer une candidature → télécharger CV et lettre en PDF
- [ ] Sécurité : `https://<apex-llm>/chat` appelé directement répond **403**

## Bon à savoir

- **Offre gratuite Render** : chaque service se met en **veille après 15 min sans visite** ; la visite suivante
  attend ~1 min le réveil (le chat semblera lent la première fois). 512 Mo de mémoire par service.
  Pour un lancement public sans attente, passer `apex-back` et `apex-llm` en plan *Starter* (~7 $/mois chacun).

- **Groq gratuit** : ~8 000 tokens/minute → un ou deux utilisateurs actifs à la fois. Pour un vrai lancement,
  passer au *Dev Tier* et augmenter `GROQ_TPM_LIMIT` sur `apex-llm`.
- **Emails** : l'inscription ne vérifie pas l'adresse (`DEV_BYPASS_EMAIL_SIGNUP=1`). Pour l'exiger, configurer
  l'envoi d'emails (SMTP) dans Supabase, puis `DEV_BYPASS_EMAIL_SIGNUP=0` et `REQUIRE_EMAIL_CONFIRMATION=1`.
- **Limites intégrées** : 8 tentatives de connexion / 15 min par compte, 20 imports de fichiers / h,
  20 messages IA / 10 min par utilisateur.
- **Secrets** : ne jamais committer `.env` ni `front/.env.local` (déjà dans `.gitignore`).
