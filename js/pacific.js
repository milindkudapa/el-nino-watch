// Pacific map + the wake. One wide panel; the wake sits under the map on the map's own longitude axis.
// Map: NASA GIBS MUR25 anomaly via WMS (two requests across the antimeridian), decoded to 0.1 °C classes, recoloured with the theme scale.
// GIBS's top class is [3, +INF); those pixels take their value from the NOAA OISST 1° grid (data/sstgrid.json) when that day exists.
import { $, esc, sgn, fmtD, lonLabel, svgEl, data, weekly, getJSON, signalsFor, signalOrder, BOXES, EXTENT, MON, redrawOn, keepFocus } from './core.js';
import { get, set, select } from './state.js';
import { rampRGB, binIndex, tokRGB, tok } from './scale.js';

const LON = EXTENT.lon, LAT = EXTENT.lat;           // 120…290 °E, 24…−24
const RES = 4;                                      // 0.25° grid
const GW = (LON[1] - LON[0]) * RES, GH = (LAT[0] - LAT[1]) * RES; // 680 × 192
const PHONE = matchMedia('(max-width: 900px)');
const NODATA = 255;

// ---------------------------------------------------------------- GIBS decode
// GHRSST anomaly palette: 62 classes of 0.1 °C, [−INF,−3.0) … [3.0,+INF). Class i ↦ midpoint −3.05 + 0.1·i.
const PAL = '107,0,219 116,0,214 127,0,211 137,0,207 150,0,202 145,9,204 127,26,209 96,49,220 65,75,230 34,100,241 8,124,251 0,148,255 0,174,255 0,202,255 0,227,255 3,248,250 24,252,229 47,255,206 71,255,182 96,255,158 118,255,140 136,255,132 151,255,139 164,255,145 177,255,152 189,254,158 191,244,163 191,232,169 191,219,176 191,208,182 194,202,184 202,202,183 213,213,172 226,226,162 237,237,152 249,248,141 255,246,121 255,234,94 255,222,67 255,208,37 255,194,9 255,182,1 255,170,0 255,157,0 255,145,0 255,130,0 255,113,0 255,89,0 255,61,0 255,33,0 254,9,0 249,1,19 243,0,45 236,0,74 230,0,103 222,0,125 211,0,133 191,0,104 171,0,72 154,0,44 136,0,15 128,0,0'
  .split(' ').map((s) => s.split(',').map(Number));
const classVal = (i) => -3.05 + 0.1 * i;
const CLASS_BIN = PAL.map((_, i) => binIndex(classVal(i)));
const TOP = PAL.length - 1; // [3.0, +INF)
const LUT = new Map();
function classOf(r, g, b) {
  const k = (r << 16) | (g << 8) | b;
  let c = LUT.get(k);
  if (c === undefined) {
    let best = Infinity;
    PAL.forEach(([pr, pg, pb], i) => { const d = (pr - r) ** 2 + (pg - g) ** 2 + (pb - b) ** 2; if (d < best) { best = d; c = i; } });
    LUT.set(k, c);
  }
  return c;
}

// ---------------------------------------------------------------- OISST tail (values above +3)
// sstgrid.json: per day base64(gzip(int8 tenths)), rows south→north from lat0, cols west→east from lon0; −128 = no data.
let SG = null;
const sgDays = new Map();
// date → Promise<{ f, day } | null>; OISST NRT can lag GIBS by a day, so the day before stands in (and the note names it).
function oisst(d) {
  const prev = new Date(Date.parse(d) - 864e5).toISOString().slice(0, 10);
  const day = [d, prev].find((k) => typeof SG?.days?.[k] === 'string');
  if (!day || typeof DecompressionStream === 'undefined') return Promise.resolve(null);
  if (!sgDays.has(day)) {
    const bytes = Uint8Array.from(atob(SG.days[day]), (c) => c.charCodeAt(0));
    sgDays.set(day, new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
      .then((b) => {
        const f = Float32Array.from(new Int8Array(b), (v) => (v === -128 ? NaN : v / 10)), o = f.slice(), { nlat, nlon } = SG;
        // one ring of coastal fill (mean of valid 8-neighbours) so bilinear always has four corners near land: no square steps at cell edges
        for (let i = 0; i < nlat; i++) for (let j = 0; j < nlon; j++) {
          if (o[i * nlon + j] === o[i * nlon + j]) continue;
          let s = 0, n = 0;
          for (let a = Math.max(0, i - 1); a <= Math.min(nlat - 1, i + 1); a++) for (let b = Math.max(0, j - 1); b <= Math.min(nlon - 1, j + 1); b++) { const v = o[a * nlon + b]; if (v === v) { s += v; n++; } }
          if (n) f[i * nlon + j] = s / n;
        }
        return f;
      })
      .catch(() => null));
  }
  return sgDays.get(day).then((f) => (f ? { f, day } : null));
}
// Per map cell: NaN unless the cell is in the saturated class, then max(3, NaN-aware bilinear OISST value); 3.05 where OISST has no ocean nearby.
function tailFor(g, f) {
  const { lat0, dlat, nlat, lon0, dlon, nlon } = SG, t = new Float32Array(GW * GH).fill(NaN);
  if (f.length !== nlat * nlon) return null;
  for (let y = 0; y < GH; y++) {
    const fy = Math.max(0, Math.min(nlat - 1.001, (LAT[0] - (y + 0.5) / RES - lat0) / dlat)), i0 = Math.floor(fy), wy = fy - i0;
    for (let x = 0; x < GW; x++) {
      if (g[y * GW + x] !== TOP) continue;
      const fx = Math.max(0, Math.min(nlon - 1.001, (LON[0] + (x + 0.5) / RES - lon0) / dlon)), j0 = Math.floor(fx), wx = fx - j0;
      let s = 0, n = 0;
      for (const [i, j, w] of [[i0, j0, (1 - wy) * (1 - wx)], [i0, j0 + 1, (1 - wy) * wx], [i0 + 1, j0, wy * (1 - wx)], [i0 + 1, j0 + 1, wy * wx]]) {
        const v = f[i * nlon + j]; if (v === v && w > 0) { s += v * w; n += w; }
      }
      t[y * GW + x] = n ? Math.max(3, s / n) : classVal(TOP);
    }
  }
  return t;
}

