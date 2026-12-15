"""Finding and verifying EKARUS publications on public services.

Used in two places, so it depends only on the Python standard library (no Flask):
  - the EKARUSwiki server, to check a publication someone adds by hand (api.py);
  - the scheduled GitHub job (.github/scripts/update_publications.py), every 3 months.

Services
  - NASA ADS     (needs a free API token: ADS_TOKEN)  articles, SPIE proceedings, arXiv
  - Crossref     (no token)                           DOIs of journals and SPIE proceedings
  - DataCite     (no token)                           DOIs of arXiv and Zenodo
  - arXiv        (no token)                           preprints
A publication counts as verified when one of them has a record with the same DOI, or a
title that matches closely.
"""
import difflib
import json
import re
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

KEYWORD = "EKARUS"
TIMEOUT = 25
UA = "EKARUSwiki publications check (+https://github.com)"
TYPES = ("paper", "proceedings", "preprint", "poster", "talk")


# ---------------------------------------------------------------- small helpers
def norm_doi(doi):
    doi = (doi or "").strip()
    doi = re.sub(r"^(https?://)?(dx\.)?doi\.org/", "", doi, flags=re.I)
    doi = re.sub(r"^doi:\s*", "", doi, flags=re.I)
    return doi.strip().rstrip(".").lower()


def norm_title(title):
    t = unicodedata.normalize("NFKD", title or "")
    t = "".join(c for c in t if not unicodedata.combining(c)).lower()
    t = re.sub(r"<[^>]+>", " ", t)                      # Crossref titles may hold <i>…</i>
    return re.sub(r"[^a-z0-9]+", " ", t).strip()


def same_title(a, b, threshold=0.88):
    a, b = norm_title(a), norm_title(b)
    if not a or not b:
        return False
    return a == b or difflib.SequenceMatcher(None, a, b).ratio() >= threshold


def mentions(text):
    return KEYWORD.lower() in (text or "").lower()


def _get(url, headers=None, accept="application/json"):
    h = {"User-Agent": UA, "Accept": accept}
    h.update(headers or {})
    req = urllib.request.Request(url, headers=h)
    with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
        return r.read().decode("utf-8", "replace")


def _get_json(url, headers=None):
    return json.loads(_get(url, headers))


def _author_crossref(a):
    family, given = a.get("family", ""), a.get("given", "")
    initials = " ".join(p[0] + "." for p in re.split(r"[\s\-]+", given) if p)
    return f"{family}, {initials}".strip(", ") if family else a.get("name", "")


# ---------------------------------------------------------------- one record per service
def _from_crossref(w):
    ctype = w.get("type", "")
    kind = {"journal-article": "paper", "proceedings-article": "proceedings",
            "posted-content": "preprint"}.get(ctype, "paper")
    year = None
    for key in ("published-print", "published-online", "issued", "created"):
        parts = (w.get(key) or {}).get("date-parts") or [[None]]
        if parts[0] and parts[0][0]:
            year = parts[0][0]
            break
    venue = "; ".join((w.get("container-title") or [])[:1])
    if w.get("volume"):
        venue += f" {w['volume']}"
    if w.get("article-number") or w.get("page"):
        venue += f", {w.get('article-number') or w.get('page')}"
    publisher = w.get("publisher", "")
    label = "SPIE" if "spie" in publisher.lower() else (publisher or "Crossref")
    return {"title": re.sub(r"<[^>]+>", "", " ".join(w.get("title") or [])).strip(),
            "authors": [_author_crossref(a) for a in w.get("author", [])],
            "year": year, "venue": venue.strip() or publisher, "type": kind,
            "doi": norm_doi(w.get("DOI")), "url": "",
            "abstract": w.get("abstract", ""), "service": label}


def crossref_doi(doi):
    try:
        return _from_crossref(_get_json("https://api.crossref.org/works/" + urllib.parse.quote(doi))["message"])
    except (OSError, KeyError, ValueError, TimeoutError):
        return None


