from pathlib import Path
import inspect
import json
import os
import re

def _manual_load_dotenv(path: Path, *, override: bool) -> bool:
    """Lit KEY=VALUE sans dépendre de python-dotenv (UTF-8 avec BOM supporté)."""
    if not path.is_file():
        return False
    try:
        raw = path.read_text(encoding="utf-8-sig")
    except OSError:
        return False
    for line in raw.splitlines():
        s = line.strip()
        if not s or s.startswith("#"):
            continue
        if "=" not in s:
            continue
        key, _, val = s.partition("=")
        key = key.strip()
        val = val.strip()
        if val[:1] in ('"', "'") and val[-1:] == val[:1] and len(val) >= 2:
            val = val[1:-1]
        else:
            # Commentaire en fin de ligne (« KEY=valeur   # note ») : comme python-dotenv / Node dotenv.
            val = re.split(r"\s+#", val, maxsplit=1)[0].strip()
        if not key:
            continue
        if not override and os.environ.get(key, "").strip():
            continue
        os.environ[key] = val
    return True


def _load_env_files() -> None:
    here = Path(__file__).resolve().parent
    root = here.parent
    loaded: list[str] = []
    for path, override in ((root / ".env", False), (here / ".env", True)):
        if _manual_load_dotenv(path, override=override):
            loaded.append(str(path))
    try:
        from dotenv import load_dotenv
        for path, override in ((root / ".env", False), (here / ".env", True)):
            if path.is_file():
                load_dotenv(path, override=override)
    except ImportError:
        pass
    if loaded:
        print("[env] .env chargés :", " puis ".join(loaded))
    elif not (root / ".env").is_file() and not (here / ".env").is_file():
        print("[env] Aucun .env à la racine du repo ni dans llm/ — ajoute GROQ_API_KEY dans l'un des deux.")


_load_env_files()


def _read_groq_key() -> str:
    for name in ("GROQ_API_KEY", "GROQ_KEY", "GROQ_TOKEN"):
        v = os.environ.get(name, "").strip()
        if v:
            return v
    return ""

from flask import Flask, request, jsonify, Response, stream_with_context, send_from_directory
from flask_cors import CORS
from groq import Groq
from tavily import TavilyClient

from cv_pdf.render import render_tex, render_letter_tex, compile_pdf, CvPdfCompileError
from cv_match_core import run_cv_match

# ── Supabase DB tools (optionnel — désactivé si supabase n'est pas installé) ──
try:
    from db_tools import DB_TOOLS, DB_TOOL_FUNCTIONS
    from supabase_client import get_supabase
    DB_TOOLS_AVAILABLE = True
except ImportError:
    DB_TOOLS = []
    DB_TOOL_FUNCTIONS = {}
    DB_TOOLS_AVAILABLE = False
    print("[env] supabase non installé — outils DB désactivés. Lance : pip install supabase>=2.0")

app = Flask(__name__)

_cors_raw = os.environ.get(
    "FLASK_CORS_ORIGINS",
    "http://localhost:3000,http://127.0.0.1:3000,http://localhost:3001,http://127.0.0.1:3001",
)
_cors_origins = [o.strip() for o in _cors_raw.split(",") if o.strip()]
CORS(app, resources={r"/*": {"origins": _cors_origins or "*"}})

# ── Sécurité ───────────────────────────────────────────────────────────────────
# Le service IA n'est appelé QUE par le proxy serveur du front (/api/llm/*), qui authentifie
# l'utilisateur et fournit le student_id vérifié. Le secret partagé empêche tout appel direct.
import hmac as _hmac
import threading as _threading
import time as _time_mod
from collections import defaultdict as _dd, deque as _deque

LLM_INTERNAL_SECRET = os.environ.get("LLM_INTERNAL_SECRET", "").strip()
if not LLM_INTERNAL_SECRET:
    print("[sécurité] ⚠️ LLM_INTERNAL_SECRET absent : le service IA accepte les appels directs (dev uniquement !)")

# Limites par utilisateur (fenêtre glissante) — protège le quota Groq.
_RATE_LIMITS = {
    "/chat": (20, 600),               # 20 messages / 10 min
    "/summarize": (10, 600),
    "/extract-cv-skills": (6, 600),
    "/cv-match": (6, 600),
    "/generate-cv-pdf": (20, 600),
    "/generate-letter-pdf": (20, 600),
}
_rate_hits: dict = _dd(_deque)
_rate_lock = _threading.Lock()


