import { d3, L, REDUCE, COARSE, $, color, inkX, ink, parseDay, parseMonth, fmtDay, fmtShort, fmtMonth, fmtTime, sgn, esc, empty, onResize, cap, latestRow, lonLabel, ribbon, legend } from './core.js';

// ---------------------------------------------------------------- headline, number block, stats
export function statePanel(ix) {
  const el = $('#state');
  const state = ix?.state;
  if (!state) { $('#now-dek').textContent = ''; return empty(el, 'The current ENSO state could not be loaded.'); }
  const daily = ix.daily || [];
  const ph = state.phase || 'Neutral';
  const v = state.nino34, tr = state.trend30d;
  const onDate = parseDay(state.nino34_date || '');
  const soiD = parseMonth(state.soi_date || '');
  const upd = ix.updated ? new Date(ix.updated) : null;

  // H1 from data only
  const h1 = $('#now-h');
  const going = tr == null ? '' : tr > 0.1 ? 'still strengthening' : tr < -0.1 ? 'now weakening' : 'holding steady';
  if (ph === 'El Niño' || ph === 'La Niña') {
    h1.innerHTML = `A <em style="color:${v == null ? 'inherit' : ink(v)}">${esc(state.strength || '')}</em> ${esc(ph)}${going ? `, <span class="h1-going">${esc(going)}</span>` : ''}`;
  } else {
    h1.textContent = 'Neutral conditions in the tropical Pacific';
  }
  $('#now-kicker').textContent = `01 · Pacific now${onDate ? ` · week of ${fmtDay(onDate)}` : ''}`;
  const word = tr == null ? '' : Math.abs(tr) < 0.1 ? ', little changed' : tr > 0 ? ', up' : ', down';
  $('#now-dek').innerHTML = `Sea surface temperature in the Niño 3.4 region of the equatorial Pacific is <b>${sgn(v)} °C</b> from normal${word}${tr != null && Math.abs(tr) >= 0.1 ? ` ${Math.abs(tr).toFixed(1)} °C` : ''}${tr != null ? ' over about 30 days' : ''}.<span class="dek-def"> Beyond +0.5 °C sustained, that is El Niño; beyond +2.0 °C, very strong.</span>`;

  const meterX = (x) => `${((Math.max(-3, Math.min(3, x)) + 3) / 6) * 100}%`;
  const ang = tr == null ? 0 : -Math.max(-60, Math.min(60, tr * 120));
  el.innerHTML = `
    <p class="eyebrow">Niño 3.4 anomaly${onDate ? ` · week of ${fmtShort(onDate)}` : ''}</p>
    <p class="bn-val" style="color:${v == null ? 'inherit' : ink(v)}"><span id="bn-num">${sgn(v)}</span><small>°C</small></p>
    <div class="meter" role="img" aria-label="Niño 3.4 anomaly ${sgn(v)} °C on a scale from −3 (La Niña) to +3 (El Niño)">
      <div class="meter-bar"></div>
      ${[-2, -1.5, -1, -0.5, 0.5, 1, 1.5, 2].map((x) => `<i class="tick" style="left:${meterX(x)}"></i>`).join('')}
      ${v != null ? `<b class="meter-dot" style="left:${meterX(v)};background:${ink(v)}"></b>` : ''}
      <span class="m-l">La Niña</span><span class="m-c">${esc(ph)}${state.strength ? ` · ${esc(state.strength)}` : ''}</span><span class="m-r">El Niño</span>
    </div>
    ${tr != null ? `<p class="trend"><svg viewBox="0 0 24 24" aria-hidden="true" style="transform:rotate(${ang}deg)"><path d="M3 12h15M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg><span>${sgn(tr)} °C over ~30 days</span></p>` : ''}`;
  if (!REDUCE && v != null) {
    d3.select('#bn-num').transition().duration(1400).ease(d3.easeCubicOut)
      .tween('text', function () { const i = d3.interpolateNumber(0, v); return (t) => { this.textContent = sgn(i(t)); }; });
  }

  // Stat strip
  const last = daily.at(-1);
  const tile = (label, sub, val, c) => `<div class="stat"><dt>${label}${sub ? `<small>${sub}</small>` : ''}</dt><dd style="color:${c}">${val}</dd></div>`;
  const inkOr = (x, f = ink) => (x == null ? 'inherit' : f(x));
  $('#stats').innerHTML = `<dl class="stats">
    ${tile('ONI', esc(state.oni_season || '3-month'), sgn(state.oni_latest, 2), inkOr(state.oni_latest))}
    ${last ? tile('Niño 1+2', 'far east', `${sgn(last.nino12)}`, inkOr(last.nino12)) : ''}
    ${last ? tile('Niño 4', 'west', `${sgn(last.nino4)}`, inkOr(last.nino4)) : ''}
    ${tile('SOI', soiD ? fmtMonth(soiD) : 'monthly', sgn(state.soi_latest), inkOr(state.soi_latest, (x) => ink(-x)))}
  </dl><div class="spark-wrap"><p class="eyebrow">Niño 3.4 · 2 years</p><div id="spark"></div></div>`;
  sparkline($('#spark'), daily);
  $('#updated').textContent = `Updated ${upd ? `${fmtDay(upd)}, ${fmtTime(upd)} UTC` : '–'}`;

  // Masthead pill: visible once the big number has scrolled away.
  const pill = $('#now-pill');
  pill.innerHTML = `<i style="background:${inkOr(v)}"></i>${esc(ph)} · <b>${sgn(v)} °C</b>`;
  pill.setAttribute('aria-label', `Current state: ${ph}, Niño 3.4 ${sgn(v)} °C. Back to top.`);
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([e]) => pill.classList.toggle('on', !e.isIntersecting && e.boundingClientRect.top < 0)).observe($('.bn-val'));
  } else pill.classList.add('on');
}

