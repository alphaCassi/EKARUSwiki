"""Proposals sent without dates, and admins deleting publications added by hand.
Only the tests written in this file run from here (see load_tests)."""
import json
import sqlite3
import unittest
from datetime import date, timedelta

from test_flow import ADMIN, USER, Flow
from test_wiki import Wiki

PUBS = "docs/data/publications.json"


class NoDates(Flow):
    def proposal(self, **extra):
        data = {"title": "Long programme", "science_case": "Case.", "mode": "VIS imaging"}
        data.update(extra)
        return data

    def test_form_open_without_any_open_night(self):
        user = self.register_and_verify(USER, "Olga Observer")
        page = user.get("/proposals/new").get_data(as_text=True)
        self.assertIn("No nights are open in the calendar yet", page)
        self.assertIn('name="nights_estimate"', page)

    def test_estimate_and_constraints_required_without_dates(self):
        user = self.register_and_verify(USER, "Olga Observer")
        r = self.post(user, "/proposals/new", self.proposal()).get_data(as_text=True)
        self.assertIn("give an estimate of the number of nights", r)
        self.assertIn("describe your time constraints", r)
        r = self.post(user, "/proposals/new", self.proposal(nights_estimate="99", constraints="none")).get_data(as_text=True)
        self.assertIn("(1 to 30)", r)

    def test_sent_without_dates_then_allocated(self):
        admin = self.register_and_verify(ADMIN, "Oleksandra")
        user = self.register_and_verify(USER, "Olga Observer")
        n0 = len(self.outbox())
        r = self.post(user, "/proposals/new", self.proposal(nights_estimate="3", constraints="March-May 2027, dark time"))
        page = r.get_data(as_text=True)
        self.assertIn("No dates selected: about 3 nights needed", page)
        self.assertIn("3 (estimate, no dates selected)", page)
        mails = self.outbox()[n0:]
        self.assertEqual({m["To"] for m in mails}, {USER, ADMIN})
        body = {m["To"]: m.get_payload(decode=True).decode() for m in mails}
        self.assertIn("about 3 needed", body[USER])
        self.assertIn("March-May 2027, dark time", body[ADMIN])
        self.assertIn("about 3 needed, no dates", user.get("/dashboard").get_data(as_text=True))

        # review without open nights, then the admin opens nights and allocates them
        review = admin.get("/admin/schedule/proposals/1").get_data(as_text=True)
        self.assertIn("No dates requested: about 3 needed", review)
        self.assertIn("No nights are open yet", review)
        d0 = date.today() + timedelta(days=40)
        self.post(admin, "/admin/schedule/nights", {"action": "add", "start": d0.isoformat(),
                                                   "end": (d0 + timedelta(days=2)).isoformat(), "note": ""})
        review = admin.get("/admin/schedule/proposals/1").get_data(as_text=True)
        self.assertIn("<details class=\"mt\" open>", review)
        r = self.post(admin, "/admin/schedule/proposals/1", {"decision": "accept", "allocate": ["1", "2", "3"], "message": ""})
        self.assertIn("accepted; 3 night(s) booked", r.get_data(as_text=True))

    def test_dates_still_work_and_estimate_ignored(self):
        admin = self.register_and_verify(ADMIN, "Oleksandra")
        user = self.register_and_verify(USER, "Olga Observer")
        d0 = date.today() + timedelta(days=10)
        self.post(admin, "/admin/schedule/nights", {"action": "add", "start": d0.isoformat(), "end": d0.isoformat(), "note": ""})
        page = self.post(user, "/proposals/new", self.proposal(nights=["1"], nights_estimate="5")).get_data(as_text=True)
        self.assertIn("Minimum useful nights", page)
        with self.app.app_context():
            from ekaruswiki.db import get_db
            self.assertEqual(get_db().execute("SELECT nights_estimate FROM proposals").fetchone()[0], 0)

    def test_old_database_gets_the_new_column(self):
        with self.app.app_context():
            from ekaruswiki.db import get_db, init_db
            db = get_db()
            db.execute("ALTER TABLE proposals DROP COLUMN nights_estimate")
            db.commit()
            init_db()
            cols = {r["name"] for r in get_db().execute("PRAGMA table_info(proposals)")}
        self.assertIn("nights_estimate", cols)


class DeletePublications(Wiki):
    def setUp(self):
        super().setUp()
        self.repo.files[PUBS] = json.dumps({"excluded": [], "publications": [
            {"title": "Curated paper", "authors": ["A, B."], "year": 2026, "venue": "SPIE", "type": "proceedings",
             "doi": "10.1117/12.1", "source": "curated", "verified": True},
            {"title": "Workshop talk", "authors": ["Rebrysh, O."], "year": 2026, "venue": "Padova", "type": "talk",
             "doi": "", "url": "", "source": "manual", "verified": False, "added": "2026-12-16", "added_by": "Oleksandra"}]})

    def test_admin_lists_and_deletes_manual_only(self):
        admin = self.register_and_verify(ADMIN, "Oleksandra")
        page = admin.get("/admin/publications").get_data(as_text=True)
        self.assertIn("Workshop talk", page)
        self.assertNotIn("Curated paper", page)
        r = self.post(admin, "/admin/publications", {"key": "2026-12-16|Workshop talk"})
        self.assertIn("Deleted", r.get_data(as_text=True))
        store = json.loads(self.repo.files[PUBS])
        self.assertEqual([p["title"] for p in store["publications"]], ["Curated paper"])
        self.assertEqual(store["excluded"], ["Workshop talk"])
        self.assertIn("Remove publication", self.repo.commits[-1])
        # a curated entry can't be deleted from here
        self.post(admin, "/admin/publications", {"key": "|Curated paper"})
        self.assertEqual(len(json.loads(self.repo.files[PUBS])["publications"]), 1)

    def test_not_for_observers(self):
        user = self.register_and_verify(USER, "Olga Observer")
        self.assertEqual(user.get("/admin/publications").status_code, 403)


def load_tests(loader, tests, pattern):
    """Run only the tests written in this file, not the ones inherited from Flow and Wiki."""
    suite = unittest.TestSuite()
    for cls in (NoDates, DeletePublications):
        for name in cls.__dict__:
            if name.startswith("test"):
                suite.addTest(cls(name))
    return suite