@app.before_request
def _guard():
    if request.path == "/health" or request.method == "OPTIONS":
        return None
    if LLM_INTERNAL_SECRET:
        given = request.headers.get("X-Internal-Secret", "")
        if not _hmac.compare_digest(given, LLM_INTERNAL_SECRET):
            return jsonify({"error": "Accès refusé."}), 403
    limit = _RATE_LIMITS.get(request.path)
    if limit:
        data = request.get_json(silent=True) or {}
        who = str(data.get("student_id") or request.headers.get("X-Forwarded-For", request.remote_addr or "?"))
        max_hits, window = limit
        now = _time_mod.monotonic()
        key = (request.path, who)
        with _rate_lock:
            q = _rate_hits[key]
            while q and now - q[0] > window:
                q.popleft()
            if len(q) >= max_hits:
                wait = int(window - (now - q[0])) + 1
                resp = jsonify({
                    "error": f"Tu as fait beaucoup de demandes d'un coup. Réessaie dans {max(1, wait // 60)} min."
                })
                resp.headers["Retry-After"] = str(wait)
                return resp, 429
            q.append(now)
    return None

GROQ_API_KEY = _read_groq_key()
TAVILY_API_KEY = os.environ.get("TAVILY_API_KEY", "").strip()

groq_client = Groq(api_key=GROQ_API_KEY) if GROQ_API_KEY else None
tavily_client = TavilyClient(api_key=TAVILY_API_KEY) if TAVILY_API_KEY else None

# `or` : une ligne "GROQ_MODEL=" vide dans .env ne doit pas donner un modèle vide.
MODEL = os.environ.get("GROQ_MODEL", "").strip() or "openai/gpt-oss-120b"

# === Loader de skills ===
SKILLS_DIR = Path(__file__).parent / "skills"
SKILLS_CACHE = {}


def load_skill(name: str) -> str:
    if name in SKILLS_CACHE:
        return SKILLS_CACHE[name]
    path = SKILLS_DIR / f"{name}.md"
    if not path.exists():
        raise FileNotFoundError(f"Skill introuvable : {path}")
    raw = path.read_text(encoding="utf-8")
    body = re.sub(r"^---\s*\n.*?\n---\s*\n", "", raw, count=1, flags=re.DOTALL).strip()
    SKILLS_CACHE[name] = body
    return body


def list_skills() -> list:
    if not SKILLS_DIR.exists():
        return []
    return sorted(p.stem for p in SKILLS_DIR.glob("*.md"))


# === Outils Groq ===

_TAVILY_TOOL = {
    "type": "function",
    "function": {
        "name": "tavily_search",
        "description": (
            "Recherche des informations à jour sur le web. "
            "À utiliser pour : données salariales locales en Afrique de l'Ouest, "
            "offres d'emploi actuelles, formations certifiantes, vérification "
            "d'informations sur entreprises/écoles africaines, statistiques marché emploi. "
            "Ne pas utiliser pour les conversations générales."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "Requête de recherche en français, précise et ciblée.",
                },
                "max_results": {
                    "type": "integer",
                    "description": "Nombre de résultats (entre 3 et 8, défaut 5)",
                    "default": 5,
                },
            },
            "required": ["query"],
        },
    },
}


def _build_tools() -> list:
    tools = []
    if tavily_client:
        tools.append(_TAVILY_TOOL)
    if DB_TOOLS_AVAILABLE:
        tools.extend(DB_TOOLS)
    return tools


TOOLS = _build_tools()