let LAYER = 'GHRSST_L4_MUR25_Sea_Surface_Temperature_Anomalies';
const wms = (bbox, w, d) => `https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=${encodeURIComponent(LAYER)}&STYLES=&CRS=EPSG:4326&BBOX=${bbox}&WIDTH=${w}&HEIGHT=${GH}&FORMAT=image/png&TIME=${d}`;
async function part(url, w) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`imagery ${r.status}`);
  const bm = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = document.createElement('canvas'); c.width = w; c.height = GH;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bm, 0, 0, w, GH);
  return ctx.getImageData(0, 0, w, GH).data;
}
// date → Promise<Uint8Array GW×GH of class indices (255 = land / no data)>; resolved grids also kept for sync access.
const grids = new Map(), ready = new Map();
function getGrid(d) {
  if (!grids.has(d)) {
    const wW = (180 - LON[0]) * RES, wE = GW - wW;
    const p = Promise.all([...[wms(`${LAT[1]},${LON[0]},${LAT[0]},180`, wW, d), wms(`${LAT[1]},-180,${LAT[0]},${LON[1] - 360}`, wE, d)].map((u, k) => part(u, k ? wE : wW)), oisst(d)])
      .then(([a, b, f]) => {
        const g = new Uint8Array(GW * GH);
        for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
          const [px, w, xx] = x < wW ? [a, wW, x] : [b, wE, x - wW], o = (y * w + xx) * 4;
          g[y * GW + x] = px[o + 3] < 128 ? NODATA : classOf(px[o], px[o + 1], px[o + 2]);
        }
        g.tail = f ? tailFor(g, f.f) : null; // null → saturated pixels stay clipped at b13
        g.tailDay = g.tail ? f.day : null;
        ready.set(d, g);
        if (ready.size > 64) ready.delete(ready.keys().next().value);
        return g;
      })
      .catch((e) => { grids.delete(d); throw e; });
    grids.set(d, p);
    if (grids.size > 64) grids.delete(grids.keys().next().value);
  }
  return grids.get(d);
}

// Isoline field: NaN-aware box blur (radius 3 cells) so lines follow the field, not speckle. Cached for the last grid.
let isoFor = null, isoF = null;
function isoField(g) {
  if (isoFor === g) return isoF;
  const r = 3, f = new Float32Array(GW * GH), v = new Float32Array(GW * GH);
  for (let i = 0; i < g.length; i++) v[i] = g[i] === NODATA ? NaN : g.tail && g[i] === TOP ? g.tail[i] : classVal(g[i]);
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    if (Number.isNaN(v[y * GW + x])) { f[y * GW + x] = NaN; continue; }
    let s = 0, n = 0;
    for (let dy = -r; dy <= r; dy++) {
      const yy = y + dy; if (yy < 0 || yy >= GH) continue;
      for (let dx = -r; dx <= r; dx++) { const xx = x + dx; if (xx < 0 || xx >= GW) continue; const q = v[yy * GW + xx]; if (q === q) { s += q; n++; } }
    }
    f[y * GW + x] = s / n;
  }
  isoFor = g; isoF = f;
  return f;
}

// ---------------------------------------------------------------- module state
let P, W = 0, H = 0, X, Y, hov = null, rows = null, dates = [], sigs = [], sigIssue, lastBox = null, focusCell = null;
const local = { fit: false };

const plate = (parent, x, y, h, txt, cls, anchor, lo = -Infinity, hi = Infinity) => {
  const g = svgEl('g', { class: cls }, parent), r = svgEl('rect', { y, height: h }, g), t = svgEl('text', { y: y + h / 2 + 3.2 }, g);
  t.textContent = txt;
  const w = Math.ceil(t.getComputedTextLength()) + 10;
  let x0 = anchor === 'end' ? x - w : anchor === 'middle' ? x - w / 2 : x;
  x0 = Math.max(lo, Math.min(hi - w, x0));
  r.setAttribute('x', x0); r.setAttribute('width', w); t.setAttribute('x', x0 + 5);
  g.dataset.px = x0; g.dataset.pw = w;
  return { g, x: x0, w };
};
const pressable = (g, label, on, fn) => {
  g.setAttribute('tabindex', '0'); g.setAttribute('role', 'button'); g.setAttribute('aria-label', label); g.setAttribute('aria-pressed', String(on));
  g.addEventListener('click', fn);
  g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
};
const marker = (parent, x, y, sg, sel) => {
  if (!sg) return;
  const on = sel === sg.id, g = svgEl('g', { class: 'marker' + (on ? ' on' : '') }, parent);
  svgEl('rect', { x, y, width: 13, height: 13, class: 'fr' }, g); // focus halo
  svgEl('rect', { x, y, width: 13, height: 13 }, g);
  const t = svgEl('text', { x: x + 6.5, y: y + 9.6, 'text-anchor': 'middle' }, g); t.textContent = sg.n;
  pressable(g, `Signal ${sg.n}: ${sg.title}`, on, () => select('sig', sg.id));
  return g;
};
const sigById = (id) => sigs.find((s) => s.id === id);

