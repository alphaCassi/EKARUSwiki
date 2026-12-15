"""Publications: the shared checker, the scheduled update script and the "Add a publication" API.
The services (NASA ADS, Crossref, DataCite, arXiv) are replaced by fakes: no network is used."""
import email
import glob
import importlib.util
import json
import os
import shutil
import tempfile
import unittest

from ekaruswiki import create_app, github, pubcheck
from test_flow import ADMIN
from test_wiki import FakeRepo

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PATH = "docs/data/publications.json"

PUBLISHED = {"title": "EKARUS at Asiago: first light of the SCAO bench", "authors": ["Rossi, M."],
             "year": 2026, "venue": "Proc. SPIE 13097", "type": "proceedings", "doi": "10.1117/12.9999999",
             "url": "", "abstract": "", "service": "SPIE"}
PREPRINT = dict(PUBLISHED, title="EKARUS at Asiago: first light of the SCAO bench.", doi="", venue="arXiv",
                type="preprint", url="https://arxiv.org/abs/2601.00001", service="arXiv")
RELATED = {"title": "A survey of small-telescope AO benches", "authors": ["Bianchi, L."], "year": 2026,
           "venue": "A&A", "type": "paper", "doi": "10.1051/0004-6361/2026", "url": "",
           "abstract": "We review benches including EKARUS.", "service": "Crossref"}


class FakeServices:
    """Stands in for the network lookups in pubcheck."""
    NAMES = ("crossref_doi", "datacite_doi", "ads_search", "crossref_search", "arxiv_search")

    def __init__(self, records=()):
        self.records = list(records)
        self.saved = {n: getattr(pubcheck, n) for n in self.NAMES}
        pubcheck.crossref_doi = lambda doi: next((r for r in self.records if r["doi"] == doi and r["service"] != "ADS"), None)
        pubcheck.datacite_doi = lambda doi: None
        pubcheck.ads_search = lambda q, token, rows=200: [r for r in self.records if r["service"] == "ADS"]
        pubcheck.crossref_search = lambda q, rows=60: [r for r in self.records if r["service"] in ("SPIE", "Crossref")]
        pubcheck.arxiv_search = lambda q, rows=100: [r for r in self.records if r["service"] == "arXiv"]

    def restore(self):
        for n, f in self.saved.items():
            setattr(pubcheck, n, f)


