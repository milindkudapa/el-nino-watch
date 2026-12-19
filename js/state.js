// The one selection object, mirrored to the URL. Every panel reads it via subscribe() and writes via set()/select().
// URL values are untrusted: enums are whitelisted, ids pattern-checked, data-bound keys checked in configure().

const VIEWS = ['console', 'evolution', 'atmosphere', 'impacts', 'signals'];
const ENUM = {
  view: VIEWS,
  box: ['n4', 'n34', 'n3', 'n12'],
  r: ['1y', '5y', 'all'],
  season: ['DJF', 'MAM', 'JJA', 'SON', 'all'],
};
const DEFAULTS = { view: 'console', d: null, box: 'n34', r: '5y', cmp: '2015-16', sig: null, issue: null, region: null, season: null, sector: null, pin: [], sel: null };
const URL_KEYS = ['view', 'd', 'box', 'r', 'cmp', 'sig', 'issue', 'region', 'season', 'sector', 'pin'];
const ALWAYS = ['d', 'box', 'r', 'cmp'];
const ID = /^[a-z0-9_]{1,64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PIN = /^(box|sig|region|cell):[a-z0-9_.+-]{1,64}(@[A-Za-z0-9-]{1,10})?$/;

// Data-bound allowed values, filled by configure(). null = not known yet (pattern check only).
const known = { d: null, cmp: null, sig: null, region: null, issue: null, sector: null };
let S = { ...DEFAULTS };
let ready = false;
const subs = [];

function clean(k, v) {
  if (k === 'd' && (v == null || v === '')) return known.d ? known.d[known.d.length - 1] : null;
  if (v == null || v === '') return DEFAULTS[k];
  if (k === 'pin') return [...new Set((Array.isArray(v) ? v : String(v).split(',')).filter((p) => PIN.test(p)))].slice(0, 24);
  if (k === 'sel') return v && typeof v === 'object' ? v : null;
  if (ENUM[k]) return ENUM[k].includes(v) ? v : DEFAULTS[k];
  if (k === 'd' || k === 'issue') return DATE.test(v) && (!known[k] || known[k].includes(v)) ? v : known[k] ? known[k][known[k].length - 1] : null;
  if (k === 'cmp') return /^\d{4}-\d{2}$/.test(v) && (!known.cmp || known.cmp.includes(v)) ? v : DEFAULTS.cmp;
  if (k === 'sector') return /^[a-z ]{1,32}$/.test(v) && (!known.sector || known.sector.includes(v)) ? v : null;
  return ID.test(v) && (!known[k] || known[k].includes(v)) ? v : null; // sig, region
}

function fromURL() {
  const q = new URLSearchParams(location.search), o = {};
  for (const k of URL_KEYS) o[k] = clean(k, q.get(k));
  return o;
}

// Query string for the current state. full (Copy, Cite): d, box, r, cmp always, so a shared link pins the day.
// !full (address bar): only what differs from defaults, so a bookmark follows the latest day.
export function query(s = S, full = true) {
  const q = [];
  const latest = known.d ? known.d[known.d.length - 1] : null;
  if (s.view !== 'console') q.push(['view', s.view]);
  for (const k of URL_KEYS) {
    if (k === 'view') continue;
    const v = k === 'pin' ? s.pin.join(',') : s[k];
    if (!full && ALWAYS.includes(k) && (k === 'd' ? v === latest : v === DEFAULTS[k])) continue;
    if (ALWAYS.includes(k) ? v != null : v) q.push([k, v]);
  }
  return '?' + q.map(([k, v]) => `${k}=${encodeURIComponent(v).replace(/%2C/g, ',').replace(/%3A/g, ':').replace(/%40/g, '@').replace(/%2B/g, '+').replace(/%20/g, '+')}`).join('&');
}

const same = (a, b) => (Array.isArray(a) ? a.join() === b?.join() : a === b);
let busy = false, queued = null, popping = false;

// Merge a patch, validate, mirror to URL, notify subscribers with the set of changed keys.
export function set(patch) {
  if (busy) { queued = { ...(queued || {}), ...patch }; return; }
  const next = { ...S };
  for (const k in patch) if (k in DEFAULTS) next[k] = clean(k, patch[k]);
  const ch = new Set(Object.keys(DEFAULTS).filter((k) => !same(S[k], next[k])));
  if (!ch.size) return;
  S = next;
  if (ready) history[ch.has('view') && !popping ? 'pushState' : 'replaceState'](null, '', (query(S, false).replace(/^\?$/, location.pathname)) + location.hash);
  notify(ch);
}

function notify(ch) {
  busy = true;
  try { for (const fn of subs) { try { fn(S, ch); } catch (e) { console.warn(e); } } } finally { busy = false; }
  if (queued) { const q = queued; queued = null; set(q); }
}

export const get = () => S;

// fn(state, changed:Set). Called immediately with changed = {'*'} once the store is configured.
export function subscribe(fn) {
  subs.push(fn);
  if (ready) fn(S, new Set(['*']));
}

// Point the selection at one thing. type: 'box' | 'cmp' | 'sig' | 'region'. Clears the other focus keys.
export function select(type, id) {
  if (type === 'box') set({ box: id, sig: null, region: null, sel: null });
  else if (type === 'cmp') set({ cmp: id, sig: null, region: null, sel: null });
  else if (type === 'sig') set({ sig: id, region: null, sel: null });
  else if (type === 'region') set({ region: id, sig: null, sel: null });
}
// Ephemeral selection with its own facts (wake cell, map point...). Not stored in the URL.
// sel = {type, id, title, facts: [[label, value], ...], src}
export const selectFacts = (sel) => set({ sel, sig: null, region: null });

export const togglePin = (id) => set({ pin: S.pin.includes(id) ? S.pin.filter((p) => p !== id) : [...S.pin, id] });

// What a later analysis surface consumes.
export const getSelection = () => {
  const { view, box, region, sig, season, sector, d, cmp, pin, sel } = S;
  return { view, box, region, sig, season, sector, d, cmp, pin: [...pin], sel };
};

// Called once by app.js after data loads: tighten validation and fire the first render.
export function configure(k) {
  Object.assign(known, k);
  S = { ...DEFAULTS, ...fromURL() };
  for (const key of ['d', 'issue', 'cmp', 'sig', 'region', 'sector']) S[key] = clean(key, S[key]);
  ready = true;
  history.replaceState(null, '', (query(S, false).replace(/^\?$/, location.pathname)) + location.hash);
  notify(new Set(['*']));
}

addEventListener('popstate', () => { if (!ready) return; popping = true; try { set({ ...fromURL(), sel: null }); } finally { popping = false; } });

export { VIEWS };
