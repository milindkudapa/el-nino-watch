#!/usr/bin/env python3
"""Daily El Nino Watch pipeline: fetch -> indices -> hovmoller -> impacts check -> signals -> meta.

Each step is isolated: a failing source is recorded as ok:false in meta.json and the
previous data file is kept. Nothing is ever invented to fill a gap.
"""
import csv
import datetime as dt
import io
import json
import os
import re
import sys
import time
import traceback

import requests

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
UA = {"User-Agent": "enso-watch-pipeline/1.0"}

URL_WEEKLY = "https://www.cpc.ncep.noaa.gov/data/indices/wksst9120.for"
URL_ONI = "https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt"
URL_SOI = "https://www.cpc.ncep.noaa.gov/data/indices/soi"
ERDDAP = "https://coastwatch.pfeg.noaa.gov/erddap/griddap/ncdcOisst21NrtAgg.csv"
GIBS_LAYER = "GHRSST_L4_MUR25_Sea_Surface_Temperature_Anomalies"
GIBS_DOMAIN = ("https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/" + GIBS_LAYER +
               "/default/GoogleMapsCompatible_Level6/all/{start}--{end}.xml")

ANALOGS = [("1982-83", 1982), ("1997-98", 1997), ("2015-16", 2015), ("2023-24", 2023)]
SOURCES = []  # filled as fetches happen, written to meta.json


def now_iso():
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def fetch(name, url, timeout=60, entry=None, http=requests):
    """GET with retries (NOAA ERDDAP sometimes answers 403 for a few minutes from shared cloud IPs).
    Records the outcome in SOURCES (or in a shared `entry` for multi-request sources). Raises on final failure."""
    if entry is None:
        entry = {"name": name, "url": url, "fetched": now_iso()}
        SOURCES.append(entry)
    entry["ok"] = False
    for wait in (5, 30, 90, None):
        try:
            r = http.get(url, headers=UA, timeout=timeout)
            r.raise_for_status()
            entry["ok"] = True
            return r.text
        except Exception as e:
            entry["error"] = str(e)[:200]
            if wait:
                time.sleep(wait)
    raise RuntimeError(f"{name}: {entry['error']}")


def mark_failed(name, err):
    """Flag a source whose fetch worked but whose content failed to parse/validate."""
    for s in SOURCES:
        if s["name"] == name:
            s["ok"] = False
            s["error"] = str(err)[:200]


