# El Niño Watch

Static site + a small daily Python pipeline. No build step, no server, no database.

## Run

```sh
pip install requests            # anthropic is optional
python3 pipeline/test_pipeline.py   # offline self-check
python3 pipeline/run.py             # fetch sources, write data/*.json
python3 -m http.server              # open http://localhost:8000
```

`run.py` exits non-zero if any step failed; failed sources are marked `ok:false` in
`data/meta.json` and the previous data file is kept. Nothing is filled in or interpolated.

Optional: with `ANTHROPIC_API_KEY` set and the `anthropic` package installed, the daily
brief (`data/signals.json`) is re-worded and re-ranked (model: `ENSO_MODEL`, default
`claude-opus-5-5`). The output is checked against the contract, and every number it
contains must come from the computed digest. On any failure the rule-based brief is used.
The key is read from the environment only.

## Data files

| file | contents | source |
|---|---|---|
| `data/indices.json` | weekly Niño 1+2/3/3.4/4 SST anomalies since 1981, ONI, SOI, state, analog events | CPC `wksst9120.for`, `oni.ascii.txt`, `soi` (standardized block) |
| `data/hovmoller.json` | equatorial (5S-5N mean) SST anomaly, 120E-80W, 2° cells x 7-day steps (blank row = no data), last year | NOAA OISST v2.1 NRT via CoastWatch ERDDAP (1971-2000 baseline) |
| `data/impacts.json` | curated El Niño teleconnection regions (hand-edited, validated only) | Ropelewski & Halpert, CPC/IRI composites |
| `data/signals.json`, `data/signals/YYYY-MM-DD.json`, `data/signals/index.json` | daily brief + archive | computed from the above |
| `data/meta.json` | source status, map tile layer (latest date) | NASA GIBS MUR25 SST anomaly WMTS |

Index anomalies use the 1991-2020 base (same as ONI). The map (GHRSST MUR) and the
Hovmöller (OISST) use different climatologies, so values can differ slightly.

## Schedule

`.github/workflows/daily.yml` runs at 14:00 UTC daily (and on manual dispatch), then commits
`data/` if anything changed. Add `ANTHROPIC_API_KEY` as a repository secret to enable the
re-worded brief; optional repository variable `ENSO_MODEL`.
