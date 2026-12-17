# EKARUS wiki

Internal web pages for the EKARUS SCAO bench at the Copernico telescope.
Plain HTML, CSS and JavaScript: no build step, no frameworks, no external requests.

## Folder layout

```
index.html            Sign-in and "request access" page
home.html             Highlights / quick updates
pages/                One HTML file per navigation button
assets/css/main.css   All styling (colours, layout, light/dark, mobile)
assets/js/config.js   Site settings (admin e-mail, home page)
assets/js/users.js    Registered users (hashed e-mails) – edit with the tool below
assets/js/gate.js     Sends visitors who haven't signed in to index.html
assets/js/main.js     Sign-in, request access, sign-out, bench subsystem switching
data/publications.json  Publications list (updated automatically, see "Publications")
assets/img/           Logo (dark version), favicon, schematics (WebP)
assets/img/partners/  Partner logos shown in the footer of every page
assets/fonts/         Barlow font files (SIL Open Font License)
tools/manage_users.py Add / remove / list registered users
.nojekyll             Tells GitHub Pages to publish the files as they are
```

## Editing pages

- **Navigation** is written in every page (left and right `<nav>` blocks). If you add or
  rename a page, update the nav in all HTML files. The current page is marked with
  `aria-current="page"`, which highlights its button.
- **Observation schedule → Calendar & proposals** opens the schedule site, which is the server's own address (`serverUrl`), in a new tab. Until `serverUrl` is set, it shows `pages/observation-schedule.html`.
- **Documentation** (`pages/documentation.html`): sections for results, design documents, logs and user guides; copy an `<li>` to add a document.
- **OAO school** button: opens two sub-buttons (Main webpage, Tutorials); the links are in the left `<nav>` of every page.
- **RTC & ICS** (`pages/bench.html`, panel `id="rtc-ics"`): replace the placeholder text, schematic and latency values.
- **DAO-EKARUS** button links straight to the DAO server; `pages/dao-ekarus.html` is kept but not linked.
- **Team photos** (`pages/team.html`): save each photo as `assets/img/team/<first-last>.webp` (about 300 px wide) and replace that person's `<span class="photo" ...></span>` with `<img class="photo" src="../assets/img/team/<first-last>.webp" width="300" height="360" alt="">`. The members table is below the diagram.
- **Partner logos**: the `<footer class="partners">` block at the bottom of every page.
- **Banner** (empty = hidden): edit it on the admin page ("Wiki home page"); it's stored in `data/site.json`.
- **Highlights**: add a new `<li>` at the top of the list in `home.html`.
- **Bench subsystems** (`pages/bench.html`): each subsystem is a
  `<section class="subsystem-panel" id="...">` with a matching
  `<button data-target="...">`. Panels can be linked directly, e.g.
  `pages/bench.html#wfs-channel`.
- **Images**: put them in `assets/img/` (WebP or JPEG, ideally under ~200 KB) and always
  set `width`, `height` and `alt`.

## Menus

- Left (project): Team, Telescope, Bench Architecture, DAO-EKARUS, Documentation.
- Right (activities): Observation schedule (Technical nights plan, and the Calendar & proposals
  site on the server), OAO school, Publications, To do's, Contact us.
- **Publications** (`pages/publications.html`): searchable list with filters (year, author, type,
  works that only mention EKARUS) and sorting. The list is `data/publications.json`, updated
  automatically every 3 months; team members can add a publication with the form on the page.
  See "Publications" below.
- The menus are written in every page: when you add or rename a page, update them in all files.

## Signing in

Opening the wiki always shows the sign-in page. Team members type their e-mail and they're in
(no password) until they close the browser.
With the server connected (`serverUrl`), the server checks the team list; admins (ADMIN_EMAILS)
tick **Sign in as admin** on the sign-in page: after the e-mail they enter the admin password
on the server and land on the admin pages. If the
server can't be reached, the wiki uses its own list (`assets/js/users.js`).

## Admin, contact form and editable content

These need the EKARUSwiki server (`server/` folder) to be running and `serverUrl` set in
`assets/js/config.js`; see `server/README.md`.

