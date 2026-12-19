import { d3, REDUCE, $, $$, colorX, inkX, sgn, esc, empty, onResize, uid, latestRow, fmtShort, parseDay, tooltip, isMouse, reveal } from './core.js';

// Effect palette, deliberately independent of the red–blue sea-temperature scale painted on the same map.
// Dry and wet also differ by texture (hatch / dots), warm and cool by a dotted ring, so colour is never the only cue.
export const EFFECT = {
  dry: { c: '#d39a45', w: 'Drier' },
  wet: { c: '#2bb3c0', w: 'Wetter' },
  warm: { c: '#f08a5d', w: 'Warmer' },
  cool: { c: '#9db8ff', w: 'Cooler' },
};
const ORDER = ['dry', 'wet', 'warm', 'cool'];
const SEASONS = ['DJF', 'MAM', 'JJA', 'SON'];
const SEASON_NAMES = { DJF: 'Dec–Feb', MAM: 'Mar–May', JJA: 'Jun–Aug', SON: 'Sep–Nov', all: 'all seasons' };
const SEASON_LONG = { DJF: 'December to February', MAM: 'March to May', JJA: 'June to August', SON: 'September to November' };
// Short map labels (UI copy only; the full name is in the card and list).
const SHORT = {
  peru_ecuador_coast: 'Peru–Ecuador coast', central_chile: 'Central Chile', se_south_america: 'SE South America', ne_brazil: 'NE Brazil',
  northern_south_america: 'N. South America', central_america_caribbean: 'Central America', us_gulf_southeast: 'US Gulf & Southeast',
  sw_us_north_mexico: 'SW US & N. Mexico', nw_north_america: 'NW North America', northern_us_canada_prairies: 'Northern US & Prairies',
  southern_africa: 'Southern Africa', east_africa: 'East Africa', ethiopian_highlands: 'Ethiopian highlands', sahel: 'Sahel', india: 'India',
  se_india_sri_lanka: 'SE India & Sri Lanka', mainland_se_asia: 'Mainland SE Asia', indonesia: 'Indonesia', philippines: 'Philippines',
  southern_china: 'SE China', eastern_australia: 'Eastern Australia', sw_pacific_islands: 'SW Pacific islands', central_pacific_islands: 'Central Pacific islands',
  hawaii: 'Hawaii', northern_europe: 'Northern Europe', west_antarctica: 'West Antarctica',
};
const short = (r) => SHORT[r.id] || String(r.name || '').split(' (')[0];
const effectOf = (r) => EFFECT[r.effect] || { c: '#aaa', w: r.effect };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function sentence(regions, season) {
  const rs = regions.filter((r) => season === 'all' || r.season === season);
  const n = d3.rollup(rs, (v) => v.length, (r) => r.effect);
  const parts = [['dry', 'drier conditions to'], ['wet', 'wetter to'], ['warm', 'warmer to'], ['cool', 'cooler to']]
    .filter(([k]) => n.get(k)).map(([k, w]) => `${w} <b style="color:${EFFECT[k].c}">${plural(n.get(k), 'region')}</b>`);
  if (!parts.length) return `No typical El Niño regions are listed for ${SEASON_NAMES[season]}.`;
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0];
  return `${season === 'all' ? 'Across the year' : `In ${SEASON_LONG[season]}`}, El Niño typically brings ${list}.`;
}

