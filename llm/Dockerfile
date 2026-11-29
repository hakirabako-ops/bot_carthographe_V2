# Service IA (Flask) — image de production.
# TeX Live (XeLaTeX) est inclus pour générer les CV et lettres en PDF.
FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PDF_ENGINE=xelatex \
    PDF_WORK_DIR=/tmp/apex_pdf

# Paquets LaTeX utilisés par les modèles (altacv, moderncv, fontawesome5, paracol, tcolorbox…)
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      texlive-xetex texlive-latex-recommended texlive-latex-extra texlive-pictures \
      texlive-fonts-recommended texlive-fonts-extra texlive-lang-french texlive-plain-generic \
      lmodern fontconfig \
 && rm -rf /var/lib/apt/lists/* /usr/share/doc/* \
 && fc-cache -f

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

# Compile un CV et une lettre d'exemple : la construction échoue si la génération de PDF est cassée.
RUN python warmup_tectonic.py

RUN useradd --create-home apex && mkdir -p /tmp/apex_pdf && chown -R apex /app /tmp/apex_pdf
USER apex

EXPOSE 8007
# 1 processus (les limites d'appels sont en mémoire) + 8 threads (réponses diffusées en continu).
CMD gunicorn main:app --worker-class gthread --workers 1 --threads 8 \
    --bind 0.0.0.0:${PORT:-8007} --timeout 180 --access-logfile -