- **Contact us** (`pages/contact.html`) and **Request access** (`index.html`) send their message to
  the server, which stores it on the admin page and e-mails the admins. No mail program is used.
- Admins open the admin pages with **Sign in as admin** on the sign-in page (`serverUrl` + `/admin/`).
- The banner and the Highlights come from `data/site.json`, which the admin page edits. The text
  written in the HTML pages is only a fallback (e.g. when a page is opened from disk).

## To-do list

The To-do page reads its list live from the Google spreadsheet linked at the bottom of
`pages/todo.html` (the link with `data-todo-file`). Edit the spreadsheet and the page shows the change
the next time it's opened (and every 2 minutes while it stays open). To use another spreadsheet,
change only that link.

The spreadsheet must be a Google Sheets file (not an uploaded .xlsx) shared as "Anyone with the
link". The first sheet is read, or the one given by `gid=` in the link. Every column is shown, in the
sheet's order, with the sheet's own header (translated if `assets/js/i18n.js` has it), so a new
column appears by itself. The rows written in `todo.html` are shown only if the spreadsheet can't
be read.

Settings, as attributes on the `<table>` in the page (by the sheet's header text, not in the code):
- `data-status-column="Status"`: that column is shown as coloured labels;
- `data-status-colors="Done: #11734b/#d4edbc; Open: #bfe1f6/#0a53a8"`: colour of each status as
  background/text, copied from the sheet's chips (in Sheets: select the cell → Data validation →
  the colour next to each option shows its code under "Custom"). One colour alone also works (the
  text is then black or white), or a name: green, amber, blue, red, grey, purple. Statuses not
  listed get a grey chip. The sheet's own colours can't be read through the public link, so they
  are set here;