def execute_tool_call(tool_name: str, arguments: dict, student_id: str = "") -> tuple[str, dict | None]:
    """
    Exécute un appel d'outil.
    Retourne (result_json_string, sse_side_effect_or_None).
    Le side-effect sera émis comme événement SSE supplémentaire avant de continuer la boucle.
    """
    if tool_name == "tavily_search":
        if not tavily_client:
            return json.dumps({"error": "Recherche web non configurée (TAVILY_API_KEY)."}, ensure_ascii=False), None
        query = arguments.get("query", "")
        max_results = min(max(arguments.get("max_results", 5), 3), 8)
        try:
            response = tavily_client.search(
                query=query,
                max_results=max_results,
                search_depth="basic",
                include_answer=True,
            )
            results = [
                {
                    "title": r.get("title", ""),
                    "url": r.get("url", ""),
                    "content": r.get("content", "")[:500],
                }
                for r in response.get("results", [])
            ]
            return json.dumps({"answer": response.get("answer", ""), "results": results}, ensure_ascii=False), None
        except Exception as e:
            return json.dumps({"error": str(e)}, ensure_ascii=False), None

    if tool_name in DB_TOOL_FUNCTIONS:
        if not DB_TOOLS_AVAILABLE:
            return json.dumps({"error": "Outils base de données non disponibles."}, ensure_ascii=False), None
        fn = DB_TOOL_FUNCTIONS[tool_name]
        if "student_id" in inspect.signature(fn).parameters and student_id:
            arguments = {**(arguments if isinstance(arguments, dict) else {}), "student_id": student_id}
        try:
            result = fn(**arguments)
            # generate_roadmap returns (str, dict|None); other tools return str
            if isinstance(result, tuple):
                return result
            return result, None
        except Exception as e:
            return json.dumps({"error": str(e)}, ensure_ascii=False), None

    return json.dumps({"error": f"Outil inconnu : {tool_name}"}, ensure_ascii=False), None


def _build_student_context_block(student_id: str) -> str:
    """Charge le contexte étudiant depuis Supabase et le formate pour le system prompt."""
    if not DB_TOOLS_AVAILABLE or not student_id:
        return ""
    try:
        from db_tools import get_student_context
        raw = get_student_context(student_id)
        ctx = json.loads(raw)
        if "error" in ctx:
            return ""
        profile = ctx.get("profile") or {}
        skills = ctx.get("skills") or []
        gap = ctx.get("latest_gap_report")

        lines = ["\n---", "Contexte étudiant (base de données) :"]
        if profile.get("full_name"):
            lines.append(f"Nom : {profile['full_name']}")
        if profile.get("country"):
            lines.append(f"Pays : {profile['country']}")
        if profile.get("city"):
            lines.append(f"Ville : {profile['city']}")
        if profile.get("field_of_study"):
            lines.append(f"Domaine d'études : {profile['field_of_study']}")
        if profile.get("school"):
            lines.append(f"École : {profile['school']}")
        if profile.get("graduation_year"):
            lines.append(f"Année de diplôme : {profile['graduation_year']}")
        if profile.get("target_role"):
            lines.append(f"Poste ciblé : {profile['target_role']}")
        if profile.get("target_country"):
            lines.append(f"Pays cible : {profile['target_country']}")
        if profile.get("target_sector"):
            lines.append(f"Secteur cible : {profile['target_sector']}")

        if skills:
            hard = [s["skill"] for s in skills if s.get("source") == "cv_hard"]
            soft = [s["skill"] for s in skills if s.get("source") == "cv_soft"]
            tools_list = [s["skill"] for s in skills if s.get("source") == "cv_tool"]
            if hard:
                lines.append(f"Compétences techniques : {', '.join(hard)}")
            if soft:
                lines.append(f"Compétences comportementales : {', '.join(soft)}")
            if tools_list:
                lines.append(f"Outils maîtrisés : {', '.join(tools_list)}")

        if gap:
            lines.append(f"Dernière analyse — score : {gap.get('global_score')}/100")
            if gap.get("missing_skills"):
                lines.append(f"Lacunes identifiées : {', '.join(gap['missing_skills'])}")

        if len(lines) <= 2 and not profile.get("cv_text"):
            return ""

        if profile.get("cv_text"):
            lines.append(f"CV importé (texte complet) :\n{profile['cv_text'][:7000]}")

        lines.append("---\n")
        return "\n".join(lines)
    except Exception:
        return ""


# === Routes ===

@app.route("/")
def index():
    # Page de test interne (index.html) : seulement en dev, jamais exposée en production.
    if LLM_INTERNAL_SECRET:
        return jsonify({"ok": True})
    return send_from_directory(".", "index.html")


@app.route("/skills", methods=["GET"])
def skills_endpoint():
    return jsonify({"skills": list_skills()})


