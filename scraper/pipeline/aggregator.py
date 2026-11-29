"""
Agrégation marché : structured_jobs (+ offre d'origine) → skills_market.

Pour chaque compétence (hard_skills + tools), calcule :
- frequency     : nombre d'offres qui la demandent (une offre compte une fois)
- demand_level  : high / medium / low selon la part des offres qui la demandent
- growth_rate / is_trending : part sur les 30 derniers jours vs part globale
- top_roles     : métiers (titres) qui la demandent le plus
- regions       : pays (codes) où elle est demandée
- domain        : conservé s'il existe déjà, sinon attribué par Groq (une seule requête groupée)

Les compétences déjà présentes (ex. données de départ « Python », normalized_name « python »)
sont reconnues par normalized_name et mises à jour au lieu d'être dupliquées.
"""

from __future__ import annotations

import sys
from pathlib import Path

_ROOT = Path(__file__).resolve().parents[1]
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

import json
import os
import re
import unicodedata
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone

from db import fetch_skills_market, fetch_structured_with_jobs, upsert_skills

DOMAINS = [
    "Data & IA", "Développement", "DevOps & Cloud", "Cybersécurité", "Gestion de projet",
    "Finance & Comptabilité", "Commercial & Marketing", "RH & Administration", "Logistique & Achats",
    "Ingénierie & Technique", "Santé", "Juridique", "Communication", "Langues", "Bureautique", "Autre",
]

# Variantes fréquentes → nom canonique (clé = forme normalisée)
ALIASES = {
    "msexcel": "Excel", "microsoftexcel": "Excel", "excelavance": "Excel",
    "msoffice": "Pack Office", "microsoftoffice": "Pack Office", "suiteoffice": "Pack Office", "packoffice": "Pack Office",
    "word": "Word", "msword": "Word", "powerpoint": "PowerPoint",
    "powerbi": "Power BI", "msproject": "MS Project", "microsoftproject": "MS Project",
    "anglais": "Anglais", "english": "Anglais", "francais": "Français", "french": "Français",
    "sapfi": "SAP", "saperp": "SAP", "sage100": "Sage", "sagesaari": "Sage",
    "gestiondeprojets": "Gestion de projet", "gestiondeprojet": "Gestion de projet", "projectmanagement": "Gestion de projet",
    "comptabilitegenerale": "Comptabilité générale", "js": "JavaScript", "nodejs": "Node.js", "reactjs": "React",
}


def norm_key(name: str) -> str:
    """'Power BI' / 'power-bi' / 'PowerBI' → 'powerbi' (même format que normalized_name des données de départ)."""
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9+#]", "", s)


def _clean_title(t: str) -> str:
    t = re.sub(r"\(.*?\)|\bH/F\b|\bF/H\b|\s[-–|].*$", "", t or "", flags=re.I)
    return re.sub(r"\s+", " ", t).strip(" -:").title()[:60]


def _classify_domains(names: list[str]) -> dict[str, str]:
    """Attribue un domaine aux nouvelles compétences via Groq (best-effort, une requête par 80 noms)."""
    key = (os.environ.get("GROQ_API_KEY") or "").strip()
    if not names or not key:
        return {}
    from groq import Groq

    client = Groq(api_key=key)
    model = (os.environ.get("SCRAPER_GROQ_MODEL") or "openai/gpt-oss-20b").strip()
    out: dict[str, str] = {}
    for i in range(0, len(names), 80):
        chunk = names[i : i + 80]
        try:
            kw = dict(
                model=model,
                temperature=0,
                max_tokens=3000,
                response_format={"type": "json_object"},
                messages=[
                    {
                        "role": "system",
                        "content": "Classe chaque compétence dans UN domaine de cette liste : "
                        + ", ".join(DOMAINS)
                        + '. Réponds en JSON {"<compétence>": "<domaine>", ...} avec les noms exacts.',
                    },
                    {"role": "user", "content": json.dumps(chunk, ensure_ascii=False)},
                ],
            )
            if "gpt-oss" in model:
                kw["reasoning_effort"] = "low"
            data = json.loads(client.chat.completions.create(**kw).choices[0].message.content or "{}")
            out.update({k: v for k, v in data.items() if v in DOMAINS})
        except Exception as e:
            print(f"   ⚠️ classification des domaines ignorée: {e}")
    return out


