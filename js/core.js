import * as d3 from 'https://cdn.jsdelivr.net/npm/d3@7.9.0/+esm';

export { d3 };
export const L = window.L;
export const REDUCE = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const COARSE = matchMedia('(pointer: coarse)').matches;
export const DUR = REDUCE ? 0 : 650;
export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];

// One diverging anomaly scale for everything: map tiles, charts, heatmap, legends.
export const color = d3.scaleDiverging([-3, 0, 3], (t) => d3.interpolateRdBu(1 - t)).clamp(true);
// Text and small marks on the dark background: same hue, never darker than the ±1.6 colour.
export const ink = (v) => color(Math.max(-1.6, Math.min(1.6, v)));
// Extension for app-drawn graphics only: above +3 the maroon turns to deep plum. Lightness never rises again
// (Lab L* 20 → 17), so the record core reads as the most intense, not as faded. Identical to `color` from −3 to +3.
const XD = [-3, -2, -1, 0, 1, 2, 3, 4.5, 6];
export const colorX = d3.scaleLinear(XD, [...XD.slice(0, 7).map((v) => color(v)), '#5a0b45', '#45105a']).interpolate(d3.interpolateLab).clamp(true);

// Lines, text and small marks: lightness-safe version of colorX. Above +3 the lightness holds (L* ≈ 55, ≥4.6:1 on both
// page backgrounds) while the hue turns from red to magenta: never darker, never paler.
export const inkX = d3.scaleLinear([-3, -1.6, 0, 1.6, 3, 4.5, 6], [color(-1.6), color(-1.6), color(0), color(1.6), '#eb4b40', '#e6487c', '#df4a92']).interpolate(d3.interpolateLab).clamp(true);

export const parseDay = d3.utcParse('%Y-%m-%d');
export const parseMonth = d3.utcParse('%Y-%m');
export const fmtDay = d3.utcFormat('%-d %b %Y');
export const fmtShort = d3.utcFormat('%-d %b');
export const fmtMonth = d3.utcFormat('%b %Y');
export const fmtTime = d3.utcFormat('%H:%M');
export const MINUS = '−';
export const sgn = (v, d = 1) => (v == null || isNaN(v) ? '–' : (v > 0 ? '+' : v < 0 ? MINUS : '') + Math.abs(v).toFixed(d));
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
let uidN = 0;
export const uid = (p = 'u') => `${p}${++uidN}`;
export const empty = (el, msg) => { if (el) el.innerHTML = `<p class="empty">${esc(msg)}</p>`; };
export const lonLabel = (lon) => { const l = ((lon + 540) % 360) - 180; return l === 0 ? '0°' : Math.abs(l) === 180 ? '180°' : `${Math.abs(Math.round(l))}°${l < 0 ? 'W' : 'E'}`; };
export const cap = (s) => String(s || '').replace(/^./, (c) => c.toUpperCase());

