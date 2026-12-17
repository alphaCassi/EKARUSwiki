/* EKARUS astronomical calculators: atmospheric dispersion, exposure time, signal-to-noise.
   General tools: every telescope, site, detector and band value is an input on the page;
   static/calculators/presets.json only fills the fields with starting values.

   Physics (the Phys object, also usable from Node for the tests):
   - Refractive index of air: Edlén 1953 / Owens 1967 dispersion formula with the temperature,
     pressure and water-vapour corrections as given by Filippenko 1982, PASP 94, 715.
   - Refraction: R = (n-1)(1-b) tan z - (n-1)(b - (n-1)/2) tan^3 z, with b = 0.001254 T[K]/273.15
     (Stone 1996, PASP 108, 1051); good to about 80 degrees from the zenith.
   - Photometry: photon flux from Vega zero points (f_lambda) or from AB magnitudes; the CCD equation
     SNR = S / sqrt(S + n_pix (sky + dark) + n_pix n_frames RN^2).
   - PSF: Strehl x diffraction core + (1 - Strehl) x seeing halo, both Gaussian. Core FWHM = 1.03 lambda/D;
     halo FWHM = seeing at 500 nm x (lambda/500 nm)^-0.2 x airmass^0.6. Approximate: good for planning,
     not for science-grade predictions. */
