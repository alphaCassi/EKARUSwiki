"""EKARUSwiki server: the active part of the EKARUS wiki.

The wiki pages themselves are static (docs/, published by GitHub Pages). Everything that has
to receive, store or change something runs here:

  /, /dashboard, /proposals/..., /info/...
                        the EKARUS Observation Schedule site (its own address: this server's)
  /account/...          sign-in: e-mail only for the EKARUS team, admin password for the
                        admin pages, registration with password for external observers
  /admin/...            EKARUSwiki admin: overview, messages, team, wiki content, accounts
  /admin/schedule/...   observation schedule, admin side (proposals, nights)
  /api/...              called by the wiki: team sign-in check, contact form, access requests
"""
import os
from datetime import date

from flask import Flask, redirect

from . import db, security


def _default_database(instance_path):
    # Older installs called the database file scheduler.sqlite3: keep using it if it exists.
    old = os.path.join(instance_path, "scheduler.sqlite3")
    return old if os.path.exists(old) else os.path.join(instance_path, "ekaruswiki.sqlite3")


def _clean_secret(value):
    """A value from .env without accidental spaces or surrounding quotes ("..." or '...')."""
    value = (value or "").strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
        value = value[1:-1]
    return value


def create_app(test_config=None):
    app = Flask(__name__, instance_relative_config=True)
    os.makedirs(app.instance_path, exist_ok=True)
    app.config.from_mapping(
        SECRET_KEY=os.environ.get("SECRET_KEY", "dev-only-change-me"),
        DATABASE=os.environ.get("DATABASE") or _default_database(app.instance_path),
        # Comma-separated list. These addresses become admins when they register or sign in.
        ADMIN_EMAILS=os.environ.get("ADMIN_EMAILS", "oleksandra.rebrysh@inaf.it"),
        # Password for the admin pages (asked at every admin sign-in).
        ADMIN_PASSWORD=_clean_secret(os.environ.get("ADMIN_PASSWORD", "")),
        # Admin access ends after this many minutes without opening an admin page.
        # Proposal attachments: number of files and size of each (MB)
        UPLOAD_MAX_FILES=int(os.environ.get("UPLOAD_MAX_FILES", "5") or 5),
        UPLOAD_MAX_MB=int(os.environ.get("UPLOAD_MAX_MB", "10") or 10),
        # Attached files are deleted this many days after the proposal's last observing night.
        RETENTION_DAYS=int(os.environ.get("RETENTION_DAYS", "14") or 14),
        ADMIN_IDLE_MINUTES=int(os.environ.get("ADMIN_IDLE_MINUTES", "15") or 15),
        # Public address of this server, used in e-mail links.
        BASE_URL=os.environ.get("BASE_URL", "http://localhost:5000").rstrip("/"),
        # Address of the published wiki (GitHub Pages).
        WIKI_URL=os.environ.get("WIKI_URL", ""),
        # E-mail: if SMTP_HOST is empty, messages are saved as .eml files in instance/outbox.
        SMTP_HOST=os.environ.get("SMTP_HOST", ""),
        SMTP_PORT=int(os.environ.get("SMTP_PORT", "587")),
        SMTP_USER=os.environ.get("SMTP_USER", ""),
        SMTP_PASSWORD=os.environ.get("SMTP_PASSWORD", ""),
        SMTP_STARTTLS=os.environ.get("SMTP_STARTTLS", "1") == "1",
        MAIL_FROM=os.environ.get("MAIL_FROM", "EKARUSwiki <no-reply@example.org>"),
        # Wiki integration: the GitHub repository holding the wiki (docs/ folder) and a
        # fine-grained token with "Contents: read and write" on that repository only.
        GITHUB_REPO=os.environ.get("GITHUB_REPO", "alphaCassi/EKARUSwiki"),
        GITHUB_BRANCH=os.environ.get("GITHUB_BRANCH", "main"),
        GITHUB_TOKEN=os.environ.get("GITHUB_TOKEN", ""),
        # Optional NASA ADS API token, to also check publications added by hand on ADS.
        ADS_TOKEN=_clean_secret(os.environ.get("ADS_TOKEN", "")),
        # Proposals sent without dates: the largest estimate of nights accepted.
        MAX_NIGHTS_ESTIMATE=int(os.environ.get("MAX_NIGHTS_ESTIMATE", "30")),
        # Extra sites allowed to send the contact form (comma-separated), e.g. http://localhost:8000
        CORS_ORIGINS=os.environ.get("CORS_ORIGINS", ""),
        # Behind nginx or a Cloudflare tunnel: trust its X-Forwarded-For header (rate limiting)
        PROXY_FIX=os.environ.get("PROXY_FIX", "0") == "1",
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_SECURE=os.environ.get("SESSION_COOKIE_SECURE", "1") == "1",
    )
    # whole request limit (Flask's default is "no limit"): all attachments plus the form
    app.config["MAX_CONTENT_LENGTH"] = (app.config["UPLOAD_MAX_FILES"] * app.config["UPLOAD_MAX_MB"] + 2) * 1024 * 1024
    if test_config:
        app.config.update(test_config)

    if app.config["PROXY_FIX"]:
        from werkzeug.middleware.proxy_fix import ProxyFix
        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1)

    db.init_app(app)
    security.init_app(app)

    from . import accounts, admin, api, calculators
    from .schedule import admin as schedule_admin, views as schedule_views
    app.register_blueprint(accounts.bp)
    app.register_blueprint(admin.bp)
    app.register_blueprint(api.bp)
    app.register_blueprint(calculators.bp)
    app.register_blueprint(schedule_views.bp)
    app.register_blueprint(schedule_admin.bp)

    @app.before_request
    def _cleanup_old_files():
        from .schedule.files import delete_expired
        delete_expired()

    @app.errorhandler(413)
    def too_large(e):
        from flask import flash, redirect, request
        flash(f"The attachments are too large: at most {app.config['UPLOAD_MAX_FILES']} files of "
              f"{app.config['UPLOAD_MAX_MB']} MB each.", "error")
        return redirect(request.path)

    @app.route("/robots.txt")
    def robots():
        """Ask search engines not to index anything on this server."""
        return "User-agent: *\nDisallow: /\n", 200, {"Content-Type": "text/plain"}

    @app.after_request
    def security_headers(resp):
        resp.headers.setdefault("X-Frame-Options", "DENY")              # no embedding in other sites
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
        resp.headers.setdefault("Referrer-Policy", "same-origin")
        resp.headers.setdefault("X-Robots-Tag", "noindex, nofollow")
        return resp

    @app.route("/schedule/", defaults={"rest": ""})
    @app.route("/schedule/<path:rest>")
    def old_schedule_address(rest):
        """The schedule used to live under /schedule/: keep old links working."""
        return redirect("/" + rest, code=301)

    @app.context_processor
    def team_flag():
        """Team members see links back to the (internal) wiki; external observers don't."""
        from flask import g
        from . import team
        user = getattr(g, "user", None)
        return {"is_team": bool(user is not None and team.is_team(user["email"]))}

    @app.template_filter("nicedate")
    def nicedate(value):
        return date.fromisoformat(value[:10]).strftime("%a %d %b %Y")

    @app.template_filter("monthname")
    def monthname(value):
        return date.fromisoformat(value[:7] + "-01").strftime("%B %Y")

    @app.template_filter("shortdate")
    def shortdate(value):
        return value[:16].replace("T", " ")

    return app
