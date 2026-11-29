"""
Accès Supabase (clé service_role) pour le pipeline de scraping :
raw_jobs → structured_jobs → skills_market, + journal scraper_runs.
"""

from __future__ import annotations

import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Optional

from dotenv import load_dotenv
from supabase import Client, create_client

# .env : scraper/.env s'il existe, sinon celui de la racine du repo (partagé avec back/ et llm/).
_HERE = Path(__file__).resolve().parent
load_dotenv(_HERE / ".env")
load_dotenv(_HERE.parent / ".env")

_client: Optional[Client] = None

# Valeurs autorisées par les contraintes CHECK de schema.sql (raw_jobs).
ALLOWED_COUNTRIES = {
    "BF", "SN", "CI", "ML", "TG", "BJ", "GN", "NE", "MR", "MA", "DZ", "TN", "CM", "GH", "NG", "REMOTE",
}
ALLOWED_REGIONS = {
    "Afrique_Ouest", "Maghreb", "Afrique_Centrale", "Afrique_Est", "Global_Remote", "Afrique_francophone",
}


def get_client() -> Client:
    global _client
    if _client is None:
        url = (os.environ.get("SUPABASE_URL") or "").strip()
        url = re.sub(r"/(rest|auth)/v1/?.*$", "", url).rstrip("/")
        key = (os.environ.get("SUPABASE_SERVICE_KEY") or os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
        if not url or not key:
            raise RuntimeError("SUPABASE_URL et SUPABASE_SERVICE_KEY doivent être définis (.env à la racine du repo).")
        _client = create_client(url, key)
    return _client


def _chunks(items: list, size: int) -> Iterable[list]:
    for i in range(0, len(items), size):
        yield items[i : i + size]


# ---------------------------------------------------------------- raw_jobs

def known_urls(urls: list[str]) -> set[str]:
    """URLs déjà présentes dans raw_jobs (une requête par tranche de 100)."""
    found: set[str] = set()
    client = get_client()
    for chunk in _chunks(list(dict.fromkeys(urls)), 100):
        res = client.table("raw_jobs").select("url").in_("url", chunk).execute()
        found.update(r["url"] for r in (res.data or []))
    return found


def sanitize_job(job: dict) -> dict:
    """Aligne une offre sur les contraintes de la table (pays/région autorisés, longueurs)."""
    out = {k: v for k, v in job.items() if v not in (None, "")}
    if out.get("country") not in ALLOWED_COUNTRIES:
        out.pop("country", None)
    if out.get("region") not in ALLOWED_REGIONS:
        out["region"] = "Afrique_francophone"
    for k, n in (("title", 500), ("company", 300), ("location", 300), ("raw_description", 12000)):
        if isinstance(out.get(k), str):
            out[k] = out[k][:n]
    return out


def insert_jobs(jobs: list[dict]) -> int:
    """Insère des offres en lot ; ignore silencieusement les URLs déjà présentes. Retourne le nb inséré."""
    if not jobs:
        return 0
    client = get_client()
    payload = [sanitize_job(j) for j in jobs]
    inserted = 0
    for chunk in _chunks(payload, 50):
        res = client.table("raw_jobs").upsert(chunk, on_conflict="url", ignore_duplicates=True).execute()
        inserted += len(res.data or [])
    return inserted


def get_pending_jobs(limit: int = 50) -> list[dict[str, Any]]:
    res = (
        get_client()
        .table("raw_jobs")
        .select("id,title,company,location,country,raw_description,contract_type,sector")
        .eq("processed", False)
        .order("created_at")
        .limit(limit)
        .execute()
    )
    return list(res.data or [])


def count_pending() -> int:
    res = get_client().table("raw_jobs").select("id", count="exact", head=True).eq("processed", False).execute()
    return int(res.count or 0)


def mark_processed(job_id: str, extra: Optional[dict] = None) -> None:
    payload: dict[str, Any] = {"processed": True}
    if extra:
        payload.update({k: v for k, v in extra.items() if v})
    get_client().table("raw_jobs").update(payload).eq("id", job_id).execute()


def delete_structured(raw_job_id: str) -> None:
    get_client().table("structured_jobs").delete().eq("raw_job_id", raw_job_id).execute()


def insert_structured(data: dict) -> None:
    get_client().table("structured_jobs").insert(data).execute()


# ---------------------------------------------------------------- agrégation

def fetch_structured_with_jobs() -> list[dict[str, Any]]:
    """structured_jobs + titre/pays/secteur/date de l'offre d'origine (pagination par 1000)."""
    client = get_client()
    out: list[dict[str, Any]] = []
    offset = 0
    while True:
        res = (
            client.table("structured_jobs")
            .select("hard_skills,tools,raw_jobs(title,country,sector,created_at)")
            .range(offset, offset + 999)
            .execute()
        )
        chunk = res.data or []
        out.extend(chunk)
        if len(chunk) < 1000:
            return out
        offset += 1000


def fetch_skills_market() -> list[dict[str, Any]]:
    res = get_client().table("skills_market").select("skill,normalized_name,domain").execute()
    return list(res.data or [])


def upsert_skills(rows: list[dict]) -> None:
    client = get_client()
    for chunk in _chunks(rows, 200):
        client.table("skills_market").upsert(chunk, on_conflict="skill").execute()


# ---------------------------------------------------------------- scraper_runs

def log_scraper_run(source: str, run_by: str) -> Optional[str]:
    try:
        res = (
            get_client()
            .table("scraper_runs")
            .insert({"source": source, "run_by": run_by, "status": "running"})
            .execute()
        )
        return str(res.data[0]["id"]) if res.data else None
    except Exception as e:  # le journal ne doit jamais bloquer le scraping
        print(f"⚠️ scraper_runs indisponible: {e}")
        return None


def close_scraper_run(
    run_id: Optional[str],
    *,
    found: int,
    inserted: int,
    skipped: int,
    status: str,
    error: Optional[str] = None,
) -> None:
    if not run_id:
        return
    try:
        get_client().table("scraper_runs").update(
            {
                "jobs_found": found,
                "jobs_inserted": inserted,
                "jobs_skipped": skipped,
                "status": status,
                "error_message": (error or None) and error[:2000],
                "finished_at": datetime.now(timezone.utc).isoformat(),
            }
        ).eq("id", run_id).execute()
    except Exception as e:
        print(f"⚠️ scraper_runs non mis à jour: {e}")