function sparkline(el, rows) {
  const parsed = rows.map((d) => ({ t: parseDay(d.date), v: d.nino34 })).filter((d) => d.t && d.v != null);
  if (parsed.length < 3) return;
  const end = parsed.at(-1).t, data = parsed.filter((d) => d.t >= d3.utcYear.offset(end, -2));
  const W = 180, H = 44, x = d3.scaleUtc(d3.extent(data, (d) => d.t), [2, W - 6]), y = d3.scaleLinear(d3.extent([...data.map((d) => d.v), 0]), [H - 3, 4]);
  const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('class', 'spark').attr('role', 'img')
    .attr('aria-label', `Niño 3.4 over the last two years, from ${sgn(data[0].v)} to ${sgn(data.at(-1).v)} °C`);
  const id = `sp${Math.random().toString(36).slice(2, 7)}`;
  const g = svg.append('defs').append('linearGradient').attr('id', id).attr('gradientUnits', 'userSpaceOnUse').attr('x1', 0).attr('x2', 0).attr('y1', y(3)).attr('y2', y(-3));
  g.selectAll('stop').data(d3.range(0, 1.0001, 0.1)).join('stop').attr('offset', (t) => t).attr('stop-color', (t) => ink(3 - 6 * t));
  svg.append('line').attr('x1', 0).attr('x2', W).attr('y1', y(0)).attr('y2', y(0)).attr('class', 'zero');
  svg.append('path').attr('d', d3.line().x((d) => x(d.t)).y((d) => y(d.v))(data)).attr('fill', 'none').attr('stroke', `url(#${id})`).attr('stroke-width', 1.8);
  svg.append('circle').attr('cx', x(end)).attr('cy', y(data.at(-1).v)).attr('r', 3).attr('fill', ink(data.at(-1).v));
}

// ---------------------------------------------------------------- signals strip under the headline
export function signalStrip(sig) {
  const el = $('#sig-strip');
  const top = (sig?.signals || []).filter((s) => s.severity === 'major' && s.id !== 'phase').slice(0, 3);
  if (!top.length) { el.hidden = true; return; }
  el.innerHTML = `<span class="sig-strip-l">Signals</span>${top.map((s) => `<a href="#signals">${esc(s.title)}</a>`).join('')}`;
  el.hidden = false;
}

