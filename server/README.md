# EKARUSwiki server

The active part of EKARUS. The wiki pages (`docs/`) are static and published by GitHub Pages
for the team; this server does everything else:

| Address | What |
|---|---|
| `/` | **EKARUS Observation Schedule** site: this server's address *is* the schedule site. Every page needs signing in first |
| `/dashboard` | Observers' dashboard: their proposals and statuses, upcoming nights |
| `/proposals/new`, `/proposals/<n>` | Submit and follow a proposal |
| `/info/telescope`, `/info/bench`, `/info/team` | Wiki pages shown to signed-in observers (read live from the wiki) |
| `/account/…` | Sign-in (see below), observer registration, password reset |
| `/admin/` | **EKARUSwiki admin**: overview, messages, team members, wiki home page content, observer accounts |
| `/admin/schedule/…` | Observation schedule, admin side: proposals to review, nights |
| `/api/…` | Called by the wiki: team sign-in check, contact form, access requests |

Old links to `/schedule/…` are redirected. All sign-ins end when the browser is closed.

## Who signs in how

| Who | How |
|---|---|
| **EKARUS team** (Admin → Team members, approved access requests, the wiki's `users.js`, and all `ADMIN_EMAILS`) | **E-mail only, no password**, on the wiki's sign-in page or this server's. |
| **Admins** (`ADMIN_EMAILS`) | Tick **Sign in as admin** on the wiki's sign-in page, then type the e-mail and the **admin password** (`ADMIN_PASSWORD` in `.env`), every time. Admin access ends at sign-out, when the browser closes, or after `ADMIN_IDLE_MINUTES` (default 15) without opening an admin page. |
| **External observers** | **Register** on the schedule site with a password, confirm their e-mail, then use the calendar, dashboard, proposals and the Telescope / Bench / Team pages. |

Approving a wiki **access request** (Admin → Messages) adds the person to the team list and
e-mails them; no GitHub token is needed. With `GITHUB_TOKEN`, the wiki's own list `users.js`
(used only when this server is off) is updated as well.

## Folder layout

```
ekaruswiki/__init__.py      App setup, settings (read from .env), entry page
ekaruswiki/accounts.py      Sign-in links for the team; observer register, confirm, sign in/out, reset
ekaruswiki/admin.py         Admin: overview, messages, team members, wiki content, observer accounts
ekaruswiki/team.py          Who is on the EKARUS team (sign-in without password)
ekaruswiki/wiki_pages.py    Telescope / Bench / Team pages read from the wiki for observers
ekaruswiki/api.py           /api/contact for the wiki's forms and /api/publications for
                            publications added by hand (CORS, spam trap, rate limit)
ekaruswiki/pubcheck.py      Looks publications up on NASA ADS, Crossref (SPIE), DataCite and arXiv;
                            shared with the quarterly GitHub Action (standard library only)
ekaruswiki/schedule/        Observation schedule (the site at /)
    views.py                  calendar, dashboard, info pages, new proposal, withdraw
    admin.py                  review and decide, cancel allocations, open/close nights
ekaruswiki/db.py            SQLite database; schema.sql has the tables
ekaruswiki/mail.py          Sending e-mail (SMTP), or saving to instance/outbox/ without SMTP
ekaruswiki/github.py        Reading and committing wiki files through the GitHub API
ekaruswiki/wiki_users.py    Format of the wiki's users.js (hashed e-mails)
ekaruswiki/security.py      Sign-in checks, admin check, CSRF protection, signed links
ekaruswiki/templates/       Pages (accounts/, admin/, schedule/) and e-mail texts (email/)
ekaruswiki/static/          CSS, JS, fonts, logo
tests/                      End-to-end tests (no server needed; GitHub is faked)
wsgi.py                     Entry point; loads .env
Dockerfile, docker-compose.yml   Docker setup: see LINUX_SETUP.md
deploy/                     systemd and nginx examples (alternative to Docker)
.env.example                All settings, explained
```

Data lives in `instance/` (database and, without SMTP, the e-mail outbox). Back it up.
An existing `instance/scheduler.sqlite3` from before the rename is used as is.

## Run it on your computer (Windows, Git Bash)

One time:
```bash
cd /d/EKARUS/EKARUSwiki/EKARUSwiki/server
py -m venv .venv
source .venv/Scripts/activate
python -m pip install -r requirements.txt
cp .env.example .env          # then edit .env
```

Every time:
```bash
cd /d/EKARUS/EKARUSwiki/EKARUSwiki/server
source .venv/Scripts/activate
python -m flask --app wsgi run --port 5000
```

If the folder is moved or renamed, delete `.venv` and create it again.

### Reachable from outside: Cloudflare quick tunnel

Put `cloudflared.exe` in this folder (it's ignored by git) and, in a second window:
```bash
./cloudflared.exe tunnel --url http://localhost:5000
```
Use the printed `https://….trycloudflare.com` address as `BASE_URL` in `.env` (restart the
server) and as `serverUrl` in `docs/assets/js/config.js` (commit and push). The address
changes every time the tunnel restarts.

### Reading e-mails without a mail server

```bash
py -c "import email,glob,os; f=max(glob.glob('instance/outbox/*.eml'),key=os.path.getmtime); print(email.message_from_binary_file(open(f,'rb')).get_payload(decode=True).decode())"
```

## Connect the wiki (GitHub token)

*Home page content*, publications added by hand on the Publications page (and the offline copy
of the team list) commit to the wiki repository:

1. GitHub: profile picture → Settings → Developer settings → Personal access tokens →
   **Fine-grained tokens** → Generate new token. Repository access: only `EKARUSwiki`.
   Permissions → Repository → **Contents: Read and write**.
2. `.env`: `GITHUB_TOKEN=<token>`, `GITHUB_REPO=alphaCassi/EKARUSwiki`,
   `WIKI_URL=https://alphacassi.github.io/EKARUSwiki/`. Restart the server.

Keep the token only in `.env` (never in git).

Publications added by hand are checked on Crossref, DataCite and arXiv; also on NASA ADS if
`ADS_TOKEN` is set in `.env` (the same token as the repository secret, see `docs/README.md`,
"Publications"). Without `GITHUB_TOKEN` the form answers that publications can't be added.

## Permanent setup on Linux

See **LINUX_SETUP.md**: Docker plus a free fixed address with Tailscale Funnel.

## Deploy on a Linux server without Docker

1. Copy this folder to e.g. `/opt/ekaruswiki-server`, create `.venv`, install `requirements.txt`.
2. Fill in `.env` (random `SECRET_KEY`, `BASE_URL`, SMTP account, GitHub token).
3. Install `deploy/ekaruswiki-server.service` (gunicorn) and `deploy/nginx.conf` (HTTPS).
4. Set `serverUrl` in the wiki to the server's address.

## Tests

```bash
python -m unittest discover -s tests -v
```

## Not included yet

Editing a proposal after submission, attachments, calendar export (.ics), rate limiting of
sign-in attempts.

## Admin notes

- **Proposals:** rejecting no longer needs a written reason (a default one is sent). A rejected or
  withdrawn proposal can be accepted later from its page ("Accept it now"), on its requested nights
  or any other open night. Accepting reports clearly when a night was taken in the meantime.
- **Proposals without dates:** nights are opened 1 to 3 months ahead, so a proposal can be sent
  without selecting dates. It then needs an estimate of the nights needed (1 to
  `MAX_NIGHTS_ESTIMATE`, default 30) and its time constraints ("none" if any time works). On its
  review page, all open nights are listed to allocate from; with none open yet, open them in
  Admin, Nights first.
- **Nights:** a night can be removed unless a proposal waiting for review requested it.
- **Astronomical calculators** (`/calculators/`, the "Astronomical calculators" tab, opens in a new
  tab, no sign-in needed): atmospheric dispersion, exposure time and signal-to-noise. General tools:
  every value is a field on the page. The presets (sites, telescopes with their detectors, bands with
  zero points, sky brightness and extinction) are in `ekaruswiki/static/calculators/presets.json`:
  copy a block to add one, no code change needed. The calculations run in the browser
  (`static/js/calculators.js`); the refraction model is checked against ERFA in the tests.
- **Publications:** Admin, Publications lists the publications added by hand on the wiki, with a
  Delete button each (needs `GITHUB_TOKEN`). A deleted one also goes on the `excluded` list, so the
  3-monthly check never adds it back. On the wiki, admins see a "Delete" link on those entries.
- **Home page content:** banner, highlights, and pictures (a main picture and one per highlight;
  JPEG, PNG or WebP up to 3 MB, stored in the wiki under `docs/assets/img/highlights/`). Needs
  `GITHUB_TOKEN`: a fine-grained token with access to the wiki repository and Contents: Read and
  write. A wrong token now gives a clear message on the page.
- **Admin rights** on this site count only after the admin password, in that browser session.
- **Calendar:** shown only to signed-in users; months load in the page (`/calendar.json`) without a
  reload. Clicking an available night opens a new proposal with that night ticked.

## Names

Every way of joining (added by an admin, approved access request, observer registration) asks for
the first name and the surname and stores "First Surname". Names saved by earlier versions are
tidied when the server starts (e.g. "oleksandra.rebrysh" becomes "Oleksandra Rebrysh"); a name
without a surname is marked on Team members, where admins can edit any name.

## Proposal attachments

Observers can attach up to `UPLOAD_MAX_FILES` files (default 5) of `UPLOAD_MAX_MB` each (default
10 MB) to a proposal: PDF, images, text, CSV, FITS, office documents or ZIP. Each proposal gets its
own folder named after its code, `instance/uploads/EK-2026-001/`, created when it's submitted (kept
by Docker with the database). Only the proposer and admins can download the files; other observers
can't see another observer's proposal or files.

**Retention:** the folder and its files are deleted `RETENTION_DAYS` (default 14) days after the
proposal's last observing night (the last allocated night, or the last requested one if none was
allocated). The proposal record itself stays. The check runs at start-up and hourly while the
server is used. Observers are told on the form, on the proposal page and in the confirmation e-mail.

## Calendar

Signed-in users see all nights. Clicking a booked night shows the project title, the PI and the
proposal code; only the PI and admins also get a link to the proposal itself.