- `data-done-status="Done; Completed"`: rows with these statuses are shown as done, and a
  "Hide completed" switch appears above the table (each reader's choice is remembered in their browser);
- `data-group-by="When"` (Technical nights plan): rows with the same value go under one heading line.
- `data-newest-first`: the rows at the bottom of the sheet (the latest added) are shown first;
- `data-column-widths="Task: 2.5; Due: 0.75; Notes: 2.2"`: relative column widths by header
  (columns not listed count 1). Long text wraps inside its column, and dates wrap after a "/".

## Technical nights plan

Works like the To-do list (same settings, see above): `pages/schedule.html` reads its plan live
from the Google spreadsheet linked at the bottom of the page (the link with `data-sheet-file`).
Rows are grouped by the "When" column (`data-group-by`), in the order of the spreadsheet.

## Publications

The list on the Publications page is `data/publications.json`. It is kept up to date in two ways.

**Automatic check, every 3 months.** The GitHub Action `.github/workflows/publications.yml`
runs on 1 January, April, July and October (05:17 UTC). The script
`.github/scripts/update_publications.py` searches
- NASA ADS (articles, SPIE proceedings, arXiv; needs the `ADS_TOKEN` secret, see below),
- Crossref (DOIs of journals and SPIE proceedings),
- arXiv (preprints)

for works that mention EKARUS in the title, abstract or text, and
- adds the new ones (works that mention EKARUS only in the abstract or text are marked "Mentions EKARUS"),
- fills in the DOI when a listed preprint or talk has since been published,
- checks again the publications added by hand that aren't verified yet,
- writes the date of the check (`checked`), commits the file, and GitHub Pages shows it a minute later.

To run it at any time: GitHub → **Actions** → "Update publications" → **Run workflow**. The log
lists what was added, filled in and verified.

**NASA ADS token (once).** Without it the check still runs, with Crossref and arXiv only.
1. Sign in at https://ui.adsabs.harvard.edu → Account → Settings → **API Token** → Generate.
2. GitHub repository → Settings → Secrets and variables → **Actions** → New repository secret:
   name `ADS_TOKEN`, value the token.

**Added by hand.** The "Add a publication" form on the page (title, authors, where and when
published, type, DOI or link) is for publications that aren't on NASA ADS, SPIE or arXiv, such as
a talk or a poster. Only signed-in team members can use it, and it needs the EKARUSwiki server
with its GitHub token (`server/README.md`). The server looks the publication up right away:
- found on a service (same DOI and title, or a closely matching title): saved as verified;
- not found: saved with the badge "Added by hand, not yet verified" and a note that it requires
  verification on known publisher services; every automatic check looks again, and marks it
  verified when a service has it.
The admins get an e-mail for each publication added by hand.

**Deleting.** Admins delete publications added by hand on the EKARUSwiki server: Admin →
Publications (the wiki shows admins a "Delete" link on those entries). Deleted ones go on the
`excluded` list.

**Editing by hand.** You can also edit `data/publications.json` directly on GitHub: one `{ ... }`
block per publication (`title`, `authors` as "Surname, Initials", `year`, `venue`, `type`: paper,
proceedings, preprint, poster or talk, `doi` or `url`, `related`: true for works that only
mention EKARUS). To remove a wrong entry for good, delete its block and put its DOI (or its title,
if it has no DOI) in the `excluded` list, so the automatic check doesn't add it again.

Note: GitHub pauses scheduled Actions in a repository with no activity (commits) for 60 days, and
says so on the Actions page and by e-mail. If that happens, click **Enable workflow** there.

## Publishing on GitHub Pages

1. This folder is `docs/` in the EKARUS repository; push the repository to the `main` branch.
2. Repository **Settings → Pages → Build and deployment**: Source "Deploy from a branch",
   branch `main`, folder **`/docs`** (so only the wiki pages are published, not the server code).
3. The site appears at `https://<user-or-org>.github.io/<repository>/` after a minute or two.

You can also open `docs/index.html` directly from disk to preview; no server is needed.

## Registering users

1. **One-time setup:** set `adminEmail` in `assets/js/config.js`, then register yourself:
   `python tools/manage_users.py add you@inaf.it --note "admin"`
2. **A colleague asks for access:** on the sign-in page they open "Request access" and send
   the pre-filled e-mail to the admin address.
3. **The admin registers them:**
   ```
   python tools/manage_users.py add colleague@inaf.it --note "initials"
   git add assets/js/users.js && git commit -m "Register user" && git push
   ```
4. Reply to the colleague: they can sign in with that address once GitHub has republished.

Other commands: `remove <email>`, `check <email>`, `list`.
Sign-in is remembered per browser until the user presses "Sign out".

## Important: this is not real access protection

GitHub Pages publishes every file in the repository to anyone with the URL, so:

- page contents can be read without signing in (by fetching the files directly or
  disabling JavaScript);
- the hashed e-mails in `users.js` can be matched against guessed addresses.

Treat the sign-in as a doorbell for the team, and don't put confidential material on the
site. If restricted access is needed later, the same files can be moved without changes to
a host that checks identity before serving any page, for example GitLab Pages with access
control (only project members can view) or Cloudflare Pages behind Cloudflare Access
(login by one-time code sent to a registered e-mail). Then `gate.js`, `users.js` and the
sign-in form can be dropped.

## Languages (English, Italiano, Français)

The EN / IT / FR buttons at the top right switch the language; the choice is kept in that
browser. On a first visit the wiki follows the browser's language. French pages show a note that
the French translation was made with AI, with a contact for corrections.

- **Content pages** (Team, Telescope, Bench Architecture, Documentation, Technical nights plan,
  DAO-EKARUS, Observation schedule) hold three blocks one after the other inside `<main>`:
  `<div data-lang-block="en">`, `"it"` and `"fr"`, each between `<!-- lang:xx -->` comments.
  Edit the text of each language in its own block. Inside the Italian and French blocks the `id`s
  end in `-it` / `-fr`, so they stay unique; keep that when you add an `id` there.
- **Menus, buttons, forms and messages**, and the text of the sign-in, home, Contact us, To do's
  and Publications pages, are in `assets/js/i18n.js`: each English phrase with its Italian and
  French version side by side. If you change an English phrase on one of those pages, change the
  same phrase in `i18n.js`, otherwise the page shows English for it.
- **Home page highlights and banner** come from the admin page, which has Italian and French
  fields; empty ones show the English text.
- The observation schedule site shows the English block of the Telescope, EKARUS and Team pages.
