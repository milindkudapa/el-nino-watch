// Evolution: weekly Niño trace since 1981 (#p-evolution) and the analog overlay (mountAnalogs → #p-analogs).
// Colours come from CSS classes (var(--…)); the only JS-read colours are the anomaly bins via scale.js, read at draw time.
import { $, esc, sgn, fmtD, MON, svgEl, empty, data, weekly, box, BOXES, THRESHOLDS, analogPeak, analogAt, redrawOn } from './core.js';
import { get, set, select, selectFacts } from './state.js';
import { binColor } from './scale.js';

const DAY = 864e5;
const t = (s) => Date.parse(s.length === 7 ? s + '-01' : s);
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const phone = () => matchMedia('(max-width: 900px)').matches;
// Content width of a padded box (clientWidth includes padding).
export const innerW = (e) => { const c = getComputedStyle(e); return Math.floor(e.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight)); };

// Value plate on --panel (g.tag); .on inverts to the cursor. Clamped inside [0, W].
export function tag(parent, x, y, text, { on = false, anchor = 'start', W = Infinity, cls = '' } = {}) {
  const g = svgEl('g', { class: `tag${on ? ' on' : ''}${cls ? ' ' + cls : ''}` }, parent);
  const r = svgEl('rect', { height: 13 }, g), tx = svgEl('text', {}, g);
  tx.textContent = text;
  const w = tx.getComputedTextLength() + 8;
  let x0 = anchor === 'end' ? x - w : anchor === 'middle' ? x - w / 2 : x;
  x0 = Math.max(0.5, Math.min(W - w - 0.5, x0));
  r.setAttribute('x', x0); r.setAttribute('y', y - 9.5); r.setAttribute('width', w);
  tx.setAttribute('x', x0 + 4); tx.setAttribute('y', y);
  return g;
}
export const line = (p, x1, y1, x2, y2, cls) => svgEl('line', { x1, y1, x2, y2, class: cls }, p);
export const text = (p, x, y, s, at = {}) => { const e = svgEl('text', { x, y, ...at }, p); e.textContent = s; return e; };
// Path through points; a point with gap:true starts a new segment (missing weeks are never bridged).
export const pathD = (pts) => pts.map((p, i) => (i && !p.gap ? 'L' : 'M') + p.x.toFixed(1) + ',' + p.y.toFixed(1)).join('');
// Push labels apart vertically (sorted by y), min gap g px.
export function spread(items, g, lo, hi) {
  items.sort((a, b) => a.y - b.y);
  items.forEach((e, i) => { if (i && e.y - items[i - 1].y < g) e.y = items[i - 1].y + g; });
  const over = items.length ? items[items.length - 1].y - hi : 0;
  if (over > 0) items.forEach((e) => (e.y = Math.max(lo, e.y - over)));
  return items;
}
// Make an SVG group behave as a button (Enter/Space, aria-pressed).
export function asButton(g, label, pressed, fn) {
  g.setAttribute('role', 'button'); g.setAttribute('tabindex', '0'); g.setAttribute('aria-label', label);
  g.setAttribute('aria-pressed', String(!!pressed));
  g.addEventListener('click', fn);
  g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
}
// Highest strength threshold met by |v|.
const strength = (v) => { const m = THRESHOLDS.filter(([th]) => Math.abs(v) >= th).pop(); return m ? `${v < 0 ? '≤ ' + sgn(-m[0]) : '≥ ' + sgn(m[0])} ${m[1]}` : 'within ±0.5'; };

// Latest GIBS date on or before ms (null when ms predates the map range).
function gibsFor(dates, ms) {
  let out = null;
  for (const d of dates) if (t(d) <= ms) out = d;
  return out;
}