def datacite_doi(doi):
    try:
        a = _get_json("https://api.datacite.org/dois/" + urllib.parse.quote(doi))["data"]["attributes"]
    except (OSError, KeyError, ValueError, TimeoutError):
        return None
    publisher = a.get("publisher") or ""
    if isinstance(publisher, dict):
        publisher = publisher.get("name", "")
    label = "arXiv" if "arxiv" in publisher.lower() or doi.startswith("10.48550/") else (publisher or "DataCite")
    rtype = ((a.get("types") or {}).get("resourceTypeGeneral") or "").lower()
    return {"title": " ".join(t.get("title", "") for t in (a.get("titles") or [])[:1]),
            "authors": [c.get("name", "") for c in a.get("creators", [])],
            "year": a.get("publicationYear"), "venue": publisher,
            "type": "preprint" if label == "arXiv" else ("poster" if "poster" in rtype else "paper"),
            "doi": norm_doi(doi), "url": "", "abstract": " ".join(d.get("description", "") for d in a.get("descriptions", [])),
            "service": label}


ADS_FIELDS = "title,author,year,pub,doi,bibcode,doctype,identifier,abstract,volume,page"


def _from_ads(d):
    kind = {"article": "paper", "inproceedings": "proceedings", "eprint": "preprint",
            "abstract": "talk", "poster": "poster"}.get(d.get("doctype", ""), "paper")
    arxiv = next((i.split(":", 1)[1] for i in d.get("identifier", []) if i.lower().startswith("arxiv:")), "")
    doi = norm_doi((d.get("doi") or [""])[0])
    venue = d.get("pub", "")
    if d.get("volume"):
        venue += f" {d['volume']}"
    if d.get("page"):
        venue += f", {d['page'][0]}"
    url = "" if doi else ("https://arxiv.org/abs/" + arxiv if arxiv else
                          "https://ui.adsabs.harvard.edu/abs/" + d.get("bibcode", ""))
    return {"title": " ".join(d.get("title") or []), "authors": d.get("author", []),
            "year": int(d["year"]) if str(d.get("year", "")).isdigit() else None,
            "venue": venue, "type": kind, "doi": doi, "url": url, "arxiv": arxiv,
            "abstract": d.get("abstract", ""), "service": "NASA ADS"}


def ads_search(query, token, rows=200):
    if not token:
        return []
    url = ("https://api.adsabs.harvard.edu/v1/search/query?" +
           urllib.parse.urlencode({"q": query, "fl": ADS_FIELDS, "rows": rows, "sort": "date desc"}))
    try:
        docs = _get_json(url, {"Authorization": "Bearer " + token})["response"]["docs"]
    except (OSError, KeyError, ValueError, TimeoutError):
        return []
    return [_from_ads(d) for d in docs]


def crossref_search(query, rows=60):
    url = "https://api.crossref.org/works?" + urllib.parse.urlencode(
        {"query.bibliographic": query, "rows": rows, "select": "DOI,title,author,issued,published-print,"
         "published-online,created,container-title,volume,page,article-number,publisher,type,abstract"})
    try:
        items = _get_json(url)["message"]["items"]
    except (OSError, KeyError, ValueError, TimeoutError):
        return []
    return [_from_crossref(w) for w in items]


ATOM = {"a": "http://www.w3.org/2005/Atom", "arxiv": "http://arxiv.org/schemas/atom"}


def arxiv_search(query, rows=100):
    url = "https://export.arxiv.org/api/query?" + urllib.parse.urlencode(
        {"search_query": query, "max_results": rows, "sortBy": "submittedDate"})
    try:
        root = ET.fromstring(_get(url, accept="application/atom+xml"))
    except (OSError, ET.ParseError, TimeoutError):
        return []
    out = []
    for e in root.findall("a:entry", ATOM):
        arxiv_id = (e.findtext("a:id", "", ATOM).rsplit("/abs/", 1)[-1]).split("v")[0]
        doi = norm_doi(e.findtext("arxiv:doi", "", ATOM))
        out.append({"title": re.sub(r"\s+", " ", e.findtext("a:title", "", ATOM)).strip(),
                    "authors": [x.findtext("a:name", "", ATOM) for x in e.findall("a:author", ATOM)],
                    "year": int(e.findtext("a:published", "0000", ATOM)[:4] or 0) or None,
                    "venue": e.findtext("arxiv:journal_ref", "", ATOM) or "arXiv preprint",
                    "type": "preprint", "doi": doi, "arxiv": arxiv_id,
                    "url": "" if doi else "https://arxiv.org/abs/" + arxiv_id,
                    "abstract": e.findtext("a:summary", "", ATOM), "service": "arXiv"})
    return out


