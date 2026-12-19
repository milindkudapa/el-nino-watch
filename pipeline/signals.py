"""Daily brief: numeric digest -> rule-based signals (always) -> optional rewrite via the
Messages API (only when ANTHROPIC_API_KEY is set and the SDK imports). Any problem with the
rewrite falls back to the rule output. Nothing here writes or logs the key."""
import datetime as dt
import json
import os
import re
import sys

REGIONS = {"nino12": "Niño 1+2", "nino3": "Niño 3", "nino34": "Niño 3.4", "nino4": "Niño 4"}
THRESHOLDS = [0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0]
SEVERITIES = ["major", "notable", "watch", "info"]
BANNED = re.compile(r"\b(a\.?i\.?|artificial intelligence|machine[- ]learning|neural|claude|llms?|models?|anthropic|generat\w*|gpt|chatbot)\b", re.I)


def _d(s):
    return dt.date.fromisoformat(s)


def _nearest(rows, target, key="date"):
    return min(rows, key=lambda r: abs((_d(r[key]) - target).days))


def _lon_label(lon):
    lon = lon if lon <= 180 else lon - 360
    return f"{abs(lon):.0f}°{'E' if lon >= 0 else 'W'}"


# ---------------------------------------------------------------- digest

def build_digest(idx, hov):
    daily = idx["daily"]
    last = daily[-1]
    t = _d(last["date"])
    dg = {"as_of": last["date"], "cadence": idx.get("cadence", "weekly"), "state": idx["state"],
          "latest": {k: last[k] for k in REGIONS}, "deltas": {}}

    # ponytail: weekly data, so N-day deltas use the nearest week (7/28/91 d).
    for k in REGIONS:
        dg["deltas"][k] = {f"d{n}": round(last[k] - _nearest(daily, t - dt.timedelta(days=n))[k], 2) for n in (7, 30, 90)}

    # Percentile vs the same calendar week in every earlier year.
    doy = t.timetuple().tm_yday
    by_year = {}
    for r in daily:
        rd = _d(r["date"])
        if rd.year == t.year:
            continue
        gap = min(abs(rd.timetuple().tm_yday - doy), 365 - abs(rd.timetuple().tm_yday - doy))
        if gap <= 3:
            by_year.setdefault(rd.year, r)
    pct = {}
    for k in REGIONS:
        hist = [(r[k], y) for y, r in by_year.items()]
        hi = max(hist)
        pct[k] = {"percentile": round(100 * sum(v < last[k] for v, _ in hist) / len(hist)),
                  "rank": 1 + sum(v > last[k] for v, _ in hist), "years": len(hist) + 1,
                  "prev_max": hi[0], "prev_max_year": hi[1]}
    dg["same_week"] = pct

    # Most recent crossing of each threshold (Nino 3.4) in the last year: up through +th, down through -th.
    year_ago = t - dt.timedelta(days=365)
    cross = []
    for th in THRESHOLDS + [-x for x in THRESHOLDS]:
        for a, b in zip(daily[-2::-1], daily[::-1]):  # walk backwards pairwise
            if _d(b["date"]) < year_ago:
                break
            if (a["nino34"] < th <= b["nino34"]) if th > 0 else (a["nino34"] > th >= b["nino34"]):
                cross.append({"threshold": th, "date": b["date"], "days_ago": (t - _d(b["date"])).days})
                break
    dg["crossings_nino34"] = cross

    g_now = round(last["nino12"] - last["nino4"], 2)
    old = _nearest(daily, t - dt.timedelta(days=90))
    dg["gradient"] = {"nino12_minus_nino4": g_now, "ninety_days_ago": round(old["nino12"] - old["nino4"], 2),
                      "flavor": "eastern Pacific" if g_now > 0.5 else "central Pacific" if g_now < -0.5 else "basin-wide"}

    soi = idx.get("soi") or []
    if soi:
        s3 = round(sum(r["value"] for r in soi[-3:]) / len(soi[-3:]), 2)
        # Same rule as the coupling panel in app.js: ONI (weekly Nino 3.4 if missing) vs 3-month SOI mean.
        ocean = idx["state"].get("oni_latest")
        ocean = last["nino34"] if ocean is None else ocean
        coupled = (ocean >= 0.5 and s3 <= -0.5) or (ocean <= -0.5 and s3 >= 0.5)
        dg["coupling"] = {"soi": soi[-1]["value"], "soi_month": soi[-1]["date"], "soi_3mo_mean": s3,
                          "ocean": ocean, "coupled": coupled}

    oni = idx.get("oni") or []
    if oni:
        cur = oni[-1]
        others = oni[:-1]
        best = max(others, key=lambda r: r["value"])
        dg["oni"] = {"value": cur["value"], "season": cur["season"], "year": cur["year"],
                     "rank_all_seasons": 1 + sum(r["value"] > cur["value"] for r in others),
                     "seasons_total": len(oni), "prev_record": best["value"],
                     "prev_record_season": f"{best['season']} {best['year']}", "first_year": oni[0]["year"]}

    onset = t.year if t.month >= 4 else t.year - 1
    day = (t - dt.date(onset, 1, 1)).days
    cur_peak = max((r for r in daily if _d(r["date"]).year >= onset), key=lambda r: r["nino34"])
    an = []
    for a in idx.get("analogs", []):
        s = a["series"]
        if not s:
            continue
        at = min(s, key=lambda p: abs(p["day"] - day))
        pk = max(s, key=lambda p: p["nino34"])
        an.append({"label": a["label"], "nino34_same_point": at["nino34"], "diff": round(last["nino34"] - at["nino34"], 2),
                   "peak": pk["nino34"], "peak_date": (_d(a["start"]) + dt.timedelta(days=pk["day"])).isoformat(),
                   "days_until_peak_from_same_point": pk["day"] - at["day"]})
    dg["analogs"] = {"onset_year": onset, "day": day, "current_peak": cur_peak["nino34"], "current_peak_date": cur_peak["date"],
                     "events": an}

    if hov and len(hov.get("dates", [])) > 5:
        def centroid(row):
            pts = [(lo, v) for lo, v in zip(hov["lons"], row) if v is not None and v >= 1.0]
            w = sum(v for _, v in pts)
            return round(sum(lo * v for lo, v in pts) / w, 1) if w else None
        now_row, old_row = hov["anom"][-1], hov["anom"][-5]
        vals = [(v, lo) for lo, v in zip(hov["lons"], now_row) if v is not None]
        mx = max(vals)
        c_now, c_old = centroid(now_row), centroid(old_row)
        dg["equatorial"] = {"date": hov["dates"][-1], "compare_date": hov["dates"][-5],
                            "max_anom": mx[0], "max_lon": _lon_label(mx[1]),
                            "warm_centroid": _lon_label(c_now) if c_now else None,
                            "warm_centroid_before": _lon_label(c_old) if c_old else None,
                            "centroid_shift_deg_east": round(c_now - c_old, 1) if c_now and c_old else None,
                            "baseline": hov.get("baseline")}
    return dg