# ── Budget de tokens ────────────────────────────────────────────────────────────
# L'offre gratuite Groq plafonne CHAQUE modèle à ~8000 tokens/minute, et refuse (413) toute requête
# plus grosse. On garde donc chaque requête (prompt + outils + réponse) sous ce plafond.
GROQ_TPM_LIMIT = int(os.environ.get("GROQ_TPM_LIMIT", "").strip() or 8000)
MAX_COMPLETION_TOKENS = 1024
_PROMPT_BUDGET = int(GROQ_TPM_LIMIT * 0.92) - MAX_COMPLETION_TOKENS  # petite marge de sécurité

# generate_roadmap pèse ~2000 tokens à lui seul : uniquement pour le skill qui produit les roadmaps.
_SKILL_ONLY_TOOLS = {"generate_roadmap": {"apex_progression"}}


def _tools_for_skill(skill_name: str) -> list:
    return [
        t for t in TOOLS
        if skill_name in _SKILL_ONLY_TOOLS.get(t["function"]["name"], {skill_name})
    ]


def _est_tokens(obj) -> int:
    """Estimation calibrée sur le comptage réel de Groq (~4,2 caractères par token, français + JSON)."""
    text = obj if isinstance(obj, str) else json.dumps(obj, ensure_ascii=False, default=str)
    return int(len(text) / 4.2) + 4


def _fit_budget(messages: list, tools: list) -> list:
    """Réduit l'historique (puis les gros résultats d'outils) jusqu'à tenir dans le budget."""
    msgs = list(messages)
    fixed = _est_tokens(tools) if tools else 0

    def total() -> int:
        return fixed + sum(_est_tokens(m.get("content") or "") + _est_tokens(m.get("tool_calls") or "") for m in msgs)

    # 1) retirer les plus anciens échanges (on garde le system prompt et les 2 derniers messages)
    while total() > _PROMPT_BUDGET and len(msgs) > 3:
        drop = 1
        # ne jamais laisser un message "tool" orphelin de son appel
        while drop < len(msgs) - 2 and msgs[drop + 1].get("role") == "tool":
            drop += 1
        del msgs[1 : drop + 1]
    # 2) raccourcir les contenus les plus longs (résultats d'outils, vieux messages)
    for limit in (4000, 2500, 1500):
        if total() <= _PROMPT_BUDGET:
            break
        for m in msgs[1:]:
            c = m.get("content")
            if isinstance(c, str) and len(c) > limit:
                m["content"] = c[:limit] + " […]"
    # 3) raccourcir la copie du CV dans le system prompt (le profil structuré — compétences,
    #    outils, poste visé — reste intact juste au-dessus)
    marker = "CV importé (texte complet) :"
    sys_c = msgs[0].get("content") if msgs and msgs[0].get("role") == "system" else None
    if isinstance(sys_c, str) and marker in sys_c:
        head, _, cv = sys_c.partition(marker)
        for keep in (4000, 2500, 1200, 0):
            if total() <= _PROMPT_BUDGET:
                break
            cv = cv[:keep]
            msgs[0] = {**msgs[0], "content": head + (marker + cv + " […]" if keep else "")}
    return msgs


def _groq_completion_kwargs(messages, *, stream: bool, tools: list | None = None):
    tools = TOOLS if tools is None else tools
    kw = dict(
        model=MODEL,
        messages=_fit_budget(messages, tools),
        temperature=0.7,
        max_tokens=MAX_COMPLETION_TOKENS,
        stream=stream,
    )
    if tools:
        kw["tools"] = tools
        kw["tool_choice"] = "auto"
    return kw


def _friendly_groq_error(msg: str) -> str:
    if "invalid_api_key" in msg or "Invalid API Key" in msg:
        return "Clé Groq invalide. Génère une nouvelle clé dans Groq et mets GROQ_API_KEY à jour."
    if "rate_limit_exceeded" in msg or "Error code: 429" in msg or "Error code: 413" in msg:
        return (
            "Apex est très sollicité en ce moment (limite gratuite de l'IA atteinte). "
            "Patiente une minute puis renvoie ton message."
        )
    return msg or "Erreur Groq"


def _groq_create(**kw):
    """Appel Groq avec une nouvelle tentative si Groq demande d'attendre quelques secondes (429)."""
    import time as _time
    from groq import RateLimitError

    for attempt in range(3):
        try:
            return groq_client.chat.completions.create(**kw)
        except RateLimitError as e:
            if "Error code: 413" in str(e):  # requête trop grosse : attendre ne sert à rien
                raise
            retry = 0.0
            try:
                retry = float(e.response.headers.get("retry-after") or 0)
            except Exception:
                pass
            if attempt < 2 and 0 < retry <= 30:
                _time.sleep(retry + 0.5)
                continue
            raise


