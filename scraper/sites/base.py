"""
Moteur commun des scrapers de sites d'offres.

Chaque site fournit :
  - SOURCE        : valeur autorisée par la contrainte raw_jobs.source (schema.sql)
  - list_url(p)   : URL de la page de liste n° p (p commence à 1)
  - parse_list()  : cartes d'offres de la page de liste (dict avec au moins url + title)
  - parse_detail(): complète une offre à partir de sa fiche (description, contrat, lieu…)

Le moteur est incrémental : il ne télécharge que les fiches inconnues et s'arrête
après `stop_after_known_pages` pages consécutives sans nouvelle offre.
"""

from __future__ import annotations

import traceback
from dataclasses import dataclass, field
from datetime import date
from typing import Callable, Optional

from bs4 import BeautifulSoup

from db import close_scraper_run, insert_jobs, known_urls, log_scraper_run
from utils import Http


@dataclass
class SiteSpec:
    source: str
    list_url: Callable[[int], str]
    parse_list: Callable[[BeautifulSoup, str], list[dict]]
    parse_detail: Callable[[BeautifulSoup, dict], dict]
    max_pages: int = 50
    delay: float = 1.0
    fetch_details: bool = True  # False : la carte de liste suffit (1 requête pour toute une page)


@dataclass
class RunStats:
    found: int = 0
    inserted: int = 0
    skipped: int = 0
    errors: list[str] = field(default_factory=list)


def run_site(
    spec: SiteSpec,
    run_by: str,
    *,
    max_pages: Optional[int] = None,
    max_new: Optional[int] = None,
    stop_after_known_pages: int = 2,
    dry_run: bool = False,
) -> RunStats:
    http = Http(delay=spec.delay)
    stats = RunStats()
    run_id = None if dry_run else log_scraper_run(spec.source, run_by)
    status, err = "completed", None
    pages_without_new = 0
    seen: set[str] = set()
    limit_pages = max_pages or spec.max_pages
    print(f"\n🌐 {spec.source} — jusqu'à {limit_pages} pages")

    try:
        for page in range(1, limit_pages + 1):
            url = spec.list_url(page)
            soup = http.soup(url)
            if soup is None:
                print(f"   page {page}: inaccessible (site hors ligne ou protection anti-robot) — arrêt, réessai au prochain run")
                if page == 1:
                    status, err = "blocked", f"Liste inaccessible : {url}"
                break
            cards = [c for c in spec.parse_list(soup, url) if c.get("url") and c["url"] not in seen]
            if not cards:
                print(f"   page {page}: aucune offre — fin de la pagination")
                break
            seen.update(c["url"] for c in cards)
            stats.found += len(cards)

            already = set() if dry_run else known_urls([c["url"] for c in cards])
            new_cards = [c for c in cards if c["url"] not in already]
            stats.skipped += len(cards) - len(new_cards)
            print(f"   page {page}: {len(cards)} offres, {len(new_cards)} nouvelles")

            if not new_cards:
                pages_without_new += 1
                if pages_without_new >= stop_after_known_pages:
                    print("   ✔ déjà à jour — arrêt (mode incrémental)")
                    break
                continue
            pages_without_new = 0

            batch: list[dict] = []
            for card in new_cards:
                detail = http.soup(card["url"]) if spec.fetch_details else None
                job = dict(card)
                if detail is not None:
                    try:
                        job = spec.parse_detail(detail, job)
                    except Exception as e:  # une fiche mal formée ne doit pas arrêter le site
                        stats.errors.append(f"{card['url']}: {e}")
                job.setdefault("raw_description", job.get("summary") or job["title"])
                job.pop("summary", None)
                job.update({"source": spec.source, "scraped_by": run_by})
                job.setdefault("date_posted", str(date.today()))
                batch.append(job)
                if max_new and stats.inserted + len(batch) >= max_new:
                    break

            if dry_run:
                for j in batch[:3]:
                    print("   ·", {k: (str(v)[:70] if v else v) for k, v in j.items()})
                stats.inserted += len(batch)
            else:
                n = insert_jobs(batch)
                stats.inserted += n
                stats.skipped += len(batch) - n
                print(f"   ✅ {n} offres enregistrées (total {stats.inserted})")

            if max_new and stats.inserted >= max_new:
                print(f"   ⏹ limite de {max_new} nouvelles offres atteinte")
                break
    except Exception as e:
        status, err = "error", f"{e}\n{traceback.format_exc()[-1500:]}"
        print(f"   ❌ {spec.source}: {e}")
    finally:
        if stats.errors and status == "completed":  # fiches illisibles mais run utile
            status = "partial"
            err = "\n".join(stats.errors[:20])
        if not dry_run:
            close_scraper_run(
                run_id, found=stats.found, inserted=stats.inserted, skipped=stats.skipped, status=status, error=err
            )
    print(f"   ➜ {spec.source}: {stats.found} vues, {stats.inserted} nouvelles, {stats.skipped} déjà connues")
    return stats
