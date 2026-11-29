"""
Utilitaires partagés : client HTTP poli (délai, retries, backoff), nettoyage de texte,
URL absolues, détection pays/région au format attendu par schema.sql.
"""

from __future__ import annotations

import re
import time
import unicodedata
from typing import Optional
from urllib.parse import urljoin

import requests
from bs4 import BeautifulSoup

USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/130.0 Safari/537.36 ApexCartographe/2.0"
)


class Http:
    """Session HTTP avec délai minimal entre requêtes (respect des sites) et retries."""

    def __init__(self, delay: float = 1.0, timeout: float = 30.0, retries: int = 3):
        self.delay = delay
        self.timeout = timeout
        self.retries = retries
        self._last = 0.0
        self.s = requests.Session()
        self.s.headers.update(
            {
                "User-Agent": USER_AGENT,
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Accept-Language": "fr-FR,fr;q=0.9,en;q=0.7",
            }
        )

    def _wait(self) -> None:
        dt = time.monotonic() - self._last
        if dt < self.delay:
            time.sleep(self.delay - dt)
        self._last = time.monotonic()

    def soup(self, url: str) -> Optional[BeautifulSoup]:
        """Page HTML → BeautifulSoup, ou None (404/403/échecs répétés)."""
        for attempt in range(self.retries):
            self._wait()
            try:
                r = self.s.get(url, timeout=self.timeout)
            except requests.RequestException as e:
                print(f"   ↻ réseau ({e.__class__.__name__}) {url[:80]}")
                time.sleep(2 * (2**attempt))
                continue
            if r.status_code in (403, 404, 410):
                return None
            if r.status_code in (429, 503):
                wait = int(r.headers.get("Retry-After", "0") or 0) or 20 * (attempt + 1)
                print(f"   ⏸ {r.status_code} — pause {wait}s")
                time.sleep(min(wait, 120))
                continue
            if r.status_code >= 400:
                time.sleep(2 * (2**attempt))
                continue
            if not r.encoding or r.encoding.lower() == "iso-8859-1":
                r.encoding = r.apparent_encoding or "utf-8"
            return BeautifulSoup(r.text, "lxml")
        return None


def clean_text(text: Optional[str], max_len: int = 12000) -> str:
    if not text:
        return ""
    text = "".join(ch for ch in text if ch.isprintable() or ch in "\n\t\r")
    text = re.sub(r"\s+", " ", text).strip()
    return text[:max_len]


def absolute(url: str, base: str) -> str:
    return urljoin(base, (url or "").strip())


def _fold(s: str) -> str:
    """minuscules sans accents (pour comparer des noms de lieux)."""
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode()
    return s.lower()


# (code pays, région schema.sql, mots-clés sans accents)
_COUNTRY_RULES: list[tuple[str, str, tuple[str, ...]]] = [
    ("SN", "Afrique_Ouest", ("senegal", "dakar", "thies", "saint-louis", "ziguinchor", "kaolack", "mbour")),
    ("CI", "Afrique_Ouest", ("cote d'ivoire", "cote d ivoire", "ivoire", "abidjan", "yamoussoukro", "bouake",
                             "san-pedro", "san pedro", "bingerville", "cocody", "yopougon", "korhogo")),
    ("BF", "Afrique_Ouest", ("burkina", "ouagadougou", "bobo-dioulasso", "bobo dioulasso")),
    ("ML", "Afrique_Ouest", ("mali", "bamako", "sikasso", "kayes", "mopti")),
    ("TG", "Afrique_Ouest", ("togo", "lome")),
    ("BJ", "Afrique_Ouest", ("benin", "cotonou", "porto-novo", "porto novo", "parakou")),
    ("NE", "Afrique_Ouest", ("niger", "niamey", "zinder", "maradi")),
    ("GN", "Afrique_Ouest", ("guinee", "conakry", "kindia", "kankan")),
    ("MR", "Afrique_Ouest", ("mauritanie", "nouakchott")),
    ("GH", "Afrique_Ouest", ("ghana", "accra")),
    ("NG", "Afrique_Ouest", ("nigeria", "lagos", "abuja")),
    ("CM", "Afrique_Centrale", ("cameroun", "cameroon", "douala", "yaounde")),
    ("MA", "Maghreb", ("maroc", "morocco", "casablanca", "rabat", "marrakech", "tanger")),
    ("DZ", "Maghreb", ("algerie", "alger ")),
    ("TN", "Maghreb", ("tunisie", "tunis")),
    ("REMOTE", "Global_Remote", ("teletravail", "remote", "full remote", "a distance")),
]


def guess_country(*texts: Optional[str]) -> tuple[Optional[str], Optional[str]]:
    """(code pays, région) à partir du lieu puis du titre/description. Le 1er texte est prioritaire."""
    for text in texts:
        t = f" {_fold(text or '')} "
        if not t.strip():
            continue
        for code, region, kws in _COUNTRY_RULES:
            if any(re.search(rf"(?<![a-z]){re.escape(kw)}(?![a-z])", t) for kw in kws):
                return code, region
    return None, None