_DB_TOOL_STATUS = {
    "get_student_context": "Apex consulte ton profil…",
    "save_cv_skills": "Apex enregistre tes compétences…",
    "get_skills_market": "Apex consulte les tendances du marché…",
    "save_gap_analysis": "Apex sauvegarde ton analyse…",
    "generate_roadmap": "Apex génère ta roadmap personnalisée…",
    "list_job_offers": "Apex consulte les offres publiées…",
    "match_cv_to_offer": "Apex compare ton profil à l'offre…",
    "generate_cv_document": "Apex met en forme ton CV…",
}


@app.route("/chat", methods=["POST"])
def chat():
    """
    Body : {
      "messages": [{"role":"user|assistant","content":"..."}],
      "stream": true,
      "skill": "apex_conversationalist",
      "cvText": "...",
      "student_id": "uuid-de-l-etudiant"
    }
    """
    try:
        if not groq_client:
            return jsonify({
                "error": (
                    "GROQ_API_KEY manquant. Ajoute GROQ_API_KEY=gsk_... dans bot_cartographe/.env "
                    "ou llm/.env, puis redémarre Flask."
                )
            }), 503

        data = request.get_json()
        messages = data.get("messages", [])
        skill_name = data.get("skill", "apex_conversationalist")
        cv_text = data.get("cvText") or data.get("cv_text") or ""
        student_id = (data.get("student_id") or "").strip()

        if not messages:
            return jsonify({"error": "Le champ 'messages' est requis"}), 400

        try:
            system_prompt = load_skill(skill_name)
        except FileNotFoundError as e:
            return jsonify({"error": str(e)}), 400

        # Injecter le contexte étudiant depuis Supabase (si student_id connu) — inclut le CV complet,
        # récupéré à chaque tour (pas seulement au moment de l'upload) pour qu'Apex ne "l'oublie" jamais.
        student_context_block = _build_student_context_block(student_id)
        cv_already_in_context = "CV importé (texte complet)" in student_context_block

        # Filet de sécurité : si le CV fourni dans la requête n'est pas déjà couvert par le contexte DB
        # (ex. student_id absent, ou écriture en base pas encore visible), on l'injecte quand même.
        if isinstance(cv_text, str) and cv_text.strip() and not cv_already_in_context:
            excerpt = cv_text.strip()[:7000]
            system_prompt = (
                system_prompt
                + "\n\n---\nContexte CV récent (extrait) :\n"
                + excerpt
                + "\n---\n"
            )

        if student_context_block:
            system_prompt = system_prompt + student_context_block

        # Injecter l'offre sélectionnée (bouton "Postuler") pour un grounding déterministe
        offer_context = data.get("offer_context")
        if isinstance(offer_context, dict) and offer_context.get("offerId"):
            system_prompt = system_prompt + (
                "\n\n---\nContexte offre sélectionnée par l'étudiant :\n"
                f"ID : {offer_context.get('offerId')}\n"
                f"Titre : {offer_context.get('title', '')}\n"
                f"Entreprise : {offer_context.get('company', '')}\n"
                f"Description : {str(offer_context.get('description', ''))[:3000]}\n"
                "---\n"
            )

        full_messages = [{"role": "system", "content": system_prompt}] + list(messages)

        chat_tools = _tools_for_skill(skill_name)

        def generate():
            current_messages = full_messages.copy()
            max_iterations = 5
            iteration = 0

            while iteration < max_iterations:
                iteration += 1

                try:
                    completion = _groq_create(
                        **_groq_completion_kwargs(current_messages, stream=False, tools=chat_tools)
                    )
                except Exception as e:
                    msg = str(e)
                    # Si Groq rejette l'appel d'outil (format invalide / unicode mal encodé)
                    # → retry en texte simple sans outils
                    if "tool_use_failed" in msg or "failed_generation" in msg:
                        try:
                            plain_stream = _groq_create(
                                **_groq_completion_kwargs(current_messages, stream=True, tools=[])
                            )
                            for chunk in plain_stream:
                                delta = chunk.choices[0].delta.content
                                if delta:
                                    yield f"data: {json.dumps({'token': delta})}\n\n"
                            yield f"data: {json.dumps({'done': True})}\n\n"
                            return
                        except Exception:
                            pass
                    err = _friendly_groq_error(msg)
                    yield f"data: {json.dumps({'error': err}, ensure_ascii=False)}\n\n"
                    yield f"data: {json.dumps({'done': True})}\n\n"
                    return

                resp_msg = completion.choices[0].message
                tool_calls = resp_msg.tool_calls or []

                if not tool_calls and (resp_msg.content or "").strip():
                    # Réponse déjà obtenue : on la diffuse par petits morceaux au lieu de refaire
                    # le même appel en streaming (ça doublait la consommation du quota Groq).
                    text = resp_msg.content
                    for i in range(0, len(text), 24):
                        yield f"data: {json.dumps({'token': text[i:i + 24]})}\n\n"
                    yield f"data: {json.dumps({'done': True})}\n\n"
                    return

                if not tool_calls:
                    try:
                        final_stream = _groq_create(
                            **_groq_completion_kwargs(current_messages, stream=True, tools=chat_tools)
                        )
                        for chunk in final_stream:
                            delta = chunk.choices[0].delta.content
                            if delta:
                                yield f"data: {json.dumps({'token': delta})}\n\n"
                        yield f"data: {json.dumps({'done': True})}\n\n"
                        return
                    except Exception as e:
                        msg = str(e)
                        err = _friendly_groq_error(msg)
                        yield f"data: {json.dumps({'error': err}, ensure_ascii=False)}\n\n"
                        yield f"data: {json.dumps({'done': True})}\n\n"
                        return

                # Notifier le frontend du type d'outil utilisé
                for tc in tool_calls:
                    status_msg = _DB_TOOL_STATUS.get(
                        tc.function.name,
                        "Apex consulte les informations du marché…"
                    )
                    yield f"data: {json.dumps({'type': 'status', 'phase': 'search', 'message': status_msg}, ensure_ascii=False)}\n\n"

                # Ajouter le message assistant avec les tool_calls
                current_messages.append({
                    "role": "assistant",
                    "content": resp_msg.content or "",
                    "tool_calls": [
                        {
                            "id": tc.id,
                            "type": "function",
                            "function": {
                                "name": tc.function.name,
                                "arguments": tc.function.arguments,
                            },
                        }
                        for tc in tool_calls
                    ],
                })

                # Exécuter chaque outil
                for tc in tool_calls:
                    try:
                        parsed = json.loads(tc.function.arguments or "{}")
                        args = parsed if isinstance(parsed, dict) else {}
                    except (json.JSONDecodeError, TypeError):
                        args = {}
                    result_str, sse_side_effect = execute_tool_call(tc.function.name, args, student_id=student_id)
                    if sse_side_effect:
                        yield f"data: {json.dumps(sse_side_effect, ensure_ascii=False)}\n\n"
                    current_messages.append({
                        "role": "tool",
                        "tool_call_id": tc.id,
                        "content": result_str if len(result_str) <= 6000 else result_str[:6000] + " […]",
                    })

            _sorry = json.dumps({"token": "Désolé, je n'ai pas pu finaliser ma réponse."}, ensure_ascii=False)
            yield f"data: {_sorry}\n\n"
            yield f"data: {json.dumps({'done': True})}\n\n"

        return Response(
            stream_with_context(generate()),
            mimetype="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/summarize", methods=["POST"])