(function (root) {
  "use strict";

  var RAD = Math.PI / 180, ARCSEC = 206264.806;
  var H = 6.62607015e-27, C = 2.99792458e10;          // cgs

  var Phys = {
    /* Pressure at an altitude, standard atmosphere [hPa] */
    pressureAtAltitude: function (h) { return 1013.25 * Math.pow(1 - 2.25577e-5 * h, 5.25588); },

    /* Saturation vapour pressure over water [hPa], Buck 1981 */
    saturationPressure: function (t) { return 6.1121 * Math.exp((18.678 - t / 234.5) * (t / (257.14 + t))); },

    /* n - 1 for air at wavelength [nm], temperature [C], pressure [hPa], relative humidity [%] */
    refractivity: function (lambdaNm, t, pHpa, rh) {
      var s2 = Math.pow(1000 / lambdaNm, 2);                           // (1/lambda[um])^2
      var n15 = 64.328 + 29498.1 / (146 - s2) + 255.4 / (41 - s2);     // (n-1) x 1e6 at 15 C, 760 mmHg, dry
      var p = pHpa * 0.750062;                                         // mmHg
      var dry = n15 * p * (1 + (1.049 - 0.0157 * t) * 1e-6 * p) / (720.883 * (1 + 0.003661 * t));
      var f = (rh / 100) * Phys.saturationPressure(t) * 0.750062;      // water vapour pressure, mmHg
      var wet = (0.0624 - 0.000680 * s2) / (1 + 0.003661 * t) * f;
      return (dry - wet) * 1e-6;
    },

    /* Refraction [arcsec] at zenith distance z [deg] */
    refraction: function (lambdaNm, zDeg, t, pHpa, rh) {
      var n1 = Phys.refractivity(lambdaNm, t, pHpa, rh);
      var b = 0.001254 * (t + 273.15) / 273.15;
      var tz = Math.tan(zDeg * RAD);
      return ARCSEC * (n1 * (1 - b) * tz - n1 * (b - n1 / 2) * tz * tz * tz);
    },

    /* Zenith distance [deg] and parallactic angle [deg] from latitude, declination, hour angle [h] */
    position: function (latDeg, decDeg, haHours) {
      var phi = latDeg * RAD, d = decDeg * RAD, h = haHours * 15 * RAD;
      var cosz = Math.sin(phi) * Math.sin(d) + Math.cos(phi) * Math.cos(d) * Math.cos(h);
      var z = Math.acos(Math.max(-1, Math.min(1, cosz))) / RAD;
      var q = Math.atan2(Math.sin(h), Math.tan(phi) * Math.cos(d) - Math.sin(d) * Math.cos(h)) / RAD;
      return { z: z, parallactic: q };
    },

    /* Airmass, Hardie 1962 (good to about 85 degrees) */
    airmass: function (zDeg) {
      var s = 1 / Math.cos(zDeg * RAD) - 1;
      return 1 + s - 0.0018167 * s - 0.002875 * s * s - 0.0008083 * s * s * s;
    },

    /* Photon flux above the atmosphere [photons s^-1 cm^-2] in a band, for magnitude m */
    photonFlux: function (band, m) {
      var lam = band.lambda_nm * 1e-7, dl = band.width_nm * 10;        // cm, Angstrom
      if (band.system === "AB") {
        var fnu = 3631e-23 * Math.pow(10, -0.4 * m);                   // erg s^-1 cm^-2 Hz^-1
        return fnu / H * (band.width_nm / band.lambda_nm);             // photons s^-1 cm^-2
      }
      return band.zp_flambda_cgs * Math.pow(10, -0.4 * m) * dl * lam / (H * C);
    },

    /* Fraction of a 2-D Gaussian of given FWHM inside radius r */
    gaussEE: function (r, fwhm) { return 1 - Math.exp(-4 * Math.LN2 * r * r / (fwhm * fwhm)); },

    /* Fraction of a Gaussian of given FWHM falling in the central pixel of size p (centred) */
    gaussPeak: function (p, fwhm) {
      var sig = fwhm / 2.3548, a = p / (2 * Math.SQRT2 * sig);
      var e = erf(a); return e * e;
    },

    /* Everything the exposure-time and SNR calculators need, for one set of inputs */
    model: function (x) {
      var X = Phys.airmass(x.zDeg);
      var area = Math.PI / 4 * (Math.pow(x.diameter * 100, 2) - Math.pow(x.obstruction * 100, 2));   // cm^2
      var thr = x.throughput / 100;
      var star = Phys.photonFlux(x.band, x.mag) * Math.pow(10, -0.4 * x.extinction * X) * area * thr;   // e-/s
      var skyPerArcsec2 = Phys.photonFlux(x.band, x.skyMag) * area * thr;                              // e-/s/arcsec^2
      var lamArcsec = x.band.lambda_nm * 1e-9 / x.diameter * ARCSEC;                                   // lambda/D
      var coreFwhm = 1.03 * lamArcsec;
      var haloFwhm = Math.max(coreFwhm, x.seeing * Math.pow(x.band.lambda_nm / 500, -0.2) * Math.pow(X, 0.6));
      var S = Math.max(0, Math.min(1, x.strehl));
      var p = x.pixel;
      var skyPix = skyPerArcsec2 * p * p;
      var ee = function (r) { return S * Phys.gaussEE(r, coreFwhm) + (1 - S) * Phys.gaussEE(r, haloFwhm); };
      var peakFrac = S * Phys.gaussPeak(p, coreFwhm) + (1 - S) * Phys.gaussPeak(p, haloFwhm);
      return { airmass: X, area: area, star: star, skyPix: skyPix, ee: ee, peakFrac: peakFrac,
               coreFwhm: coreFwhm, haloFwhm: haloFwhm, lamArcsec: lamArcsec };
    },

    /* SNR for total time t [s] split in nFrames, aperture radius r [arcsec] */
    snr: function (m, x, t, r) {
      var npix = Math.max(1, Math.PI * r * r / (x.pixel * x.pixel));
      var s = m.star * m.ee(r) * t;
      var bg = npix * (m.skyPix + x.dark) * t;
      var rn = npix * x.nFrames * x.readNoise * x.readNoise;
      return { snr: s / Math.sqrt(s + bg + rn), signal: s, sky: npix * m.skyPix * t, dark: npix * x.dark * t,
               readVar: rn, npix: npix, ee: m.ee(r) };
    },

    /* Total time [s] to reach a target SNR (solves the CCD equation for t) */
    timeFor: function (m, x, target, r) {
      var npix = Math.max(1, Math.PI * r * r / (x.pixel * x.pixel));
      var s1 = m.star * m.ee(r), b1 = npix * (m.skyPix + x.dark), rn = npix * x.nFrames * x.readNoise * x.readNoise;
      if (s1 <= 0) return Infinity;
      var q2 = target * target;
      return (q2 * (s1 + b1) + Math.sqrt(q2 * q2 * (s1 + b1) * (s1 + b1) + 4 * s1 * s1 * q2 * rn)) / (2 * s1 * s1);
    },

    /* Aperture radius [arcsec] that gives the best SNR (or shortest time) */
    bestRadius: function (m, x, t) {
      var best = null, lo = Math.max(x.pixel * 0.6, m.coreFwhm * 0.3), hi = Math.max(5 * m.haloFwhm, 3 * x.pixel);
      for (var i = 0; i <= 400; i++) {
        var r = lo * Math.pow(hi / lo, i / 400), v = Phys.snr(m, x, t, r).snr;
        if (!best || v > best.v) best = { r: r, v: v };
      }
      return best.r;
    }
  };

  function erf(x) {                                   // Abramowitz & Stegun 7.1.26, |error| < 1.5e-7
    var s = x < 0 ? -1 : 1; x = Math.abs(x);
    var t = 1 / (1 + 0.3275911 * x);
    var y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return s * y;
  }

  if (typeof module !== "undefined" && module.exports) { module.exports = Phys; return; }
  root.EkarusPhys = Phys;

  /* ===================================================================== page logic */
  var page = document.querySelector("[data-calc]");
  if (!page) return;
  var kind = page.getAttribute("data-calc");
  var form = page.querySelector("form");
  var out = page.querySelector("[data-calc-out]");
  var presets = { sites: [], telescopes: [], bands: [] };

  function $(name) { return form.elements[name]; }
  function num(name) { var e = $(name); return e ? parseFloat(String(e.value).replace(",", ".")) : NaN; }
  function fmt(v, d) {
    if (!isFinite(v)) return "—";
    var a = Math.abs(v);
    if (a !== 0 && (a >= 1e6 || a < 1e-3)) return v.toExponential(2);
    return v.toLocaleString("en-GB", { maximumFractionDigits: d === undefined ? 2 : d, minimumFractionDigits: 0 });
  }
  function fmtTime(s) {
    if (!isFinite(s)) return "—";
    if (s < 1) return fmt(s * 1000, 1) + " ms";
    if (s < 120) return fmt(s, 2) + " s";
    if (s < 7200) return fmt(s / 60, 1) + " min (" + fmt(s, 0) + " s)";
    return fmt(s / 3600, 2) + " h (" + fmt(s, 0) + " s)";
  }
  function el(tag, text, cls) { var e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; }
  function set(name, v) { var e = $(name); if (e && v !== undefined && v !== null) e.value = v; }

  function fillSelect(sel, list) {
    if (!sel) return;
    list.forEach(function (item, i) { sel.add(new Option(item.name, String(i))); });
  }
  function applySite() {
    var s = presets.sites[parseInt($("site_preset").value, 10)];
    if (!s) return;
    set("latitude", s.latitude_deg); set("altitude", s.altitude_m);
    if ($("pressure_auto") && $("pressure_auto").checked) set("pressure", Phys.pressureAtAltitude(s.altitude_m).toFixed(1));
  }
  function applyTelescope() {
    var t = presets.telescopes[parseInt($("tel_preset").value, 10)];
    if (!t) return;
    set("diameter", t.diameter_m); set("obstruction", t.obstruction_m); set("pixel", t.pixel_scale_arcsec);
    set("read_noise", t.read_noise_e); set("dark", t.dark_e_per_s); set("full_well", t.full_well_e);
    set("throughput", t.throughput_percent); set("strehl", t.strehl);
    var src = page.querySelector("[data-tel-source]");
    if (src) src.textContent = t.source || "";
  }
  function applyBand() {
    var b = presets.bands[parseInt($("band_preset").value, 10)];
    if (!b) return;
    set("lambda", b.lambda_nm); set("width", b.width_nm); set("sky", b.sky_mag_arcsec2); set("extinction", b.extinction_mag);
    page.querySelector("[data-mag-system]").textContent = b.system === "AB" ? "AB" : "Vega";
  }
  function currentBand() {
    var b = presets.bands[parseInt($("band_preset").value, 10)] || { system: "AB" };
    return { system: b.system, zp_flambda_cgs: b.zp_flambda_cgs, lambda_nm: num("lambda"), width_nm: num("width") };
  }

  /* zenith distance from whichever way the position was given */
  function zenith() {
    var how = form.querySelector('input[name="pos_mode"]:checked').value;
    if (how === "z") return { z: num("zenith") };
    if (how === "elev") return { z: 90 - num("elevation") };
    if (how === "airmass") {
      var X = num("airmass_in"); if (!(X >= 1)) return { z: NaN };
      var z = Math.acos(1 / X) / RAD;                                       // refine for Hardie's formula
      for (var i = 0; i < 20; i++) { z += (X - Phys.airmass(z)) / ((Phys.airmass(z + 0.01) - Phys.airmass(z)) / 0.01); }
      return { z: z };
    }
    var p = Phys.position(num("latitude"), num("dec"), num("ha"));
    return { z: p.z, parallactic: p.parallactic };
  }
  function showPosFields() {
    var how = form.querySelector('input[name="pos_mode"]:checked').value;
    Array.prototype.forEach.call(form.querySelectorAll("[data-pos]"), function (g) {
      g.hidden = g.getAttribute("data-pos") !== how;
    });
  }

  function row(tbody, label, value, hint) {
    var tr = el("tr"); tr.appendChild(el("th", label)); var td = el("td", value); tr.appendChild(td);
    if (hint) td.appendChild(el("span", " " + hint, "muted small"));
    tbody.appendChild(tr);
  }
  function table(title) {
    var sec = el("section", undefined, "calc-block"); if (title) sec.appendChild(el("h3", title));
    var t = el("table", undefined, "calc-results"); var b = el("tbody"); t.appendChild(b); sec.appendChild(t); out.appendChild(sec);
    return b;
  }
  function warn(text) { out.appendChild(el("p", text, "flash flash-error calc-warning")); }
  function note(text) { out.appendChild(el("p", text, "muted small")); }

  /* simple line chart in SVG: points [[x,y]...] */
  function chart(points, xLabel, yLabel, markX) {
    var W = 640, Hh = 260, L = 56, R = 12, T = 12, B = 40;
    var xs = points.map(function (p) { return p[0]; }), ys = points.map(function (p) { return p[1]; });
    var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs), y1 = Math.max.apply(null, ys) * 1.08 || 1;
    var sx = function (x) { return L + (x - x0) / (x1 - x0) * (W - L - R); }, sy = function (y) { return T + (1 - y / y1) * (Hh - T - B); };
    var ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 " + W + " " + Hh); svg.setAttribute("class", "calc-chart"); svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", yLabel + " against " + xLabel);
    function add(tag, attrs, text) { var e = document.createElementNS(ns, tag); for (var k in attrs) e.setAttribute(k, attrs[k]); if (text !== undefined) e.textContent = text; svg.appendChild(e); return e; }
    var step = niceStep(y1 / 5);
    for (var g = 0; g <= y1 + 1e-9; g += step) {
      add("line", { x1: L, x2: W - R, y1: sy(g), y2: sy(g), "class": "grid" });
      add("text", { x: L - 6, y: sy(g) + 4, "text-anchor": "end" }, fmt(g, step < 1 ? 2 : 0));
    }
    var xstep = niceStep((x1 - x0) / 6);
    for (var gx = Math.ceil(x0 / xstep) * xstep; gx <= x1 + 1e-9; gx += xstep) add("text", { x: sx(gx), y: Hh - B + 16, "text-anchor": "middle" }, fmt(gx, 1));
    add("text", { x: (L + W - R) / 2, y: Hh - 6, "text-anchor": "middle" }, xLabel);
    add("text", { x: 12, y: (T + Hh - B) / 2, "text-anchor": "middle", transform: "rotate(-90 12 " + (T + Hh - B) / 2 + ")" }, yLabel);
    add("polyline", { points: points.map(function (p) { return sx(p[0]) + "," + sy(p[1]); }).join(" "), "class": "line" });
    if (markX !== undefined && isFinite(markX) && markX >= x0 && markX <= x1) add("line", { x1: sx(markX), x2: sx(markX), y1: T, y2: Hh - B, "class": "mark" });
    out.appendChild(svg);
  }
  function niceStep(v) { var p = Math.pow(10, Math.floor(Math.log10(v))), f = v / p; return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p; }

  /* ----------------------------------------------------------- atmospheric dispersion */
  function dispersion() {
    out.textContent = "";
    var pos = zenith(), z = pos.z;
    var l1 = num("lambda1"), l2 = num("lambda2"), lref = num("lambda_ref");
    var t = num("temperature"), p = num("pressure"), rh = num("humidity");
    if (![z, l1, l2, t, p, rh].every(isFinite)) { note("Fill in all fields."); return; }
    if (z < 0 || z >= 89) { warn("The zenith distance must be between 0° and 89°."); return; }
    if (l1 < 300 || l2 < 300 || l1 > 25000 || l2 > 25000) warn("The refraction formula is valid from about 300 nm to the near infrared.");
    var r1 = Phys.refraction(l1, z, t, p, rh), r2 = Phys.refraction(l2, z, t, p, rh), d = Math.abs(r1 - r2);
    var b = table("Result");
    row(b, "Zenith distance", fmt(z, 2) + "°", "(elevation " + fmt(90 - z, 2) + "°, airmass " + fmt(Phys.airmass(z), 3) + ")");
    if (pos.parallactic !== undefined) row(b, "Parallactic angle", fmt(pos.parallactic, 1) + "°", "dispersion lies along this angle, measured from north through east");
    row(b, "Refraction at " + fmt(l1, 0) + " nm", fmt(r1, 3) + "″");
    row(b, "Refraction at " + fmt(l2, 0) + " nm", fmt(r2, 3) + "″");
    row(b, "Dispersion " + fmt(l1, 0) + "–" + fmt(l2, 0) + " nm", fmt(d, 3) + "″ = " + fmt(d * 1000, 1) + " mas");
    var D = num("diameter"), pix = num("pixel");
    if (D > 0 && lref > 0) {
      var ld = lref * 1e-9 / D * ARCSEC;
      row(b, "In units of λ/D at " + fmt(lref, 0) + " nm", fmt(d / ld, 2) + " λ/D", "(λ/D = " + fmt(ld * 1000, 1) + " mas)");
      if (d > ld) warn("The dispersion is larger than λ/D: a diffraction-limited image will be elongated unless the band is narrower or an ADC is used.");
    }
    if (pix > 0) row(b, "On the detector", fmt(d / pix, 2) + " pixels");
    if (90 - z < num("min_elevation")) warn("Below the minimum elevation set for this telescope (" + num("min_elevation") + "°).");

    var pts = [];
    for (var zz = 0; zz <= 75; zz += 0.5) pts.push([90 - zz, Math.abs(Phys.refraction(l1, zz, t, p, rh) - Phys.refraction(l2, zz, t, p, rh)) * 1000]);
    out.appendChild(el("h3", "Dispersion against elevation"));
    chart(pts.reverse(), "Elevation (°)", "Dispersion (mas)", 90 - z);
    var tb = table("Table");
    [90, 80, 70, 60, 50, 40, 30, 20].forEach(function (e) {
      var dz = Math.abs(Phys.refraction(l1, 90 - e, t, p, rh) - Phys.refraction(l2, 90 - e, t, p, rh));
      row(tb, "Elevation " + e + "°", fmt(dz * 1000, 1) + " mas" + (pix > 0 ? ", " + fmt(dz / pix, 2) + " px" : ""), "airmass " + fmt(Phys.airmass(90 - e), 2));
    });
  }

  /* ----------------------------------------------------------- exposure time and SNR */
  function inputs() {
    return {
      band: currentBand(), mag: num("mag"), skyMag: num("sky"), extinction: num("extinction"),
      diameter: num("diameter"), obstruction: num("obstruction") || 0, throughput: num("throughput"),
      pixel: num("pixel"), readNoise: num("read_noise"), dark: num("dark") || 0, fullWell: num("full_well"),
      seeing: num("seeing"), strehl: num("strehl") || 0, nFrames: Math.max(1, Math.round(num("frames") || 1)),
      zDeg: zenith().z
    };
  }
  function photometry() {
    out.textContent = "";
    var x = inputs();
    var need = ["mag", "skyMag", "extinction", "diameter", "throughput", "pixel", "readNoise", "seeing", "zDeg"];
    if (!need.every(function (k) { return isFinite(x[k]); }) || !(x.band.lambda_nm > 0 && x.band.width_nm > 0)) { note("Fill in all fields."); return; }
    if (x.band.system === "Vega" && !(x.band.zp_flambda_cgs > 0)) { note("Choose a band."); return; }
    if (x.zDeg < 0 || x.zDeg >= 89) { warn("The zenith distance must be between 0° and 89°."); return; }
    if (x.obstruction >= x.diameter) { warn("The central obstruction must be smaller than the telescope diameter."); return; }
    var m = Phys.model(x);
    var rIn = num("aperture"), auto = !(rIn > 0);
    var t, r, res;
    if (kind === "snr") {
      t = num("time") * x.nFrames;
      if (!(t > 0)) { note("Enter the exposure time."); return; }
      r = auto ? Phys.bestRadius(m, x, t) : rIn;
      res = Phys.snr(m, x, t, r);
    } else {
      var target = num("target_snr");
      if (!(target > 0)) { note("Enter the signal-to-noise ratio you need."); return; }
      r = auto ? Phys.bestRadius(m, x, 1) : rIn;
      if (auto) {                       // the best radius depends on the time: iterate twice
        for (var k = 0; k < 2; k++) { t = Phys.timeFor(m, x, target, r); r = Phys.bestRadius(m, x, t); }
      }
      t = Phys.timeFor(m, x, target, r);
      res = Phys.snr(m, x, t, r);
    }
    var tf = t / x.nFrames;
    var b = table("Result");
    if (kind === "snr") row(b, "Signal-to-noise ratio", fmt(res.snr, 1));
    else row(b, "Exposure time", fmtTime(t), x.nFrames > 1 ? "in total: " + x.nFrames + " frames of " + fmtTime(tf) : "");
    if (kind === "snr" && x.nFrames > 1) row(b, "Total time", fmtTime(t));
    row(b, "Aperture radius", fmt(r, 3) + "″", (auto ? "best SNR, " : "") + fmt(res.npix, 0) + " pixels, " + fmt(res.ee * 100, 0) + "% of the star's light");
    var noise = Math.sqrt(res.signal + res.sky + res.dark + res.readVar);
    var parts = [["source", res.signal], ["sky", res.sky], ["dark current", res.dark], ["read noise", res.readVar]];
    parts.sort(function (a, c) { return c[1] - a[1]; });
    row(b, "Noise is dominated by", parts[0][0], "(" + fmt(parts[0][1] / (noise * noise) * 100, 0) + "% of the variance)");

    var d = table("Details");
    row(d, "Airmass", fmt(m.airmass, 3));
    row(d, "Collecting area", fmt(m.area / 1e4, 3) + " m²");
    row(d, "Star", fmt(m.star, 1) + " e⁻/s", "detected, after extinction and throughput");
    row(d, "Sky", fmt(m.skyPix, 3) + " e⁻/s per pixel");
    row(d, "Signal in the aperture", fmt(res.signal, 0) + " e⁻");
    row(d, "Sky in the aperture", fmt(res.sky, 0) + " e⁻");
    row(d, "Dark current in the aperture", fmt(res.dark, 1) + " e⁻");
    row(d, "Read noise variance", fmt(res.readVar, 1) + " e⁻²", x.nFrames + " frame(s) × " + fmt(res.npix, 0) + " px × RN²");
    row(d, "Diffraction core FWHM", fmt(m.coreFwhm * 1000, 1) + " mas", "λ/D = " + fmt(m.lamArcsec * 1000, 1) + " mas");
    row(d, "Seeing halo FWHM", fmt(m.haloFwhm, 2) + "″", "at this wavelength and airmass");
    var peak = m.star * m.peakFrac * tf + (m.skyPix + x.dark) * tf;
    row(d, "Brightest pixel, per frame", fmt(peak, 0) + " e⁻", isFinite(x.fullWell) ? fmt(peak / x.fullWell * 100, 0) + "% of full well" : "");
    if (isFinite(x.fullWell) && peak > x.fullWell) warn("The brightest pixel saturates in one frame: use more, shorter frames (or a neutral density filter).");
    else if (isFinite(x.fullWell) && peak > 0.8 * x.fullWell) warn("The brightest pixel goes above 80% of full well: the detector may be non-linear there.");

    // SNR against time
    var pts = [], tmax = kind === "snr" ? t * 3 : t * 3;
    for (var i = 1; i <= 120; i++) { var tt = tmax * i / 120; pts.push([tt, Phys.snr(m, x, tt, r).snr]); }
    out.appendChild(el("h3", "Signal-to-noise against total time"));
    chart(pts, "Total time (s)", "SNR", t);
    note("Approximate model: Gaussian PSF (diffraction core weighted by the Strehl ratio, seeing halo for the rest), sky and extinction as entered. Use it to plan, then check on real data.");
  }

  /* ----------------------------------------------------------- start */
  function run() { if (kind === "dispersion") dispersion(); else photometry(); }
  function init(p) {
    presets = p;
    fillSelect($("site_preset"), p.sites); fillSelect($("tel_preset"), p.telescopes); fillSelect($("band_preset"), p.bands);
    if ($("site_preset")) { $("site_preset").addEventListener("change", function () { applySite(); run(); }); applySite(); }
    if ($("tel_preset")) { $("tel_preset").addEventListener("change", function () { applyTelescope(); run(); }); applyTelescope(); }
    if ($("band_preset")) {
      var def = p.bands.findIndex(function (b) { return /^R /.test(b.name); });
      if (def > -1) $("band_preset").value = String(def);
      $("band_preset").addEventListener("change", function () { applyBand(); run(); }); applyBand();
    }
    var c = p.conditions || {};
    if ($("temperature") && !$("temperature").value) set("temperature", c.temperature_c);
    if ($("humidity") && !$("humidity").value) set("humidity", c.humidity_percent);
    if ($("seeing") && !$("seeing").value) set("seeing", c.seeing_arcsec);
    if ($("pressure_auto")) {
      $("pressure_auto").addEventListener("change", function () { $("pressure").readOnly = $("pressure_auto").checked; applySite(); run(); });
      $("altitude").addEventListener("input", function () { if ($("pressure_auto").checked) set("pressure", Phys.pressureAtAltitude(num("altitude")).toFixed(1)); });
      $("pressure").readOnly = $("pressure_auto").checked;
    }
    Array.prototype.forEach.call(form.querySelectorAll('input[name="pos_mode"]'), function (r) { r.addEventListener("change", function () { showPosFields(); run(); }); });
    showPosFields();
    form.addEventListener("input", run);
    form.addEventListener("submit", function (e) { e.preventDefault(); run(); });
    run();
  }
  fetch(page.getAttribute("data-presets"), { cache: "no-store" })
    .then(function (r) { return r.json(); })
    .then(init)
    .catch(function () { init({ sites: [], telescopes: [], bands: [] }); note("The presets couldn't be loaded: fill in the fields by hand."); });
})(this);
