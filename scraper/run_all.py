"""
Pipeline Cartographe : scraping des sites → extraction des compétences (Groq) → agrégation skills_market.

Exemples (depuis le dossier scraper/) :
  .venv/bin/python run_all.py                       # run complet, incrémental
  .venv/bin/python run_all.py --sources emploi_ci   # un seul site
  .venv/bin/python run_all.py --max-pages 2 --max-extract 30   # test rapide
  .venv/bin/python run_all.py --dry-run --max-pages 1          # aperçu sans rien écrire en base
  .venv/bin/python run_all.py --schedule            # tâche planifiée : chaque lundi à 6h
"""

from __future__ import annotations

import sys
from pathlib import Path

_ROOT = Path(__file__).resolve().parent
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

import argparse
import time

from pipeline.aggregator import run_aggregator
from pipeline.extractor import run_extractor
from sites import emploi_ci, senjob
from sites.base import run_site

SITES = {
    "emploi_ci": emploi_ci.SPEC,
    "senjob": senjob.SPEC,
}


def run_pipeline(args: argparse.Namespace) -> None:
    t0 = time.monotonic()
    sources = args.sources or list(SITES)
    new_total = 0
    for name in sources:
        stats = run_site(
            SITES[name],
            args.run_by,
            max_pages=args.max_pages,
            max_new=args.max_new,
            dry_run=args.dry_run,
        )
        new_total += stats.inserted

    if args.dry_run:
        print("\n(dry-run : ni extraction ni agrégation)")
        return
    if not args.no_extract:
        try:
            run_extractor(max_jobs=args.max_extract)
        except Exception as e:
            print(f"⚠️ Extraction en erreur: {e}")
    try:
        run_aggregator()
    except Exception as e:
        print(f"⚠️ Agrégation en erreur: {e}")
    print(f"\n🏁 Terminé en {(time.monotonic() - t0) / 60:.1f} min — {new_total} nouvelles offres.")


def main() -> None:
    p = argparse.ArgumentParser(description="Pipeline Cartographe — scraping + extraction + agrégation")
    p.add_argument("--sources", nargs="+", choices=list(SITES), help="sites à scraper (défaut : tous)")
    p.add_argument("--run-by", default="cartographe", help="nom enregistré dans raw_jobs.scraped_by")
    p.add_argument("--max-pages", type=int, help="pages de liste max par site")
    p.add_argument("--max-new", type=int, help="nouvelles offres max par site")
    p.add_argument("--max-extract", type=int, default=300, help="offres max envoyées à Groq par run (défaut 300)")
    p.add_argument("--no-extract", action="store_true", help="scraper sans extraction Groq")
    p.add_argument("--dry-run", action="store_true", help="aperçu : n'écrit rien en base")
    p.add_argument("--schedule", action="store_true", help="exécuter chaque lundi à 6h (laisser tourner)")
    args = p.parse_args()

    if args.schedule:
        from apscheduler.schedulers.blocking import BlockingScheduler

        sched = BlockingScheduler()
        sched.add_job(lambda: run_pipeline(args), trigger="cron", day_of_week="mon", hour=6, minute=0)
        print("⏰ Planifié : chaque lundi à 6h00 (Ctrl+C pour arrêter).")
        sched.start()
    else:
        run_pipeline(args)


if __name__ == "__main__":
    main()