// ---------------------------------------------------------------- mount
export async function mount(el) {
  P = el;
  el.innerHTML = `<div class="ph"><h2 id="pc-h">Pacific</h2><span class="meta" id="pc-meta"></span>
      <div class="r"><span class="meta hide-s">wake below shares the longitude axis</span><button type="button" class="btn show-s" id="pc-fit" aria-pressed="false">Fit</button></div></div>
    <div class="pc-scroll" id="pc-scroll">
      <div class="pc-in" id="pc-in">
        <div class="pc-map" id="pc-map"><canvas id="pc-cv" aria-hidden="true"></canvas><svg id="pc-svg" role="group" aria-label="Pacific sea surface temperature anomaly map"></svg></div>
        <div class="pc-wake" id="pc-wake">
          <div class="pc-wh"><h3>Equator 5°S–5°N</h3><span class="meta">lon × time · <span id="pc-wn"></span> · newest on top · OISST v2.1 · base 1971–2000</span></div>
          <div class="pc-plot" id="pc-plot" tabindex="0" role="group" aria-label="Equatorial anomaly by longitude and week. Arrow keys move the cell, Enter selects it.">
            <canvas id="pc-wcv" aria-hidden="true"></canvas><svg id="pc-wsvg"></svg><div class="pc-yax" id="pc-yax" aria-hidden="true"></div>
          </div>
        </div>
      </div>
    </div>
    <div class="pc-cart" id="pc-cart" role="group" aria-label="Legend: SST anomaly in °C"></div>
    <div class="pc-credit"><span>Imagery: NASA GIBS / GHRSST MUR25 L4 SST anomaly, recoloured · Imagery courtesy NASA EOSDIS GIBS</span><span id="pc-note">Map tint stops at ±3 °C. Box values are unclipped weekly CPC indices.</span></div>`;

  $('#pc-fit', el).addEventListener('click', (e) => {
    local.fit = !local.fit;
    e.currentTarget.setAttribute('aria-pressed', String(local.fit));
    e.currentTarget.textContent = local.fit ? 'Pan' : 'Fit';
    el.classList.toggle('fit', local.fit);
    lastBox = null;
    draw(get(), new Set(['size']));
  });
  wakeEvents();
  $('#pc-scroll', el).addEventListener('scroll', () => { pinWake(); clampPlates(); }, { passive: true });

  const [meta, h, r, sig, sg] = await Promise.all([data.meta, data.hov, weekly, data.sig, getJSON('data/sstgrid.json').catch(() => null)]);
  SG = sg?.days && [sg.lat0, sg.dlat, sg.nlat, sg.lon0, sg.dlon, sg.nlon].every(Number.isFinite) ? sg : null;
  const lay = meta?.map?.sst_anomaly_layer;
  if (lay?.layer && /^[A-Za-z0-9_]+$/.test(lay.layer)) LAYER = lay.layer;
  dates = [...(lay?.available_dates || [])].sort();
  hov = h?.dates?.length && h?.lons?.length ? h : null;
  rows = r;
  sigs = signalOrderSafe(sig); sigIssue = sig?.date ?? null;
  redrawOn(el, draw, ['d', 'box', 'sig', 'issue', 'sel']);
  document.fonts?.ready.then(() => { if (!el.closest('[hidden]')) draw(get(), new Set(['size'])); });
}

const signalOrderSafe = (sig) => { try { return signalOrder(sig); } catch { return []; } };

// ---------------------------------------------------------------- draw
const draw = (s, ch) => keepFocus(P, () => drawNow(s, ch));
function drawNow(s, ch) {
  if (P.closest('[hidden]') || !P.clientWidth) return;
  const wakeOnly = s.view === 'evolution';
  P.dataset.mode = wakeOnly ? 'wake' : 'full';
  $('#pc-h', P).textContent = wakeOnly ? 'Wake' : 'Pacific';
  // archive issue → markers follow the issue shown in the Signals log
  const iss = s.issue || null;
  if (iss && iss !== sigIssue) { sigIssue = iss; signalsFor(iss).then((x) => { sigs = signalOrderSafe(x); if (get().issue === iss) draw(get(), new Set(['issue'])); }); }

  const inner = $('#pc-in', P), scroll = $('#pc-scroll', P);
  W = Math.max(200, $('#pc-wake', P).clientWidth);
  H = Math.round((W * (LAT[0] - LAT[1])) / (LON[1] - LON[0]));
  X = (lon) => ((lon - LON[0]) / (LON[1] - LON[0])) * W;
  Y = (lat) => ((LAT[0] - lat) / (LAT[0] - LAT[1])) * H;

  const d = s.d || dates[dates.length - 1];
  const g = d ? ready.get(d) : null;
  if (d && !g) {
    getGrid(d).then(() => { if (get().d === d || (!get().d && d === dates[dates.length - 1])) draw(get(), new Set(['grid'])); })
      .catch(() => { if (get().d === d) mapNote(d); });
    for (const n of [dates.indexOf(d) + 1, dates.indexOf(d) + 2]) if (dates[n]) getGrid(dates[n]).catch(() => {});
  } else if (d) { const n = dates.indexOf(d) + 1; if (dates[n]) getGrid(dates[n]).catch(() => {}); } // prefetch for Play

  $('#pc-meta', P).textContent = wakeOnly
    ? `equator 5°S–5°N · lon × time · ${hov ? hov.dates.length + ' wk' : 'no data'} · newest on top · OISST v2.1 · base 1971–2000`
    : d ? ['SST anomaly', fmtD(d), '0.25°', ...(!g ? ['loading'] : [])].map((t) => t.replace(/ /g, '\u00a0')).join(' ·\u00a0') : 'SST anomaly · imagery dates unavailable'; // lines break only before a ·

  if (!wakeOnly) {
    if (g || legendTail === null) legend(!!g?.tail); // keep the last legend while the next day loads
    paintMap(g);
    overlay(s, d, g);
    if (!d) plate(svgEl('g', { class: 'pc-fail' }, $('#pc-svg', P)), W / 2, H / 2 - 8, 16, 'MAP DATES UNAVAILABLE · INDEX VALUES STILL SHOWN', 'tag', 'middle', 0, W);
    const cart = $('#pc-cart', P), host = PHONE.matches ? P : $('#pc-map', P);
    if (PHONE.matches) P.insertBefore(cart, $('.pc-credit', P)); else host.appendChild(cart);
  }
  wake(s, d);

  // phone: centre the scroller on the selected box (first draw, box change, size change)
  if (scroll.scrollWidth > scroll.clientWidth && (lastBox !== s.box || ch.has('size') || ch.has('*'))) {
    const b = BOXES.find((x) => x.k === s.box) || BOXES[2];
    scroll.scrollLeft = Math.max(0, Math.min(scroll.scrollWidth - scroll.clientWidth, parseFloat(getComputedStyle(inner).paddingLeft) + X((b.lon[0] + b.lon[1]) / 2) - scroll.clientWidth / 2));
  }
  lastBox = s.box;
  pinWake();
  clampPlates();
}
// Phone pan: a plate that is, or whose box is, partly in the scroll viewport slides fully inside it; its marker moves with it.
function clampPlates() {
  const scroll = $('#pc-scroll', P), pan = scroll.scrollWidth > scroll.clientWidth;
  const v0 = scroll.scrollLeft - parseFloat(getComputedStyle($('#pc-in', P)).paddingLeft) + 2, v1 = v0 + scroll.clientWidth - 4;
  for (const g of P.querySelectorAll('[data-pw]')) {
    const x = +g.dataset.px, w = +g.dataset.pw, o0 = +(g.dataset.o0 ?? x), o1 = +(g.dataset.o1 ?? x + w);
    const seen = (a, b) => b > v0 && a < v1;
    const dx = !pan || !(seen(o0, o1) || seen(x, x + w)) || w > v1 - v0 ? 0 : Math.max(v0 - x, Math.min(0, v1 - w - x));
    for (const e of [g, g.follow]) e?.setAttribute('transform', dx ? `translate(${dx.toFixed(1)} 0)` : '');
  }
  // a contour tag under a (slid) box plate yields: the plate carries the number that matters
  const labs = [...P.querySelectorAll('#pc-svg .lab rect')].map((r) => r.getBoundingClientRect());
  for (const t of P.querySelectorAll('#pc-svg .isotags > g')) {
    const r = t.getBoundingClientRect();
    t.style.visibility = labs.some((b) => r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top) ? 'hidden' : '';
  }
}
function pinWake() {
  const scroll = $('#pc-scroll', P), x = scroll.scrollLeft, wh = $('.pc-wh', P);
  $('#pc-yax', P).style.transform = wh.style.transform = x ? `translateX(${x}px)` : '';
  wh.style.maxWidth = scroll.scrollWidth > scroll.clientWidth ? `${scroll.clientWidth - parseFloat(getComputedStyle($('#pc-in', P)).paddingLeft) - 8}px` : '';
}