# ---------------------------------------------------------------- rules

def rule_signals(dg, today):
    st, L, D = dg["state"], dg["latest"], dg["deltas"]
    sig = []

    def add(id_, sev, title, detail, metric, value, region=None):
        sig.append({"id": id_, "severity": sev, "title": title, "detail": detail, "metric": metric,
                    "value": value, "region": region})

    phase, strength = st["phase"], st["strength"]
    label = f"{strength.capitalize()} {phase}" if strength else phase
    oni_txt = f"ONI {dg['oni']['value']:+.2f} ({dg['oni']['season']} {dg['oni']['year']})" if "oni" in dg else "ONI unavailable"
    add("phase", "major" if strength in ("strong", "very strong") else "notable" if phase != "Neutral" else "info",
        f"{label} conditions",
        f"{oni_txt}; latest weekly Niño 3.4 anomaly {L['nino34']:+.1f}°C (week of {dg['as_of']}).",
        "ONI", dg.get("oni", {}).get("value"), "Niño 3.4")
    weekly_phase = "El Niño" if L["nino34"] >= 0.5 else "La Niña" if L["nino34"] <= -0.5 else "Neutral"
    if weekly_phase != phase:  # ONI lags ~1.5 months; flag when the latest week points elsewhere
        add("weekly_vs_oni", "watch", f"Latest week points to {weekly_phase}, ahead of the 3-month ONI",
            f"Weekly Niño 3.4 is {L['nino34']:+.1f}°C while the ONI still indicates {phase}; the phase changes only once the ONI follows.",
            "nino34", L["nino34"], "Niño 3.4")

    if "oni" in dg and dg["oni"]["value"] > dg["oni"]["prev_record"]:
        o = dg["oni"]
        add("oni_record", "major", f"Highest ONI since records began in {o['first_year']}",
            f"{o['season']} {o['year']} ONI of {o['value']:+.2f} tops the previous high of {o['prev_record']:+.2f} ({o['prev_record_season']}).",
            "ONI", o["value"], "Niño 3.4")

    d30 = D["nino34"]["d30"]
    if abs(d30) >= 0.3:
        add("trend30", "notable", f"Niño 3.4 {'warming' if d30 > 0 else 'cooling'} over the past month",
            f"Change of {d30:+.1f}°C in about 30 days; {D['nino34']['d90']:+.1f}°C over 90 days.", "nino34_d30", d30, "Niño 3.4")
    else:
        add("trend30", "info", "Niño 3.4 roughly steady over the past month",
            f"Change of {d30:+.1f}°C in about 30 days; {D['nino34']['d90']:+.1f}°C over 90 days.", "nino34_d30", d30, "Niño 3.4")

    for k in ("nino34", "nino12"):
        p = dg["same_week"][k]
        if L[k] > p["prev_max"]:
            add(f"record_{k}", "major", f"Warmest {REGIONS[k]} on record for this time of year",
                f"{L[k]:+.1f}°C beats the previous high for this week of {p['prev_max']:+.1f}°C ({p['prev_max_year']}), across {p['years']} years.",
                f"{k}_rank", p["rank"], REGIONS[k])
        elif p["percentile"] >= 90:
            add(f"pct_{k}", "notable", f"{REGIONS[k]} in the top {100 - p['percentile']}% for this week",
                f"{L[k]:+.1f}°C ranks {p['rank']} of {p['years']} years for this calendar week.", f"{k}_percentile", p["percentile"], REGIONS[k])

    # Only crossings in the direction of the current anomaly (warm: up through +X, cold: down through -X).
    recent = [c for c in dg["crossings_nino34"] if c["days_ago"] <= 35 and c["threshold"] * L["nino34"] > 0]
    if recent:
        c = max(recent, key=lambda c: abs(c["threshold"]))
        up = c["threshold"] > 0
        add("crossing", "notable", f"Niño 3.4 {'crossed' if up else 'fell through'} {c['threshold']:+.1f}°C",
            f"Weekly Niño 3.4 {'rose' if up else 'fell'} through {c['threshold']:+.1f}°C in the week of {c['date']} and now stands at {L['nino34']:+.1f}°C.",
            "nino34_threshold", c["threshold"], "Niño 3.4")

    g = dg["gradient"]
    fl = g["flavor"]
    gtxt = f"Niño 1+2 minus Niño 4 is {g['nino12_minus_nino4']:+.1f}°C (was {g['ninety_days_ago']:+.1f}°C about 90 days ago)."
    hot = {"eastern Pacific": L["nino12"], "central Pacific": L["nino4"]}.get(fl, L["nino34"])   # warmest side
    cold = {"eastern Pacific": L["nino4"], "central Pacific": L["nino12"]}.get(fl, L["nino34"])  # coldest side
    if hot >= 0.5:
        add("gradient", "watch" if fl == "eastern Pacific" else "info",
            f"Warmth focused in the {fl}" if fl != "basin-wide" else "Warmth spread across the basin",
            gtxt + (" Coastal South America is most exposed." if fl == "eastern Pacific" else ""),
            "nino12_minus_nino4", g["nino12_minus_nino4"], "Equatorial Pacific")
    elif cold <= -0.5:
        add("gradient", "info",
            "Cold spread across the basin" if fl == "basin-wide"
            else f"Cold anomalies strongest in the {'central' if fl == 'eastern Pacific' else 'eastern'} Pacific",
            gtxt, "nino12_minus_nino4", g["nino12_minus_nino4"], "Equatorial Pacific")

    if "coupling" in dg:
        c = dg["coupling"]
        add("coupling", "notable" if c["coupled"] else "watch",
            f"Atmosphere coupled to the {'warm' if c['ocean'] > 0 else 'cool'} ocean" if c["coupled"]
            else "Atmospheric response is weak" if abs(c["ocean"]) >= 0.5 else "No coupled ocean-atmosphere signal",
            f"SOI {c['soi']:+.1f} for {c['soi_month']} (3-month mean {c['soi_3mo_mean']:+.1f}); "
            + ("negative SOI means weaker trade winds." if c["soi_3mo_mean"] < 0 else "positive SOI means stronger trade winds."),
            "SOI", c["soi"], "Tropical Pacific")

    a = dg["analogs"]
    if a["events"] and (st["phase"] == "El Niño" or L["nino34"] >= 0.5):  # analogs are all El Niño events
        close = min(a["events"], key=lambda e: abs(e["diff"]))
        warmer = [e["label"] for e in a["events"] if e["diff"] > 0]
        add("analog", "info", f"Closest past event at this stage: {close['label']}",
            f"At the same point {close['label']} had Niño 3.4 at {close['nino34_same_point']:+.1f}°C and "
            + ("went on to peak" if close["days_until_peak_from_same_point"] > 0 else "had already peaked")
            + f" at {close['peak']:+.1f}°C ({close['peak_date']}). "
            f"Now warmer than {len(warmer)} of {len(a['events'])} past major events at this stage.",
            "nino34_vs_analog", close["diff"], "Niño 3.4")

    e = dg.get("equatorial")
    if e and e["centroid_shift_deg_east"] is not None and abs(e["centroid_shift_deg_east"]) >= 5:
        east = e["centroid_shift_deg_east"] > 0
        add("propagation", "watch", f"Equatorial warmth shifting {'east' if east else 'west'}",
            f"Centre of the +1°C anomaly moved from {e['warm_centroid_before']} to {e['warm_centroid']} between {e['compare_date']} and {e['date']}; peak {e['max_anom']:+.1f}°C near {e['max_lon']}.",
            "centroid_shift_deg", e["centroid_shift_deg_east"], "Equatorial Pacific")

    sig.sort(key=lambda s: SEVERITIES.index(s["severity"]))
    headline = f"{label}: Niño 3.4 at {L['nino34']:+.1f}°C"
    summary = (f"{oni_txt}, with the latest weekly Niño 3.4 anomaly at {L['nino34']:+.1f}°C ({d30:+.1f}°C over about 30 days). "
               f"The far-eastern Niño 1+2 region sits at {L['nino12']:+.1f}°C and Niño 4 at {L['nino4']:+.1f}°C."
               + (f" SOI is {dg['coupling']['soi']:+.1f}." if "coupling" in dg else ""))
    return {"date": today, "data_date": dg["as_of"], "headline": headline, "summary": summary, "signals": sig}