def summarize():
    try:
        if not groq_client:
            return jsonify({
                "error": (
                    "GROQ_API_KEY manquant. Ajoute GROQ_API_KEY=gsk_... dans bot_cartographe/.env "
                    "ou llm/.env, puis redémarre Flask."
                )
            }), 503

        data = request.get_json()
        messages = data.get("messages", [])
        skill_name = data.get("skill", "apex_summarizer")

        if not messages:
            return jsonify({"error": "Le champ 'messages' est requis"}), 400

        system_prompt = load_skill(skill_name)
        conversation_text = "\n".join(
            f"{m['role'].upper()} : {m['content']}" for m in messages
        )

        response = groq_client.chat.completions.create(
            model=MODEL,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": f"Voici la conversation à résumer :\n\n{conversation_text}"},
            ],
            temperature=0.3,
            max_tokens=512,
        )
        return jsonify({"summary": response.choices[0].message.content})

    except Exception as e:
        return jsonify({"error": str(e)}), 500


def _slugify(text: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "_", (text or "").strip()).strip("_")
    return slug or "cv"


def _log_document_generation(student_id, doc_type: str, lang: str) -> None:
    """Log best-effort pour le dashboard admin — ne doit jamais faire échouer la génération du PDF."""
    if not DB_TOOLS_AVAILABLE or not student_id:
        return
    try:
        sb = get_supabase()
        sb.table("document_generations").insert({
            "student_id": student_id,
            "doc_type": doc_type,
            "lang": lang,
        }).execute()
    except Exception as e:
        print(f"[document_generations] log ignoré: {e}")