function mapNote(d) {
  const svg = $('#pc-svg', P), t = svgEl('g', { class: 'pc-fail' }, svg);
  plate(t, W / 2, H / 2 - 8, 16, `IMAGERY FOR ${fmtD(d)} COULD NOT BE LOADED`, 'tag', 'middle');
  $('#pc-meta', P).textContent = `SST anomaly · ${fmtD(d)} · imagery unavailable`;
}

// Canvas: one pass per device pixel. Ocean = classed bin colour (saturated class → tail bin of the smoothed OISST-filled field when g.tail exists); land = --land; coast = 1 device px of --coast.
function paintMap(g) {
  const cv = $('#pc-cv', P), dpr = Math.min(2, devicePixelRatio || 1);
  cv.style.width = W + 'px'; cv.style.height = H + 'px';
  const cw = Math.round(W * dpr), chh = Math.round(H * dpr);
  if (!g) { // keep the previous frame while the next date loads; blank sheet only if there is nothing yet
    if (cv.width !== cw || cv.height !== chh || !cv.dataset.drawn) { cv.width = cw; cv.height = chh; const c = cv.getContext('2d'); c.fillStyle = tok('--panel'); c.fillRect(0, 0, cw, chh); }
    return;
  }
  cv.width = cw; cv.height = chh; cv.dataset.drawn = '1';
  const ctx = cv.getContext('2d'), img = ctx.createImageData(cw, chh), px = img.data;
  const rgb = rampRGB(), land = tokRGB('--land'), coast = tokRGB('--coast'), tail = g.tail && isoField(g); // tail fill = the field the contours follow, so fill and +4…+7 lines agree
  const gx = new Int32Array(cw), gy = new Int32Array(chh);
  for (let x = 0; x < cw; x++) gx[x] = Math.min(GW - 1, Math.floor((x / cw) * GW));
  for (let y = 0; y < chh; y++) gy[y] = Math.min(GH - 1, Math.floor((y / chh) * GH));
  const st = Math.max(1, Math.round(dpr));
  const at = (x, y) => g[gy[Math.max(0, Math.min(chh - 1, y))] * GW + gx[Math.max(0, Math.min(cw - 1, x))]];
  for (let y = 0; y < chh; y++) {
    const row = gy[y] * GW;
    for (let x = 0; x < cw; x++) {
      const v = g[row + gx[x]];
      let c;
      if (v === NODATA) c = at(x + st, y) !== NODATA || at(x - st, y) !== NODATA || at(x, y + st) !== NODATA || at(x, y - st) !== NODATA ? coast : land;
      else c = rgb[tail && v === TOP ? binIndex(Math.max(3, tail[row + gx[x]])) : CLASS_BIN[v]];
      const o = (y * cw + x) * 4; px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

// SVG overlay, bottom to top: frame, graticule, isolines, 180°, boxes, callouts, peak, markers.
function overlay(s, d, g) {
  const svg = $('#pc-svg', P);
  svg.innerHTML = '';
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.style.width = W + 'px'; svg.style.height = H + 'px';
  const ax = svgEl('g', { class: 'ax' }, svg);
  // graduated degree band (ink / panel every 10°) outside the neat-line, then the outer line
  for (let lon = LON[0]; lon < LON[1]; lon += 10) {
    const c = ((lon - LON[0]) / 10) % 2 ? 'band-b' : 'band-a', x = X(lon), w = X(Math.min(lon + 10, LON[1])) - x;
    svgEl('rect', { x, y: -5, width: w, height: 4, class: c }, ax); svgEl('rect', { x, y: H + 1, width: w, height: 4, class: c }, ax);
  }
  const LB = [24, 20, 10, 0, -10, -20, -24];
  LB.slice(0, -1).forEach((la, i) => {
    const c = i % 2 ? 'band-b' : 'band-a', y = Y(la), h = Y(LB[i + 1]) - y;
    svgEl('rect', { x: -5, y, width: 4, height: h, class: c }, ax); svgEl('rect', { x: W + 1, y, width: 4, height: h, class: c }, ax);
  });
  svgEl('rect', { x: -5.5, y: -5.5, width: W + 11, height: H + 11, class: 'outer' }, ax);
  svgEl('rect', { x: -0.5, y: -0.5, width: W + 1, height: H + 1, class: 'outer' }, ax);
  // ticks every 10° (6px at 30°), labels on all four sides, faint in-sea graticule
  for (let lon = 130; lon < LON[1]; lon += 10) {
    const x = X(lon), big = lon % 30 === 0, t = big ? 6 : 3;
    svgEl('line', { x1: x, x2: x, y1: -5, y2: -5 - t }, ax); svgEl('line', { x1: x, x2: x, y1: H + 5, y2: H + 5 + t }, ax);
    if (!big) continue;
    svgEl('line', { x1: x, x2: x, y1: 0, y2: H, class: 'grid' }, ax);
    const tx = lonLabel(lon);
    svgEl('text', { x, y: -14, 'text-anchor': 'middle' }, ax).textContent = tx;
    svgEl('text', { x, y: H + 21, 'text-anchor': 'middle' }, ax).textContent = tx;
  }
  for (let lat = -20; lat <= 20; lat += 10) {
    const y = Y(lat), tx = lat ? Math.abs(lat) + (lat > 0 ? 'N' : 'S') : 'EQ';
    svgEl('line', { x1: -5, x2: -11, y1: y, y2: y }, ax); svgEl('line', { x1: W + 5, x2: W + 11, y1: y, y2: y }, ax);
    if (lat) svgEl('line', { x1: 0, x2: W, y1: y, y2: y, class: 'grid' }, ax);
    svgEl('text', { x: -14, y: y + 3, 'text-anchor': 'end' }, ax).textContent = tx;
    svgEl('text', { x: W + 14, y: y + 3 }, ax).textContent = tx;
  }

  // peak (wake week nearest the map day): found first so contour tags keep off its reticle and leader
  const r = wakeRow(d), fit = P.classList.contains('fit') && PHONE.matches; // fit = whole-basin overview: short, larger callouts; peak and contour tags dropped
  let pi = -1; r?.row.forEach((v, i) => { if (v != null && (pi < 0 || v > r.row[pi])) pi = i; });
  const peak = pi >= 0 && r.row[pi] >= 3 && !fit ? hov.lons[pi] : null;
  const isoTags = g ? isolines(svg, g, fit, peak == null ? [] : [0, 16, 32].map((k) => [X(peak), Y(0) - k])) : null;
  svgEl('line', { x1: X(180), x2: X(180), y1: 0, y2: H, class: 'dl' }, svg);

  // Niño boxes: unclipped CPC weekly values for the week on or before the map day
  const wk = rows ? [...rows].reverse().find((r) => !d || r.date <= d) || rows[0] : null;
  $('#pc-note', P).textContent = `${g?.tail ? `Above +3 °C the tint comes from NOAA OISST v2.1 (1°, base 1971–2000${g.tailDay !== d ? `, day of ${fmtD(g.tailDay)}` : ''}), as MUR imagery stops at +3.` : 'Map tint stops at ±3 °C.'} Box values are unclipped weekly CPC indices${wk ? `, wk of ${fmtD(wk.date)}` : ''}.`;
  const order = BOXES.slice().sort((a, b) => (a.k === s.box) - (b.k === s.box));
  const calls = {};
  for (const b of order) {
    const on = b.k === s.box, v = wk?.[b.key];
    const bg = svgEl('g', { class: 'box' + (on ? ' on' : '') }, svg);
    const x0 = X(b.lon[0]), x1 = X(b.lon[1]), y0 = Y(b.lat[0]), y1 = Y(b.lat[1]);
    svgEl('rect', { x: x0, y: y0, width: x1 - x0, height: y1 - y0, class: 'halo' }, bg);
    svgEl('rect', { x: x0, y: y0, width: x1 - x0, height: y1 - y0, class: 'edge' }, bg);
    svgEl('rect', { x: x0, y: y0, width: x1 - x0, height: y1 - y0, class: 'hit' }, bg);
    // 3 and 1+2 below (right-aligned), 4 and 3.4 above; stacked so plates never overlap when the frame is narrow
    const below = b.k === 'n3' || b.k === 'n12', ph = fit ? 17 : 16;
    const ly = b.k === 'n12' ? Math.max(y1 + 6, Y(-5) + ph + 8) : below ? y1 + 6 : b.k === 'n4' && PHONE.matches ? y0 - 2 * ph - 8 : y0 - ph - 6;
    const left = !below || (fit && b.k === 'n3'), y = fit ? Math.max(2, Math.min(H - ph - 2, ly)) : ly;
    const lab = plate(bg, left ? x0 : x1, y, ph, `${fit ? b.short : b.name.toUpperCase()} ${v == null ? '–' : sgn(v)}`, 'tag lab' + (on ? ' on' : ''), left ? 'start' : 'end', 0, W);
    lab.g.dataset.o0 = x0; lab.g.dataset.o1 = x1;
    calls[b.k] = { ...lab, y: y + (ph - 16) / 2 };
    pressable(bg, `${b.name}, ${v == null ? 'no value' : sgn(v) + ' °C'}`, on, () => select('box', b.k));
  }

  // peak callout
  if (peak != null) {
    const pg = svgEl('g', { class: 'peak' }, svg), cx = X(peak), cy = Y(0);
    const py = Math.max(2, Y(5) - 44);
    for (const cls of ['h', 'c']) {
      svgEl('circle', { cx, cy, r: 5, class: cls }, pg);
      [[-10, 0, -6, 0], [6, 0, 10, 0], [0, -10, 0, -6], [0, 6, 0, 10], [0, -10, 0, py + 15 - cy]].forEach(([a, b, c, e]) => svgEl('line', { x1: cx + a, y1: cy + b, x2: cx + c, y2: cy + e, class: cls }, pg));
    }
    plate(pg, cx, py, 15, `PEAK ${sgn(r.row[pi])} °C NEAR ${lonLabel(peak)} · 5°S–5°N WK MEAN${g?.tail ? '' : ' · TINT STOPS AT +3'}`, 'tag', 'middle', 2, W - 2);
  }

  if (isoTags) svg.appendChild(isoTags); // contour tags read over box edges

  // numbered Signal markers where each signal happens
  const mk = svgEl('g', {}, svg);
  for (const [id, k] of [['record_nino34', 'n34'], ['record_nino12', 'n12']]) {
    const c = calls[k], sg = sigById(id);
    if (!c || !sg) continue;
    const mx = Math.min(W - 13, c.x + c.w + 2) - (c.x + c.w + 15 > W ? c.w + 17 : 0), x0 = Math.min(c.x, mx);
    c.g.follow = marker(mk, mx, c.y + 1.5, sg, s.sig);
    c.g.dataset.px = x0; c.g.dataset.pw = Math.max(c.x + c.w, mx + 13) - x0; // clamp plate + marker as one
  }
}

// Marching squares on the blurred field; 2.5px page halo under a 1px ink core; one value tag per level.
function isolines(svg, g, noTags, keepOff = []) {
  const F = isoField(g);
  const LV = [[-1, 'neg', '−1', [205, -19]], [1, '', '+1', [176, 9]], [2, '', '+2', [200, 7.5]],
    ...(g.tail ? [[2.95, 'top', '+3', [222, -7.5]], [4, 'top', '+4', [232, -4]], [5, 'top', '+5', [222, 0]], [6, 'top', '+6', [272, -3]], [7, 'top', '+7', [278, -6]]] : [[2.95, 'top', '+3 CEILING', [222, -7.5]]])];
  const lon = (x) => LON[0] + (x + 0.5) / RES, lat = (y) => LAT[0] - (y + 0.5) / RES;
  // a tag (13 px tall, centred on its point) never sits on a box edge
  const edgeY = BOXES.flatMap((b) => [b.lat[0], b.lat[1]].map((la) => [X(b.lon[0]) - 12, X(b.lon[1]) + 12, Y(la)]));
  const edgeX = BOXES.flatMap((b) => [b.lon[0], b.lon[1]].map((lo) => [Y(b.lat[0]) - 11, Y(b.lat[1]) + 11, X(lo)]));
  const onEdge = ([px, py]) => edgeY.some(([a, b, ey]) => px > a && px < b && Math.abs(py - ey) < 11) || edgeX.some(([a, b, ex]) => py > a && py < b && Math.abs(px - ex) < 17);
  const placed = [...keepOff], clash = ([px, py]) => placed.some(([qx, qy]) => Math.abs(px - qx) < 30 && Math.abs(py - qy) < 16); // tags never stack
  const halos = svgEl('g', { class: 'iso' }, svg), cores = svgEl('g', { class: 'iso' }, svg), tags = svgEl('g', { class: 'isotags' }, svg);
  for (const [lv, cls, txt, [tx, ty]] of LV) {
    let dd = '', best = null, bd = Infinity;
    for (let y = 0; y < GH - 1; y++) for (let x = 0; x < GW - 1; x++) {
      const a = F[y * GW + x], b = F[y * GW + x + 1], c = F[(y + 1) * GW + x + 1], e = F[(y + 1) * GW + x];
      if (Number.isNaN(a + b + c + e)) continue;
      const k = (a > lv) | ((b > lv) << 1) | ((c > lv) << 2) | ((e > lv) << 3);
      if (k === 0 || k === 15) continue;
      const t = (p, q) => (lv - p) / (q - p), Q = [];
      if ((a > lv) !== (b > lv)) Q.push([x + t(a, b), y]);
      if ((b > lv) !== (c > lv)) Q.push([x + 1, y + t(b, c)]);
      if ((e > lv) !== (c > lv)) Q.push([x + t(e, c), y + 1]);
      if ((a > lv) !== (e > lv)) Q.push([x, y + t(a, e)]);
      for (let i = 0; i + 1 < Q.length; i += 2) {
        const [p, q] = [Q[i], Q[i + 1]].map(([u, v]) => [X(lon(u)), Y(lat(v))]);
        dd += `M${p[0].toFixed(1)},${p[1].toFixed(1)}L${q[0].toFixed(1)},${q[1].toFixed(1)}`;
        // ponytail: tag goes on the contour point nearest a fixed basin anchor per level; true longest-run placement if tags collide on other dates
        const dist = (lon(Q[i][0]) - tx) ** 2 + (lat(Q[i][1]) - ty) ** 2;
        if (dist < bd && !onEdge(p) && !clash(p)) { bd = dist; best = p; }
      }
    }
    if (!dd) continue;
    svgEl('path', { d: dd, class: 'h' }, halos); svgEl('path', { d: dd, class: 'c ' + cls }, cores);
    if (best && !noTags) { placed.push(best); plate(tags, best[0], best[1] - 6.5, 13, txt, 'tag', 'middle', 0, W); }
  }
  return tags;
}

// ---------------------------------------------------------------- the wake
const wakeRow = (d) => {
  if (!hov) return null;
  let j = hov.dates.length - 1;
  while (j > 0 && d && hov.dates[j] > d) j--;
  return { j, date: hov.dates[j], row: hov.anom[j] || [] };
};
let WH = 260;
const rowY = (j) => (hov.dates.length - 1 - j) * (WH / hov.dates.length);

function wake(s, d) {
  const cv = $('#pc-wcv', P), svg = $('#pc-wsvg', P), yax = $('#pc-yax', P), plot = $('#pc-plot', P);
  plot.style.width = W + 'px';
  WH = PHONE.matches ? 240 : 260;
  plot.style.height = WH + 'px';
  if (!hov) {
    svg.innerHTML = ''; yax.innerHTML = ''; plot.hidden = true;
    $('.pc-wh .meta', P).textContent = 'no data';
    if (!$('.empty', $('#pc-wake', P))) plot.insertAdjacentHTML('beforebegin', '<p class="empty">Equatorial data could not be loaded.</p>');
    return;
  }
  plot.hidden = false;
  $('#pc-wn', P).textContent = `${hov.dates.length} wk`;
  const dpr = Math.min(2, devicePixelRatio || 1), ny = hov.dates.length, rh = WH / ny;
  cv.style.width = W + 'px'; cv.style.height = WH + 'px';
  cv.width = Math.round(W * dpr); cv.height = Math.round(WH * dpr);
  const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // hatch: missing weeks and columns with no band data, never a value colour
  const pc = document.createElement('canvas'); pc.width = pc.height = 6;
  const pctx = pc.getContext('2d'); pctx.fillStyle = tok('--panel'); pctx.fillRect(0, 0, 6, 6); pctx.strokeStyle = tok('--ink-3'); pctx.lineWidth = 1;
  pctx.beginPath(); pctx.moveTo(0, 6); pctx.lineTo(6, 0); pctx.moveTo(-1, 1); pctx.lineTo(1, -1); pctx.moveTo(5, 7); pctx.lineTo(7, 5); pctx.stroke();
  ctx.fillStyle = ctx.createPattern(pc, 'repeat'); ctx.fillRect(0, 0, W, WH);
  const rgb = rampRGB();
  hov.anom.forEach((row, j) => {
    const y = rowY(j);
    (row || []).forEach((v, i) => {
      const b = binIndex(v); if (b < 0) return;
      const c = rgb[b], lo = hov.lons[i];
      ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
      ctx.fillRect(X(lo - 1), y, X(lo + 1) - X(lo - 1) + 0.6, rh + 0.6);
    });
  });
  // month labels on the y-axis
  yax.innerHTML = hov.dates.map((x, j) => (+x.slice(8) <= 7 ? `<span style="top:${(rowY(j) + rh / 2).toFixed(1)}px">${MON[+x.slice(5, 7) - 1]}${x.slice(5, 7) === '01' ? '<br>' + esc(x.slice(2, 4)) : ''}</span>` : '')).join('');

  svg.innerHTML = '';
  svg.setAttribute('viewBox', `0 0 ${W} ${WH}`);
  svg.style.width = W + 'px'; svg.style.height = WH + 'px';
  svgEl('rect', { x: -0.5, y: -0.5, width: W + 1, height: WH + 1, class: 'frame' }, svg);
  svgEl('line', { x1: X(180), x2: X(180), y1: 0, y2: WH, class: 'dl' }, svg);

  // propagation: +1 °C centroid, four weeks ago → now (same rule as the pipeline)
  const sgP = sigById('propagation');
  if (sgP && ny > 5) {
    const cen = (row) => { let w = 0, a = 0; (row || []).forEach((v, i) => { if (v != null && v >= 1) { w += v; a += hov.lons[i] * v; } }); return w ? a / w : null; };
    const j1 = ny - 1, j0 = ny - 5, c0 = cen(hov.anom[j0]), c1 = cen(hov.anom[j1]);
    if (c0 != null && c1 != null) {
      const ag = svgEl('g', { class: 'arrow' }, svg), x0 = X(c0), x1 = X(c1), y0 = rowY(j0) + rh / 2, y1 = rowY(j1) + rh / 2 + 2;
      const dir = Math.sign(x1 - x0) || 1, hd = `M${x1},${y1} L${x1 - 6 * dir},${y1 + 2} M${x1},${y1} L${x1 - 2 * dir},${y1 + 6}`;
      for (const cls of ['h', 'c']) { svgEl('path', { d: `M${x0},${y0} L${x1},${y1}`, class: cls }, ag); svgEl('path', { d: hd, class: cls }, ag); }
      marker(svg, Math.min(W - 15, Math.max(x0, x1) + 6), (y0 + y1) / 2 - 6, sgP, s.sig);
    }
  }

  // cursor row: wake week nearest the map day
  const r = wakeRow(d), cy = rowY(r.j) + rh / 2;
  svgEl('line', { x1: 0, x2: W, y1: cy, y2: cy, class: 'cur-h' }, svg);
  svgEl('line', { x1: 0, x2: W, y1: cy, y2: cy, class: 'cur' }, svg);
  const fit = P.classList.contains('fit') && PHONE.matches;
  plate(svg, fit ? 2 : W, Math.min(WH - 15, cy + 3), 14, `WK ${fmtD(r.date)}`, 'tag on', fit ? 'start' : 'end', 0, W);

  // box brackets under the wake (staggered); selected one in the cursor colour with its range
  BOXES.forEach((b) => {
    const on = b.k === s.box, yb = WH + (b.k === 'n34' || b.k === 'n12' ? 11 : 3);
    svgEl('path', { d: `M${X(b.lon[0])},${yb} v5 H${X(b.lon[1])} v-5`, class: 'brk' + (on ? ' on' : '') }, svg);
    if (on) {
      const t = svgEl('text', { x: X(b.lon[0]), y: WH + 30, class: 'brt on' }, svg);
      t.textContent = `${b.name.toUpperCase()} · ${lonLabel(b.lon[0])}–${lonLabel(b.lon[1])}`;
      const tw = t.getComputedTextLength(); if (X(b.lon[0]) + tw > W) { t.setAttribute('x', W); t.setAttribute('text-anchor', 'end'); }
    }
  });
  // gradient signal: a dimension line from Niño 4 to Niño 1+2
  const sgG = sigById('gradient');
  if (sgG) {
    const b4 = BOXES.find((b) => b.k === 'n4'), b12 = BOXES.find((b) => b.k === 'n12'), xa = X((b4.lon[0] + b4.lon[1]) / 2), xb = X((b12.lon[0] + b12.lon[1]) / 2), yg = WH + 54;
    const gg = svgEl('g', { class: 'dim' }, svg);
    svgEl('path', { d: `M${xa},${yg - 3} v6 M${xa},${yg} H${xb} M${xb},${yg - 3} v6` }, gg);
    const t = svgEl('text', { x: xa + 4, y: yg + 12 }, gg); t.textContent = 'NIÑO 1+2 − NIÑO 4';
    marker(svg, (xa + xb) / 2 - 6.5, yg - 6.5, sgG, s.sig);
  }
  // markers are buttons; everything else in the wake overlay is decoration
  for (const c of svg.children) if (!c.classList.contains('marker')) c.setAttribute('aria-hidden', 'true');
  focusRect();
}

// keyboard focus cell: redrawn alone, so focus moving in or out never rebuilds the overlay
function focusRect() {
  const svg = $('#pc-wsvg', P), plot = $('#pc-plot', P);
  svg.querySelector('.fc')?.remove();
  if (!hov || !focusCell || document.activeElement !== plot) return;
  const lo = hov.lons[focusCell.i];
  svgEl('rect', { x: X(lo - 1), y: rowY(focusCell.j), width: X(lo + 1) - X(lo - 1), height: WH / hov.dates.length, class: 'fc', 'aria-hidden': 'true' }, svg);
}

function pickCell(i, j) {
  const lo = hov.lons[i], date = hov.dates[j], v = hov.anom[j]?.[i];
  const sel = {
    type: 'cell', id: `${lo}@${date}`, title: `Wake ${lonLabel(lo)} · wk of ${fmtD(date)}`,
    facts: [['Lon', lonLabel(lo)], ['Week', fmtD(date)], ['Value', v == null ? 'missing' : `${sgn(v)} °C`]],
    src: 'OISST v2.1, base 1971–2000',
  };
  set({ sel, sig: null, region: null, ...(dates.includes(date) ? { d: date } : {}) });
}

function wakeEvents() {
  const plot = $('#pc-plot', P);
  const cellAt = (e) => {
    const r = plot.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (!hov || x < 0 || y < 0 || x > W || y > WH) return null;
    const lon = LON[0] + (x / W) * (LON[1] - LON[0]);
    let i = 0; hov.lons.forEach((l, k) => { if (Math.abs(l - lon) < Math.abs(hov.lons[i] - lon)) i = k; });
    if (Math.abs(hov.lons[i] - lon) > 1.5) return null;
    const j = hov.dates.length - 1 - Math.min(hov.dates.length - 1, Math.floor(y / (WH / hov.dates.length)));
    return { i, j };
  };
  plot.addEventListener('click', (e) => { if (e.target.closest('.marker')) return; const c = cellAt(e); if (c) { focusCell = c; pickCell(c.i, c.j); } });
  const redraw = focusRect;
  plot.addEventListener('focus', () => { if (hov && !focusCell) focusCell = { i: Math.floor(hov.lons.length / 2), j: hov.dates.length - 1 }; redraw(); });
  plot.addEventListener('blur', redraw);
  plot.addEventListener('keydown', (e) => {
    if (!hov || !focusCell) return;
    const mv = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (mv) {
      e.preventDefault();
      focusCell = { i: Math.max(0, Math.min(hov.lons.length - 1, focusCell.i + mv[0])), j: Math.max(0, Math.min(hov.dates.length - 1, focusCell.j + mv[1])) };
      const v = hov.anom[focusCell.j]?.[focusCell.i];
      plot.setAttribute('aria-label', `${lonLabel(hov.lons[focusCell.i])}, week of ${fmtD(hov.dates[focusCell.j])}, ${v == null ? 'missing' : sgn(v) + ' °C'}. Enter selects.`);
      redraw();
    } else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickCell(focusCell.i, focusCell.j); }
  });
}

// ---------------------------------------------------------------- legend cartouche
// No OISST day: 14 map cells to the +3 ceiling, a gap, then the tail (b13–b15) used only by indices, the wake and Signals.
// With OISST: b0–b12 from MUR, a gap marking the source change, then b13–b15 drawn on the map. Colours via CSS vars, so a theme flip needs no redraw.
let legendTail = null;
function legend(tail) {
  if (legendTail === tail) return;
  legendTail = tail;
  const cell = (i) => `<i style="background:var(--b${i})"></i>`;
  const lab = [[-3, 1], [-2, 3], [-1, 5], [0, 7], [1, 9], [2, 11]].map(([v, k]) => `<span style="left:calc(var(--cw) * ${k})">${v > 0 ? '+' + v : v < 0 ? '−' + -v : '0'}</span>`).join('');
  if (tail) {
    const at = (k, px) => `left:calc(var(--cw) * ${k} + ${px}px)`;
    $('#pc-cart', P).innerHTML = `<div class="hd"><span class="lbl">SST anomaly °C</span><span class="lbl">≥+3 · NOAA OISST 1°</span></div>
      <div class="row">${Array.from({ length: 13 }, (_, i) => cell(i)).join('')}<span class="gap"></span>${[13, 14, 15].map((i) => cell(i).replace('<i', '<i class="t"')).join('')}</div>
      <div class="tk">${lab}<span style="${at(13, 5)}">+3</span><span style="${at(14, 16)}">+4</span><span style="${at(15, 22)}">≥+5</span></div>`;
    return;
  }
  $('#pc-cart', P).innerHTML = `<div class="hd"><span class="lbl">SST anomaly °C</span><span class="lbl">Tail · indices &amp; wake</span></div>
    <div class="row">${Array.from({ length: 14 }, (_, i) => cell(i)).join('')}<b class="ceil-t" aria-hidden="true"></b><span class="gap"></span>${[13, 14, 15].map(cell).join('')}</div>
    <div class="tk">${lab}<span class="ceil" style="left:calc(var(--cw) * 13)">+3</span><span class="sub" style="left:calc(var(--cw) * 13)">MAP CEILING</span><span style="left:calc(var(--cw) * 14 + 10px + var(--cw))">+4</span><span style="left:calc(var(--cw) * 14 + 10px + var(--cw) * 2)">+5</span></div>`;
}
