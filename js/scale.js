// Stepped anomaly scale. Colours live in css/base.css (--b0…--b15 per theme); this reads them, never hard-codes them.
// Bins: <−3 | 0.5 °C steps to +3 | +3…4 | +4…5 | ≥+5.  GIBS imagery clips at +3; the map fills b13–b15 from OISST where it can.

export const EDGES = [-3, -2.5, -2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2, 2.5, 3, 4, 5]; // lower edge of b1…b15
export const MAP_CEILING = 13;

// Bin index 0…15, or −1 for missing (callers hatch missing, never colour it).
export function binIndex(v) {
  if (v == null || Number.isNaN(+v)) return -1;
  if (v < -3) return 0;
  if (v >= 5) return 15;
  if (v >= 4) return 14;
  if (v >= 3) return 13;
  return Math.floor((v + 3) / 0.5) + 1;
}

// Token cache, keyed by the active theme so a theme flip can never serve stale colours.
let theme = null, cache = null;
const fresh = () => {
  const t = document.documentElement.dataset.theme;
  if (t !== theme || !cache) {
    theme = t;
    const cs = getComputedStyle(document.documentElement);
    const read = (n) => cs.getPropertyValue(n).trim();
    const hexes = Array.from({ length: 16 }, (_, i) => read('--b' + i));
    cache = { read, tok: {}, hexes, rgb: hexes.map(toRGB) };
  }
  return cache;
};
export const toRGB = (h) => { h = h.replace('#', ''); if (h.length === 3) h = [...h].map((c) => c + c).join(''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); };

// Current value of any CSS token, e.g. tok('--ink'). Use for canvas drawing.
export function tok(name) { const c = fresh(); return c.tok[name] ?? (c.tok[name] = c.read(name)); }
export const tokRGB = (name) => toRGB(tok(name));

export const ramp = () => fresh().hexes.slice();          // 16 hex colours for the active theme
export const binColor = (v) => { const i = binIndex(v); return i < 0 ? null : fresh().hexes[i]; };
export const binRGB = (v) => { const i = binIndex(v); return i < 0 ? null : fresh().rgb[i]; };
export const rampRGB = () => fresh().rgb;                 // [[r,g,b] ×16], for pixel loops: rampRGB()[binIndex(v)]

// Ink for readouts ≥14px bold set directly on a bin (smaller text must sit on a --panel plate instead).
// Light: --ink on b4–b9, --page elsewhere. Dark: mirrored.
export function inkOn(v) {
  const i = binIndex(v), mid = i >= 4 && i <= 9;
  const dark = document.documentElement.dataset.theme === 'dark';
  return tok(mid !== dark ? '--ink' : '--page');
}

// Classed-bin helper: {i, color, ink, lo, hi} for a value. lo/hi are the bin edges (±Infinity at the ends).
export function classed(v) {
  const i = binIndex(v);
  if (i < 0) return null;
  return { i, color: fresh().hexes[i], ink: inkOn(v), lo: i === 0 ? -Infinity : EDGES[i - 1], hi: i === 15 ? Infinity : EDGES[i] };
}

// Stepped segments from a to b, split at bin edges: [{from, to, color}]. For ladders and bars drawn in the data's own bins.
export function segments(a, b) {
  const cuts = [a, ...EDGES.filter((e) => e > a && e < b), b], out = [];
  for (let i = 0; i < cuts.length - 1; i++) out.push({ from: cuts[i], to: cuts[i + 1], color: binColor((cuts[i] + cuts[i + 1]) / 2) });
  return out;
}
