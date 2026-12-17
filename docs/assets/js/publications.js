/* EKARUS wiki — Publications page.
   The list comes from data/publications.json, which is updated automatically every 3 months
   (.github/workflows/publications.yml) and by the "Add a publication" form (sent to the
   EKARUSwiki server, which checks it on NASA ADS, Crossref/SPIE and arXiv). */
(function () {
  "use strict";
  var list = document.getElementById("pub-list");
  var form = document.getElementById("pub-filters");
  if (!list || !form) return;

  var T = window.ekarusT || function (s, v) { if (v) Object.keys(v).forEach(function (k) { s = s.split("{" + k + "}").join(v[k]); }); return s; };
  var TYPES = { paper: T("Refereed paper"), proceedings: T("Proceedings"), preprint: T("Preprint"),
                poster: T("Poster"), talk: T("Talk") };
  var SHOW_AUTHORS = 6;
  var root = document.documentElement.getAttribute("data-root") || "";
  var data = [];
  var adminServer = ((window.EKARUS_CONFIG || {}).serverUrl || "").replace(/\/$/, "");
  var isAdmin = false;
  try { isAdmin = window.sessionStorage.getItem("ekarus.admin") === "1"; } catch (e) {}

  function surname(a) { return a.split(",")[0].trim(); }
  function display(a) {                       // "Héritier, C. T." -> "C. T. Héritier"
    var p = a.split(",");
    return p.length > 1 ? p[1].trim() + " " + p[0].trim() : a;
  }
  function norm(s) { return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase(); }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }

  // ---- Year and Author menus, filled from the data
  function fillMenus() {
    var years = [], authors = [];
    data.forEach(function (p) {
      if (p.year && years.indexOf(p.year) === -1) years.push(p.year);
      (p.authors || []).forEach(function (a) { if (authors.indexOf(a) === -1) authors.push(a); });
    });
    years.sort(function (a, b) { return b - a; });
    authors.sort(function (a, b) { return norm(a).localeCompare(norm(b)); });
    form.year.length = 1; form.author.length = 1;
    years.forEach(function (y) { form.year.add(new Option(String(y), String(y))); });
    authors.forEach(function (a) { form.author.add(new Option(a, a)); });
  }

  function item(p, highlight) {
    var li = el("li", "pub" + (p.source === "manual" && !p.verified ? " pub-unverified" : ""));
    var link = p.doi ? "https://doi.org/" + p.doi : p.url;

    var head = el("div", "pub-head");
    head.appendChild(el("span", "pub-year", String(p.year || "")));
    head.appendChild(el("span", "pub-type", TYPES[p.type] || p.type));
    if (p.related) head.appendChild(el("span", "pub-type pub-related", T("Mentions EKARUS")));
    if (p.source === "manual") {
      head.appendChild(p.verified
        ? el("span", "pub-type pub-verified", T("Added by hand, verified"))
        : el("span", "pub-type pub-pending", T("Added by hand, not yet verified")));
    }
    li.appendChild(head);

    var title = el("h3", "pub-title");
    if (link) {
      var a = el("a", "ext", p.title);
      a.href = link; a.target = "_blank"; a.rel = "noopener";
      title.appendChild(a);
    } else {
      title.textContent = p.title;
    }
    li.appendChild(title);

    // authors: the first few, the rest behind "and N more"; the selected author is highlighted
    var authors = p.authors || [];
    var names = authors.map(display);
    var authorsEl = el("p", "pub-authors");
    function addNames(arr, offset, into) {
      arr.forEach(function (n, i) {
        into.appendChild(el("span", authors[offset + i] === highlight ? "pub-me" : "", n));
        if (i < arr.length - 1) into.appendChild(document.createTextNode(", "));
      });
    }
    if (names.length > SHOW_AUTHORS) {
      addNames(names.slice(0, SHOW_AUTHORS), 0, authorsEl);
      var more = el("details", "pub-more");
      more.appendChild(el("summary", "", " " + T("and {n} more", { n: names.length - SHOW_AUTHORS })));
      var rest = el("span");
      rest.appendChild(document.createTextNode(", "));
      addNames(names.slice(SHOW_AUTHORS), SHOW_AUTHORS, rest);
      more.appendChild(rest);
      authorsEl.appendChild(more);
    } else {
      addNames(names, 0, authorsEl);
      if (p.authorsIncomplete) authorsEl.appendChild(document.createTextNode(", et al."));
    }
    li.appendChild(authorsEl);

    var venue = el("p", "pub-venue", p.venue);
    if (p.doi) {
      venue.appendChild(document.createTextNode(", DOI "));
      var d = el("a", "", p.doi);
      d.href = "https://doi.org/" + p.doi; d.target = "_blank"; d.rel = "noopener";
      venue.appendChild(d);
    } else if (p.url && (p.type === "paper" || p.type === "proceedings")) {
      venue.appendChild(document.createTextNode(T(", DOI not yet available")));
    }
    li.appendChild(venue);

    if (p.source === "manual") {
      var note = p.verified
        ? T("Added by {who}; found on {where}.", { who: p.added_by || "—", where: (p.verified_by || []).join(", ") })
        : T("Added by {who}. Requires verification on known publisher services (NASA ADS, SPIE, arXiv…): it's checked automatically and marked verified when found.", { who: p.added_by || "—" });
      var noteEl = el("p", "pub-note", note);
      // admins: a link to delete it on the EKARUSwiki server (asks for the admin password there)
      if (isAdmin && adminServer) {
        var del = el("a", "pub-delete", T("Delete"));
        del.href = adminServer + "/admin/publications";
        del.target = "_blank"; del.rel = "noopener";
        noteEl.appendChild(document.createTextNode(" "));
        noteEl.appendChild(del);
      }
      li.appendChild(noteEl);
    }
    return li;
  }

  function update() {
    var q = norm(form.q.value.trim());
    var year = form.year.value, author = form.author.value, type = form.type.value;
    var withRelated = form.related.checked;

    var rows = data.filter(function (p) {
      if (year && String(p.year) !== year) return false;
      if (author && (p.authors || []).indexOf(author) === -1) return false;
      if (type && p.type !== type) return false;
      if (!withRelated && p.related) return false;
      if (q && norm(p.title + " " + (p.authors || []).join(" ") + " " + p.venue).indexOf(q) === -1) return false;
      return true;
    });

    var sort = form.sort.value;
    rows.sort(function (a, b) {
      if (sort === "oldest") return a.year - b.year || (a.related - b.related) || a.title.localeCompare(b.title);
      if (sort === "title") return a.title.localeCompare(b.title);
      if (sort === "author") return norm(surname((a.authors || [""])[0])).localeCompare(norm(surname((b.authors || [""])[0])));
      return b.year - a.year || (a.related - b.related) || a.title.localeCompare(b.title);  // newest first, EKARUS papers before related ones
    });

    list.textContent = "";
    rows.forEach(function (p) { list.appendChild(item(p, author)); });
    document.getElementById("pub-count").textContent =
      T(rows.length === 1 ? "{n} publication" : "{n} publications", { n: rows.length }) +
      (rows.length !== data.length ? T(" of {m}", { m: data.length }) : "");
    document.getElementById("pub-empty").hidden = rows.length > 0;
  }

  form.addEventListener("input", update);
  form.addEventListener("change", update);
  form.addEventListener("submit", function (e) { e.preventDefault(); });
  form.addEventListener("reset", function () { setTimeout(update, 0); });

  function load() {
    return fetch(root + "data/publications.json?t=" + Date.now(), { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (store) {
        data = (store.publications || []).filter(function (p) { return p && p.title; });
        var checked = document.getElementById("pub-checked");
        if (checked && store.checked) {
          var d = new Date(store.checked + "T12:00:00");
          var locale = { it: "it-IT", fr: "fr-FR" }[window.ekarusLang] || "en-GB";
          checked.textContent = T("Last check: {date}.", { date: isNaN(d) ? store.checked :
            d.toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" }) });
        }
        fillMenus();
        update();
      })
      .catch(function () {
        document.getElementById("pub-count").textContent = T("The publication list couldn't be loaded. Please reload the page.");
      });
  }
  load();

  // ---- "Add a publication": sent to the EKARUSwiki server, which checks it and adds it to the list
  var addForm = document.getElementById("pub-add");
  var dialog = document.getElementById("pub-add-dialog");
  var openBtn = document.getElementById("pub-add-open");
  if (!addForm || !dialog || !openBtn) return;
  openBtn.addEventListener("click", function () {
    if (dialog.showModal) dialog.showModal(); else dialog.setAttribute("open", "");
    addForm.elements.title.focus();
  });
  function closeDialog() { if (dialog.close) dialog.close(); else dialog.removeAttribute("open"); }
  document.getElementById("pub-add-close").addEventListener("click", closeDialog);
  dialog.addEventListener("click", function (e) { if (e.target === dialog) closeDialog(); });  // click outside
  var msg = document.getElementById("pub-add-message");
  var server = ((window.EKARUS_CONFIG || {}).serverUrl || "").replace(/\/$/, "");
  function say(state, text) { msg.setAttribute("data-state", state); msg.textContent = text; }
  if (!server) {
    addForm.querySelector("fieldset").disabled = true;
    say("error", T("Adding publications needs the EKARUSwiki server, which isn't connected to the wiki yet."));
    return;
  }
  addForm.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var f = addForm.elements;
    var email = "";
    try { email = window.sessionStorage.getItem("ekarus.email") || ""; } catch (e) {}
    var body = {
      email: email, title: f.title.value.trim(), authors: f.authors.value.trim(), venue: f.venue.value.trim(),
      year: f.year.value.trim(), type: f.type.value, doi: f.doi.value.trim(), url: f.url.value.trim(),
      website: f.website ? f.website.value : ""
    };
    if (!body.title || !body.authors || !body.venue || !body.year) {
      say("error", T("Fill in the title, the authors, where and when it was published."));
      return;
    }
    var button = addForm.querySelector("button[type=submit]");
    button.disabled = true;
    say("", T("Checking NASA ADS, SPIE and arXiv…"));
    fetch(server + "/api/publications", { method: "POST", headers: { "Content-Type": "application/json" },
                                          body: JSON.stringify(body) })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (!res.ok) { say("error", res.error ? T(res.error) : T("Sending failed. Please try again.")); return; }
        addForm.reset();
        say("ok", res.verified
          ? T("Added and verified on {where}. It appears in the list within a minute or two.", { where: (res.verified_by || []).join(", ") })
          : T("Added, marked as not yet verified: it wasn't found on NASA ADS, SPIE or arXiv yet. It's checked again automatically. It appears in the list within a minute or two."));
        setTimeout(load, 90 * 1000);              // GitHub Pages needs a moment to publish the change
      })
      .catch(function () { say("error", T("The server can't be reached. Please try again later.")); })
      .then(function () { button.disabled = false; });
  });
})();