# ---------------------------------------------------------------- validation

def validate(obj):
    """Raise if obj does not match the data/signals.json contract or contains banned words."""
    assert isinstance(obj, dict)
    dt.date.fromisoformat(obj["date"])
    assert isinstance(obj["headline"], str) and obj["headline"].strip()
    assert isinstance(obj["summary"], str) and obj["summary"].strip()
    assert isinstance(obj["signals"], list) and obj["signals"]
    for s in obj["signals"]:
        assert set(s) >= {"id", "severity", "title", "detail", "metric", "value", "region"}, s
        assert isinstance(s["id"], str) and s["severity"] in SEVERITIES
        assert isinstance(s["title"], str) and isinstance(s["detail"], str) and isinstance(s["metric"], str)
        assert s["value"] is None or (isinstance(s["value"], (int, float)) and not isinstance(s["value"], bool))
        assert s["region"] is None or isinstance(s["region"], str)
    text = " ".join([obj["headline"], obj["summary"]] + [s[k] or "" for s in obj["signals"] for k in ("id", "title", "detail", "metric", "region")])
    m = BANNED.search(text)
    assert not m, f"banned word: {m.group(0)}"
    return obj


NUM = re.compile(r"(?<![\d.])[-+\u2212]?\d+(?:\.\d+)?")  # signed, but '2026-12-09' -> 2026, 12, 9