// ---------------------------------------------------------------- equator ribbon, labelled (hero caption)
// When the map is up, the strip is laid out in the map's own longitudes, so its ticks sit under the same meridians.
let lonX = null;
let alignRibbon = () => {};
export function heroRibbon(hov) {
  const wrap = $('#eq-ribbon');
  const r = latestRow(hov);
  if (!r) { wrap.hidden = true; return; }
  let mi = 0;
  r.row.forEach((v, j) => { if (v != null && (r.row[mi] == null || v > r.row[mi])) mi = j; });
  const lons = hov.lons, lo = lons[0] - 1, hi = lons.at(-1) + 1, pct = (l) => `${((l - lo) / (hi - lo)) * 100}%`;
  wrap.setAttribute('aria-label', `Sea surface temperature anomaly along the equator, ${lonLabel(lo)} to ${lonLabel(hi)}, ${r.date ? fmtDay(r.date) : 'latest'}. Warmest ${sgn(r.row[mi])} °C near ${lonLabel(lons[mi])}.`);
  wrap.innerHTML = `<p class="eyebrow">Along the equator${r.date ? `, ${fmtShort(r.date)}` : ''} · ${lonLabel(lo)} → ${lonLabel(hi)}</p>
    <div class="eq-bar"><canvas class="ribbon" aria-hidden="true"></canvas>
      ${[180, 240].map((l) => `<span class="eq-t" style="left:${pct(l)}">${lonLabel(l)}</span>`).join('')}
      <span class="eq-max" style="left:${pct(lons[mi])};color:${inkX(r.row[mi])}">${sgn(r.row[mi])}°</span>
    </div>`;
  const bar = $('.eq-bar', wrap);
  alignRibbon = () => {
    if (!lonX) return;
    const a = lonX(lo), b = lonX(hi);
    wrap.classList.add('aligned');
    bar.style.marginLeft = `${a}px`; bar.style.width = `${b - a}px`;
  };
  alignRibbon();
  ribbon($('canvas', wrap));
}

// ---------------------------------------------------------------- hero map
const NINO_BOXES = [
  { key: 'nino4', name: 'Niño 4', b: [[-5, 160], [5, 210]], at: [5, 185], pos: 'above' },
  { key: 'nino34', name: 'Niño 3.4', b: [[-5, 190], [5, 240]], at: [-5, 215], pos: 'below' },
  { key: 'nino3', name: 'Niño 3', b: [[-5, 210], [5, 270]], at: [5, 255], pos: 'above' },
  { key: 'nino12', name: 'Niño 1+2', b: [[-10, 270], [0, 280]], at: [-10, 275], pos: 'below' },
];

// GIBS GHRSST anomaly palette: 62 classes of 0.1 °C from <−3 to ≥+3. Tiles are repainted with our scale.
const GIBS_RGB = '107,0,219 116,0,214 127,0,211 137,0,207 150,0,202 145,9,204 127,26,209 96,49,220 65,75,230 34,100,241 8,124,251 0,148,255 0,174,255 0,202,255 0,227,255 3,248,250 24,252,229 47,255,206 71,255,182 96,255,158 118,255,140 136,255,132 151,255,139 164,255,145 177,255,152 189,254,158 191,244,163 191,232,169 191,219,176 191,208,182 194,202,184 202,202,183 213,213,172 226,226,162 237,237,152 249,248,141 255,246,121 255,234,94 255,222,67 255,208,37 255,194,9 255,182,1 255,170,0 255,157,0 255,145,0 255,130,0 255,113,0 255,89,0 255,61,0 255,33,0 254,9,0 249,1,19 243,0,45 236,0,74 230,0,103 222,0,125 211,0,133 191,0,104 171,0,72 154,0,44 136,0,15 128,0,0'
  .split(' ').map((s, i) => { const [r, g, b] = s.split(',').map(Number); const c = d3.rgb(color(-3.05 + 0.1 * i)); return { r, g, b, out: [c.r, c.g, c.b] }; });
