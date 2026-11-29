"""
Pré-chauffe tectonic : compile un CV et une lettre d'exemple pour télécharger à l'avance
toutes les extensions LaTeX dans son cache. Lancé pendant la construction de l'image Docker,
sinon le premier PDF demandé en production prendrait plusieurs minutes.

Usage : python warmup_tectonic.py
"""

from cv_pdf.render import compile_pdf, render_letter_tex, render_tex

PERSONAL = {
    "full_name": "Awa Diop",
    "email": "awa.diop@example.com",
    "phone": "+221 77 000 00 00",
    "location": "Dakar, Sénégal",
    "linkedin": "linkedin.com/in/awadiop",
    "portfolio": "github.com/awadiop",
}

CV = {
    "personal_info": PERSONAL,
    "target_title": "Data Analyst",
    "summary": "Analyste de données junior, à l'aise avec Python, SQL et Power BI.",
    "experience": [
        {
            "title": "Stagiaire Data",
            "company": "Sonatel",
            "location": "Dakar",
            "start_date": "2025-01",
            "end_date": "2025-06",
            "bullets": ["Tableaux de bord Power BI pour 3 directions", "Automatisation de rapports en Python"],
        }
    ],
    "education": [
        {
            "degree": "Master Data Science",
            "school": "UCAD",
            "location": "Dakar",
            "start_date": "2023",
            "end_date": "2025",
            "details": None,
        }
    ],
    "skills": {"hard": ["SQL", "Statistiques"], "soft": ["Rigueur"], "tools": ["Python", "Power BI"], "highlighted": ["SQL"]},
    "certifications": ["Google Data Analytics"],
    "languages": [{"name": "Français", "level": "Courant"}, {"name": "Anglais", "level": "B2"}],
}

if __name__ == "__main__":
    for lang in ("fr", "en"):
        pdf = compile_pdf(render_tex(CV, lang), timeout_s=900)
        print(f"CV {lang} : {len(pdf)} octets")
        pdf = compile_pdf(
            render_letter_tex(PERSONAL, "Orange Sénégal", "Dakar", ["Paragraphe un.", "Paragraphe deux."], lang),
            timeout_s=900,
        )
        print(f"Lettre {lang} : {len(pdf)} octets")
    print("Cache tectonic prêt.")