def _numbers(o, out):
    if isinstance(o, bool) or o is None:
        return out
    if isinstance(o, (int, float)):
        out.add(float(o))
    elif isinstance(o, str):
        out.update(float(n.replace("\u2212", "-")) for n in NUM.findall(o))
    elif isinstance(o, dict):
        for v in o.values():
            _numbers(v, out)
    elif isinstance(o, list):
        for v in o:
            _numbers(v, out)
    return out


def check_numbers(obj, allowed_src):
    """Every number in the rewritten text must appear in the digest/rule output (at 0-2 decimals)."""
    allowed = set()
    for v in _numbers(allowed_src, set()):
        allowed.update({v, round(v, 1), round(v, 2), float(round(v))})
    used = _numbers({"h": obj["headline"], "s": obj["summary"],
                     "x": [[s["title"], s["detail"], s["value"], s["region"]] for s in obj["signals"]]}, set())
    bad = sorted(n for n in used if n not in allowed)
    assert not bad, f"numbers not in digest: {bad[:5]}"


# ---------------------------------------------------------------- optional rewrite

PROMPT = """You write the daily brief for a public El Niño tracking site.
Below is a numeric digest of today's ENSO data and a draft list of rule-based signals.
Return ONLY a JSON object, no prose and no code fences, with exactly this shape:
{"headline": str (<= 90 chars), "summary": str (2-3 sentences),
 "signals": [{"id": str, "severity": "info"|"watch"|"notable"|"major", "title": str, "detail": str,
              "metric": str, "value": number|null, "region": str|null}]}
Rules: rank signals most important first; you may merge, drop, re-word, re-rank or add signals.
Every number you write must appear in the digest or draft (you may round to 1 decimal). Do not invent data,
forecasts or impacts that the digest does not support. Plain, precise language for a general audience.
Never mention how the text was written, and never use the words AI, model, generated, LLM, Claude or Anthropic.

DIGEST:
"""

