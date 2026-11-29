"""
Source : senjob.com (Afrique de l'Ouest : SN, CI, BF, ML, TG, BJ, GN, NE).

Les listes par pays (/sn/, /ci/, …) affichent quasiment les mêmes offres : on pagine
une seule liste et on lit le pays réel sur chaque fiche (« Localisation : Dakar / Sénégal »).
Liste : /sn/offres-d-emploi.php?page=N — liens `…/jobseekers/<slug>_e_<id>.html`.
Fiche : description dans `div.view`, métadonnées dans un tableau (Type contrat, Localisation).
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

_ROOT = Path(__file__).resolve().parents[1]
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

from bs4 import BeautifulSoup

from sites.base import SiteSpec, run_site
from utils import absolute, clean_text, guess_country

BASE = "https://senjob.com"
SOURCE = "senjob"
_JOB_RE = re.compile(r"/jobseekers/[^\"'#?]+_e_(\d+)\.html")
_MONTHS = {
    "jan": 1, "fév": 2, "fev": 2, "mar": 3, "avr": 4, "mai": 5, "juin": 6,
    "juil": 7, "aoû": 8, "aou": 8, "sep": 9, "oct": 10, "nov": 11, "déc": 12, "dec": 12,
}


def list_url(page: int) -> str:
    return f"{BASE}/sn/offres-d-emploi.php" + (f"?page={page}" if page > 1 else "")


def parse_list(soup: BeautifulSoup, page_url: str) -> list[dict]:
    jobs: dict[str, dict] = {}
    for a in soup.select("a[href]"):
        href = absolute(a["href"], page_url)
        m = _JOB_RE.search(href)
        title = clean_text(a.get_text(" "), 500)
        if not m or not title or len(title) < 3:
            continue
        job_id = m.group(1)
        if job_id in jobs:
            continue
        row = a.find_parent("tr")
        location = None
        if row:
            cells = [clean_text(td.get_text(" ")) for td in row.find_all("td")]
            # cellule « Dakar », « Abidjan »… : courte, sans le titre ni la date
            location = next((c for c in cells if c and c != title and len(c) < 60 and "Publié" not in c
                             and not re.match(r"\d{4}-\d{2}-\d{2}", c)), None)
        # URL canonique (sans le préfixe pays) pour éviter les doublons /sn/ /ci/ …
        url = f"{BASE}/sn/jobseekers/{href.split('/jobseekers/', 1)[1]}"
        jobs[job_id] = {"url": url, "title": title, "location": location}
    return list(jobs.values())


def _meta(soup: BeautifulSoup) -> dict[str, str]:
    meta: dict[str, str] = {}
    for tr in soup.select("table tr"):
        cells = [clean_text(td.get_text(" ")) for td in tr.find_all("td")]
        for i in range(0, len(cells) - 1, 2):
            if cells[i] and len(cells[i]) < 40:
                meta[cells[i].lower()] = cells[i + 1]
    return meta


def parse_detail(soup: BeautifulSoup, job: dict) -> dict:
    page_title = clean_text(soup.title.get_text(" ")) if soup.title else ""
    if job["title"].endswith("...") and page_title:
        job["title"] = page_title[:500]  # la liste tronque les titres longs
    view = soup.select_one("div.view")
    if view:
        job["raw_description"] = clean_text(view.get_text(" "))
    meta = _meta(soup)
    loc = meta.get("localisation")
    if loc:
        job["location"] = clean_text(loc.replace("/", ","))
    contract = meta.get("type contrat")
    if contract:
        job["contract_type"] = contract
    country, region = guess_country(job.get("location"), job.get("title"), job.get("raw_description", "")[:400])
    job["country"], job["region"] = country, region or "Afrique_francophone"
    return job


SPEC = SiteSpec(source=SOURCE, list_url=list_url, parse_list=parse_list, parse_detail=parse_detail, max_pages=40)


def scrape(run_by: str = "cartographe", **kw) -> None:
    run_site(SPEC, run_by, **kw)


if __name__ == "__main__":
    scrape(max_pages=1, dry_run=True)
