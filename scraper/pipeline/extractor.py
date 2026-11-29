"""
Extraction structurée : lit les raw_jobs non traités, demande à Groq (même clé que llm/)
les compétences au format JSON, insère structured_jobs et complète raw_jobs (secteur, contrat).

- Erreur passagère (quota, réseau) → l'offre reste « non traitée » et sera reprise au prochain run.
- Réponse inexploitable → l'offre est marquée traitée (sinon elle bloquerait la file indéfiniment).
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
import time
from typing import Any, Optional

from groq import Groq, RateLimitError, APIConnectionError, APIStatusError

from db import count_pending, delete_structured, get_pending_jobs, insert_structured, mark_processed

MODEL = (os.environ.get("SCRAPER_GROQ_MODEL") or "openai/gpt-oss-20b").strip()

SYSTEM = """Tu extrais les exigences d'une offre d'emploi d'Afrique francophone.
Réponds UNIQUEMENT par un objet JSON avec ces clés :
- hard_skills : compétences techniques/métier (ex. "Comptabilité générale", "Gestion de projet", "Python", "SQL")
- tools : logiciels et outils nommés (ex. "Excel", "SAGE", "Jira", "Power BI", "AutoCAD")
- soft_skills : qualités comportementales (ex. "Communication", "Rigueur", "Travail en équipe")
- certifications : certifications exigées (ex. "PMP", "ISTQB")
- languages : langues exigées (ex. "Anglais")
- experience_years : texte court ou null (ex. "2-5 ans")
- education_level : texte court ou null (ex. "Bac+5")
- contract_type : "CDI", "CDD", "Stage", "Alternance", "Freelance", "Consultance" ou null
- sector : secteur d'activité en 1-3 mots (ex. "Banque", "Télécoms", "BTP", "ONG", "Santé") ou null
Règles : noms courts et canoniques (1-4 mots, majuscule initiale, pas de phrases), pas de doublons,
maximum 12 éléments par liste, [] si rien. N'invente rien qui ne figure pas dans l'offre."""


def _client() -> Groq:
    key = (os.environ.get("GROQ_API_KEY") or "").strip()
    if not key:
        raise RuntimeError("GROQ_API_KEY manquant dans le .env (racine du repo).")
    return Groq(api_key=key, max_retries=0)


def _parse(text: str) -> dict[str, Any]:
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", (text or "").strip())
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        m = re.search(r"\{[\s\S]*\}", text)
        if not m:
            raise
        return json.loads(m.group(0))


def _str_list(v: Any, n: int = 12) -> list[str]:
    if not isinstance(v, list):
        return []
    out, seen = [], set()
    for x in v:
        s = re.sub(r"\s+", " ", str(x)).strip(" .;-")
        if 1 < len(s) <= 60 and s.lower() not in seen:
            seen.add(s.lower())
            out.append(s)
    return out[:n]


def _call(client: Groq, user: str) -> str:
    kw: dict[str, Any] = dict(
        model=MODEL,
        messages=[{"role": "system", "content": SYSTEM}, {"role": "user", "content": user}],
        temperature=0,
        max_tokens=1500,
        response_format={"type": "json_object"},
    )
    if "gpt-oss" in MODEL:
        kw["reasoning_effort"] = "low"
    return client.chat.completions.create(**kw).choices[0].message.content or ""


def run_extractor(max_jobs: int = 300, batch: int = 25) -> int:
    """Traite jusqu'à `max_jobs` offres en attente. Retourne le nombre traité avec succès."""
    pending_total = count_pending()
    if not pending_total:
        print("🧠 Extraction : aucune offre en attente.")
        return 0
    print(f"\n🧠 Extraction ({MODEL}) : {pending_total} offres en attente, max {max_jobs} ce run")
    client = _client()
    done = failed_transient = 0
    skip_ids: set[str] = set()

    while done + failed_transient < max_jobs:
        jobs = [j for j in get_pending_jobs(limit=batch + len(skip_ids)) if j["id"] not in skip_ids][:batch]
        if not jobs:
            break
        for job in jobs:
            jid = job["id"]
            user = (
                f"Titre : {job.get('title')}\nEntreprise : {job.get('company') or '-'}\n"
                f"Lieu : {job.get('location') or '-'}\nContrat : {job.get('contract_type') or '-'}\n\n"
                f"Offre :\n{(job.get('raw_description') or '')[:6000]}"
            )
            data: Optional[dict] = None
            for attempt in range(4):
                try:
                    data = _parse(_call(client, user))
                    break
                except RateLimitError as e:
                    wait = float(getattr(e, "response", None) and e.response.headers.get("retry-after") or 0) or 15 * (attempt + 1)
                    print(f"   ⏸ quota Groq — pause {wait:.0f}s")
                    time.sleep(min(wait, 90))
                except (APIConnectionError,) as e:
                    time.sleep(5 * (attempt + 1))
                except APIStatusError as e:
                    if e.status_code >= 500:
                        time.sleep(5 * (attempt + 1))
                        continue
                    print(f"   ⚠️ {jid}: Groq {e.status_code} — offre ignorée")
                    data = {}
                    break
                except (json.JSONDecodeError, ValueError, TypeError):
                    data = {}
                    break

            if data is None:  # erreur passagère persistante → on réessaiera au prochain run
                failed_transient += 1
                skip_ids.add(jid)
                continue

            # Si un run précédent a été interrompu entre l'insertion et mark_processed, on évite le doublon.
            delete_structured(jid)
            insert_structured(
                {
                    "raw_job_id": jid,
                    "hard_skills": _str_list(data.get("hard_skills")) + _str_list(data.get("languages"), 4),
                    "soft_skills": _str_list(data.get("soft_skills")),
                    "tools": _str_list(data.get("tools")),
                    "certifications": _str_list(data.get("certifications"), 6),
                    "experience_years": (str(data.get("experience_years"))[:60] if data.get("experience_years") else None),
                    "education_level": (str(data.get("education_level"))[:60] if data.get("education_level") else None),
                    "extracted_by": f"groq:{MODEL}",
                }
            )
            mark_processed(
                jid,
                {
                    "sector": (str(data.get("sector"))[:60] if data.get("sector") and not job.get("sector") else None),
                    "contract_type": (
                        str(data.get("contract_type"))[:40] if data.get("contract_type") and not job.get("contract_type") else None
                    ),
                },
            )
            done += 1
            n = len(_str_list(data.get("hard_skills"))) + len(_str_list(data.get("tools")))
            print(f"   ✅ [{done}] {(job.get('title') or '')[:50]} → {n} compétences/outils")

    print(f"🧠 Extraction terminée : {done} traitées, {failed_transient} à reprendre, {count_pending()} restantes")
    return done


if __name__ == "__main__":
    run_extractor(max_jobs=int(sys.argv[1]) if len(sys.argv) > 1 else 300)