// ---------------------------------------------------------------- Niño weekly trace
export async function mount(el) {
  el.innerHTML = `<div class="ph"><h2 id="evo-h">Niño 3.4 weekly</h2><span class="meta" id="evo-meta"></span><div class="r"><span class="lbl num" id="evo-read" aria-live="polite"></span></div></div>
    <div class="pb"><svg id="evo-svg" tabindex="0" role="group" aria-roledescription="chart" aria-describedby="evo-help"></svg><span class="sr-only" id="evo-help">Left and right arrows step through weeks. Enter selects the week.</span></div>`;
  const [rows, meta, ix] = await Promise.all([weekly, data.meta, data.ix]);
  if (!rows) return empty($('.pb', el), 'Weekly index data could not be loaded.');
  const dates = [...(meta?.map?.sst_anomaly_layer?.available_dates || [])].sort();
  const base = (ix?.baseline || '').replace('-', '–');
  const svg = $('#evo-svg', el), read = $('#evo-read', el);
  let probe = null, geo = null; // probe = row index under hover / keyboard

  function pick(i) {
    const r = rows[i], b = box(get().box), v = r[b.key];
    const g = dates.length && t(r.date) + 3 * DAY >= t(dates[0]) ? gibsFor(dates, t(r.date) + 3 * DAY) : null;
    if (g) return set({ d: g, sel: null });
    if (v == null) return;
    selectFacts({ type: 'week', id: `${b.k}@${r.date}`, title: `${b.name} · wk of ${fmtD(r.date)}`,
      facts: [['Anomaly', `${sgn(v)} °C`], ['Threshold', strength(v)], ['Week', fmtD(r.date)]],
      src: `CPC weekly OISST${base ? `, base ${base}` : ''}` });
  }

  function draw(s) {
    const b = box(s.box), W = innerW(svg.parentNode), H = phone() ? 260 : 340;
    const L = 30, R = phone() ? 58 : 92, T = 12, B = 44, pw = W - L - R, ph = H - T - B;
    $('#evo-h', el).textContent = `${b.name} weekly`;
    // cursor row: a selected historic week, else the last week on or before d
    const selWeek = s.sel?.type === 'week' && s.sel.id.startsWith(b.k + '@') ? s.sel.id.split('@')[1] : null;
    let ci = rows.length - 1;
    if (selWeek) ci = Math.max(0, rows.findIndex((r) => r.date === selWeek));
    else if (s.d) while (ci > 0 && rows[ci].date > s.d) ci--;
    const end = Math.max(t(rows[rows.length - 1].date), s.d ? t(s.d) : 0);
    let start = s.r === '1y' ? end - 365 * DAY : s.r === '5y' ? end - 5 * 365.25 * DAY : t(rows[0].date);
    if (t(rows[ci].date) < start) start = t(rows[ci].date) - 30 * DAY; // keep a selected old week in view
    const vis = rows.filter((r) => t(r.date) >= start);
    const i0 = rows.length - vis.length;
    let lo = -1, hi = 2.5;
    for (const r of vis) for (const x of BOXES) if (r[x.key] != null) { lo = Math.min(lo, r[x.key]); hi = Math.max(hi, r[x.key]); }
    lo = Math.floor(lo); hi = Math.ceil(hi);
    const X = (ms) => L + ((ms - start) / (end - start)) * pw, Y = (v) => T + ((hi - v) / (hi - lo)) * ph;
    geo = { X, start, end, L, pw, i0 };
    svg.innerHTML = '';
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('width', W); svg.setAttribute('height', H);
    svg.setAttribute('aria-label', `${b.name} weekly anomaly, ${fmtD(vis[0].date)} to ${fmtD(rows[rows.length - 1].date)}`);
    const ax = svgEl('g', { class: 'ax' }, svg);
    // strength bands: dotted thresholds both sides of zero, labelled once on the warm side
    for (const [th, name] of THRESHOLDS) for (const v of [th, -th]) {
      if (v < lo || v > hi) continue;
      line(svg, L, Y(v), L + pw, Y(v), 'th');
      if (v > 0 && pw > 300) text(svg, L + 6, Y(v) - 3, `${name.toUpperCase()} ${sgn(v)}`, { class: 'thl' });
    }
    line(svg, L, Y(0), L + pw, Y(0), 'zero');
    for (let v = lo; v <= hi; v++) text(ax, L - 6, Y(v) + 3, v ? sgn(v, 0) : '0', { 'text-anchor': 'end' });
    // x ticks: months for 1Y, years otherwise (every 5 for All on narrow screens)
    const y0 = new Date(start).getUTCFullYear(), y1 = new Date(end).getUTCFullYear(), by = s.r === 'all' ? (pw < 700 ? 10 : 5) : 1;
    line(ax, L, T + ph, L + pw, T + ph);
    if (s.r === '1y') {
      for (let m = new Date(Date.UTC(y0, new Date(start).getUTCMonth() + 1, 1)); +m <= end; m.setUTCMonth(m.getUTCMonth() + 1)) {
        const x = X(+m), jan = m.getUTCMonth() === 0;
        line(ax, x, T + ph, x, T + ph + (jan ? 6 : 3));
        if (pw > 420 || m.getUTCMonth() % 3 === 0) text(ax, x + 2, T + ph + 14, jan ? String(m.getUTCFullYear()) : MON[m.getUTCMonth()]);
      }
    } else {
      for (let y = Math.ceil(y0 / by) * by; y <= y1; y += by) {
        const ms = Date.UTC(y, 0, 1); if (ms < start) continue;
        line(ax, X(ms), T + ph, X(ms), T + ph + 4);
        text(ax, X(ms) + 2, T + ph + 14, String(y));
      }
    }
    // the data's own bins as a stepped strip under the axis (selected box)
    const strip = svgEl('g', { class: 'strip' }, svg), sy = T + ph + 22;
    vis.forEach((r, k) => {
      const c = binColor(r[b.key]); if (!c) return;
      const x = X(t(r.date)), nx = k < vis.length - 1 ? X(t(vis[k + 1].date)) : Math.min(L + pw, x + (pw / vis.length));
      svgEl('rect', { x: x.toFixed(2), y: sy, width: Math.max(0.6, nx - x).toFixed(2), height: 8, fill: c }, strip);
    });
    svgEl('rect', { x: L, y: sy, width: pw, height: 8, class: 'stripf' }, svg);
    // traces: other boxes as hairlines, selected box in the cursor
    const trace = (k) => vis.map((r, j) => (r[k] == null ? null : { x: X(t(r.date)), y: Y(r[k]), gap: j && (t(r.date) - t(vis[j - 1].date) > 10 * DAY || vis[j - 1][k] == null) })).filter(Boolean);
    for (const x of BOXES) if (x.k !== b.k) svgEl('path', { d: pathD(trace(x.key)), class: 'oth' }, svg);
    svgEl('path', { d: pathD(trace(b.key)), class: 'cur' }, svg);
    // direct end labels, nudged apart; others are buttons that select their box
    const last = vis[vis.length - 1], lx = X(t(last.date)) + 6;
    const ends = spread(BOXES.filter((x) => last[x.key] != null).map((x) => ({ x, y: Y(last[x.key]) + 3 })), 13, T + 4, T + ph);
    for (const e of ends) {
      const on = e.x.k === b.k, txt = `${phone() ? e.x.short : e.x.name} ${sgn(last[e.x.key])}`;
      const g = on ? tag(svg, lx, e.y, txt, { on: true, W }) : svgEl('g', { class: 'endl' }, svg);
      if (!on) text(g, lx, e.y, txt);
      asButton(g, `${e.x.name} ${sgn(last[e.x.key])} °C`, on, () => select('box', e.x.k));
    }
    // cursor: line at the selected date (or selected week), dot + plate on the measured week
    const c = rows[ci], cv = c[b.key], cx = selWeek ? X(t(c.date)) : X(s.d ? t(s.d) : t(c.date));
    line(svg, cx, T, cx, T + ph, 'cx');
    if (cv != null) {
      svgEl('rect', { x: X(t(c.date)) - 3, y: Y(cv) - 3, width: 6, height: 6, class: 'cdot' }, svg);
      tag(svg, cx + (cx > L + pw * 0.75 ? -6 : 6), T + 10, `WK ${fmtD(c.date)} ${sgn(cv)}`, { on: true, anchor: cx > L + pw * 0.75 ? 'end' : 'start', W });
    }
    $('#evo-meta', el).textContent = `${fmtD(vis[0].date)} – ${fmtD(rows[rows.length - 1].date)} · ${s.r.toUpperCase()} · CPC weekly OISST${base ? ` · base ${base}` : ''}`;
    read.textContent = cv != null ? `wk ${fmtD(c.date)} ${sgn(cv)} °C` : '';
    // hover probe layer
    geo.probe = svgEl('g', { class: 'probe' }, svg);
    geo.b = b; geo.Y = Y; geo.T = T; geo.ph = ph; geo.W = W; geo.ci = ci;
    showProbe();
  }

  function showProbe() {
    if (!geo?.probe) return;
    geo.probe.innerHTML = '';
    if (probe == null || probe < geo.i0) return;
    const r = rows[probe], v = r[geo.b.key], x = geo.X(t(r.date));
    line(geo.probe, x, geo.T, x, geo.T + geo.ph, 'px');
    if (v != null) tag(geo.probe, x + (x > geo.L + geo.pw * 0.75 ? -6 : 6), geo.T + geo.ph - 6, `${fmtD(r.date)} ${sgn(v)}`, { anchor: x > geo.L + geo.pw * 0.75 ? 'end' : 'start', W: geo.W });
    read.textContent = v != null ? `wk ${fmtD(r.date)} ${sgn(v)} °C` : `wk ${fmtD(r.date)} no data`;
  }
  const nearest = (ev) => {
    const p = svg.getBoundingClientRect(), ms = geo.start + ((ev.clientX - p.left - geo.L) / geo.pw) * (geo.end - geo.start);
    let best = geo.i0;
    for (let i = geo.i0; i < rows.length; i++) if (Math.abs(t(rows[i].date) - ms) < Math.abs(t(rows[best].date) - ms)) best = i;
    return best;
  };
  svg.addEventListener('pointermove', (ev) => { if (!geo) return; probe = nearest(ev); showProbe(); });
  svg.addEventListener('pointerleave', () => { probe = null; showProbe(); });
  svg.addEventListener('click', (ev) => { if (geo && !ev.target.closest('[role="button"]')) pick(nearest(ev)); });
  svg.addEventListener('keydown', (e) => {
    if (!geo || e.target !== svg) return;
    const k = { ArrowLeft: -1, ArrowRight: 1, PageUp: -52, PageDown: 52, Home: -1e6, End: 1e6 }[e.key];
    if (k) { e.preventDefault(); probe = Math.max(geo.i0, Math.min(rows.length - 1, (probe ?? geo.ci) + k)); showProbe(); }
    else if ((e.key === 'Enter' || e.key === ' ') && probe != null) { e.preventDefault(); pick(probe); }
  });
  svg.addEventListener('blur', () => { probe = null; showProbe(); });
  redrawOn(el, (s) => draw(s), ['d', 'box', 'r', 'sel']);
}

