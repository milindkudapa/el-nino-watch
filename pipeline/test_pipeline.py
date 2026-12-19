"""Self-check: python3 pipeline/test_pipeline.py (no network)."""
import datetime as dt
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import run
import signals

# --- parsers, on captured sample lines (2026-12-19)
hdr = " Weekly SST data starts week centered on 2Sept1981\n\n Week          SST SSTA     SST SSTA     SST SSTA     SST SSTA\n"
lines = hdr + " 09DEC2026     29.0 6.4     29.9 4.8     30.2 3.6     29.9 1.4\n 02SEP1981     20.6-0.1     24.8-0.1     26.5-0.2     28.3-0.3\n" * 1200
rows = run.parse_weekly(lines)
assert rows[0] == {"date": "2026-12-09", "nino12": 6.4, "nino3": 4.8, "nino34": 3.6, "nino4": 1.4}, rows[0]
assert rows[1]["nino34"] == -0.2 and rows[1]["date"] == "1981-09-02"

oni = run.parse_oni(" SEAS  YR   TOTAL   ANOM\n" + "  SON 2026  29.44   2.73\n" * 900)
assert oni[-1] == {"season": "SON", "year": 2026, "value": 2.73}

soi_text = ("(STAND TAHITI - STAND DARWIN)  SEA LEVEL PRESS\n   ANOMALY\nYEAR   JAN\n"
            "2026   9.9   9.9   9.9   9.9   9.9   9.9   9.9   9.9   9.9   9.9   9.9-999.9\n"
            "   STANDARDIZED    DATA\nYEAR   JAN\n"
            + "2026   1.1   1.4   1.2  -0.6  -0.9  -1.4  -2.4  -1.1  -2.0  -1.1  -1.1-999.9\n" * 60
            + "2030-999.9-999.9-999.9-999.9-999.9-999.9-999.9-999.9-999.9-999.9-999.9-999.9\n")
soi = run.parse_soi(soi_text)
assert soi[10] == {"date": "2026-11", "value": -1.1} and len(soi) == 660, soi[:12]  # Dec sentinel + 2030 row dropped, block 1 ignored

# --- state thresholds (boundaries are inclusive)
C = run.classify
assert C(0.49, None) == ("Neutral", None)
assert C(0.5, None) == ("El Niño", "weak")
assert C(1.0, None) == ("El Niño", "moderate")
assert C(1.5, None) == ("El Niño", "strong")
assert C(2.0, None) == ("El Niño", "very strong")
assert C(-1.2, None) == ("La Niña", "moderate")
assert C(0.3, 1.8) == ("Neutral", None)          # ONI decides; weekly excursion alone does not
assert C(None, 1.8) == ("El Niño", "strong")     # ONI missing -> latest weekly Nino 3.4

# --- digest + rule signals on a synthetic history, then contract validation
d0 = dt.date(1982, 1, 6)
daily = []
for i in range(2345):
    v = round(1.5 * math.sin(i / 20), 1)
    daily.append({"date": (d0 + dt.timedelta(weeks=i)).isoformat(), "nino12": v + 0.5, "nino3": v, "nino34": v, "nino4": v - 0.2})
idx = {"daily": daily, "cadence": "weekly", "oni": [{"season": "SON", "year": 2026, "value": 1.2}] * 3,
       "soi": [{"date": "2026-11", "value": -0.8}] * 3, "analogs": run.build_analogs(daily)}
idx["state"] = run.build_state(daily, idx["oni"], idx["soi"])
dg = signals.build_digest(idx, None)
out = signals.validate(signals.rule_signals(dg, "2026-12-19"))
assert "phase" in [s["id"] for s in out["signals"]]
sev = [signals.SEVERITIES.index(s["severity"]) for s in out["signals"]]
assert sev == sorted(sev), "signals must be ranked"

assert "oni_record" not in [s["id"] for s in out["signals"]], "ONI tie must not be called a record"
idx["oni"][-1] = {"season": "SON", "year": 2026, "value": 1.3}
assert "oni_record" in [s["id"] for s in signals.rule_signals(signals.build_digest(idx, None), "2026-12-19")["signals"]]