_CV_SKILLS_SYSTEM = """Tu extrais les compétences d'un CV (en français, anglais ou autre langue ; formats Europass inclus).
Réponds UNIQUEMENT par un objet JSON :
{"hard_skills": [...], "tools": [...], "soft_skills": [...], "languages": [...],
 "target_role": "poste visé ou dernier poste, ou null", "field_of_study": "domaine d'études ou null",
 "graduation_year": année du dernier diplôme (entier) ou null}
Règles :
- hard_skills : compétences techniques/métier (ex. "Comptabilité", "Analyse de données", "Gestion de projet").
- tools : logiciels, langages, outils (ex. "Excel", "Python", "SAP", "AutoCAD").
- soft_skills : qualités comportementales, traduites en français (ex. "Travail en équipe", "Communication").
- languages : langues parlées, en français (ex. "Anglais", "Français").
- Noms courts (1-4 mots), noms d'outils tels quels, compétences métier traduites en français.
- Maximum 15 hard_skills, 15 tools, 8 soft_skills. N'invente rien qui ne figure pas dans le CV."""


@app.route("/extract-cv-skills", methods=["POST"])
def extract_cv_skills():
    """Analyse CV déterministe : extraction JSON + enregistrement (sans dépendre d'un appel d'outil du chat)."""
    try:
        if not groq_client:
            return jsonify({"error": "GROQ_API_KEY manquant dans le .env."}), 503
        data = request.get_json() or {}
        cv_text = (data.get("cvText") or "").strip()
        student_id = (data.get("student_id") or "").strip()
        if len(cv_text) < 30:
            return jsonify({"error": "Le texte du CV est vide ou illisible."}), 400

        kw = dict(
            model=MODEL,
            temperature=0,
            max_tokens=2500,
            response_format={"type": "json_object"},
            messages=[
                {"role": "system", "content": _CV_SKILLS_SYSTEM},
                {"role": "user", "content": f"CV :\n{cv_text[:15000]}"},
            ],
        )
        if "gpt-oss" in MODEL:
            kw["reasoning_effort"] = "low"
        raw = groq_client.chat.completions.create(**kw).choices[0].message.content or "{}"
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            m = re.search(r"\{[\s\S]*\}", raw)
            parsed = json.loads(m.group(0)) if m else {}

        def _lst(key: str, n: int) -> list[str]:
            v = parsed.get(key)
            return [str(x).strip() for x in v if str(x).strip()][:n] if isinstance(v, list) else []

        hard = _lst("hard_skills", 15) + _lst("languages", 5)
        tools = _lst("tools", 15)
        soft = _lst("soft_skills", 8)
        year = parsed.get("graduation_year")
        try:
            year = int(year) if year else None
        except (TypeError, ValueError):
            year = None

        saved = None
        if student_id and DB_TOOLS_AVAILABLE:
            from db_tools import save_cv_skills

            saved = json.loads(
                save_cv_skills(
                    student_id,
                    hard_skills=hard,
                    soft_skills=soft,
                    tools=tools,
                    target_role=parsed.get("target_role") or None,
                    field_of_study=parsed.get("field_of_study") or None,
                    graduation_year=year,
                )
            )
            if saved.get("error"):
                return jsonify({"error": f"Enregistrement des compétences impossible : {saved['error']}"}), 500

        return jsonify({"hard_skills": hard, "tools": tools, "soft_skills": soft, "saved": saved})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/cv-match", methods=["POST"])
