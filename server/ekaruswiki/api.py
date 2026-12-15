"""Endpoints called from the wiki (a different site), so they answer with CORS headers.

POST /api/signin  {email}   wiki sign-in: is this a team member (and an admin)?
POST /api/contact   {kind: "contact"|"access", name (contact) or first_name + last_name (access),
                     email, topic, page, message, website}
  - "contact": a change request for the wiki
  - "access":  a request to be registered on the wiki
  - "website" is a hidden field people never fill in; bots do (spam trap)
The message is stored for the admin page and e-mailed to the admins.
POST /api/publications {email, title, authors, venue, year, type, doi, url, website}
  - a publication added by hand on the Publications page (see add_publication)
"""
import hashlib
import re
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit

from flask import Blueprint, current_app, jsonify, request, url_for

from . import mail
from .db import get_db, now

bp = Blueprint("api", __name__, url_prefix="/api")

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
MAX_PER_HOUR = 5
LIMITS = {"name": 120, "email": 200, "topic": 120, "page": 200, "message": 5000}
TOPICS = ["Content correction", "New content", "Design / layout", "Broken link", "Other"]


def allowed_origins():
    origins = set()
    wiki = current_app.config.get("WIKI_URL", "")
    if wiki:
        u = urlsplit(wiki)
        origins.add(f"{u.scheme}://{u.netloc}")
    extra = current_app.config.get("CORS_ORIGINS", "")
    origins.update(o.strip().rstrip("/") for o in extra.split(",") if o.strip())
    return origins


@bp.after_request
def cors(resp):
    origin = request.headers.get("Origin", "")
    if origin and origin in allowed_origins():
        resp.headers["Access-Control-Allow-Origin"] = origin
        resp.headers["Access-Control-Allow-Methods"] = "POST, OPTIONS"
        resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
        resp.headers["Access-Control-Max-Age"] = "3600"
        resp.headers["Vary"] = "Origin"
    return resp


def fail(msg, code=400):
    return jsonify(ok=False, error=msg), code


