import json
import os

# Offre gratuite Groq : ~8000 tokens/minute par modèle, et toute requête dont
# (prompt + max_tokens) dépasse ce plafond est refusée (erreur 413).
_TPM_LIMIT = int(os.environ.get("GROQ_TPM_LIMIT", "").strip() or 8000)


def _est_tokens(text: str) -> int:
    return int(len(text) / 3.5) + 4


def _json_completion(groq_client, model: str, system_prompt: str, user_prompt: str) -> dict:
    """Réserve pour la réponse tout ce qui reste sous le plafond (max 6000, min 2500)."""
    prompt_tokens = _est_tokens(system_prompt) + _est_tokens(user_prompt)
    max_tokens = max(2500, min(6000, int(_TPM_LIMIT * 0.95) - prompt_tokens))
    kw = dict(
        model=model,
        messages=[
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        temperature=0.4,
        max_tokens=max_tokens,
        response_format={"type": "json_object"},
    )
    if "gpt-oss" in model:
        kw["reasoning_effort"] = "low"  # le raisonnement consomme aussi des tokens de sortie
    response = groq_client.chat.completions.create(**kw)
    return json.loads(response.choices[0].message.content)


def run_cv_match(groq_client, model: str, load_skill, cv_text: str, job_offer_text: str) -> dict:
    """Compare un CV à une offre via le skill apex_cv_matcher, retourne le CvMatchResult parsé."""
    system_prompt = load_skill("apex_cv_matcher")
    user_prompt = f"CV :\n{cv_text[:6000]}\n\nOFFRE D'EMPLOI :\n{job_offer_text[:2500]}"
    return _json_completion(groq_client, model, system_prompt, user_prompt)


def run_cv_generate(groq_client, model: str, load_skill, cv_text: str, target_context: str = "") -> dict:
    """Réorganise un CV en document professionnel (sans offre précise) via apex_cv_generator."""
    system_prompt = load_skill("apex_cv_generator")
    contexte = target_context.strip() if target_context else "(non précisé)"
    user_prompt = f"CV :\n{cv_text[:6500]}\n\nCONTEXTE (rôle/secteur ciblé) :\n{contexte[:500]}"
    return _json_completion(groq_client, model, system_prompt, user_prompt)