def load_script():
    spec = importlib.util.spec_from_file_location("update_publications",
                                                  os.path.join(ROOT, ".github", "scripts", "update_publications.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    mod.pubcheck = pubcheck                     # use the same (faked) module as the tests
    return mod


class Checker(unittest.TestCase):
    def tearDown(self):
        if hasattr(self, "svc"):
            self.svc.restore()

    def test_helpers(self):
        self.assertEqual(pubcheck.norm_doi("https://doi.org/10.1117/12.ABC "), "10.1117/12.abc")
        self.assertTrue(pubcheck.same_title("EKARUS: a new bench", "Ekarus — A New Bench."))
        self.assertFalse(pubcheck.same_title("EKARUS: a new bench", "PAPYRUS at OHP"))
        self.assertTrue(pubcheck.mentions("the ekarus bench"))

    def test_verify_needs_matching_title(self):
        self.svc = FakeServices([PUBLISHED])
        ok, services, _ = pubcheck.verify({"title": PUBLISHED["title"], "doi": PUBLISHED["doi"]})
        self.assertTrue(ok)
        self.assertEqual(services, ["SPIE"])
        # a real DOI with someone else's title doesn't count
        ok, _, _ = pubcheck.verify({"title": "Something unrelated entirely", "doi": PUBLISHED["doi"]})
        self.assertFalse(ok)

    def test_candidates_merge_preprint_and_published(self):
        self.svc = FakeServices([PREPRINT, PUBLISHED, RELATED])
        recs = pubcheck.find_candidates()
        self.assertEqual(len(recs), 2)
        main = next(r for r in recs if "first light" in r["title"])
        self.assertEqual(main["doi"], PUBLISHED["doi"])
        self.assertEqual(sorted(main["services"]), ["SPIE", "arXiv"])

    def test_script_adds_fills_verifies_and_respects_excluded(self):
        self.svc = FakeServices([PREPRINT, PUBLISHED, RELATED])
        data = {"excluded": ["10.1051/0004-6361/2026"], "publications": [
            dict(PREPRINT, source="curated", verified=True),                      # will get its DOI
            {"title": "A poster nobody indexed", "authors": ["X, Y."], "year": 2025, "venue": "Workshop",
             "type": "poster", "doi": "", "url": "", "source": "manual", "verified": False}]}
        report = load_script().update(data, "", "2027-01-01")
        self.assertEqual(report["doi_filled"], [PREPRINT["title"]])
        self.assertEqual(report["added"], [])                                     # RELATED is excluded
        self.assertEqual(data["publications"][0]["doi"], PUBLISHED["doi"])
        self.assertFalse(data["publications"][1]["verified"])
        self.assertEqual(data["checked"], "2027-01-01")
        # once a service knows the poster, it becomes verified
        self.svc.records.append({"title": "A poster nobody indexed", "authors": [], "year": 2025, "venue": "",
                                 "type": "poster", "doi": "", "url": "", "abstract": "", "service": "arXiv"})
        report = load_script().update(data, "", "2027-04-01")
        self.assertEqual(report["verified"], ["A poster nobody indexed"])
        self.assertEqual(data["publications"][1]["verified_by"], ["arXiv"])

    def test_new_related_work_is_added_as_related(self):
        self.svc = FakeServices([RELATED])
        data = {"publications": []}
        load_script().update(data, "", "2027-01-01")
        e = data["publications"][0]
        self.assertTrue(e["related"])
        self.assertEqual((e["source"], e["verified"]), ("auto", True))

    def test_repository_data_file_is_valid(self):
        with open(os.path.join(ROOT, PATH), encoding="utf-8") as f:
            data = json.load(f)
        self.assertTrue(data["publications"])
        for p in data["publications"]:
            self.assertIn(p["type"], pubcheck.TYPES)
            self.assertTrue(p["title"] and p["authors"] and p["year"] and p["venue"])


class AddByHand(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.app = create_app({"TESTING": True, "DATABASE": os.path.join(self.tmp, "t.sqlite3"),
                               "SECRET_KEY": "test", "ADMIN_EMAILS": ADMIN, "BASE_URL": "https://sched.test",
                               "WIKI_URL": "https://alphacassi.github.io/EKARUSwiki/", "GITHUB_TOKEN": "x"})
        self.app.instance_path = self.tmp
        self.repo = FakeRepo()
        self._orig = (github.read, github.write)
        github.read, github.write = self.repo.read, self.repo.write
        self.repo.files[PATH] = json.dumps({"publications": [dict(PREPRINT, source="curated", verified=True)]})
        self.svc = FakeServices([PUBLISHED])

    def tearDown(self):
        self.svc.restore()
        github.read, github.write = self._orig
        shutil.rmtree(self.tmp)

    def outbox(self):
        out = []
        for path in sorted(glob.glob(os.path.join(self.tmp, "outbox", "*.eml"))):
            with open(path, "rb") as f:
                out.append(email.message_from_bytes(f.read()))
        return out

    def add(self, **fields):
        body = {"email": ADMIN, "title": "Our workshop talk on the EKARUS DM", "authors": "Rebrysh, O.; Rossi, M.",
                "venue": "AO workshop, Padova", "year": "2026", "type": "talk", "doi": "", "url": ""}
        body.update(fields)
        return self.app.test_client().post("/api/publications", json=body,
                                           headers={"Origin": "https://alphacassi.github.io"})

    def stored(self):
        return json.loads(self.repo.files[PATH])["publications"]

    def test_unverified_entry_is_saved_with_note_and_admins_told(self):
        r = self.add()
        self.assertEqual(r.get_json(), {"ok": True, "verified": False, "verified_by": []})
        self.assertEqual(r.headers["Access-Control-Allow-Origin"], "https://alphacassi.github.io")
        e = self.stored()[-1]
        self.assertEqual(e["authors"], ["Rebrysh, O.", "Rossi, M."])
        self.assertEqual((e["source"], e["verified"], e["type"], e["related"]), ("manual", False, "talk", False))
        self.assertEqual(len(self.repo.commits), 1)
        self.assertIn("Publication added", self.outbox()[-1]["Subject"])

    def test_found_entry_is_verified(self):
        r = self.add(title=PUBLISHED["title"] + " (II)")             # too close to a listed paper
        self.assertEqual(r.status_code, 409)
        self.svc.records.append(dict(PUBLISHED, title="Cassiopee deformable mirror test", doi="10.1117/12.1"))
        r = self.add(title="Cassiopee deformable mirror test", doi="https://doi.org/10.1117/12.1")
        self.assertEqual(r.get_json()["verified_by"], ["SPIE"])
        self.assertEqual(self.stored()[-1]["doi"], "10.1117/12.1")

    def test_rejections(self):
        self.assertEqual(self.add(email="stranger@x.org").status_code, 403)
        self.assertEqual(self.add(title="").status_code, 400)
        self.assertEqual(self.add(year="1800").status_code, 400)
        self.assertEqual(self.add(doi="12.34/x").status_code, 400)
        self.assertEqual(self.add(url="javascript:alert(1)").status_code, 400)
        self.assertEqual(self.add(title=PREPRINT["title"]).status_code, 409)   # already listed
        self.assertEqual(self.repo.commits, [])
        # bots filling the hidden field get a quiet "ok" and nothing is saved
        self.assertTrue(self.add(website="spam").get_json()["ok"])
        self.assertEqual(self.repo.commits, [])

    def test_without_github_token(self):
        self.app.config["GITHUB_TOKEN"] = ""
        r = self.add()
        self.assertEqual(r.status_code, 503)
        self.assertIn("GITHUB_TOKEN", r.get_json()["error"])


if __name__ == "__main__":
    unittest.main()