const LUT = new Map(GIBS_RGB.map((e) => [(e.r << 16) | (e.g << 8) | e.b, e.out]));
function recolor(px) {
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] === 0) continue;
    const k = (px[i] << 16) | (px[i + 1] << 8) | px[i + 2];
    let c = LUT.get(k);
    if (!c) { // nearest palette entry, cached
      let best = Infinity;
      for (const e of GIBS_RGB) { const d = (e.r - px[i]) ** 2 + (e.g - px[i + 1]) ** 2 + (e.b - px[i + 2]) ** 2; if (d < best) { best = d; c = e.out; } }
      LUT.set(k, c);
    }
    px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; px[i + 3] = 255;
  }
}

// Tile bytes: bounded LRU of PNG blobs (small) plus de-duplicated in-flight requests.
// ponytail: blob cache keeps decode+recolor (~1 ms/tile) on every show; cache canvases if that ever shows up in profiles.
const blobs = new Map(), inflight = new Map();
const isAbort = (e) => e?.name === 'AbortError';
function getBlob(url, signal) {
  if (blobs.has(url)) { const b = blobs.get(url); blobs.delete(url); blobs.set(url, b); return Promise.resolve(b); }
  if (inflight.has(url)) return inflight.get(url);
  const p = fetch(url, { signal })
    .then((r) => { if (!r.ok) throw new Error(`tile ${r.status}`); return r.blob(); })
    .then((b) => { blobs.set(url, b); if (blobs.size > 1200) blobs.delete(blobs.keys().next().value); return b; })
    .finally(() => inflight.delete(url));
  inflight.set(url, p);
  return p;
}

// Every second available day (listed by the pipeline), anchored on the latest.
function availableDates(layer) {
  const days = layer.available_dates?.length ? layer.available_dates : [layer.latest_date || 'default'];
  return days.filter((_, i) => (days.length - 1 - i) % 2 === 0);
}

// Night-lights Earth plus coastlines, both from NASA GIBS (no key).
function basemap(map) {
  const gibs = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best';
  L.tileLayer(`${gibs}/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png`, { maxNativeZoom: 8, maxZoom: 8, attribution: 'NASA GIBS', className: 'base-tiles' }).addTo(map);
  map.createPane('coast').style.zIndex = 380;
  map.getPane('coast').style.pointerEvents = 'none';
  L.tileLayer(`${gibs}/Coastlines_15m/default/default/GoogleMapsCompatible_Level13/{z}/{y}/{x}.png`, { pane: 'coast', maxZoom: 8, opacity: 0.35, className: 'base-tiles' }).addTo(map);
}