# La Nina: wording must follow the sign (no warm-phase text, no El Nino analogs, downward crossing)
t_end = dt.date.fromisoformat(daily[-1]["date"])
ln_daily = daily + [{"date": (t_end + dt.timedelta(weeks=1)).isoformat(), "nino12": 0.0, "nino3": -0.6, "nino34": -0.9, "nino4": -1.0},
                    {"date": (t_end + dt.timedelta(weeks=2)).isoformat(), "nino12": -0.4, "nino3": -0.9, "nino34": -1.2, "nino4": -1.3}]
ln = dict(idx, daily=ln_daily, oni=[{"season": "SON", "year": 2026, "value": -1.1}] * 3, soi=[{"date": "2026-12", "value": 1.6}] * 3)
ln["state"] = run.build_state(ln_daily, ln["oni"], ln["soi"])
ln_sig = {s["id"]: s for s in signals.validate(signals.rule_signals(signals.build_digest(ln, None), "2026-12-19"))["signals"]}
assert "analog" not in ln_sig and "fell through" in ln_sig["crossing"]["title"], ln_sig
assert "cool ocean" in ln_sig["coupling"]["title"] and "Cold" in ln_sig["gradient"]["title"], ln_sig
for k in ("coupling", "gradient", "crossing"):
    assert "warm" not in (ln_sig[k]["title"] + ln_sig[k]["detail"]).lower(), ln_sig[k]

# validator rejects banned words (incl. region), invented numbers and flipped signs
for bad in (dict(out, headline="Our model says El Niño"),
            dict(out, signals=[dict(out["signals"][0], region="Model output")]),
            dict(out, signals=[dict(out["signals"][0], title="A.I. brief")])):
    try:
        signals.validate(bad)
        raise SystemExit("banned word not caught")
    except AssertionError:
        pass
try:
    signals.check_numbers(dict(out, summary="Niño 3.4 will hit 9.87°C"), [dg, out])
    raise SystemExit("invented number not caught")
except AssertionError:
    pass
try:
    signals.check_numbers({"headline": "SOI +1.1", "summary": "", "signals": []}, {"soi": -1.1})
    raise SystemExit("flipped sign not caught")
except AssertionError:
    pass
signals.check_numbers(out, [dg, out])
signals.check_numbers({"headline": "SOI −1.1 on 2026-12-09", "summary": "", "signals": []}, {"soi": -1.1, "d": "2026-12-09"})

# Hovmoller: weekly picks by calendar day (+-1 day, else gap); 2-degree lon cell means
ax = [f"2026-{m}T12:00:00Z" for m in ("10-01", "10-02", "10-07", "10-09", "10-23", "10-30")]
assert run.pick_weekly(ax) == [("2026-10-02", ax[1]), ("2026-10-09", ax[3]), ("2026-10-16", None),
                               ("2026-10-23", ax[4]), ("2026-10-30", ax[5])], run.pick_weekly(ax)
h = run.hovmoller_from_rows([["2026-10-30T12:00:00Z", "0", "-4.875", "120.125", "1.0"],
                             ["2026-10-30T12:00:00Z", "0", "4.875", "121.625", "2.0"],
                             ["2026-10-30T12:00:00Z", "0", "0.125", "279.875", "NaN"]])
assert h["2026-10-30"][0] == 1.5 and h["2026-10-30"][-1] is None and len(h["2026-10-30"]) == 80

# Map grid: int8 tenths, south row first, NaN -> None, clamp at +12.7, unknown cells stay None
g = run.decode_grid(run.encode_grid([["t", "0", "-23.875", "120.125", "5.66"], ["t", "0", "23.125", "289.125", "-1.04"],
                                     ["t", "0", "-22.875", "121.125", "NaN"], ["t", "0", "0.125", "200.125", "40"]]))
assert (g[0], g[170 + 1], g[-1], g[24 * 170 + 80], g[5], len(g)) == (5.7, None, -1.0, 12.7, None, 48 * 170), g[:3]

# impacts file in repo is valid
assert run.validate_impacts(run.load("impacts.json")) >= 20
print("ok")