def run_aggregator(min_jobs: int = 2) -> int:
    rows = fetch_structured_with_jobs()
    if not rows:
        print("📊 Agrégation : aucune offre structurée.")
        return 0

    now = datetime.now(timezone.utc)
    recent_cut = now - timedelta(days=30)
    total = len(rows)
    total_recent = 0

    jobs_by_skill: Counter[str] = Counter()
    recent_by_skill: Counter[str] = Counter()
    spellings: dict[str, Counter[str]] = defaultdict(Counter)
    roles: dict[str, Counter[str]] = defaultdict(Counter)
    countries: dict[str, Counter[str]] = defaultdict(Counter)

    for row in rows:
        job = row.get("raw_jobs") or {}
        created = job.get("created_at")
        try:
            is_recent = bool(created) and datetime.fromisoformat(created.replace("Z", "+00:00")).replace(
                tzinfo=timezone.utc
            ) >= recent_cut
        except ValueError:
            is_recent = False
        total_recent += is_recent

        keys_in_job: set[str] = set()
        for name in (row.get("hard_skills") or []) + (row.get("tools") or []):
            k = norm_key(str(name))
            if len(k) < 1:
                continue
            canonical = ALIASES.get(k)
            if canonical:
                k = norm_key(canonical)
                name = canonical
            spellings[k][str(name).strip()] += 1
            keys_in_job.add(k)

        title = _clean_title(job.get("title") or "")
        for k in keys_in_job:
            jobs_by_skill[k] += 1
            recent_by_skill[k] += is_recent
            if title:
                roles[k][title] += 1
            if job.get("country"):
                countries[k][job["country"]] += 1

    existing = {r["normalized_name"]: r for r in fetch_skills_market() if r.get("normalized_name")}
    existing_by_skill_key = {norm_key(r["skill"]): r for r in existing.values()}

    selected = [k for k, n in jobs_by_skill.items() if n >= min_jobs or k in existing or k in existing_by_skill_key]
    def _display(k: str) -> str:
        name = spellings[k].most_common(1)[0][0]
        return name[0].upper() + name[1:] if name.islower() else name

    new_names = [_display(k) for k in selected if k not in existing and k not in existing_by_skill_key]
    domains = _classify_domains(new_names)

    payload = []
    for k in selected:
        n = jobs_by_skill[k]
        share = n / total
        recent_share = (recent_by_skill[k] / total_recent) if total_recent else 0.0
        demand = "high" if share >= 0.10 else "medium" if share >= 0.03 else "low"
        growth = ((recent_share - share) / share * 100) if share and total_recent >= 20 else None
        prev = existing.get(k) or existing_by_skill_key.get(k)
        display = prev["skill"] if prev else spellings[k].most_common(1)[0][0]
        if display.islower():
            display = display[0].upper() + display[1:]  # « contrôle interne » → « Contrôle interne »
        payload.append(
            {
                "skill": display,
                "normalized_name": prev["normalized_name"] if prev else k,
                "domain": (prev or {}).get("domain") or domains.get(display) or "Autre",
                "frequency": n,
                "demand_level": demand,
                "growth_rate": (f"{growth:+.0f}%" if growth is not None else None),
                "top_roles": [r for r, _ in roles[k].most_common(3)] or None,
                "regions": [c for c, _ in countries[k].most_common(5)] or None,
                "is_trending": bool(growth is not None and growth >= 30 and recent_by_skill[k] >= 3),
                "last_updated": now.isoformat(),
            }
        )

    # Deux noms différents ne doivent jamais partager le même normalized_name (contrainte UNIQUE)
    seen_norm: set[str] = set()
    payload = [p for p in payload if not (p["normalized_name"] in seen_norm or seen_norm.add(p["normalized_name"]))]

    upsert_skills(payload)
    top = sorted(payload, key=lambda p: -p["frequency"])[:10]
    print(f"\n📊 Agrégation : {total} offres analysées, {len(payload)} compétences mises à jour")
    for p in top:
        print(f"   {p['frequency']:>4}  {p['skill'][:30]:<30} {p['demand_level']:<6} {p['domain']}")
    return len(payload)


if __name__ == "__main__":
    run_aggregator()