export function heroMap(meta, weeklyP) {
  const el = $('#hero-map');
  if (!L) return empty(el, 'The map library could not be loaded.');
  const layerCfg = meta?.map?.sst_anomaly_layer;
  if (!layerCfg?.url_template) return empty(el, 'The Pacific map could not be drawn.');
  legend($('#legend-hero'), { width: 230 });
  $('#legend-hero').insertAdjacentHTML('beforeend', '<p class="lg-note">Colours top out at +3 °C (map limit); box labels give full values.</p>');
  const bounds = () => (el.clientWidth < 600 ? [[-25, 130], [25, 285]] : [[-35, 120], [35, 290]]);
  const map = L.map(el, {
    zoomSnap: 0.25, scrollWheelZoom: false, minZoom: 1, maxZoom: 7, worldCopyJump: false,
    dragging: !COARSE, touchZoom: !COARSE, tap: !COARSE, doubleClickZoom: !COARSE, zoomControl: !COARSE,
  });
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  map.fitBounds(bounds());
  lonX = (lon) => map.latLngToContainerPoint([0, lon]).x;
  alignRibbon();
  basemap(map);
  map.createPane('sst').style.zIndex = 250;

  const SST = L.GridLayer.extend({
    createTile(c, done) {
      const cv = document.createElement('canvas');
      cv.width = cv.height = 256;
      const ac = new AbortController();
      cv._ac = ac;
      const url = tileUrl(this.options.date, c.z, c.x, c.y);
      // a tile can inherit an in-flight request that another layer just aborted: retry once on the next tick
      const get = () => getBlob(url, ac.signal).catch((e) => { if (isAbort(e) && !ac.signal.aborted) return new Promise((r) => setTimeout(r)).then(() => getBlob(url, ac.signal)); throw e; });
      get()
        .then((b) => createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }))
        .then((bm) => {
          const ctx = cv.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(bm, 0, 0, 256, 256);
          const im = ctx.getImageData(0, 0, 256, 256);
          recolor(im.data);
          ctx.putImageData(im, 0, 0);
          done(null, cv);
        })
        .catch((e) => { if (!isAbort(e)) done(e, cv); });
      return cv;
    },
    onRemove(m) {
      for (const k in this._tiles) this._tiles[k].el._ac?.abort();
      L.GridLayer.prototype.onRemove.call(this, m);
    },
  });
  const tileUrl = (date, z, x, y) => layerCfg.url_template.replace('{date}', date).replace('{z}', z).replace('{y}', y).replace('{x}', ((x % 2 ** z) + 2 ** z) % 2 ** z);

  // Niño boxes + live labels
  let weekly = [];
  const labels = NINO_BOXES.map((bx) => {
    L.rectangle(bx.b, { color: '#fff', weight: 1.2, opacity: 0.85, dashArray: '4 3', fill: false, interactive: false }).addTo(map);
    return { bx, m: L.marker(bx.at, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'box-label-wrap', html: '', iconSize: null }) }).addTo(map) };
  });
  const weekAt = (dateStr) => {
    if (!weekly.length) return null;
    if (dateStr === 'default') return weekly.at(-1);
    const i = d3.bisector((d) => d.t).right(weekly, parseDay(dateStr)) - 1;
    return weekly[Math.max(0, i)];
  };
  const note = $('#map-note');
  let noteDate = null;
  function setLabels(dateStr) {
    noteDate = dateStr;
    const wk = weekAt(dateStr);
    const W = el.clientWidth;
    for (const { bx, m } of labels) {
      const v = wk?.[bx.key];
      const fg = v != null && Math.abs(v) > 1.6 ? '#fff' : '#0b1620';
      const end = map.latLngToContainerPoint(bx.at).x > W - 90;
      m.setLatLng(end && bx.key === 'nino12' ? [-14, 280] : bx.at);
      m.setIcon(L.divIcon({
        className: 'box-label-wrap', iconSize: null,
        html: `<div class="box-label ${bx.pos}${end ? ' end' : ''}"><span class="bn">${bx.name}</span><span class="bv" style="background:${v == null ? '#334' : color(v)};color:${fg}">${v == null ? '–' : `${sgn(v)}°`}</span></div>`,
      }));
    }
    note.textContent = wk ? `, week of ${fmtDay(wk.t)} (weekly averages lag the daily map).` : weeklyDone ? '. Weekly box values are unavailable.' : ' (loading).';
  }
  let weeklyDone = false;
  weeklyP.then((ix) => {
    weeklyDone = true;
    weekly = (ix?.daily || []).map((d) => ({ ...d, t: parseDay(d.date) })).filter((d) => d.t).sort((a, b) => a.t - b.t);
    setLabels(noteDate ?? frames[idx]);
  });

  const frames = availableDates(layerCfg);
  const scrub = $('#scrub'), out = $('#map-date'), play = $('#play'), latestBtn = $('#map-latest');
  const controls = $('.map-controls'), loading = $('#map-loading');
  const label = (d) => (d === 'default' ? 'latest available' : fmtDay(parseDay(d)));
  const playLabel = frames.length > 1 ? `Play the last ${Math.round((parseDay(frames.at(-1)) - parseDay(frames[0])) / 864e5)} days` : 'Play';
  let cur = null, pending = null, idx = frames.length - 1, playing = false, timer = null, loadT = null, shownAt = 0;

  function setUI(i) {
    idx = i;
    const date = frames[i];
    scrub.value = i;
    scrub.style.setProperty('--p', `${frames.length > 1 ? (i / (frames.length - 1)) * 100 : 100}%`);
    scrub.setAttribute('aria-valuetext', label(date));
    out.textContent = label(date);
    latestBtn.disabled = i === frames.length - 1;
    setLabels(date);
  }

  function viewCoords() {
    const src = cur || pending;
    return src ? Object.values(src._tiles || {}).map((t) => t.coords) : [];
  }
  function prefetch(i) {
    const d = frames[i];
    if (d == null) return Promise.resolve();
    return Promise.allSettled(viewCoords().map((c) => getBlob(tileUrl(d, c.z, c.x, c.y))));
  }

  function load(i) {
    const date = frames[i];
    if (pending?.options.date === date || (!pending && cur?.options.date === date)) return;
    if (pending) map.removeLayer(pending);
    const lyr = new SST({ date, pane: 'sst', tileSize: 256, maxNativeZoom: layerCfg.max_native_zoom || 6, opacity: cur ? 0 : 1, className: 'sst-layer' });
    pending = lyr;
    let errors = 0, started = 0, finished = 0;
    controls.classList.add('is-loading');
    clearTimeout(loadT);
    loadT = setTimeout(() => { if (pending === lyr) loading.hidden = false; }, 400);
    const prog = () => { loading.textContent = `Loading sea temperatures… ${finished}/${started}`; };
    lyr.on('tileloadstart', () => { started++; prog(); });
    lyr.on('tileload', () => { finished++; prog(); });
    lyr.on('tileerror', () => { finished++; errors++; prog(); });
    lyr.on('load', () => {
      if (pending !== lyr) return;
      pending = null;
      clearTimeout(loadT); loading.hidden = true; controls.classList.remove('is-loading');
      lyr.setOpacity(1);
      const old = cur;
      cur = lyr;
      if (old) setTimeout(() => map.removeLayer(old), REDUCE ? 0 : 280);
      if (errors) note.textContent = `. Some imagery is missing for ${label(date)}.`;
      shownAt = performance.now();
      if (playing) {
        const last = idx >= frames.length - 1, nxt = last ? 0 : idx + 1;
        const ready = prefetch(nxt);
        prefetch(nxt + 1 < frames.length ? nxt + 1 : 0);
        Promise.all([ready, new Promise((r) => { timer = setTimeout(r, last ? 1400 : 260); })]).then(() => { if (playing) show(nxt); });
      }
    });
    lyr.addTo(map);
  }
  function show(i) { setUI(i); load(i); }

  scrub.max = frames.length - 1;
  scrub.disabled = frames.length < 2;
  play.disabled = frames.length < 2;
  play.setAttribute('aria-label', playLabel);
  let deb = null;
  scrub.addEventListener('input', () => { stop(); setUI(+scrub.value); clearTimeout(deb); deb = setTimeout(() => load(idx), 150); });
  latestBtn.addEventListener('click', () => { stop(); show(frames.length - 1); });
  function stop() {
    if (!playing) return;
    playing = false; clearTimeout(timer);
    play.setAttribute('aria-pressed', 'false'); play.setAttribute('aria-label', playLabel);
  }
  play.addEventListener('click', () => {
    if (playing) return stop();
    playing = true;
    play.setAttribute('aria-pressed', 'true'); play.setAttribute('aria-label', 'Pause');
    show(idx >= frames.length - 1 ? 0 : idx + 1);
  });
  if ('IntersectionObserver' in window) new IntersectionObserver(([e]) => { if (!e.isIntersecting) stop(); }).observe(el);
  onResize(el, () => { map.invalidateSize(); map.fitBounds(bounds()); setLabels(frames[idx]); alignRibbon(); });
  map.on('zoomend moveend', () => setLabels(frames[idx]));
  map.on('move zoom', () => alignRibbon());
  show(idx);
}