// ---------------------------------------------------------------- analog overlay (#p-analogs: Console half, Evolution wide)
export async function mountAnalogs(el) {
  el.innerHTML = `<div class="ph"><h2>Analogs</h2><span class="meta" id="an-meta"></span><div class="r"><span class="lbl num" id="an-read"></span></div></div>
    <div class="pb"><svg id="an-svg" role="group" aria-label="Niño 3.4 by day of onset year: current event against past strong El Niño events"></svg></div>`;
  const [rows, ix] = await Promise.all([weekly, data.ix]);
  const an = (ix?.analogs || []).filter((a) => a.series?.length);
  if (!rows || !an.length) return empty($('.pb', el), 'Analog data could not be loaded.');
  const lastRow = rows[rows.length - 1], ly = +lastRow.date.slice(0, 4);
  // ponytail: onset year = this year from May on, else last year. The data carries no onset field; add one in the pipeline if this ever misfires.
  const oy = +lastRow.date.slice(5, 7) >= 5 ? ly : ly - 1;
  const curLabel = `${oy}-${String((oy + 1) % 100).padStart(2, '0')}`;
  const o0 = Date.UTC(oy, 0, 1);
  const cur = rows.filter((r) => t(r.date) >= o0 && r.nino34 != null).map((r) => ({ day: Math.round((t(r.date) - o0) / DAY), v: r.nino34, date: r.date }));
  const base = (ix?.baseline || '').replace('-', '–');
  $('#an-meta', el).textContent = `Niño 3.4 by day of onset year · weekly${base ? ` · base ${base}` : ''}`;
  const svg = $('#an-svg', el);

  function draw(s) {
    const W = innerW(svg.parentNode), wide = el.classList.contains('wide'), H = phone() ? 240 : wide ? 320 : 300;
    const L = 26, R = phone() ? 122 : 140, T = 12, B = 24, pw = W - L - R, ph = H - T - B;
    const maxDay = Math.max(730, ...an.map((a) => a.series[a.series.length - 1].day));
    let lo = -1, hi = 3;
    for (const a of an) for (const p of a.series) { lo = Math.min(lo, p.nino34); hi = Math.max(hi, p.nino34); }
    for (const p of cur) { lo = Math.min(lo, p.v); hi = Math.max(hi, p.v); }
    lo = Math.floor(lo); hi = Math.ceil(hi);
    const X = (d) => L + (d / maxDay) * pw, Y = (v) => T + ((hi - v) / (hi - lo)) * ph;
    svg.innerHTML = '';
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('width', W); svg.setAttribute('height', H);
    const ax = svgEl('g', { class: 'ax' }, svg);
    for (const [th] of THRESHOLDS) if (th <= hi) line(svg, L, Y(th), L + pw, Y(th), 'th');
    line(svg, L, Y(0), L + pw, Y(0), 'zero');
    for (let v = lo; v <= hi; v++) text(ax, L - 6, Y(v) + 3, v ? sgn(v, 0) : '0', { 'text-anchor': 'end' });
    line(ax, L, T + ph, L + pw, T + ph);
    for (let q = 0; q * 91.3 < maxDay; q++) {
      const x = X(q * 91.3); line(ax, x, T + ph, x, T + ph + 4);
      if (pw > 360 || q % 2 === 0) text(ax, x + 2, T + ph + 14, MON[(q % 4) * 3] + (q >= 4 ? ' +1' : ''));
    }
    // analog traces: selected = dashed ink, others ink-3 hairlines. Wide transparent hit strokes select cmp.
    const pts = (a) => a.series.map((p, i) => ({ x: X(p.day), y: Y(p.nino34), gap: i && p.day - a.series[i - 1].day > 10 }));
    for (const a of an) {
      const on = a.label === s.cmp, d = pathD(pts(a));
      svgEl('path', { d, class: 'an' + (on ? ' on' : '') }, svg);
      const hit = svgEl('path', { d, class: 'hit' }, svg);
      hit.addEventListener('click', () => select('cmp', a.label));
    }
    const sa = an.find((a) => a.label === s.cmp);
    // current event
    svgEl('path', { d: pathD(cur.map((p, i) => ({ x: X(p.day), y: Y(p.v), gap: i && p.day - cur[i - 1].day > 10 }))), class: 'now' }, svg);
    // threshold names over every trace
    if (pw > 260) for (const [th, name] of THRESHOLDS) if (th <= hi) text(svg, L + 6, Y(th) - 3, `${name.toUpperCase()} ${sgn(th)}`, { class: 'thl' });
    // end labels in the right margin, each carrying its peak; buttons that set cmp
    const ends = spread(an.map((a) => ({ a, y: Y(a.series[a.series.length - 1].nino34) + 3 })), 13, T + 4, T + ph);
    for (const e of ends) {
      const on = e.a.label === s.cmp, g = svgEl('g', { class: 'endl' + (on ? ' on' : '') }, svg);
      text(g, L + pw + 8, e.y, `${e.a.label} peak ${sgn(analogPeak(e.a).nino34)}`);
      asButton(g, `Compare against ${e.a.label}`, on, () => select('cmp', e.a.label));
    }
    // cursor: the last week on or before d
    let ci = cur.length - 1;
    while (ci > 0 && s.d && cur[ci].date > s.d) ci--;
    const c = cur[ci];
    if (c) {
      const cx = X(c.day);
      line(svg, cx, T, cx, T + ph, 'cx');
      svgEl('rect', { x: cx - 3, y: Y(c.v) - 3, width: 6, height: 6, class: 'cdot' }, svg);
      tag(svg, cx + 6, Y(c.v) - 6, `${curLabel} ${sgn(c.v)}`, { on: true, W });
      const at = sa ? analogAt(sa, c.day) : null;
      $('#an-read', el).innerHTML = `<span class="dy">day ${c.day}: </span>${esc(curLabel)} ${sgn(c.v)}${at ? ` · ${esc(sa.label)} ${sgn(at.nino34)}` : ''}`;
    }
    // selected analog's peak, as a measured reference; plate last so no stroke crosses it
    if (sa) {
      const pk = analogPeak(sa), px = X(pk.day), py = Y(pk.nino34);
      svgEl('rect', { x: px - 2.5, y: py - 2.5, width: 5, height: 5, class: 'pk' }, svg);
      tag(svg, px, py + 16, `${sgn(pk.nino34)} · ${fmtD(iso(Date.parse(sa.start) + pk.day * DAY))}`, { anchor: 'middle', W });
    }
  }
  redrawOn(el, (s) => draw(s), ['d', 'cmp']);
}