# ---------------------------------------------------------------- verification
def verify(entry, ads_token=None):
    """Look for the publication on the services. Returns (verified, [service names], record or None).
    A DOI counts only if the record found under it has a matching title."""
    doi, title = norm_doi(entry.get("doi")), entry.get("title", "")
    found = []
    if doi:
        for look in (crossref_doi, datacite_doi):
            rec = look(doi)
            if rec and same_title(rec["title"], title):
                found.append(rec)
                break
        if ads_token:
            for rec in ads_search(f'doi:"{doi}"', ads_token, rows=5):
                if same_title(rec["title"], title):
                    found.append(rec)
                    break
    if not found and title:
        q = '"' + norm_title(title)[:200] + '"'
        for rec in ads_search(f"title:{q}", ads_token, rows=10) if ads_token else []:
            if same_title(rec["title"], title):
                found.append(rec)
                break
        if not found:
            for rec in crossref_search(title, rows=10):
                if same_title(rec["title"], title):
                    found.append(rec)
                    break
        if not found:
            for rec in arxiv_search("ti:" + q, rows=10):
                if same_title(rec["title"], title):
                    found.append(rec)
                    break
    services = []
    for rec in found:
        if rec["service"] not in services:
            services.append(rec["service"])
    return bool(found), services, (found[0] if found else None)


# ---------------------------------------------------------------- finding new publications
def find_candidates(ads_token=None):
    """Everything the services know that mentions EKARUS, one record per publication."""
    recs = []
    recs += ads_search(f'title:"{KEYWORD}" OR abs:"{KEYWORD}" OR full:"{KEYWORD}"', ads_token)
    recs += [r for r in crossref_search(KEYWORD) if mentions(r["title"]) or mentions(r["abstract"])]
    recs += [r for r in arxiv_search(f'all:"{KEYWORD}"') if mentions(r["title"]) or mentions(r["abstract"])]
    merged = []
    for r in recs:
        dup = next((m for m in merged if (r["doi"] and r["doi"] == m["doi"]) or same_title(r["title"], m["title"])), None)
        if dup is None:
            merged.append(dict(r, services=[r["service"]]))
        else:
            if r["service"] not in dup["services"]:
                dup["services"].append(r["service"])
            if r["doi"] and not dup["doi"]:             # prefer the published version over the preprint
                dup.update({k: r[k] for k in ("doi", "venue", "type", "year")}, url="")
    return merged


def is_known(rec, entries, excluded=()):
    doi = norm_doi(rec.get("doi"))
    for x in excluded:
        if (doi and norm_doi(x) == doi) or same_title(x, rec.get("title", "")):
            return True
    for e in entries:
        if doi and norm_doi(e.get("doi")) == doi:
            return True
        if same_title(e.get("title", ""), rec.get("title", "")):
            return True
    return False


def to_entry(rec, today):
    """A record from the services, in the wiki's format."""
    return {"title": rec["title"], "authors": [a for a in rec["authors"] if a][:200],
            "year": rec.get("year"), "venue": rec.get("venue", ""),
            "type": rec["type"] if rec.get("type") in TYPES else "paper",
            "doi": rec.get("doi", ""), "url": rec.get("url", ""),
            "related": not mentions(rec["title"]),       # EKARUS only in the abstract or text
            "source": "auto", "verified": True, "verified_by": rec.get("services", [rec["service"]]),
            "added": today}
