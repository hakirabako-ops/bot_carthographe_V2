# bot_cartographe (ApexAI)

## Prérequis
- Node.js 20+ et npm
- Python 3.11+
- Un projet Supabase avec le schéma `schema.sql` appliqué puis `migration_v2.sql` (SQL Editor → coller → Run)
- Optionnel : `tectonic` (génération PDF des CV/lettres)

## Configuration
```bash
cp .env.example .env                 # back + llm
cp front/.env.example front/.env.local
```
Remplir au minimum `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `JWT_ACCESS_SECRET`, `GROQ_API_KEY`.

## Lancement (3 terminaux)
```bash
# 1. Back (port 8090)
cd back && npm install && npm run dev

# 2. LLM (port 8007)
cd llm && python3 -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt && python main.py

# 3. Front (port 3000)
cd front && npm install && npm run dev
```
Ouvrir http://localhost:3000.

Au démarrage, le back doit afficher `[supabase] connected ✅` et `[demo] ...`.
Si ce n'est pas le cas, la clé ou l'URL Supabase est fausse.

## En production
- Front : définir `NEXT_PUBLIC_BACKEND_URL` (URL publique du back) **avant** le build, et `LLM_SERVICE_URL`.
- Back : `NODE_ENV=production`, `FRONTEND_ORIGINS=https://ton-front`.
  Front et back sur des domaines différents → le cookie `SameSite=Lax` n'est pas envoyé, mais le token
  Bearer (localStorage) suffit.

Le dossier `llm-back/` est inutilisé (pas de `server.js`) : le service LLM actif est `llm/`.
