"""Astronomical calculators: pages, presets, and the physics in static/js/calculators.js
(run with Node when it's installed; ERFA is used as the reference when pyerfa is installed)."""
import json
import math
import os
import shutil
import subprocess
import tempfile
import unittest

from ekaruswiki import create_app

JS = os.path.join(os.path.dirname(__file__), "..", "ekaruswiki", "static", "js", "calculators.js")
PRESETS = os.path.join(os.path.dirname(__file__), "..", "ekaruswiki", "static", "calculators", "presets.json")


class Pages(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.app = create_app({"TESTING": True, "DATABASE": os.path.join(self.tmp, "t.sqlite3"), "SECRET_KEY": "t"})

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def test_pages_open_without_signing_in(self):
        c = self.app.test_client()
        for path, text in (("/calculators/", "Astronomical calculators"),
                           ("/calculators/dispersion", 'data-calc="dispersion"'),
                           ("/calculators/exposure-time", 'data-calc="time"'),
                           ("/calculators/snr", 'data-calc="snr"')):
            r = c.get(path)
            self.assertEqual(r.status_code, 200, path)
            self.assertIn(text, r.get_data(as_text=True))

    def test_menu_tab_opens_in_new_tab(self):
        html = self.app.test_client().get("/account/login").get_data(as_text=True)
        self.assertRegex(html, r'href="/calculators/" target="_blank"[^>]*>Astronomical calculators')

    def test_presets_complete(self):
        with open(PRESETS, encoding="utf-8") as f:
            p = json.load(f)
        for b in p["bands"]:
            self.assertGreater(b["lambda_nm"], 0); self.assertGreater(b["width_nm"], 0)
            if b["system"] == "Vega":
                self.assertGreater(b["zp_flambda_cgs"], 0)
        for t in p["telescopes"]:
            self.assertGreater(t["diameter_m"], t.get("obstruction_m", 0))


@unittest.skipUnless(shutil.which("node"), "Node.js not installed")
class Physics(unittest.TestCase):
    def run_js(self, expr):
        code = f"const P = require({json.dumps(os.path.abspath(JS))}); console.log(JSON.stringify({expr}));"
        return json.loads(subprocess.run(["node", "-e", code], capture_output=True, text=True, check=True).stdout)

    def test_refraction_matches_erfa(self):
        cases = [(550, 45, 10, 1010, 0), (600, 45, 5, 860, 50), (900, 60, 5, 860, 50), (400, 30, 0, 800, 30)]
        ours = self.run_js("[" + ",".join(f"P.refraction({l},{z},{t},{p},{h})" for l, z, t, p, h in cases) + "]")
        try:
            import erfa
        except ImportError:
            self.assertAlmostEqual(ours[0], 58.0, delta=0.3)       # standard value at 45 deg
            return
        for (l, z, t, p, h), r in zip(cases, ours):
            a, b = erfa.refco(p, t, h / 100, l / 1000)
            tz = math.tan(math.radians(z))
            self.assertAlmostEqual(r, (a * tz + b * tz ** 3) * 206264.806, delta=0.1)

    def test_zero_points_and_geometry(self):
        v = self.run_js('P.photonFlux({system:"Vega",lambda_nm:545,width_nm:84,zp_flambda_cgs:3.631e-9},0)')
        ab = self.run_js('P.photonFlux({system:"AB",lambda_nm:545,width_nm:84},0)')
        self.assertAlmostEqual(v / 8.4e5, 1, delta=0.02)
        self.assertAlmostEqual(-2.5 * math.log10(v / ab), 0.01, delta=0.03)        # V(Vega) ~ AB
        self.assertAlmostEqual(self.run_js("P.airmass(60)"), 1.9945, delta=0.001)
        pos = self.run_js("P.position(45.848582, 30, 2)")
        self.assertAlmostEqual(pos["z"], 28.2164, delta=0.001)

    def test_snr_and_time_agree(self):
        res = self.run_js("""(function(){
          const x = {band:{system:"Vega",lambda_nm:641,width_nm:158,zp_flambda_cgs:2.177e-9}, mag:15, skyMag:20.9,
            extinction:0.1, diameter:1.82, obstruction:0.58, throughput:6, pixel:0.0359, readNoise:1.5, dark:0.6,
            seeing:1.0, strehl:0.3, nFrames:4, zDeg:30};
          const m = P.model(x), r = P.bestRadius(m, x, 120), s = P.snr(m, x, 120, r);
          return {snr: s.snr, back: P.timeFor(m, x, s.snr, r)}; })()""")
        self.assertGreater(res["snr"], 0)
        self.assertAlmostEqual(res["back"], 120, delta=1e-6)


if __name__ == "__main__":
    unittest.main()