export function impactsSection(imp, state, hov) {
  const regions = (imp?.regions || []).filter((r) => r && r.id != null && isFinite(r.lat) && isFinite(r.lon));
  const mapEl = $('#impact-map');
  if (!regions.length) {
    $('#season-filter').hidden = true; $('.filters').hidden = true;
    return empty($('.imp-layout'), 'Impact regions could not be loaded.');
  }
  $('#imp-src').textContent = imp.about || '';
  const bandRow = latestRow(hov);
  $('#band-key').hidden = !bandRow;
  if (bandRow?.date) $('#band-key span').textContent = `Equatorial band, 5°S–5°N: OISST anomaly for ${fmtShort(bandRow.date)}, colours as in “Along the equator”. Dashed box: Niño 3.4.`;
  const isNino = state?.phase === 'El Niño';
  $('#imp-phase').innerHTML = !state
    ? 'These are typical El Niño patterns. The current phase could not be loaded.'
    : isNino
      ? `A <b>${esc(state.strength || '')} El Niño</b> is under way. These are the places El Niño usually shifts rainfall and temperature: typical patterns, not forecasts. Every event differs.`
      : `Conditions are currently <b>${esc(state.phase)}</b>, not El Niño. The regions below are typical El Niño patterns only, shown dimmed for reference.`;
  $('#impacts').classList.toggle('dimmed', !!state && !isNino);
  // season of the data, not of the visitor's clock (clock only if the data date is missing)
  const dataDate = parseDay(state?.nino34_date || '');
  const cur = ['DJF', 'DJF', 'MAM', 'MAM', 'MAM', 'JJA', 'JJA', 'JJA', 'SON', 'SON', 'SON', 'DJF'][(dataDate || new Date()).getUTCMonth()];
  const st = { season: cur, sectors: new Set(), sel: null, hot: null };
  const sectors = [...new Set(regions.flatMap((r) => r.sectors || []))].sort();
  const visible = (r) => (st.season === 'all' || r.season === st.season) && (!st.sectors.size || (r.sectors || []).some((s) => st.sectors.has(s)));
  const counts = d3.rollup(regions, (v) => v.length, (r) => r.season);

  // ---------- season small multiples (thumbnails drawn once the atlas arrives)
  const sf = $('#season-filter');
  sf.innerHTML = SEASONS.map((s) => `<button type="button" class="season" data-season="${s}" aria-pressed="${s === st.season}">
      <span class="thumb" aria-hidden="true"></span>
      <span class="s-cap"><b>${SEASON_NAMES[s]}</b> · ${plural(counts.get(s) || 0, 'region')}${s === cur ? '<span class="now-tag">Now</span>' : ''}</span>
    </button>`).join('') + `<button type="button" class="season all" data-season="all" aria-pressed="false"><span class="thumb" aria-hidden="true"></span><span class="s-cap"><b>All seasons</b> · ${regions.length}</span></button>`;
  const cf = $('#sector-filter');
  cf.innerHTML = sectors.map((s) => `<button type="button" class="chip" data-sector="${esc(s)}" aria-pressed="false">${esc(s)}</button>`).join('');

  // ---------- list (rebuilt only when filters change) + card
  const list = $('#impact-list');
  let numbered = false;
  function rebuildList() {
    const shown = regions.filter(visible);
    let k = 0;
    const groups = ORDER.concat([...new Set(shown.map((r) => r.effect))].filter((e) => !ORDER.includes(e)))
      .map((e) => [e, shown.filter((r) => r.effect === e).sort((a, b) => b.radius_km - a.radius_km)]).filter(([, rs]) => rs.length);
    list.innerHTML = groups.length ? groups.map(([e, rs]) => `<div class="grp"><h4 style="--eff:${effectOf({ effect: e }).c}">${esc(effectOf({ effect: e }).w)} · ${rs.length}</h4>
      <ul>${rs.map((r) => { r._n = ++k; return `<li><button type="button" data-id="${esc(r.id)}" aria-pressed="${r.id === st.sel}">
        <i class="sw sw-${esc(r.effect)}" aria-hidden="true"></i><span class="num" aria-hidden="true">${r._n}</span><span class="nm">${esc(r.name)}</span><small>${esc(SEASON_NAMES[r.season] || r.season)}</small></button></li>`; }).join('')}</ul></div>`).join('')
      : '<p class="empty">No regions match these filters.</p>';
    list.classList.toggle('numbered', numbered);
  }
  function card() {
    const el = $('#impact-card');
    const r = regions.find((x) => x.id === st.sel);
    if (!r) { el.innerHTML = `<p class="eyebrow">Summary</p><p>${sentence(regions, st.season)}</p><p class="hint">Select a region on the map or in the list for details.</p>`; return; }
    const e = effectOf(r);
    el.innerHTML = `<p class="eff" style="--eff:${e.c}"><i class="sw sw-${esc(r.effect)}" aria-hidden="true"></i>${esc(e.w)} · ${esc(SEASON_NAMES[r.season] || r.season)}</p>
      <h3>${esc(r.name)}</h3><p>${esc(r.note)}</p>
      <p class="tags">${(r.sectors || []).map((s) => `<span>${esc(s)}</span>`).join('')}</p>
      <p class="small">Typical ${esc(r.phase || 'El Niño')} tendency · centred ${Math.abs(r.lat).toFixed(1)}°${r.lat < 0 ? 'S' : 'N'}, ${Math.abs(r.lon).toFixed(1)}°${r.lon < 0 ? 'W' : 'E'} · core radius about ${esc(r.radius_km)} km</p>`;
  }
  function syncSelection() {
    $$('button[data-id]', list).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.id === st.sel)));
    draw.sync?.();
    card();
  }
  function select(id) { st.sel = id; syncSelection(); }
  function largestVisible() { return d3.greatest(regions.filter(visible), (r) => r.radius_km)?.id ?? null; }
  function filtersChanged() {
    sf.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.season === st.season)));
    $('#imp-sentence').innerHTML = sentence(regions, st.season);
    rebuildList();
    const sel = regions.find((r) => r.id === st.sel);
    if (!sel || !visible(sel)) st.sel = largestVisible();
    draw.filter?.();
    syncSelection();
  }
  function hotRow(id) {
    st.hot = id;
    $$('button[data-id]', list).forEach((b) => b.classList.toggle('hot', b.dataset.id === id));
    draw.sync?.();
  }

  sf.addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (!b) return; st.season = b.dataset.season; filtersChanged(); });
  cf.addEventListener('click', (ev) => {
    const b = ev.target.closest('button'); if (!b) return;
    const s = b.dataset.sector;
    st.sectors.has(s) ? st.sectors.delete(s) : st.sectors.add(s);
    b.setAttribute('aria-pressed', String(st.sectors.has(s)));
    $('.filters summary').dataset.n = st.sectors.size || '';
    filtersChanged();
  });
  list.addEventListener('click', (ev) => { const b = ev.target.closest('button[data-id]'); if (b) select(b.dataset.id); });
  list.addEventListener('pointerover', (ev) => { const b = ev.target.closest('button[data-id]'); hotRow(b ? b.dataset.id : null); });
  list.addEventListener('pointerleave', () => hotRow(null));
  list.addEventListener('focusin', (ev) => { const b = ev.target.closest('button[data-id]'); if (b) hotRow(b.dataset.id); });
  list.addEventListener('focusout', () => hotRow(null));

  // ---------- map
  const draw = {};
  st.sel = largestVisible();
  filtersChanged();
  mapEl.innerHTML = '<p class="map-wait">Loading world map…</p>';
  d3.json('https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json')
    .then(async (topo) => {
      const topojson = await import('https://cdn.jsdelivr.net/npm/topojson-client@3/+esm');
      worldMap(topojson, topo);
    })
    .catch((e) => { console.warn('impacts map', e); empty(mapEl, 'The world map could not be loaded; the region list below still works.'); });

  function worldMap(topojson, topo) {
    const land = topojson.feature(topo, topo.objects.land);
    const borders = topojson.mesh(topo, topo.objects.countries, (a, b) => a !== b);
    const sphere = { type: 'Sphere' };
    const shapes = new Map(regions.map((r) => [r.id, d3.geoCircle().center([r.lon, r.lat]).radius((r.radius_km || 300) / 111.2)()]));
    const row = latestRow(hov);

    // thumbnails
    const tp = d3.geoEqualEarth().rotate([-150, 0]).fitExtent([[2, 2], [238, 116]], sphere), tpath = d3.geoPath(tp);
    const landD = tpath(land), sphD = tpath(sphere);
    $$('.season[data-season] .thumb', sf).forEach((t) => {
      const s = t.closest('button').dataset.season;
      t.innerHTML = `<svg viewBox="0 0 240 118"><path d="${sphD}" class="t-sph"/><path d="${landD}" class="t-land"/>${regions.filter((r) => s === 'all' || r.season === s)
        .map((r) => `<path d="${tpath(shapes.get(r.id))}" fill="${effectOf(r).c}" fill-opacity=".75"/>`).join('')}</svg>`;
    });

    mapEl.innerHTML = '';
    const tip = tooltip(mapEl);
    let tipHtml = '';
    const svg = d3.select(mapEl).append('svg').attr('class', 'world-svg').attr('role', 'img')
      .attr('aria-label', `World map of typical El Niño impact regions on an equal-area projection centred on the Pacific. ${regions.length} regions; the list beside the map gives every region.`);
    const defs = svg.append('defs');
    const pid = { dry: uid('pd'), wet: uid('pw') };
    const pd = defs.append('pattern').attr('id', pid.dry).attr('patternUnits', 'userSpaceOnUse').attr('width', 5).attr('height', 5).attr('patternTransform', 'rotate(45)');
    pd.append('rect').attr('width', 5).attr('height', 5).attr('fill', EFFECT.dry.c).attr('fill-opacity', 0.16);
    pd.append('line').attr('x1', 0).attr('y1', 0).attr('x2', 0).attr('y2', 5).attr('stroke', EFFECT.dry.c).attr('stroke-width', 1.6);
    const pw = defs.append('pattern').attr('id', pid.wet).attr('patternUnits', 'userSpaceOnUse').attr('width', 5).attr('height', 5);
    pw.append('rect').attr('width', 5).attr('height', 5).attr('fill', EFFECT.wet.c).attr('fill-opacity', 0.16);
    pw.append('circle').attr('cx', 2.5).attr('cy', 2.5).attr('r', 1.1).attr('fill', EFFECT.wet.c);
    const fillOf = (r) => (r.effect === 'dry' ? `url(#${pid.dry})` : r.effect === 'wet' ? `url(#${pid.wet})` : effectOf(r).c);
    // the equatorial band is painted on ocean only (sphere minus land, even-odd)
    const oceanClip = defs.append('clipPath').attr('id', uid('oc')).append('path').attr('clip-rule', 'evenodd');
    const gBase = svg.append('g'), gBand = svg.append('g').attr('class', 'eq-band'), gReg = svg.append('g').attr('class', 'regions');
    // hover + selection outlines are copies drawn on top; the hit paths underneath are never reordered
    const gOv = svg.append('g').attr('class', 'reg-ov').attr('pointer-events', 'none');
    const gLab = svg.append('g').attr('class', 'labels');
    const gBandFill = gBand.append('g').attr('class', 'band-fill').attr('clip-path', `url(#${oceanClip.node().parentNode.id})`);
    const gBandBox = gBand.append('g');
    let path, proj, W, H, shown = false;

    function render() {
      W = mapEl.clientWidth || 900;
      proj = d3.geoEqualEarth().rotate([-150, 0]);
      proj.fitWidth(W - 8, sphere);
      H = Math.ceil(d3.geoPath(proj).bounds(sphere)[1][1]) + 4;
      proj.translate([proj.translate()[0] + 4, proj.translate()[1] + 2]);
      path = d3.geoPath(proj);
      svg.attr('viewBox', `0 0 ${W} ${H}`).attr('height', H);
      numbered = W < 600;
      list.classList.toggle('numbered', numbered);
      gBase.html('');
      gBase.append('path').attr('class', 'sphere').attr('d', path(sphere));
      gBase.append('path').attr('class', 'grat').attr('d', path(d3.geoGraticule().step([30, 30])()));
      gBase.append('path').attr('class', 'land').attr('d', path(land));
      gBase.append('path').attr('class', 'borders').attr('d', path(borders));
      gBase.append('path').attr('class', 'equator').attr('d', path({ type: 'LineString', coordinates: [[-30, 0], [90, 0], [210, 0], [329.9, 0]] }));
      if (W >= 900) {
        [['PACIFIC OCEAN', -128, -26], ['INDIAN OCEAN', 78, -24], ['ATLANTIC', -8, -24], ['SOUTHERN OCEAN', 150, -58]].forEach(([t, lo, la]) => {
          const p = proj([lo, la]);
          if (p) gBase.append('text').attr('class', 'ocean-l').attr('x', p[0]).attr('y', p[1]).attr('text-anchor', 'middle').text(t);
        });
      }
      // this week's equatorial anomaly, the cause, painted across the Pacific
      gBandFill.html(''); gBandBox.html('');
      oceanClip.attr('d', path(sphere) + path(land));
      if (row) {
        const dl = hov.lons.length > 1 ? hov.lons[1] - hov.lons[0] : 2;
        hov.lons.forEach((lo, j) => {
          const v = row.row[j];
          if (v == null) return;
          const a = lo - dl / 2, b = lo + dl / 2;
          gBandFill.append('path').attr('d', path({ type: 'Polygon', coordinates: [[[a, -5], [a, 5], [b, 5], [b, -5], [a, -5]]] })).attr('fill', colorX(v)).attr('stroke', colorX(v)).attr('stroke-width', 0.6);
        });
        // the hottest cell gets its value, so the dark record end reads as the peak, not as a gap
        const mj = d3.maxIndex(row.row, (v) => v ?? -Infinity), mp = proj([hov.lons[mj], -5]);
        if (mp) gBandBox.append('text').attr('class', 'band-max').attr('x', mp[0]).attr('y', mp[1] + 12).attr('text-anchor', 'middle').attr('fill', inkX(row.row[mj])).text(`${sgn(row.row[mj])}°`);
        gBandBox.append('path').attr('class', 'n34-box').attr('d', path({ type: 'Polygon', coordinates: [[[190, -5], [190, 5], [240, 5], [240, -5], [190, -5]]] }));
      }
      // regions, big first so small ones sit on top
      const sorted = [...regions].sort((a, b) => b.radius_km - a.radius_km);
      gReg.selectAll('path.reg').data(sorted, (r) => r.id).join('path')
        .attr('class', (r) => `reg reg-${r.effect}`)
        .attr('d', (r) => path(shapes.get(r.id)))
        .attr('fill', fillOf).attr('stroke', (r) => effectOf(r).c)
        .on('pointerenter', (ev, r) => {
          if (!visible(r)) return;
          hotRow(r.id);
          tipHtml = `<b>${esc(r.name)}</b><span>${esc(effectOf(r).w)} · ${esc(SEASON_NAMES[r.season] || r.season)}</span>`;
          const [px, py] = d3.pointer(ev, mapEl); tip.show(tipHtml, px, py);
        })
        .on('pointermove', (ev, r) => { if (!isMouse(ev) || !visible(r)) return; const [px, py] = d3.pointer(ev, mapEl); tip.show(tipHtml, px, py); })
        .on('pointerleave', () => { hotRow(null); tip.hide(); })
        .on('click', (ev, r) => { if (visible(r)) select(r.id); });
      labels();
      sync();
      if (!shown) {
        if (REDUCE) shown = true;
        else {
          gReg.selectAll('path.reg').style('opacity', 0);
          gOv.style('opacity', 0);
          reveal(mapEl, () => {
            shown = true;
            gReg.selectAll('path.reg').transition().duration(500).delay((r, i) => 120 + i * 45).style('opacity', null);
            gOv.transition().delay(400).duration(500).style('opacity', null);
          }, 0.25);
        }
      }
    }

    // Direct labels, greedy: biggest regions first; a label that would collide is dropped (the list still names it).
    function labels() {
      gLab.html('');
      const vis = regions.filter(visible).sort((a, b) => b.radius_km - a.radius_km);
      if (numbered) {
        vis.forEach((r) => {
          const c = proj([r.lon, r.lat]);
          if (!c) return;
          const g = gLab.append('g').attr('class', 'num-m').attr('data-id', r.id).attr('transform', `translate(${c[0]},${c[1]})`);
          g.append('circle').attr('r', 7);
          g.append('text').attr('dy', '0.35em').attr('text-anchor', 'middle').text(r._n);
        });
        return;
      }
      // obstacles: the equatorial band, then every placed label
      const boxes = [];
      if (row) { const b = gBand.node().getBBox(); boxes.push({ x: b.x, y: b.y - 2, w: b.width, h: b.height + 4 }); }
      const over = (b, o) => b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y;
      const hit = (b) => boxes.some((o) => over(b, o)) || b.x < 2 || b.x + b.w > W - 2 || b.y < 2 || b.y + b.h > H - 2;
      const shapeBox = new Map(vis.map((r) => { const [[x0, y0], [x1, y1]] = path.bounds(shapes.get(r.id)); return [r.id, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }]; }));
      for (const r of vis) {
        const sb = shapeBox.get(r.id);
        if (!sb || !isFinite(sb.x)) continue;
        const cx = sb.x + sb.w / 2, cy = sb.y + sb.h / 2, rx = sb.w / 2, ry = sb.h / 2;
        const t = gLab.append('text').attr('class', 'reg-l').attr('data-id', r.id).text(short(r));
        const bb = t.node().getBBox(), w = bb.width + 4, h = bb.height + 2, g = 6;
        // centre first (inside its own shape), then around it, then further out
        const cands = [[0, 0], [0, -(ry + g + h / 2)], [0, ry + g + h / 2], [rx + g + w / 2, 0], [-(rx + g + w / 2), 0],
          ...[[1, -1], [-1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => [sx * (rx * 0.71 + g + w / 2), sy * (ry * 0.71 + g + h / 2)]),
          [0, -(ry + 3 * g + h)], [0, ry + 3 * g + h]];
        const boxAt = ([dx, dy]) => ({ x: cx + dx - w / 2, y: cy + dy - h / 2, w, h });
        // every spot should also stay clear of other regions' shapes; if none is, allow overlap rather than drop the label
        const others = vis.filter((o) => o !== r).map((o) => shapeBox.get(o.id));
        const pick = cands.find((d) => !hit(boxAt(d)) && !others.some((o) => over(boxAt(d), o)))
          ?? cands.find((d) => !hit(boxAt(d)));
        if (!pick) { t.remove(); continue; }
        const b = boxAt(pick);
        boxes.push(b);
        t.attr('x', b.x + w / 2).attr('y', b.y + h / 2).attr('dy', '0.35em').attr('text-anchor', 'middle');
        if (pick[0] || pick[1]) { // leader from the shape's edge to the nearest point of the label
          const a = Math.atan2(pick[1], pick[0]), sx = cx + rx * Math.cos(a), sy = cy + ry * Math.sin(a);
          const ex = Math.max(b.x, Math.min(b.x + w, sx)), ey = Math.max(b.y, Math.min(b.y + h, sy));
          if (Math.hypot(ex - sx, ey - sy) > 3) gLab.insert('line', ':first-child').attr('class', 'lead-l').attr('data-id', r.id).attr('x1', sx).attr('y1', sy).attr('x2', ex).attr('y2', ey);
        }
      }
    }

    function sync() {
      gReg.selectAll('path.reg')
        .classed('off', (r) => !visible(r)).classed('sel', (r) => r.id === st.sel).classed('hot', (r) => r.id === st.hot);
      const ov = [st.hot, st.sel].filter((id, i, a) => id && a.indexOf(id) === i).map((id) => regions.find((r) => r.id === id)).filter((r) => r && visible(r));
      gOv.selectAll('path').data(ov, (r) => r.id).join('path')
        .attr('class', (r) => `ov ov-${r.effect}${r.id === st.sel ? ' sel' : ''}`).attr('d', (r) => path(shapes.get(r.id))).attr('stroke', (r) => effectOf(r).c);
      gLab.selectAll('[data-id]').classed('sel', function () { return this.dataset.id === st.sel; }).classed('hot', function () { return this.dataset.id === st.hot; });
    }
    draw.sync = sync;
    draw.filter = () => { labels(); sync(); };
    render();
    onResize(mapEl, render);
  }
}
