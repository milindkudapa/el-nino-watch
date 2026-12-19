// Impacts: typical El Niño teleconnection regions on a Pacific-centred equal-area world map.
// Season and sector filters live in the control bar (app.js); this panel only reads state.season / state.sector.
import * as d3 from 'https://cdn.jsdelivr.net/npm/d3@7.9.0/+esm';
import { $, esc, empty, data, svgEl, redrawOn, box as boxOf } from './core.js';
import { get, set, select } from './state.js';

const EFFECTS = ['dry', 'wet', 'warm', 'cool'];
const WORD = { dry: 'Drier', wet: 'Wetter', warm: 'Warmer', cool: 'Cooler' };
const SEASON_OF_MONTH = ['DJF', 'DJF', 'MAM', 'MAM', 'MAM', 'JJA', 'JJA', 'JJA', 'SON', 'SON', 'SON', 'DJF'];
// Short map labels (UI copy only; the list and Selection carry the full name).
const SHORT = {
  peru_ecuador_coast: 'Peru–Ecuador coast', central_chile: 'Central Chile', se_south_america: 'SE South America', ne_brazil: 'NE Brazil',
  northern_south_america: 'N South America', central_america_caribbean: 'Central America', us_gulf_southeast: 'US Gulf & SE',
  sw_us_north_mexico: 'SW US & N Mexico', nw_north_america: 'NW North America', northern_us_canada_prairies: 'N US & Prairies',
  southern_africa: 'Southern Africa', east_africa: 'East Africa', ethiopian_highlands: 'Ethiopian highlands', sahel: 'Sahel', india: 'India',
  se_india_sri_lanka: 'SE India & Sri Lanka', mainland_se_asia: 'Mainland SE Asia', indonesia: 'Indonesia', philippines: 'Philippines',
  southern_china: 'Southern China', eastern_australia: 'Eastern Australia', sw_pacific_islands: 'SW Pacific islands',
  central_pacific_islands: 'Central Pacific islands', hawaii: 'Hawaii', northern_europe: 'Northern Europe', west_antarctica: 'West Antarctica',
};
const short = (r) => SHORT[r.id] || String(r.name || '').split(/[(,]/)[0].trim();
const KM_PER_DEG = 111.2;
// Equal Earth centred on 150°E: Pacific-centred with the seam in the mid-Atlantic, so no region circle is cut in two.
const ROTATE = [-150, 0];

export async function mount(el) {
  el.innerHTML = `<div class="ph"><h2>Impacts</h2><span class="meta"></span></div>
    <div class="pb"><div class="im-grid">
      <figure class="im-map"><div class="im-svg"></div><figcaption class="im-cred"></figcaption></figure>
      <div class="im-side"><ul class="im-key" aria-label="Symbol key"></ul><div class="im-list" role="list" aria-label="Regions"></div></div>
    </div></div>`;
  const [imp, ix] = await Promise.all([data.imp, data.ix]);
  const regions = (imp?.regions || []).filter((r) => r && typeof r.id === 'string' && Number.isFinite(r.lat) && Number.isFinite(r.lon));
  if (!regions.length) return empty($('.pb', el), 'Impact regions could not be loaded.');

  const meta = $('.ph .meta', el), mapEl = $('.im-svg', el), keyEl = $('.im-key', el), listEl = $('.im-list', el);
  $('.im-cred', el).textContent = `${imp.about || ''} Land: Natural Earth 1:110m.`.trim();
  const shapes = new Map(regions.map((r) => [r.id, d3.geoCircle().center([r.lon, r.lat]).radius((r.radius_km || 300) / KM_PER_DEG)()]));

  // Season defaults once per load to the linked region's season, else the data date's, unless the URL named one; 'All' (season=all) shows every season.
  let seeded = new URLSearchParams(location.search).has('season');
  const dataDate = ix?.state?.nino34_date || get().d;

  let atlas; // undefined = loading, null = failed
  const draw = (s) => {
    if (!seeded && s.view === 'impacts') {
      seeded = true;
      const sea = regions.find((r) => r.id === s.region)?.season || (dataDate && SEASON_OF_MONTH[+String(dataDate).slice(5, 7) - 1]);
      if (!s.season && sea) return set({ season: sea }); // redraw follows from the season change
    }
    const allS = !s.season || s.season === 'all';
    const match = (r) => (allS || r.season === s.season) && (!s.sector || (r.sectors || []).includes(s.sector));
    const shown = EFFECTS.concat([...new Set(regions.map((r) => r.effect))].filter((e) => !EFFECTS.includes(e)))
      .flatMap((e) => regions.filter((r) => r.effect === e && match(r)).sort((a, b) => b.radius_km - a.radius_km));
    const num = new Map(shown.map((r, i) => [r.id, i + 1]));
    meta.textContent = `${shown.length} of ${regions.length} regions · ${allS ? 'all seasons' : s.season}${s.sector ? ` · ${s.sector}` : ''} · typical patterns, not forecasts`;
    drawKey(keyEl, shown);
    drawList(listEl, shown, num, s);
    if (atlas === undefined) return empty(mapEl, 'Loading world map.');
    if (atlas === null) return empty(mapEl, 'The world map could not be loaded. The region list still works.');
    drawMap(mapEl, atlas, regions, shapes, match, num, s);
  };

  listEl.addEventListener('click', (e) => { const b = e.target.closest('button[data-id]'); if (b) select('region', b.dataset.id); });
  redrawOn(el, draw, ['region', 'season', 'sector', 'pin', 'box']);

  Promise.all([d3.json('https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/land-110m.json'), import('https://cdn.jsdelivr.net/npm/topojson-client@3.1.0/+esm')])
    .then(([topo, tj]) => tj.feature(topo, topo.objects.land))
    .catch((e) => { console.warn('impacts atlas', e); return null; })
    .then((land) => { atlas = land; if (!el.closest('[hidden]') && el.clientWidth) draw(get()); });
}

// Symbol for one effect, shared by the key and the map so both read the same.
function symbol(parent, effect, cx, cy, r, cls = '') {
  const g = svgEl('g', { class: `rg rg-${esc(effect)} ${cls}` }, parent);
  svgEl('circle', { cx, cy, r }, g);
  if (effect === 'warm') svgEl('circle', { class: 'dot', cx, cy, r: Math.max(1.6, Math.min(3, r / 4)) }, g);
  return g;
}

function drawKey(el, shown) {
  el.innerHTML = '';
  for (const e of EFFECTS) {
    const li = document.createElement('li');
    const svg = svgEl('svg', { width: 14, height: 14, viewBox: '0 0 14 14', 'aria-hidden': 'true' }, li);
    symbol(svg, e, 7, 7, 5.5);
    li.insertAdjacentHTML('beforeend', `<span>${WORD[e]}</span><span class="num">${shown.filter((r) => r.effect === e).length}</span>`);
    el.appendChild(li);
  }
}

function drawList(el, shown, num, s) {
  if (!shown.length) return empty(el, 'No regions match this season and sector.');
  const groups = [...new Set(shown.map((r) => r.effect))].map((e) => [e, shown.filter((r) => r.effect === e)]);
  const focus = document.activeElement?.closest?.('.im-list') && document.activeElement.dataset.id;
  el.innerHTML = groups.map(([e, rs]) => `<div class="im-grp" role="listitem"><h3 class="lbl">${esc(WORD[e] || e)} · ${rs.length}</h3><ul>${rs.map((r) => {
    const pin = `region:${r.id}@${r.season}`, on = r.id === s.region;
    return `<li class="row-h${on ? ' on' : ''}"><button type="button" class="im-row" data-id="${esc(r.id)}" aria-pressed="${on}">
      <span class="n num" aria-hidden="true">${num.get(r.id)}</span><span class="nm">${esc(r.name)}</span><span class="ss num">${esc(r.season)}</span></button><button type="button" class="pin" data-pin="${esc(pin)}" aria-pressed="${s.pin.includes(pin)}" aria-label="Pin ${esc(r.name)}">+</button></li>`;
  }).join('')}</ul></div>`).join('');
  if (focus) el.querySelector(`button[data-id="${CSS.escape(focus)}"]`)?.focus();
}

function drawMap(el, land, regions, shapes, match, num, s) {
  const W = Math.max(280, el.clientWidth), sphere = { type: 'Sphere' };
  const proj = d3.geoEqualEarth().rotate(ROTATE).fitWidth(W - 2, sphere);
  const H = Math.ceil(d3.geoPath(proj).bounds(sphere)[1][1]) + 2;
  proj.translate([proj.translate()[0] + 1, proj.translate()[1] + 1]);
  const path = d3.geoPath(proj);
  const narrow = W < 560;

  el.innerHTML = '';
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img',
    'aria-label': `World map, equal-area projection centred on the Pacific, with ${num.size} typical El Niño impact regions. The list gives every region.` }, el);
  const defs = svgEl('defs', {}, svg);
  for (const [id, cls] of [['im-hatch', 'h'], ['im-hatch-on', 'h on']]) {
    const p = svgEl('pattern', { id, patternUnits: 'userSpaceOnUse', width: 5, height: 5, patternTransform: 'rotate(45)' }, defs);
    svgEl('line', { class: cls, x1: 0, y1: 0, x2: 0, y2: 5 }, p);
  }
  svgEl('path', { class: 'sea', d: path(sphere) }, svg);
  svgEl('path', { class: 'grat', d: path(d3.geoGraticule().step([30, 30])()) }, svg);
  svgEl('path', { class: 'land', d: path(land) }, svg);
  svgEl('path', { class: 'eq', d: path({ type: 'LineString', coordinates: [[-29.9, 0], [90, 0], [210, 0], [329.9, 0]] }) }, svg);
  // The selected Niño box, so the cause sits on the same sheet as its effects.
  const b = boxOf(s.box), [[x0, y0], [x1, y1]] = [proj([b.lon[0], b.lat[0]]), proj([b.lon[1], b.lat[1]])];
  const nb = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
  svgEl('rect', { class: 'nbox', x: nb.x, y: nb.y, width: nb.w, height: nb.h }, svg);
  const nbl = narrow ? null : svgEl('text', { class: 'nlab', x: nb.x + nb.w, y: nb.y + nb.h + 10, 'text-anchor': 'end' }, svg);
  if (nbl) nbl.textContent = b.name.toUpperCase();

  // Regions: largest first so small ones stay on top and clickable; filtered-out ones fade to outlines; selection drawn last.
  const gReg = svgEl('g', { class: 'regs' }, svg);
  const live = (r) => match(r) || r.id === s.region;
  const order = [...regions].sort((a, b) => (a.id === s.region) - (b.id === s.region) || live(a) - live(b) || b.radius_km - a.radius_km);
  const geo = new Map();
  for (const r of order) {
    const c = proj([r.lon, r.lat]), n = proj([r.lon, Math.min(89, r.lat + r.radius_km / KM_PER_DEG)]);
    geo.set(r.id, { x: c[0], y: c[1], r: Math.max(4, Math.hypot(n[0] - c[0], n[1] - c[1])) });
    const g = svgEl('g', { class: `rg rg-${esc(r.effect)}${live(r) ? '' : ' off'}${r.id === s.region ? ' on' : ''}` }, gReg);
    svgEl('path', { d: path(shapes.get(r.id)) }, g);
    if (r.effect === 'warm') svgEl('circle', { class: 'dot', cx: c[0], cy: c[1], r: 2.5 }, g);
    if (!live(r)) continue;
    svgEl('title', {}, g).textContent = `${r.name} · ${WORD[r.effect] || r.effect} · ${r.season}`;
    g.addEventListener('click', () => select('region', r.id));
  }

  // Labels on panel plates. Wide: greedy direct labels with leaders; narrow: numbers that match the list.
  const gLab = svgEl('g', { class: 'labs' }, svg);
  const placed = [{ x: 0, y: H - 1, w: W, h: 1 }, nb];
  if (nbl) { const t = nbl.getBBox(); placed.push({ x: t.x, y: t.y, w: t.width, h: t.height }); }
  // symbols are obstacles too, so no plate hides the circle it names (or a neighbour's)
  // (small: the bounding square; large: the inscribed square, so a big circle doesn't push every label off the sheet)
  for (const r of order) if (live(r)) { const q = geo.get(r.id), k = q.r < 24 ? q.r : q.r * 0.71; placed.push({ x: q.x - k, y: q.y - k, w: 2 * k, h: 2 * k }); }
  const over = (a, o) => a.x < o.x + o.w + 2 && a.x + a.w + 2 > o.x && a.y < o.y + o.h + 2 && a.y + a.h + 2 > o.y;
  const free = (a) => a.x >= 2 && a.y >= 2 && a.x + a.w <= W - 2 && a.y + a.h <= H - 2 && !placed.some((o) => over(a, o));
  const labelled = order.filter(live).sort((a, b) => (b.id === s.region) - (a.id === s.region) || b.radius_km - a.radius_km); // selected first, then largest
  for (const r of labelled) {
    const { x: cx, y: cy, r: rad } = geo.get(r.id), on = r.id === s.region;
    const g = svgEl('g', { class: `tag${on ? ' on' : ''}` }, gLab);
    const rect = svgEl('rect', {}, g), t = svgEl('text', { 'dominant-baseline': 'central', 'text-anchor': 'middle' }, g);
    t.textContent = narrow ? String(num.get(r.id) ?? '') : short(r).toUpperCase();
    const bb = t.getBBox(), w = Math.ceil(bb.width) + 8, h = 13, gap = 5;
    // off the symbol edge, leader back to it; the centroid only as a last resort
    const cands = narrow ? [[rad + 3 + w / 2, 0], [-(rad + 3 + w / 2), 0], [0, -(rad + 3 + h / 2)], [0, rad + 3 + h / 2], [rad + w, -h], [-(rad + w), h], [0, 0]] : [[0, -(rad + gap + h / 2)], [0, rad + gap + h / 2], [rad + gap + w / 2, 0], [-(rad + gap + w / 2), 0],
      ...[[1, -1], [-1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => [sx * (rad * 0.71 + gap + w / 2), sy * (rad * 0.71 + gap + h / 2)]),
      [0, -(rad + 3 * gap + h)], [0, rad + 3 * gap + h], [0, 0]];
    const at = ([dx, dy]) => ({ x: cx + dx - w / 2, y: cy + dy - h / 2, w, h });
    const pick = cands.find((d) => free(at(d))) ?? (on || narrow ? cands[cands.length - 1] : null);
    if (!pick) { g.remove(); continue; } // the list still names it
    const a = at(pick);
    placed.push(a);
    rect.setAttribute('x', a.x); rect.setAttribute('y', a.y); rect.setAttribute('width', w); rect.setAttribute('height', h);
    t.setAttribute('x', a.x + w / 2); t.setAttribute('y', a.y + h / 2 + 0.5);
    if (pick[0] || pick[1]) {
      const ang = Math.atan2(pick[1], pick[0]), sx = cx + rad * Math.cos(ang), sy = cy + rad * Math.sin(ang);
      const ex = Math.max(a.x, Math.min(a.x + w, sx)), ey = Math.max(a.y, Math.min(a.y + h, sy));
      if (Math.hypot(ex - sx, ey - sy) > 3) gLab.prepend(svgEl('line', { class: `lead${on ? ' on' : ''}`, x1: sx, y1: sy, x2: ex, y2: ey }));
    }
    g.addEventListener('click', () => select('region', r.id));
  }
}
