// Shared helpers, data loader and derived facts. Every section imports from here, state.js and scale.js.
import { subscribe } from './state.js';

export const REDUCE = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];

// ---------------------------------------------------------------- text
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const MINUS = '−';
// Signed number with the real minus. Missing → en dash.
export const sgn = (v, d = 1) => (v == null || Number.isNaN(+v) ? '–' : (v > 0 ? '+' : v < 0 ? MINUS : '') + Math.abs(v).toFixed(d));
// Swap hyphen-minus before digits for U+2212 inside data prose, keeping ISO dates and ranges (2015-16) intact.
export const minus = (s) => String(s ?? '').replace(/(^|[\s(])-(?=\d)/g, `$1${MINUS}`);
export const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
// 'YYYY-MM-DD' → '18 DEC 2026'; 'YYYY-MM' → 'NOV 2026'. Never US order.
export const fmtD = (s) => { const [y, m, d] = String(s || '').split('-'); return !y || !m ? '–' : d ? `${d.slice(0, 2)} ${MON[+m - 1]} ${y}` : `${MON[+m - 1]} ${y}`; };
export const fmtUTC = (iso) => (iso ? `${fmtD(iso.slice(0, 10))} ${iso.slice(11, 16)} UTC` : '–');
export const lonLabel = (lon) => { const l = ((lon + 540) % 360) - 180; return l === 0 ? '0°' : Math.abs(l) === 180 ? '180°' : `${Math.abs(Math.round(l))}°${l < 0 ? 'W' : 'E'}`; };
export const dayOfYear = (s) => Math.round((Date.parse(s) - Date.parse(s.slice(0, 4) + '-01-01')) / 864e5);
const day = (s) => Date.parse(s) / 864e5;

// Inline empty state: one mono line, never a blank panel.
export const empty = (el, msg) => { if (el) el.innerHTML = `<p class="empty">${esc(msg)}</p>`; };

// SVG element helper.
const NS = 'http://www.w3.org/2000/svg';
export function svgEl(tag, at = {}, parent) {
  const e = document.createElementNS(NS, tag);
  for (const k in at) e.setAttribute(k, at[k]);
  if (parent) parent.appendChild(e);
  return e;
}

// ---------------------------------------------------------------- data loader
// One promise per file; each resolves to the parsed JSON or null (never rejects). Missing files → per-panel empty state.
export async function getJSON(url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${url} ${r.status}`);
  return r.json();
}
const load = (f) => getJSON(f).catch((e) => { console.warn('unavailable:', f, e.message); return null; });
export const data = {
  meta: load('data/meta.json'),
  ix: load('data/indices.json'),
  hov: load('data/hovmoller.json'),
  imp: load('data/impacts.json'),
  sig: load('data/signals.json'),
  sigIndex: load('data/signals/index.json'),
};
// Signals archive by date (YYYY-MM-DD), cached.
const arch = new Map();
export function signalsFor(date) {
  if (!arch.has(date)) arch.set(date, data.sig.then((s) => (s?.date === date ? s : load(`data/signals/${date}.json`))));
  return arch.get(date);
}

// ---------------------------------------------------------------- domain constants
// k = URL value, key = indices.json field. Listed east → west (table order).
export const BOXES = [
  { k: 'n12', key: 'nino12', name: 'Niño 1+2', short: '1+2', lon: [270, 280], lat: [0, -10] },
  { k: 'n3', key: 'nino3', name: 'Niño 3', short: '3', lon: [210, 270], lat: [5, -5] },
  { k: 'n34', key: 'nino34', name: 'Niño 3.4', short: '3.4', lon: [190, 240], lat: [5, -5] },
  { k: 'n4', key: 'nino4', name: 'Niño 4', short: '4', lon: [160, 210], lat: [5, -5] },
];
export const box = (k) => BOXES.find((b) => b.k === k) || BOXES[2];
// Pacific map and wake share this extent (degrees east, equirectangular).
export const EXTENT = { lon: [120, 290], lat: [24, -24] };
export const THRESHOLDS = [[0.5, 'weak'], [1, 'moderate'], [1.5, 'strong'], [2, 'very strong']];
export const SEVERITIES = ['major', 'notable', 'watch', 'info'];

// ---------------------------------------------------------------- derived facts (computed, never typed)
// Weekly rows sorted by date. Null when indices.json is missing.
export const weekly = data.ix.then((ix) => (ix?.daily?.length ? ix.daily.filter((r) => r.date).sort((a, b) => (a.date < b.date ? -1 : 1)) : null));

// Value change over ~n days for a field: latest minus the nearest row at least n days earlier.
export function delta(rows, key, n) {
  const last = rows[rows.length - 1], t = day(last.date) - n;
  for (let i = rows.length - 1; i >= 0; i--) if (day(rows[i].date) <= t + 3) return rows[i][key] == null || last[key] == null ? null : +(last[key] - rows[i][key]).toFixed(2);
  return null;
}

// Rank of the latest week against the same calendar week (±3 days) in every year. prev = highest other year.
export function weekRank(rows, key) {
  const last = rows[rows.length - 1], md = Date.parse('2000-' + last.date.slice(5)), y0 = last.date.slice(0, 4), best = {};
  for (const r of rows) {
    if (r[key] == null) continue;
    const y = r.date.slice(0, 4), dt = Math.abs(Date.parse('2000-' + r.date.slice(5)) - md) / 864e5;
    if (dt <= 3 && (!best[y] || dt < best[y].dt)) best[y] = { dt, v: r[key], y };
  }
  const all = Object.values(best).sort((a, b) => b.v - a.v);
  return { rank: all.findIndex((a) => a.y === y0) + 1, n: all.length, prev: all.find((a) => a.y !== y0) || null };
}

// Analog helpers (indices.json analogs[]: {label, start, series:[{day, nino34}]}).
export const analogPeak = (a) => a.series.reduce((p, c) => (c.nino34 > p.nino34 ? c : p));
export const analogAt = (a, d) => a.series.reduce((p, c) => (Math.abs(c.day - d) < Math.abs(p.day - d) ? c : p));

// ONI record context: latest season and the highest value from earlier years.
export function oniContext(oni) {
  if (!oni?.length) return null;
  const last = oni[oni.length - 1];
  const prior = oni.filter((o) => o.year < last.year).reduce((p, c) => (!p || c.value > p.value ? c : p), null);
  return { last, prior, record: !!prior && last.value > prior.value };
}

// Signals in log order: grouped by severity (major → info), file order within a group. n = the number on log rows AND map markers.
export function signalOrder(sig) {
  const list = Array.isArray(sig?.signals) ? sig.signals : [];
  const rank = (s) => { const i = SEVERITIES.indexOf(s.severity); return i < 0 ? 9 : i; };
  return list.map((s, i) => ({ s, i })).sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i).map(({ s }, i) => ({ ...s, n: i + 1 }));
}

// ---------------------------------------------------------------- redraw wiring
// Run a redraw that may rebuild focusable SVG buttons; focus returns to the new element with the same aria-label.
export function keepFocus(root, fn) {
  const a = document.activeElement, lbl = root.contains(a) && a.getAttribute('role') === 'button' ? a.getAttribute('aria-label') : null;
  const out = fn();
  if (lbl && !root.contains(document.activeElement)) root.querySelector(`[aria-label="${CSS.escape(lbl)}"]`)?.focus();
  return out;
}
// Calls fn(state, changed) on: store changes (filtered by keys, if given), 'themechange', and width changes of el.
// Skips while el is hidden or 0 wide; repaints when its view is shown again.
export function redrawOn(el, fn, keys) {
  let last = null, w = el.clientWidth, t;
  const shown = () => !el.closest('[hidden]') && el.clientWidth > 0;
  const run = (s, ch) => { if (shown()) keepFocus(el, () => fn(s, ch)); };
  subscribe((s, ch) => {
    last = s;
    if (!keys || ch.has('*') || ch.has('view') || keys.some((k) => ch.has(k))) run(s, ch);
  });
  addEventListener('themechange', () => last && run(last, new Set(['theme'])));
  new ResizeObserver(() => {
    if (el.clientWidth === w) return;
    w = el.clientWidth; clearTimeout(t);
    t = setTimeout(() => last && run(last, new Set(['size'])), 80);
  }).observe(el);
}
