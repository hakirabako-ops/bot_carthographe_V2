"""
Source : emploi.ci (Côte d'Ivoire, ~500 offres).

Liste : /recherche-jobs-cote-ivoire?page=N (N commence à 0), cartes `div.card-job`
contenant déjà entreprise, niveau d'études, expérience, contrat, région et compétences clés.
Fiche : `div.job-description` + `div.job-qualifications`.
"""

from __future__ import annotations

import sys
from pathlib import Path

_ROOT = Path(__file__).resolve().parents[1]
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

from bs4 import BeautifulSoup

from sites.base import SiteSpec, run_site
from utils import absolute, clean_text, guess_country

BASE = "https://www.emploi.ci"
SOURCE = "emploi_ci"


def list_url(page: int) -> str:
    return f"{BASE}/recherche-jobs-cote-ivoire" + (f"?page={page - 1}" if page > 1 else "")


def _facts(card) -> dict[str, str]:
    out: dict[str, str] = {}
    for li in card.select("ul li"):
        strong = li.find("strong")
        if not strong:
            continue
        label = clean_text(li.get_text(" ").replace(strong.get_text(" "), "")).rstrip(" :").lower()
        out[label] = clean_text(strong.get_text(" "))
    return out


def parse_list(soup: BeautifulSoup, page_url: str) -> list[dict]:
    jobs = []
    for card in soup.select("div.card-job"):
        a = card.select_one("h3 a[href]")
        url = card.get("data-href") or (a and absolute(a["href"], page_url))
        if not url or not a:
            continue
        facts = _facts(card)
        get = lambda *keys: next((v for k, v in facts.items() if any(x in k for x in keys)), None)  # noqa: E731
        company = card.select_one(".card-job-company, .company-name")
        time_el = card.select_one("time[datetime]")
        location = get("région", "region", "ville")
        skills = get("compétences", "competences")
        summary = clean_text(card.select_one(".card-job-description").get_text(" ")) if card.select_one(
            ".card-job-description"
        ) else ""
        title = clean_text(a.get("title") or a.get_text(" "), 500)
        country, region = guess_country(location, title)
        if not country and "international" not in (location or "").lower():
            country, region = "CI", "Afrique_Ouest"  # site ivoirien : défaut = Côte d'Ivoire
        jobs.append(
            {
                "url": url,
                "title": title,
                "company": clean_text(company.get_text(" ")) if company else None,
                "location": location,
                "country": country,
                "region": region or "Afrique_francophone",
                "contract_type": get("contrat"),
                "date_posted": time_el["datetime"][:10] if time_el else None,
                "summary": "\n".join(
                    x
                    for x in (
                        summary,
                        f"Niveau d'études : {get('études', 'etudes')}" if get("études", "etudes") else "",
                        f"Expérience : {get('expérience', 'experience')}" if get("expérience", "experience") else "",
                        f"Compétences clés : {skills}" if skills else "",
                    )
                    if x
                ),
            }
        )
    return jobs


def parse_detail(soup: BeautifulSoup, job: dict) -> dict:
    parts = [clean_text(el.get_text(" ")) for el in soup.select("div.job-description, div.job-qualifications")]
    parts = [p for p in parts if p]
    if parts:
        # On garde les infos structurées de la carte (compétences clés, expérience…) en fin de texte.
        extra = [l for l in (job.get("summary") or "").split("\n")[1:] if l]
        job["raw_description"] = "\n\n".join(parts + extra)
    return job


# Site protégé par Cloudflare : on reste discret (3 s entre requêtes) et on se contente des cartes
# de la liste, qui contiennent déjà résumé, compétences clés, contrat, études et expérience.
SPEC = SiteSpec(
    source=SOURCE,
    list_url=list_url,
    parse_list=parse_list,
    parse_detail=parse_detail,
    max_pages=30,
    delay=3.0,
    fetch_details=False,
)


def scrape(run_by: str = "cartographe", **kw) -> None:
    run_site(SPEC, run_by, **kw)


if __name__ == "__main__":
    scrape(max_pages=1, dry_run=True)