@bp.route("/contact", methods=["POST", "OPTIONS"])
def contact():
    if request.method == "OPTIONS":
        return "", 204
    data = request.get_json(silent=True) or {}
    if data.get("website"):                      # spam trap filled in: pretend success
        return jsonify(ok=True)

    kind = data.get("kind", "contact")
    if kind not in ("contact", "access"):
        return fail("Unknown request type.")
    f = {k: str(data.get(k, "")).strip()[:n] for k, n in LIMITS.items()}
    f["email"] = f["email"].lower()
    from . import names
    if kind == "access":                         # access requests: first name and surname
        f["name"] = names.full_name(str(data.get("first_name", ""))[:60], str(data.get("last_name", ""))[:60])
        if not names.has_surname(f["name"]):
            return fail("Enter your first name and surname.")
    else:
        f["name"] = names.clean(f["name"])
    if not f["name"]:
        return fail("Enter your name.")
    if not EMAIL_RE.match(f["email"]):
        return fail("Enter a valid e-mail address.")
    if kind == "contact" and not f["message"]:
        return fail("Write what you'd like to change.")
    if kind == "contact" and f["topic"] not in TOPICS:
        f["topic"] = "Other"

    db = get_db()
    ip_hash = hashlib.sha256((request.remote_addr or "").encode()).hexdigest()[:16]
    since = (datetime.now(timezone.utc) - timedelta(hours=1)).replace(microsecond=0).isoformat()
    recent = db.execute("SELECT COUNT(*) FROM messages WHERE ip_hash = ? AND created_at >= ?",
                        (ip_hash, since)).fetchone()[0]
    if recent >= MAX_PER_HOUR:
        return fail("Too many messages in a short time. Please try again in an hour.", 429)

    cur = db.execute(
        "INSERT INTO messages (created_at, kind, name, email, topic, page, body, ip_hash)"
        " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (now(), kind, f["name"], f["email"], f["topic"], f["page"], f["message"], ip_hash))
    db.commit()
    msg = db.execute("SELECT * FROM messages WHERE id = ?", (cur.lastrowid,)).fetchone()

    subject = (f"Wiki access request from {f['name']}" if kind == "access"
               else f"Wiki change request: {f['topic']}")
    mail.send(mail.admin_addresses(), subject, "message_admin", reply_to=f["email"], m=msg,
              link=url_for("admin.message", mid=msg["id"]))
    return jsonify(ok=True)


@bp.route("/signin", methods=["POST", "OPTIONS"])
def signin():
    """Wiki sign-in page: is this e-mail on the team? Answers with the name and admin flag.
    The wiki's Admin item opens the admin pages, which ask for the admin password."""
    if request.method == "OPTIONS":
        return "", 204
    from . import protect, team
    from .accounts import team_user
    data = request.get_json(silent=True) or {}
    email = str(data.get("email", "")).strip().lower()[:200]
    if protect.is_bot(data.get("website")):
        protect.log_signin(email, "wiki", False, "bot trap")
        return fail("This address isn't on the team list. Request access below.", 403)
    if protect.blocked("signin"):
        protect.log_signin(email, "wiki", False, "blocked")
        return fail("Too many attempts from this connection. Please wait a few minutes and try again.", 429)
    if not EMAIL_RE.match(email):
        return fail("Enter a valid e-mail address.")
    if not team.is_team(email):
        protect.failed("signin")
        protect.log_signin(email, "wiki", False, "not on the team")
        return fail("This address isn't on the team list. Request access below.", 403)
    user = team_user(email)
    protect.log_signin(email, "wiki", True)
    return jsonify(ok=True, name=user["name"], admin=email in mail.admin_addresses())


# ---------------------------------------------------------------- publications added by hand
PUBLICATIONS_PATH = "docs/data/publications.json"


@bp.route("/publications", methods=["POST", "OPTIONS"])
def add_publication():
    """Publications page: a team member adds a publication that isn't found automatically.
    It's checked on the services (NASA ADS, Crossref/SPIE, DataCite/arXiv/Zenodo) right away;
    if nothing matches, it's listed as "not yet verified" and checked again every 3 months."""
    if request.method == "OPTIONS":
        return "", 204
    import json
    from datetime import date
    from . import github, names, protect, pubcheck, team
    data = request.get_json(silent=True) or {}
    if protect.is_bot(data.get("website")):
        return jsonify(ok=True, verified=False)
    email = str(data.get("email", "")).strip().lower()[:200]
    if protect.blocked("publication", email):
        return fail("Too many attempts from this connection. Please wait a few minutes and try again.", 429)
    protect.failed("publication", email)                 # every submission counts toward the limit
    if not team.is_team(email):
        return fail("Only signed-in EKARUS team members can add publications.", 403)

    title = re.sub(r"\s+", " ", str(data.get("title", ""))).strip()[:400]
    authors = [re.sub(r"\s+", " ", a).strip()[:120]
               for a in re.split(r"[;\n]+", str(data.get("authors", ""))) if a.strip()][:300]
    venue = re.sub(r"\s+", " ", str(data.get("venue", ""))).strip()[:300]
    kind = str(data.get("type", "paper"))
    doi = pubcheck.norm_doi(str(data.get("doi", ""))[:200])
    url = str(data.get("url", "")).strip()[:500]
    try:
        year = int(str(data.get("year", "")).strip())
    except ValueError:
        year = 0
    if not title or not authors or not venue:
        return fail("Fill in the title, the authors and where it was published.")
    if not 1990 <= year <= date.today().year + 1:
        return fail("Enter the year of publication.")
    if kind not in pubcheck.TYPES:
        kind = "paper"
    if doi and not re.match(r"^10\.\d{4,9}/\S+$", doi):
        return fail("The DOI doesn't look right. It starts with 10., e.g. 10.1117/12.3102925.")
    if url and not re.match(r"^https?://", url):
        return fail("The link must start with https://")
    if not github.configured():
        return fail("Publications can't be added right now: the server isn't connected to the wiki "
                    "(GITHUB_TOKEN). Please tell the wiki admins.", 503)

    try:
        text, sha = github.read(PUBLICATIONS_PATH)
        store = json.loads(text)
    except (github.GitHubError, ValueError) as e:
        return fail(f"The publication list can't be read: {e}", 502)
    entry = {"title": title, "authors": authors, "year": year, "venue": venue, "type": kind,
             "doi": doi, "url": "" if doi else url}
    if pubcheck.is_known(entry, store.get("publications", [])):
        return fail("This publication is already in the list.", 409)

    verified, services, _ = pubcheck.verify(entry, current_app.config.get("ADS_TOKEN", ""))
    who = team.team_name(email)
    entry.update({"related": not pubcheck.mentions(title), "source": "manual", "verified": verified,
                  "verified_by": services, "added": date.today().isoformat(), "added_by": names.clean(who)})
    store.setdefault("publications", []).append(entry)
    try:
        github.write(PUBLICATIONS_PATH, json.dumps(store, ensure_ascii=False, indent=2) + "\n", sha,
                     f"Add publication (by {who}): {title[:60]}")
    except github.GitHubError as e:
        return fail(f"The publication couldn't be saved: {e}", 502)
    mail.send(mail.admin_addresses(), f"Publication added: {title[:80]}", "publication_added",
              entry=entry, who=who, email=email)
    return jsonify(ok=True, verified=verified, verified_by=services)