FALLBACK_OK = {"claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-1", "claude-fable-5-2"}


def rewrite(dg, base):
    if not os.environ.get("ANTHROPIC_API_KEY"):
        return None
    try:
        import anthropic
    except ImportError:
        return None
    model = os.environ.get("ENSO_MODEL") or "claude-opus-5-5"  # empty CI var -> default
    try:
        client = anthropic.Anthropic()  # reads ANTHROPIC_API_KEY from env
        extra = {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"} if model in FALLBACK_OK else {}
        resp = client.beta.messages.create(
            model=model, max_tokens=16000, output_config={"effort": "medium"},
            messages=[{"role": "user", "content": PROMPT + json.dumps(dg, ensure_ascii=False)
                       + "\n\nDRAFT SIGNALS:\n" + json.dumps(base["signals"], ensure_ascii=False)}],
            **extra)
        if resp.stop_reason not in ("end_turn", "stop_sequence"):
            raise ValueError(f"stop_reason={resp.stop_reason}")
        text = "".join(b.text for b in resp.content if b.type == "text")
        obj = json.loads(text[text.index("{"):text.rindex("}") + 1])
        out = {"date": base["date"], "data_date": base["data_date"], "headline": obj["headline"],
               "summary": obj["summary"], "signals": obj["signals"]}
        for s in out["signals"]:
            s.setdefault("value", None)
            s.setdefault("region", None)
        validate(out)
        check_numbers(out, [dg, base])
        return out
    except Exception as e:  # any failure -> rule-based output
        print(f"[signals] rewrite rejected, using rule output: {type(e).__name__}: {str(e)[:200]}", file=sys.stderr)
        return None


# ---------------------------------------------------------------- entry

def run(data_dir):
    def load(name):
        try:
            with open(os.path.join(data_dir, name)) as f:
                return json.load(f)
        except (OSError, ValueError):
            return None

    idx = load("indices.json")
    if not idx or not idx.get("daily"):
        raise RuntimeError("indices.json missing; cannot build signals")
    today = dt.datetime.now(dt.timezone.utc).date().isoformat()
    dg = build_digest(idx, load("hovmoller.json"))
    base = validate(rule_signals(dg, today))
    out = rewrite(dg, base)
    source = "rewrite" if out else "rules"
    out = out or base

    def save(name, obj):
        path = os.path.join(data_dir, name)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path + ".tmp", "w") as f:
            json.dump(obj, f, indent=1, ensure_ascii=False, allow_nan=False)
        os.replace(path + ".tmp", path)

    save("signals.json", out)
    save(f"signals/{today}.json", out)
    days = [d for d in (load("signals/index.json") or []) if d != today]
    save("signals/index.json", sorted(days + [today], reverse=True))
    return {**out, "_source": source}


if __name__ == "__main__":
    r = run(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data"))
    print(json.dumps({k: v for k, v in r.items() if k != "signals"}, ensure_ascii=False))