export async function getJSON(url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${url} ${r.status}`);
  return r.json();
}

// Run one section; a failure there becomes an inline message, never a blank page.
export function section(name, el, fn, msg) {
  try { fn(); } catch (e) { console.warn(name, e); empty(typeof el === 'string' ? $(el) : el, msg); }
}

// Redraw on width change only.
export function onResize(el, fn) {
  let w = el.clientWidth, t;
  new ResizeObserver(() => {
    if (el.clientWidth === w) return;
    w = el.clientWidth; clearTimeout(t); t = setTimeout(fn, 120);
  }).observe(el);
}

// Two-up blocks: extra chart height so this block ends level with its naturally sized sibling (0 when stacked).
// Returns a getter for render(); re-renders when the sibling's height changes.
export function levelWith(el, redraw, cap = 200) {
  const blk = el.closest('.block'), grid = blk?.parentElement;
  const sib = grid?.classList.contains('two') ? [...grid.children].find((b) => b !== blk) : null;
  let used = 0;
  const want = () => (!sib || sib.offsetTop !== blk.offsetTop ? 0 : Math.max(0, Math.min(cap, sib.offsetHeight - (blk.offsetHeight - used))));
  if (sib) new ResizeObserver(() => { if (Math.abs(want() - used) > 2) redraw(); }).observe(sib);
  return () => (used = want());
}

// Run fn once when el first scrolls into view (immediately under reduced motion).
export function reveal(el, fn, threshold = 0.3) {
  if (REDUCE || !('IntersectionObserver' in window) || !el) return fn();
  const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); fn(); } }, { threshold });
  io.observe(el);
}

export function gradientStops(grad, top = 3, bottom = -3, scale = color) {
  grad.selectAll('stop').data(d3.range(0, 1.0001, 0.05)).join('stop')
    .attr('offset', (t) => t).attr('stop-color', (t) => scale(top + (bottom - top) * t));
}

// Colour key. Hero: −3…+3 (the map's own limit). Extended: −3…+6 for app-drawn graphics.
export function legend(el, { extended = false, label = '°C', width = 280 } = {}) {
  const hi = extended ? 6 : 3, W = width, H = extended ? 50 : 36;
  const x = d3.scaleLinear([-3, hi], [8, W - 30]);
  const scale = extended ? colorX : color;
  const svg = d3.select(el).append('svg').attr('class', 'legend-svg').attr('viewBox', `0 0 ${W} ${H}`).style('width', `${W}px`)
    .attr('role', 'img').attr('aria-label', extended
      ? 'Colour scale from blue (colder than normal, −3 °C or less) through white (normal) and dark red (+3 °C) to deep plum (+4.5 to +6 °C)'
      : 'Colour scale from blue (colder than normal, −3 °C or less) through white (normal) to red (warmer than normal, +3 °C or more)');
  const id = uid('lg');
  const g = svg.append('defs').append('linearGradient').attr('id', id);
  g.selectAll('stop').data(d3.range(0, 1.0001, 0.025)).join('stop').attr('offset', (t) => t).attr('stop-color', (t) => scale(-3 + (hi + 3) * t));
  const y0 = extended ? 18 : 4;
  svg.append('rect').attr('x', x(-3)).attr('y', y0).attr('width', x(hi) - x(-3)).attr('height', 9).attr('rx', 2).attr('fill', `url(#${id})`);
  const ticks = extended ? [-3, -2, -1, 0, 1, 2, 3, 4.5, 6] : [-3, -2, -1, 0, 1, 2, 3];
  svg.selectAll('text.t').data(ticks).join('text').attr('class', 't')
    .attr('x', (v) => x(v)).attr('y', y0 + 22).attr('text-anchor', 'middle')
    .text((v) => (v === -3 ? `≤${MINUS}3` : v === hi ? `≥+${hi}` : v === 0 ? '0' : sgn(v, v % 1 ? 1 : 0)));
  svg.append('text').attr('x', W - 2).attr('y', y0 + 8).attr('text-anchor', 'end').text(label);
  if (extended) {
    svg.append('path').attr('class', 'bracket').attr('d', `M${x(3)},16V12H${x(6)}V16`);
    svg.append('text').attr('class', 'br-l').attr('x', (x(3) + x(6)) / 2).attr('y', 9).attr('text-anchor', 'middle').text('beyond map scale');
  }
  return svg;
}

// Shared tooltip. Kept inside the container; touch tooltips stay until the next tap elsewhere.
export function tooltip(container) {
  const t = d3.select(container).classed('has-tip', true).append('div').attr('class', 'tip').attr('aria-hidden', 'true');
  return {
    show(html, x, y) {
      t.html(html).classed('on', true);
      const w = container.clientWidth, tw = t.node().offsetWidth;
      let left = x + 14 + tw > w ? x - tw - 14 : x + 14;
      left = Math.max(0, Math.min(w - tw, left));
      t.style('left', `${left}px`).style('top', `${Math.max(0, y - 10)}px`);
    },
    hide() { t.classed('on', false); },
  };
}
document.addEventListener('pointerdown', (ev) => {
  if (ev.pointerType === 'mouse') return;
  for (const t of $$('.tip.on')) if (!t.parentNode.contains(ev.target)) t.classList.remove('on');
});
export const isMouse = (ev) => ev.pointerType === 'mouse';

// Keyboard stepping for a chart readout: ←/→ (and ↑/↓ when 2-D), Home/End.
export function keySteps(el, { n, get, set, rows = 0, getRow, setRow, label }) {
  el.setAttribute('tabindex', '0');
  if (label) el.setAttribute('aria-label', [el.getAttribute('aria-label'), label].filter(Boolean).join('. '));
  el.addEventListener('keydown', (ev) => {
    let i = get();
    const k = ev.key;
    if (k === 'ArrowLeft') i = Math.max(0, i - 1);
    else if (k === 'ArrowRight') i = Math.min(n() - 1, i + 1);
    else if (k === 'Home') i = 0;
    else if (k === 'End') i = n() - 1;
    else if (rows && (k === 'ArrowUp' || k === 'ArrowDown')) { ev.preventDefault(); setRow(Math.max(0, Math.min(rows() - 1, getRow() + (k === 'ArrowUp' ? -1 : 1)))); return; }
    else return;
    ev.preventDefault();
    set(i);
  });
}

// sr-only live region mirroring a chart's readout for keyboard users.
export function liveRegion(el) {
  const r = document.createElement('p');
  r.className = 'sr-only'; r.setAttribute('aria-live', 'polite');
  el.after(r);
  return (text) => { r.textContent = text; };
}

// The equator ribbon: latest equatorial anomaly row painted as a strip. Real data only.
export function latestRow(hov) {
  if (!hov?.anom?.length) return null;
  for (let i = hov.anom.length - 1; i >= 0; i--) if (hov.anom[i].some((v) => v != null)) return { i, row: hov.anom[i], date: parseDay(hov.dates[i]) };
  return null;
}
const ribbons = new Set();
let ribbonRow = null;
export function setRibbonData(hov) { ribbonRow = latestRow(hov); ribbons.forEach(drawRibbon); }
function drawRibbon(cv) {
  const w = cv.clientWidth, h = cv.clientHeight;
  if (!w || !h) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (!ribbonRow) { ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.fillRect(0, 0, w, h); return; }
  const row = ribbonRow.row, n = row.length, cw = w / n;
  row.forEach((v, j) => { ctx.fillStyle = v == null ? 'rgba(128,128,128,.3)' : colorX(v); ctx.fillRect(Math.floor(j * cw), 0, Math.ceil(cw) + 1, h); });
}
export function ribbon(cv) {
  ribbons.add(cv);
  drawRibbon(cv);
  new ResizeObserver(() => drawRibbon(cv)).observe(cv);
}