def cv_match():
    try:
        if not groq_client:
            return jsonify({
                "error": (
                    "GROQ_API_KEY manquant. Ajoute GROQ_API_KEY=gsk_... dans bot_cartographe/.env "
                    "ou llm/.env, puis redémarre Flask."
                )
            }), 503

        data = request.get_json() or {}
        cv_text = (data.get("cvText") or "").strip()
        job_offer_text = (data.get("jobOfferText") or "").strip()

        if not cv_text:
            return jsonify({"error": "Le champ 'cvText' est requis"}), 400
        if not job_offer_text:
            return jsonify({"error": "Le champ 'jobOfferText' est requis"}), 400

        try:
            parsed = run_cv_match(groq_client, MODEL, load_skill, cv_text, job_offer_text)
        except json.JSONDecodeError:
            return jsonify({
                "error": "Réponse du modèle invalide, réessaie."
            }), 502

        return jsonify({"match": parsed})

    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/generate-cv-pdf", methods=["POST"])
def generate_cv_pdf():
    try:
        data = request.get_json() or {}
        cv = data.get("cv")
        lang = data.get("lang")
        student_id = data.get("student_id")

        if lang not in ("fr", "en"):
            return jsonify({"error": "Le champ 'lang' doit être 'fr' ou 'en'"}), 400
        if not isinstance(cv, dict):
            return jsonify({"error": "Le champ 'cv' est requis"}), 400

        try:
            tex_source = render_tex(cv, lang)
            pdf_bytes = compile_pdf(tex_source)
        except CvPdfCompileError as e:
            print(f"[cv-pdf] échec de compilation: {e}\n{e.stderr_tail}")
            return jsonify({"error": str(e)}), 500

        _log_document_generation(student_id, "cv", lang)

        full_name = ((cv.get("personal_info") or {}).get("full_name")) or "cv"
        filename = f"CV_{_slugify(full_name)}_{lang}.pdf"

        return Response(
            pdf_bytes,
            mimetype="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/generate-letter-pdf", methods=["POST"])
def generate_letter_pdf():
    try:
        data = request.get_json() or {}
        personal_info = data.get("personal_info")
        company = data.get("company")
        location = data.get("location")
        paragraphs = data.get("paragraphs")
        lang = data.get("lang")
        student_id = data.get("student_id")

        if lang not in ("fr", "en"):
            return jsonify({"error": "Le champ 'lang' doit être 'fr' ou 'en'"}), 400
        if not isinstance(personal_info, dict):
            return jsonify({"error": "Le champ 'personal_info' est requis"}), 400
        if not isinstance(paragraphs, list) or not paragraphs:
            return jsonify({"error": "Le champ 'paragraphs' est requis"}), 400

        try:
            tex_source = render_letter_tex(personal_info, company, location, paragraphs, lang)
            pdf_bytes = compile_pdf(tex_source)
        except CvPdfCompileError as e:
            print(f"[letter-pdf] échec de compilation: {e}\n{e.stderr_tail}")
            return jsonify({"error": str(e)}), 500

        _log_document_generation(student_id, "letter", lang)

        full_name = personal_info.get("full_name") or "lettre"
        filename = f"Lettre_{_slugify(full_name)}_{lang}.pdf"

        return Response(
            pdf_bytes,
            mimetype="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/health", methods=["GET"])
def health():
    return jsonify({
        "status": "ok",
        "skills": list_skills(),
        "groq_configured": groq_client is not None,
        "tavily_configured": tavily_client is not None,
        "supabase_configured": DB_TOOLS_AVAILABLE,
        "model": MODEL,
    })


if __name__ == "__main__":
    _here = Path(__file__).resolve().parent
    _root = _here.parent
    print(f"[skills] Dossier : {SKILLS_DIR}")
    print(f"[skills] Disponibles : {list_skills()}")
    print(f"[tools] {[t['function']['name'] for t in TOOLS]}")
    if groq_client:
        print(f"[env] Groq OK — modèle {MODEL}")
    else:
        print(
            "[env] ERREUR : aucune clé Groq (GROQ_API_KEY / GROQ_KEY / GROQ_TOKEN). "
            "POST /chat → 503.",
        )
    if not tavily_client:
        print("[env] Tavily absent — recherche web désactivée.")
    if DB_TOOLS_AVAILABLE:
        print("[env] Supabase OK — outils DB activés.")
    else:
        print("[env] Supabase absent — lance : pip install supabase>=2.0")
    # LLM_PORT (pas PORT) : le .env racine est partagé avec le back, dont PORT=8090.
    port = int(os.environ.get("LLM_PORT", "").strip() or 8007)
    app.run(host="0.0.0.0", port=port, debug=False, threaded=True)