def load(name, default=None):
    try:
        with open(os.path.join(DATA, name)) as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def save(name, obj):
    """Atomic write. allow_nan=False so a stray NaN fails loudly instead of shipping invalid JSON."""
    path = os.path.join(DATA, name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        big = name in ("indices.json", "hovmoller.json", "sstgrid.json")
        json.dump(obj, f, allow_nan=False, ensure_ascii=False,
                  separators=(",", ":") if big else None, indent=None if big else 1)
    os.replace(tmp, path)


# ---------------------------------------------------------------- parsers

def parse_weekly(text):
    """CPC wksst9120.for -> [{date, nino12, nino3, nino34, nino4}] (SST anomalies, 1991-2020 base).
    Values run together ('20.6-0.1') so we regex floats instead of split()."""
    rows = []
    for line in text.splitlines():
        m = re.match(r"\s*(\d{2}[A-Z]{3}\d{4})(.*)$", line)
        if not m:
            continue
        vals = [float(v) for v in re.findall(r"-?\d+\.\d", m.group(2))]
        if len(vals) != 8:
            raise ValueError(f"bad weekly row: {line!r}")
        d = dt.datetime.strptime(m.group(1).title(), "%d%b%Y").date()
        rows.append({"date": d.isoformat(), "nino12": vals[1], "nino3": vals[3], "nino34": vals[5], "nino4": vals[7]})
    if len(rows) < 2000:
        raise ValueError(f"weekly file too short ({len(rows)} rows)")
    return rows


def parse_oni(text):
    out = []
    for line in text.splitlines():
        p = line.split()
        if len(p) == 4 and p[1].isdigit():
            out.append({"season": p[0], "year": int(p[1]), "value": float(p[3])})
    if len(out) < 800:
        raise ValueError(f"ONI file too short ({len(out)} rows)")
    return out


def parse_soi(text):
    """CPC soi, STANDARDIZED block only. Fixed-width 6-char months; -999.9 = missing."""
    lines = text.splitlines()
    start = next(i for i, l in enumerate(lines) if "STANDARDIZED" in l)
    out = []
    for line in lines[start + 1:]:
        if not line[:4].isdigit():
            continue
        year = int(line[:4])
        for m in range(12):
            raw = line[4 + 6 * m:10 + 6 * m].strip()
            if raw and float(raw) > -999:
                out.append({"date": f"{year}-{m + 1:02d}", "value": float(raw)})
    if len(out) < 600:
        raise ValueError(f"SOI block too short ({len(out)} months)")
    return out


# ---------------------------------------------------------------- state

STRENGTHS = [(2.0, "very strong"), (1.5, "strong"), (1.0, "moderate"), (0.5, "weak")]


def classify(oni, nino34):
    """Phase/strength from ONI (the official 3-month index); latest weekly Nino 3.4 only
    when ONI is unavailable. A weekly excursion alone does not change the phase because
    CPC requires persistence; signals.py flags that case instead."""
    v = oni if oni is not None else nino34
    if v is None:
        return "Neutral", None
    phase = "El Niño" if v >= 0.5 else "La Niña" if v <= -0.5 else "Neutral"
    strength = next((s for t, s in STRENGTHS if abs(v) >= t), None)
    return phase, strength


def value_days_ago(daily, days, key="nino34"):
    """Value from the row nearest to (latest - days).
    ponytail: weekly cadence, so '30 days' is really the nearest week (28 d); daily source would make it exact."""
    last = dt.date.fromisoformat(daily[-1]["date"])
    target = last - dt.timedelta(days=days)
    row = min(daily, key=lambda r: abs((dt.date.fromisoformat(r["date"]) - target).days))
    return row[key], row["date"]


def build_state(daily, oni, soi):
    latest = daily[-1] if daily else None
    oni_v = oni[-1]["value"] if oni else None
    n34 = latest["nino34"] if latest else None
    phase, strength = classify(oni_v, n34)
    return {
        "phase": phase, "strength": strength,
        "nino34": n34, "nino34_date": latest["date"] if latest else None,
        "trend30d": round(n34 - value_days_ago(daily, 30)[0], 2) if latest else None,
        "oni_latest": oni_v,
        "oni_season": f"{oni[-1]['season']} {oni[-1]['year']}" if oni else None,
        "soi_latest": soi[-1]["value"] if soi else None,
        "soi_date": soi[-1]["date"] if soi else None,
    }


def build_analogs(daily):
    """24 months from Jan 1 of onset year, day = days since that Jan 1.
    ponytail: weekly CPC points (gap-free, 1991-2020 base); Climate Reanalyzer's daily Nino 3.4 JSON
    would give daily analogs but is an undocumented endpoint, add it if weekly looks too coarse."""
    out = []
    for label, y in ANALOGS:
        t0, t1 = dt.date(y, 1, 1), dt.date(y + 2, 1, 1)
        series = [{"day": (dt.date.fromisoformat(r["date"]) - t0).days, "nino34": r["nino34"]}
                  for r in daily if t0 <= dt.date.fromisoformat(r["date"]) < t1]
        out.append({"label": label, "start": t0.isoformat(), "series": series})
    return out


def step_indices():
    prev = load("indices.json", {}) or {}
    idx = dict(prev)
    fresh = False
    for key, name, url, parser in [("daily", "CPC weekly OISST Niño indices", URL_WEEKLY, parse_weekly),
                                   ("oni", "CPC ONI", URL_ONI, parse_oni),
                                   ("soi", "CPC SOI (standardized)", URL_SOI, parse_soi)]:
        try:
            idx[key] = parser(fetch(name, url))
            fresh = True
        except Exception as e:
            mark_failed(name, e)
            print(f"[indices] {name} failed, keeping previous: {e}", file=sys.stderr)
    if not idx.get("daily"):
        raise RuntimeError("no Niño index history available (fresh or previous)")
    idx["cadence"] = "weekly"
    idx["baseline"] = "1991-2020"
    idx["analogs"] = build_analogs(idx["daily"])
    idx["state"] = build_state(idx["daily"], idx.get("oni"), idx.get("soi"))
    if not fresh:
        raise RuntimeError("all index sources failed; previous indices.json kept")
    idx["updated"] = now_iso()
    save("indices.json", idx)
    return idx


# ---------------------------------------------------------------- hovmoller

def parse_erddap_csv(text):
    rows = list(csv.reader(io.StringIO(text)))
    return rows[0], [r for r in rows[2:] if r]  # names, (units row skipped), data


HOV_LONS = list(range(121, 280, 2))  # centres of 2-degree cells, 120E..80W


def hovmoller_from_rows(rows):
    """rows: [time, zlev, lat, lon, anom] -> {day: [mean of all non-NaN pixels per 2-degree lon cell]}."""
    acc = {}
    for t, _z, _lat, lon, a in rows:
        cell = acc.setdefault(t[:10], {}).setdefault(2 * int(float(lon) // 2) + 1, [])
        if a not in ("NaN", ""):
            cell.append(float(a))
    return {d: [round(sum(v) / len(v), 2) if (v := cells.get(lo)) else None for lo in HOV_LONS]
            for d, cells in acc.items()}


def pick_weekly(times):
    """Walk back from the latest axis time in 7-calendar-day steps. Each step takes that day, else the
    nearest available within +-1 day, else None (a gap). Returns [(day, axis time or None)] oldest first."""
    have = {t[:10]: t for t in times}
    first, d = dt.date.fromisoformat(times[0][:10]), dt.date.fromisoformat(times[-1][:10])
    out = []
    while d >= first:
        hit = next((have[k.isoformat()] for k in (d, d - dt.timedelta(days=1), d + dt.timedelta(days=1))
                    if k.isoformat() in have), None)
        out.append((hit[:10] if hit else d.isoformat(), hit))
        d -= dt.timedelta(days=7)
    return out[::-1]


def step_hovmoller():
    start = (dt.datetime.now(dt.timezone.utc).date() - dt.timedelta(days=365)).isoformat() + "T12:00:00Z"
    _, trows = parse_erddap_csv(fetch("ERDDAP OISST v2.1 NRT time axis",
                                      f"{ERDDAP}?time%5B({start}):1:(last)%5D"))
    picks = pick_weekly([r[0] for r in trows])
    # One small query per chosen day: lat every 0.75 deg over 4.875S-4.875N, lon every 0.5 deg.
    q = lambda t: (f"{ERDDAP}?anom%5B({t})%5D%5B(0.0)%5D"
                   f"%5B(-4.875):3:(4.875)%5D%5B(120.125):2:(279.875)%5D")
    entry = {"name": "ERDDAP OISST v2.1 NRT equatorial anomaly", "url": q(picks[-1][1]), "fetched": now_iso()}
    SOURCES.append(entry)
    rows = {}
    with requests.Session() as http:
        for _, t in picks:
            if t:
                rows.update(hovmoller_from_rows(parse_erddap_csv(fetch(entry["name"], q(t), 120, entry, http))[1]))
    dates = [d for d, _ in picks]
    anom = [rows.get(d) or [None] * len(HOV_LONS) for d in dates]  # gap -> explicit blank row
    if sum(any(v is not None for v in r) for r in anom) < 20:
        raise ValueError(f"hovmoller too small: {len(rows)} dates with data")
    out = {"updated": now_iso(), "lons": HOV_LONS, "dates": dates, "anom": anom,
           "lon_units": "degrees_east (0-360; 180 = dateline, 280 = 80W)",
           "lat_band": "5S-5N mean",
           "source": "NOAA OISST v2.1 (NRT) via CoastWatch ERDDAP",
           "baseline": "OISST v2.1 1971-2000 climatology"}
    save("hovmoller.json", out)
    return out


# ---------------------------------------------------------------- sstgrid (map tail above +3)

# 1-degree sample of the 0.25-degree grid over the map extent (120E-290E, 24S-24N): every 4th cell.
GRID_LAT = (-23.875, 4, 48)   # first centre, stride in 0.25-degree cells, count -> -23.875 .. 23.125
GRID_LON = (120.125, 4, 170)  # -> 120.125 .. 289.125
GRID_DAYS = 61                # GIBS map scrubber shows the last 60 days
NAN8 = -128


def encode_grid(rows):
    """rows: [time, zlev, lat, lon, anom] for one day -> base64(gzip(int8 tenths of a degree)), row-major
    from the south row, west to east; NaN/land/missing cell = -128; values clamp to +-12.7."""
    import base64, gzip
    la0, ls, nla = GRID_LAT
    lo0, os_, nlo = GRID_LON
    buf = bytearray([NAN8 & 0xFF]) * (nla * nlo)
    for _t, _z, lat, lon, a in rows:
        i = round((float(lat) - la0) / (0.25 * ls))
        j = round((float(lon) - lo0) / (0.25 * os_))
        if a not in ("NaN", "") and 0 <= i < nla and 0 <= j < nlo:
            buf[i * nlo + j] = max(-127, min(127, round(float(a) * 10))) & 0xFF
    return base64.b64encode(gzip.compress(bytes(buf), 9, mtime=0)).decode()


def decode_grid(s):
    """Inverse of encode_grid, for the self-check: [value or None] row-major."""
    import base64, gzip
    return [None if b == 128 else (b - 256 if b > 127 else b) / 10 for b in gzip.decompress(base64.b64decode(s))]


def step_sstgrid():
    start = (dt.datetime.now(dt.timezone.utc).date() - dt.timedelta(days=GRID_DAYS)).isoformat() + "T12:00:00Z"
    _, trows = parse_erddap_csv(fetch("ERDDAP OISST v2.1 NRT time axis (map window)",
                                      f"{ERDDAP}?time%5B({start}):1:(last)%5D"))
    times = [r[0] for r in trows]
    la0, ls, nla = GRID_LAT
    lo0, os_, nlo = GRID_LON
    q = lambda t: (f"{ERDDAP}?anom%5B({t})%5D%5B(0.0)%5D%5B({la0}):{ls}:({la0 + 0.25 * ls * (nla - 1)})%5D"
                   f"%5B({lo0}):{os_}:({lo0 + 0.25 * os_ * (nlo - 1)})%5D")
    entry = {"name": "ERDDAP OISST v2.1 NRT map grid (1°)", "url": q(times[-1]), "fetched": now_iso()}
    SOURCES.append(entry)
    geo = {"lat0": la0, "dlat": 0.25 * ls, "nlat": nla, "lon0": lo0, "dlon": 0.25 * os_, "nlon": nlo}
    old = load("sstgrid.json", {}) or {}
    prev = old.get("days", {}) if all(old.get(k) == v for k, v in geo.items()) else {}  # grid changed -> refetch all
    days = {}
    with requests.Session() as http:
        for t in times:
            d = t[:10]
            # ponytail: NRT days are reused once fetched; refetch all if NOAA ever revises NRT in place
            days[d] = prev.get(d) or encode_grid(parse_erddap_csv(fetch(entry["name"], q(t), 120, entry, http))[1])
    entry["ok"] = True  # a reused-only run made no request but is still current
    if len(days) < 20:
        raise ValueError(f"sstgrid too small: {len(days)} days")
    save("sstgrid.json", {
        "updated": now_iso(), "source": "NOAA OISST v2.1 (NRT) via CoastWatch ERDDAP",
        "baseline": "OISST v2.1 1971-2000 climatology",
        **geo,
        "encoding": "per day: base64(gzip(int8)), value/10 = anomaly degC, -128 = no data; rows south->north, cols west->east",
        "days": dict(sorted(days.items())),
    })


# ---------------------------------------------------------------- impacts

IMPACT_KEYS = {"id", "name", "lat", "lon", "radius_km", "effect", "season", "sectors", "note", "phase"}


def validate_impacts(obj):
    regions = obj["regions"]
    assert len(regions) >= 20, f"only {len(regions)} regions"
    ids = set()
    for r in regions:
        missing = IMPACT_KEYS - r.keys()
        assert not missing, f"{r.get('id')}: missing {missing}"
        assert r["effect"] in ("dry", "wet", "warm", "cool"), r["id"]
        assert r["season"] in ("DJF", "MAM", "JJA", "SON"), r["id"]
        assert -90 <= r["lat"] <= 90 and -180 <= r["lon"] <= 180, r["id"]
        assert isinstance(r["sectors"], list) and r["sectors"], r["id"]
        assert r["id"] not in ids, f"duplicate {r['id']}"
        ids.add(r["id"])
    return len(regions)


def step_impacts():
    entry = {"name": "Curated El Niño impacts (static)", "url": "data/impacts.json", "fetched": now_iso(), "ok": False}
    SOURCES.append(entry)
    n = validate_impacts(load("impacts.json"))
    entry["ok"] = True
    return n


# ---------------------------------------------------------------- meta / map

def step_map(prev_map):
    today = dt.datetime.now(dt.timezone.utc).date()
    xml = fetch("NASA GIBS MUR25 SST anomaly (date domain)",
                GIBS_DOMAIN.format(start=(today - dt.timedelta(days=60)).isoformat(), end=today.isoformat()))
    days = []
    for rng in re.search(r"<Domain>([^<]+)</Domain>", xml).group(1).split(","):  # "a/b/P1D" or "a"
        a, b = (rng.strip().split("/") + [""])[:2]
        d0, d1 = dt.date.fromisoformat(a[:10]), dt.date.fromisoformat((b or a)[:10])
        days += [(d0 + dt.timedelta(days=i)).isoformat() for i in range((d1 - d0).days + 1)]
    latest = days[-1]
    layer = dict(prev_map.get("sst_anomaly_layer", {}))
    layer.update({
        "layer": GIBS_LAYER,
        "url_template": "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/" + GIBS_LAYER +
                        "/default/{date}/GoogleMapsCompatible_Level6/{z}/{y}/{x}.png",
        "tile_matrix_set": "GoogleMapsCompatible_Level6", "max_native_zoom": 6, "tile_size": 256,
        "date_format": "YYYY-MM-DD", "latest_date": latest, "min_date": "2002-09-01", "available_dates": days,
        "legend_url": "https://gibs.earthdata.nasa.gov/legends/GHRSST_Sea_Surface_Temperature_Anomalies_H.svg",
        "range_degC": [-3, 3], "dataset": "GHRSST MUR25 L4 SST anomaly (NASA GIBS)",
        "note": "Dates have gaps; if a tile 404s step back one day. Never request today's date.",
    })
    return {**prev_map, "sst_anomaly_layer": layer}


def main():
    os.makedirs(DATA, exist_ok=True)
    meta_prev = load("meta.json", {}) or {}
    results = {}
    for name, fn in [("indices", step_indices), ("hovmoller", step_hovmoller), ("sstgrid", step_sstgrid),
                     ("impacts", step_impacts)]:
        try:
            fn()
            results[name] = "ok"
        except Exception as e:
            results[name] = f"FAILED: {e}"
            traceback.print_exc()

    try:
        import signals  # same directory
        sig = signals.run(DATA)
        results["signals"] = f"ok ({sig['_source']})"
    except Exception as e:
        results["signals"] = f"FAILED: {e}"
        traceback.print_exc()

    map_block = meta_prev.get("map", {})
    try:
        map_block = step_map(map_block)
        results["map"] = "ok"
    except Exception as e:
        results["map"] = f"FAILED (kept previous): {e}"

    # "updated" = newest data actually written; "checked" = this run, even if every source failed.
    stamps = [f["updated"] for f in (load("indices.json"), load("hovmoller.json")) if f and f.get("updated")]
    save("meta.json", {"updated": max(stamps) if stamps else meta_prev.get("updated"), "checked": now_iso(),
                       "sources": SOURCES, "map": map_block})
    for k, v in results.items():
        print(f"{k:10s} {v}")
    failed = [s["name"] for s in SOURCES if not s["ok"]]
    for name in failed:
        print(f"source FAILED (previous data kept): {name}")
    return 0 if not failed and all(v.startswith("ok") for v in results.values()) else 1


if __name__ == "__main__":
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    sys.exit(main())
