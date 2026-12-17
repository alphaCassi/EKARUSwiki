"""Astronomical calculators: atmospheric dispersion, exposure time, signal-to-noise.

General tools: the pages only hold the forms; the calculations run in the browser
(static/js/calculators.js) and the starting values come from static/calculators/presets.json.
Open to everyone, no sign-in needed (they show no observatory data).
"""
from flask import Blueprint, render_template

bp = Blueprint("calculators", __name__, url_prefix="/calculators")

CALCULATORS = (
    ("dispersion", "Atmospheric dispersion",
     "Differential refraction between two wavelengths for a site, the weather and the target's position."),
    ("exposure-time", "Exposure time",
     "Time needed to reach a signal-to-noise ratio for a star of given magnitude."),
    ("snr", "Signal-to-noise ratio",
     "Signal-to-noise ratio reached in a given exposure time."),
)


@bp.route("/")
def index():
    return render_template("calculators/index.html", calculators=CALCULATORS)


@bp.route("/dispersion")
def dispersion():
    return render_template("calculators/dispersion.html")


@bp.route("/exposure-time")
def exposure_time():
    return render_template("calculators/photometry.html", kind="time", title="Exposure time calculator")


@bp.route("/snr")
def snr():
    return render_template("calculators/photometry.html", kind="snr", title="Signal-to-noise calculator")
