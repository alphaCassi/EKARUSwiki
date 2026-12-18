/* EKARUS wiki — page behaviour.
   Loaded with "defer" on every page. Each block below only runs if the page
   contains the elements it needs, so one file serves the whole site. */
(function () {
  "use strict";

  var KEY = "ekarus.access";
  var html = document.documentElement;
  var root = html.getAttribute("data-root") || "";
  var config = window.EKARUS_CONFIG || {};
  html.classList.add("js");

  /* ---------- The EKARUSwiki server (active parts of the wiki), if configured */
  var server = (config.serverUrl || "").replace(/\/$/, "");

  /* Observation Schedule button: the schedule module of the server */
  if (server) {
    document.querySelectorAll("[data-schedule-link]").forEach(function (a) {
      a.href = server + "/";
    });
  }

  /* ---------- Sign out (header button on every protected page) */
  function forgetSignin() {
    ["ekarus.access", "ekarus.email", "ekarus.name", "ekarus.admin", "ekarus.exp"].forEach(function (k) {
      try { window.sessionStorage.removeItem(k); } catch (e) {}
      try { window.localStorage.removeItem(k); } catch (e) {}     // left over from older versions
    });
  }
  document.querySelectorAll("[data-signout]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      forgetSignin();
      var back = new URL(root + "index.html", window.location.href).href;
      var srv = (config.serverUrl || "").replace(/\/$/, "");
      // also end the server session (admin), which then comes back here
      window.location.href = srv ? srv + "/account/signout?next=" + encodeURIComponent(back) : back;
    });
  });
  // Signed out on the server's pages: forget the wiki sign-in as well
  if (/[?&]signout=1/.test(window.location.search)) {
    forgetSignin();
    history.replaceState(null, "", window.location.pathname);
  }

  /* ---------- Access page: sign in with your e-mail (no password).
     With the server connected, the server checks the team list and says whether you're an
     admin. If the server can't be reached, the wiki uses its own list (users.js). */
  var signinForm = document.getElementById("signin-form");
  if (signinForm) {
    var msg = document.getElementById("signin-message");
    var home = config.homePage || "home.html";
    var next = new URLSearchParams(window.location.search).get("next");
    var target = next && /^(home\.html|pages\/[a-z0-9-]+\.html)$/.test(next) ? next : home;
    // The sign-in page always shows, even if this browser was signed in before.
    forgetSignin();

    var enter = function (email, name, admin) {
      try {   // kept only until the browser is closed
        window.sessionStorage.setItem(KEY, "1");
        window.sessionStorage.setItem("ekarus.email", email);
        window.sessionStorage.setItem("ekarus.name", name || "");
        window.sessionStorage.setItem("ekarus.admin", admin ? "1" : "");
      } catch (e) {}
      window.location.href = target;
    };

    var localCheck = function (email) {
      if (!(window.crypto && window.crypto.subtle)) {
        setMessage(msg, "error", "This browser can't check the address. Open the site over https in an up-to-date browser.");
        return;
      }
      sha256(email).then(function (hash) {
        if ((window.EKARUS_USERS || []).indexOf(hash) !== -1) { enter(email, "", false); }
        else { setMessage(msg, "error", "This address isn't on the team list. Request access below."); }
      });
    };

    signinForm.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var email = signinForm.elements.email.value.trim().toLowerCase();
      if (!email) { setMessage(msg, "error", "Enter your e-mail address."); return; }
      var asAdmin = signinForm.elements.as_admin && signinForm.elements.as_admin.checked;
      if (asAdmin && !server) {
        setMessage(msg, "error", "Admin sign-in needs the EKARUS server, which isn't connected to the wiki.");
        return;
      }
      if (!server) { localCheck(email); return; }
      var button = signinForm.querySelector("button");
      button.disabled = true;
      fetch(server + "/api/signin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email, website: signinForm.elements.website ? signinForm.elements.website.value : "" })
      })
        .then(function (r) { return r.json(); })
        .then(function (res) {
          if (!res.ok) { setMessage(msg, "error", res.error || "Sign-in failed. Please try again."); return; }
          if (asAdmin && !res.admin) { setMessage(msg, "error", "This address isn't an admin. Untick “Sign in as admin” to enter the wiki."); return; }
          if (asAdmin) {
            // signed in to the wiki too, then the admin password on the server
            target = server + "/account/admin-signin?next=%2Fadmin%2F";
          }
          enter(email, res.name, res.admin);
        })
        .catch(function () {
          if (asAdmin) { setMessage(msg, "error", "The EKARUS server can't be reached, so admin sign-in isn't possible right now."); return; }
          localCheck(email);                                // server off: use the wiki's own list
        })
        .then(function () { button.disabled = false; });
    });
  }

  /* ---------- Sending to the admins (contact form, access requests) via the EKARUSwiki server.
     No mail program is involved: the server stores the message for the admin page and
     e-mails it to the admins. */
  function sendToAdmins(payload, button, msgEl, onDone) {
    if (!server) {
      setMessage(msgEl, "error", "Sending isn't available yet: the EKARUSwiki server isn't connected.");
      return;
    }
    button.disabled = true;
    setMessage(msgEl, "", "Sending…");
    fetch(server + "/api/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    })
      .then(function (r) { return r.json().catch(function () { return { ok: false }; }); })
      .then(function (res) {
        if (res.ok) { onDone(); }
        else { setMessage(msgEl, "error", res.error || "Sending failed. Please try again later."); }
      })
      .catch(function () { setMessage(msgEl, "error", "The server can't be reached. Please try again later."); })
      .then(function () { button.disabled = false; });
  }

  /* ---------- Access page: request access */
  var requestForm = document.getElementById("request-form");
  if (requestForm) {
    var rmsg = document.getElementById("request-message");
    requestForm.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var f = requestForm.elements;
      var first = f.first_name.value.trim(), last = f.last_name.value.trim();
      var email = f.email.value.trim().toLowerCase();
      if (!first || !last || !email) { setMessage(rmsg, "error", "Enter your first name, surname and e-mail address."); return; }
      sendToAdmins({
        kind: "access", first_name: first, last_name: last, email: email,
        message: "Institute: " + f.institute.value.trim() + "\nRole on EKARUS: " + f.role.value.trim(),
        website: f.website ? f.website.value : ""
      }, requestForm.querySelector("button"), rmsg, function () {
        requestForm.reset();
        setMessage(rmsg, "ok", "Request sent. You'll get an e-mail when you're registered.");
      });
    });
  }

  /* ---------- Contact page: change requests */
  var contactForm = document.getElementById("contact-form");
  if (contactForm) {
    var cmsg = document.getElementById("contact-message");
    contactForm.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var f = contactForm.elements;
      var data = {
        kind: "contact",
        name: f.name.value.trim(),
        email: f.email.value.trim(),
        topic: f.topic.value,
        page: f.page.value,
        message: f.message.value.trim(),
        website: f.website.value
      };
      if (!data.name || !data.email || !data.message) {
        setMessage(cmsg, "error", "Fill in your name, e-mail and request.");
        return;
      }
      sendToAdmins(data, contactForm.querySelector("button[type=submit]"), cmsg, function () {
        contactForm.reset();
        setMessage(cmsg, "ok", "Thank you! Your request has been sent to the wiki admins.");
      });
    });
  }

  /* ---------- Banner and highlights from data/site.json (edited on the admin page).
     If the file can't be loaded (e.g. page opened from disk), the HTML version stays. */
  var bannerEl = document.querySelector("[data-site-banner]");
  var highlightsEl = document.querySelector("[data-highlights]");
  if ((bannerEl || highlightsEl) && window.fetch && location.protocol !== "file:") {
    fetch(root + "data/site.json", { cache: "no-cache" })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (site) {
        var BL = window.ekarusLang || "en";
        var banner = (BL !== "en" && site["banner_" + BL]) || site.banner;
        if (bannerEl && banner) bannerEl.textContent = banner;
        var pic = document.querySelector("[data-site-image]");
        if (pic && site.image && site.image.src) {
          pic.querySelector("img").src = root + site.image.src;
          pic.querySelector("img").alt = site.image.alt || "";
          pic.querySelector("figcaption").textContent = site.image.caption || "";
          pic.hidden = false;
        }
        if (highlightsEl && Array.isArray(site.highlights) && site.highlights.length) {
          renderHighlights(highlightsEl, site.highlights);
        }
      })
      .catch(function () { /* keep the HTML version */ });
  }

  function renderHighlights(container, items) {
    var VISIBLE = 3;
    function list(part) {
      var ul = document.createElement("ul");
      ul.className = "highlights";
      part.forEach(function (h) {
        var li = document.createElement("li");
        if (h.date) { var t = document.createElement("time"); t.textContent = h.date; li.appendChild(t); }
        var L = window.ekarusLang || "en";
        var title = (L !== "en" && h["title_" + L]) || h.title, text = (L !== "en" && h["text_" + L]) || h.text;
        if (title) { var b = document.createElement("strong"); b.textContent = title; li.appendChild(b); }
        if (text) li.appendChild(document.createTextNode(" " + text));
        if (h.image && h.image.src) {
          var img = document.createElement("img");
          img.className = "hl-picture";
          img.src = root + h.image.src;
          img.alt = h.image.alt || "";
          img.loading = "lazy";
          li.appendChild(img);
        }
        if (h.done) { var tag = document.createElement("span"); tag.className = "tag"; tag.textContent = "Done"; li.appendChild(tag); }
        ul.appendChild(li);
      });
      return ul;
    }
    container.textContent = "";
    container.appendChild(list(items.slice(0, VISIBLE)));
    if (items.length > VISIBLE) {
      var more = document.createElement("details");
      more.className = "more";
      var sum = document.createElement("summary");
      sum.textContent = "See more";
      more.appendChild(sum);
      more.appendChild(list(items.slice(VISIBLE)));
      container.appendChild(more);
    }
  }

  /* ---------- Bench page: switch the detail panel by subsystem.
     Each language block has its own picker; panel ids carry the language ("vis-imager-it"),
     the address keeps the plain name ("#vis-imager") so links work in every language. */
  document.querySelectorAll("[data-subsystems]").forEach(function (picker) {
    var block = picker.closest("[data-lang-block]") || document;
    var lang = block.getAttribute ? (block.getAttribute("data-lang-block") || "en") : "en";
    var suffix = lang === "en" ? "" : "-" + lang;
    var buttons = Array.prototype.slice.call(picker.querySelectorAll("button[data-target]"));
    var panels = Array.prototype.slice.call(block.querySelectorAll(".subsystem-panel"));
    if (!panels.length) return;
    function base(id) { return suffix && id.slice(-suffix.length) === suffix ? id.slice(0, -suffix.length) : id; }

    function show(name, updateHash) {
      var id = name + suffix;
      if (!panels.some(function (p) { return p.id === id; })) id = panels[0].id;
      panels.forEach(function (p) { p.hidden = p.id !== id; });
      buttons.forEach(function (b) {
        b.setAttribute("aria-pressed", b.getAttribute("data-target") === id ? "true" : "false");
      });
      if (updateHash) history.replaceState(null, "", "#" + base(id));
    }
    buttons.forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.getAttribute("data-target");
        // clicking the selected subsystem again returns to the specifications
        if (b.getAttribute("aria-pressed") === "true") id = panels[0].id;
        show(base(id), true);
      });
    });
    window.addEventListener("hashchange", function () { show(location.hash.slice(1), false); });
    show(location.hash.slice(1), false);
  });

  /* ---------- Live tables from Google spreadsheets (To-do page, Technical nights plan).
     Each table with data-sheet-table is filled from the spreadsheet link (data-sheet-file) in the
     same section; the note goes in data-sheet-source. Every column of the sheet is shown, in the
     sheet's order, with the sheet's own header (translated when the dictionary has it), so new
     columns appear by themselves. Optional settings on the table, all by the sheet's header text:
       data-group-by="When"            rows with the same value go under one heading line
       data-status-column="Status"     that column is shown as a coloured label
       data-status-colors="Done: green; Pending: amber"   colours: green, amber, blue, red, grey, purple
       data-done-status="Done"         rows with this status are shown as done (struck through),
                                       and a "Hide completed" switch appears above the table
       data-newest-first               newest rows (the bottom of the sheet) are shown on top
       data-column-widths="Task: 3; Notes: 2.5; Due: 0.8"   relative widths; columns not listed: 1
     The first sheet is read, or the one given by "gid=" in the link. Read again every minute
     while the page is open, and whenever the page comes back into view. */
  Array.prototype.forEach.call(document.querySelectorAll("[data-sheet-table]"), function (table) {
    var box = table.closest("section, main") || document;
    var link = box.querySelector("[data-sheet-file]");
    var note = box.querySelector("[data-sheet-source]");
    var id = link && (link.getAttribute("href").match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/) || [])[1];
    if (!id || !window.fetch) return;
    var T = window.ekarusT || function (x, v) { if (v) Object.keys(v).forEach(function (k) { x = x.split("{" + k + "}").join(v[k]); }); return x; };
    var gid = (link.getAttribute("href").match(/[#?&]gid=(\d+)/) || [])[1];
    // headers=1: the first row is always the header row
    var csvUrl = "https://docs.google.com/spreadsheets/d/" + id + "/gviz/tq?tqx=out:csv&headers=1" + (gid ? "&gid=" + gid : "");
    var key = function (x) { return String(x || "").trim().toLowerCase(); };
    var list = function (attr) { return (table.getAttribute(attr) || "").split(/[;,]/).map(key).filter(Boolean); };
    var groupBy = key(table.getAttribute("data-group-by"));
    var statusCol = key(table.getAttribute("data-status-column"));
    var doneValues = list("data-done-status");
    var newestFirst = table.hasAttribute("data-newest-first");
    var widths = {};
    (table.getAttribute("data-column-widths") || "").split(";").forEach(function (pair) {
      var kv = pair.split(":"), w = parseFloat(kv[1]);
      if (kv.length === 2 && key(kv[0]) && w > 0) widths[key(kv[0])] = w;
    });
    // column widths, shared out by the weights above
    var setWidths = function (labels) {
      var ws = labels.map(function (l) { return widths[key(l)] || 1; });
      var total = ws.reduce(function (a, b) { return a + b; }, 0);
      var cg = table.querySelector("colgroup") || table.insertBefore(document.createElement("colgroup"), table.firstChild);
      cg.textContent = "";
      ws.forEach(function (w) { var c = document.createElement("col"); c.style.width = (100 * w / total).toFixed(2) + "%"; cg.appendChild(c); });
    };
    // "Hide completed": rows with a done status; a date line whose rows are all done hides too
    var markGroups = function () {
      var group = null, allDone = true;
      var close = function () { if (group) group.classList.toggle("all-done", allDone); };
      Array.prototype.forEach.call(table.tBodies[0].rows, function (tr) {
        if (tr.classList.contains("sheet-group")) { close(); group = tr; allDone = true; }
        else if (!tr.classList.contains("is-done")) allDone = false;
      });
      close();
      if (hideBox) {
        var n = table.querySelectorAll("tbody tr.is-done").length;
        hideBox.querySelector("span").textContent = T("Hide completed ({n})", { n: n });
      }
    };
    var hideBox = null;
    if (table.hasAttribute("data-done-status")) {
      var store = "ekarus.hideDone." + location.pathname.split("/").pop();
      hideBox = document.createElement("label");
      hideBox.className = "sheet-hide-done";
      var cb = document.createElement("input");
      cb.type = "checkbox";
      try { cb.checked = window.localStorage.getItem(store) === "1"; } catch (e) {}
      hideBox.appendChild(cb);
      hideBox.appendChild(document.createElement("span"));
      var wrap = table.closest(".table-wrap") || table;
      wrap.parentNode.insertBefore(hideBox, wrap);
      var apply = function () { table.classList.toggle("hide-done", cb.checked); };
      cb.addEventListener("change", function () {
        apply();
        try { window.localStorage.setItem(store, cb.checked ? "1" : "0"); } catch (e) {}
      });
      apply();
    }
    var colours = {};
    (table.getAttribute("data-status-colors") || "").split(";").forEach(function (pair) {
      var kv = pair.split(":");
      if (kv.length === 2 && key(kv[0])) colours[key(kv[0])] = key(kv[1]);
    });

    var showNote = function (text) {
      if (!note) return;
      note.textContent = text + " ";
      var b = document.createElement("button");
      b.type = "button";
      b.className = "linklike";
      b.textContent = T("Refresh now");
      b.addEventListener("click", load);
      note.appendChild(b);
    };
    var cell = function (tag, text) { var c = document.createElement(tag); c.textContent = text; return c; };
    // a colour is a name (green, amber, blue, red, grey, purple), a hex code from the sheet (#ffe5a0),
    // or background/text like the sheet's chips (#11734b/#d4edbc)
    var HEX = /^#[0-9a-f]{3}([0-9a-f]{3})?$/;
    var long = function (h) { return h.length === 4 ? h.replace(/^#(.)(.)(.)$/, "#$1$1$2$2$3$3") : h; };
    var statusLabel = function (v) {
      var span = cell("span", v);                       // textContent: sheet text is never run as HTML
      var c = (colours[key(v)] || "none").split("/").map(function (x) { return x.trim(); });
      if (HEX.test(c[0])) {
        var bg = long(c[0]);
        var lum = 0.299 * parseInt(bg.substr(1, 2), 16) + 0.587 * parseInt(bg.substr(3, 2), 16) + 0.114 * parseInt(bg.substr(5, 2), 16);
        span.className = "status-label";
        span.style.background = bg;
        span.style.color = HEX.test(c[1] || "") ? long(c[1]) : (lum > 140 ? "#1f1f1f" : "#ffffff");
      } else {
        span.className = "status-label status-" + c[0];
      }
      return span;
    };
    // long values like "ORE/MME/DGR" may wrap after each "/"
    var fill = function (td, v) {
      v.split("/").forEach(function (part, i, all) {
        td.appendChild(document.createTextNode(part + (i < all.length - 1 ? "/" : "")));
        if (i < all.length - 1) td.appendChild(document.createElement("wbr"));
      });
    };

    var load = function () {
      fetch(csvUrl + "&t=" + Date.now(), { cache: "no-store" })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.text(); })
        .then(function (text) {
          // invisible characters (zero-width spaces) count as empty
          var rows = parseCSV(text).map(function (r) {
            return r.map(function (c) { return c.replace(/[\u200B-\u200D\u2060\uFEFF]/g, "").trim(); });
          }).filter(function (r) { return r.some(function (c) { return c; }); });
          if (!rows.length) throw new Error("empty");
          var head = rows.shift();
          var groupIdx = groupBy ? head.map(key).indexOf(groupBy) : -1;
          var statusIdx = statusCol ? head.map(key).indexOf(statusCol) : -1;
          // every column that has a header or some content, except the grouping one
          var cols = [];
          head.forEach(function (h, i) {
            if (i === groupIdx) return;
            if (h || rows.some(function (r) { return (r[i] || "").trim(); })) cols.push(i);
          });

          if (newestFirst) rows.reverse();               // the sheet adds new rows at the bottom
          if (groupIdx > -1) {                           // all rows of a group together, wherever they are in the sheet;
            var order = [], byGroup = {};                // groups in order of their first row (the newest with data-newest-first)
            rows.forEach(function (r) {
              var g = (r[groupIdx] || "").trim();
              if (!byGroup.hasOwnProperty(g)) { byGroup[g] = []; order.push(g); }
              byGroup[g].push(r);
            });
            rows = [].concat.apply([], order.map(function (g) { return byGroup[g]; }));
          }
          setWidths(cols.map(function (i) { return head[i]; }));
          var tr0 = document.createElement("tr");
          cols.forEach(function (i) { var th = cell("th", T(head[i])); th.scope = "col"; tr0.appendChild(th); });
          table.tHead.textContent = ""; table.tHead.appendChild(tr0);
          var body = table.tBodies[0];
          body.textContent = "";
          var last = null;
          rows.forEach(function (r) {
            if (!cols.some(function (i) { return (r[i] || "").trim(); })) return;
            if (groupIdx > -1) {
              var g = (r[groupIdx] || "").trim();
              if (g !== last) {                        // heading line for each new group
                var trg = document.createElement("tr"), thg = cell("th", g || T("Date to be decided"));
                trg.className = "sheet-group";
                thg.scope = "rowgroup"; thg.colSpan = cols.length;
                trg.appendChild(thg); body.appendChild(trg);
                last = g;
              }
            }
            var tr = document.createElement("tr");
            cols.forEach(function (i) {
              var v = (r[i] || "").trim();
              var td = document.createElement("td");
              if (i === statusIdx && v) {
                td.appendChild(statusLabel(v));
                if (doneValues.indexOf(key(v)) > -1) tr.className = "is-done";
              } else if (v) {
                fill(td, v);
              } else {
                td.textContent = "—";
              }
              tr.appendChild(td);
            });
            body.appendChild(tr);
          });
          markGroups();
          showNote(T("Read from the spreadsheet at {time}; checked again every minute.",
            { time: new Date().toLocaleTimeString(document.documentElement.lang || undefined,
                                                    { hour: "2-digit", minute: "2-digit", second: "2-digit" }) }));
        })
        .catch(function () {
          showNote(T("Couldn't read the spreadsheet; showing the last saved list."));
        });
    };
    // colour the saved rows too, until the spreadsheet is read
    if (statusCol) {
      var savedHead = Array.prototype.map.call(table.tHead.rows[0].cells, function (c) { return key(c.textContent); });
      var si = savedHead.indexOf(statusCol);
      Array.prototype.forEach.call(table.tBodies[0].rows, function (tr) {
        var c = tr.cells[si];
        if (si > -1 && c && c.tagName === "TD" && c.textContent.trim()) {
          var v = c.textContent.trim(); c.textContent = ""; c.appendChild(statusLabel(v));
        }
      });
    }
    setWidths(Array.prototype.map.call(table.tHead.rows[0].cells, function (c) { return c.textContent; }));
    markGroups();
    load();
    setInterval(load, 60 * 1000);
    document.addEventListener("visibilitychange", function () { if (!document.hidden) load(); });
  });

  /* ---------- helpers */
  function parseCSV(text) {
    var rows = [], row = [], field = "", inQuotes = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (inQuotes) {
        if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
        else if (ch === '"') { inQuotes = false; }
        else { field += ch; }
      } else if (ch === '"') { inQuotes = true; }
      else if (ch === ",") { row.push(field); field = ""; }
      else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        row.push(field); rows.push(row); row = []; field = "";
      } else { field += ch; }
    }
    if (field || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  function setMessage(el, state, text) {
    if (!el) return;
    el.setAttribute("data-state", state);
    el.textContent = text;
  }

  function sha256(text) {
    var data = new TextEncoder().encode(text);
    return window.crypto.subtle.digest("SHA-256", data).then(function (buf) {
      return Array.prototype.map.call(new Uint8Array(buf), function (b) {
        return ("0" + b.toString(16)).slice(-2);
      }).join("");
    });
  }
})();

/* Team page: the Members count is the number of rows in the table below it */
document.querySelectorAll("details.members").forEach(function (list) {
  var count = list.querySelector(".count");
  if (count) count.textContent = list.querySelectorAll("tbody tr").length;
});
