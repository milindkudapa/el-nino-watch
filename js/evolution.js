import { d3, REDUCE, DUR, $, $$, color, colorX, ink, inkX, parseDay, fmtDay, fmtShort, sgn, esc, uid, empty, onResize, lonLabel, gradientStops, legend, tooltip, reveal, isMouse, keySteps, liveRegion, levelWith } from './core.js';

const REGIONS = { nino34: { name: 'Niño 3.4' }, nino12: { name: 'Niño 1+2', c: '#e9c46a' }, nino3: { name: 'Niño 3', c: '#c3a6ff' }, nino4: { name: 'Niño 4', c: '#7fdbca' } };
const yy = (y) => `’${String(y).slice(2)}`;

export function evolutionDek(daily) {
  const last = daily.at(-1);
  if (!last || last.nino34 == null) return;
  let i = daily.length - 1;
  while (i > 0 && daily[i - 1].nino34 != null && daily[i - 1].nino34 >= 0.5) i--;
  const weeks = last.nino34 >= 0.5 ? daily.length - i : 0;
  $('#evo-dek').textContent = `Niño 3.4 stands at ${sgn(last.nino34)} °C for the week of ${fmtDay(last.t)}${weeks > 1 ? `, and has been above the El Niño threshold of +0.5 °C for ${weeks} weeks running` : ''}.`;
}

// El Niño episodes in the visible range: runs ≥ +1.0, each labelled at its peak.
function episodes(daily, k = 'nino34') {
  const out = [];
  let run = null;
  daily.forEach((d, i) => {
    const on = d[k] != null && d[k] >= 1;
    if (on && !run) run = { s: i, max: d };
    if (on && d[k] > run.max[k]) run.max = d;
    if (!on && run) { out.push({ ...run, e: i - 1 }); run = null; }
  });
  if (run) out.push({ ...run, e: daily.length - 1, open: true });
  // one episode can dip briefly below +1.0; merge runs less than ~half a year apart
  for (let i = out.length - 1; i > 0; i--) {
    if (out[i].s - out[i - 1].e < 26) { const a = out[i - 1], b = out[i]; out.splice(i - 1, 2, { s: a.s, e: b.e, open: b.open, max: b.max[k] > a.max[k] ? b.max : a.max }); }
  }
  return out.map((r) => {
    const y = r.max.t.getUTCFullYear(), late = r.max.t.getUTCMonth() >= 5;
    return { ...r, label: `${late ? yy(y) : yy(y - 1)}–${late ? String(y + 1).slice(2) : String(y).slice(2)} peak ${sgn(r.max[k])}` };
  });
}

export function seriesChart(daily) {
  const el = $('#series');
  if (!daily.length) return empty(el, 'Niño index history could not be loaded.');
  $$('#evolution .chip').forEach((b) => { b.style.setProperty('--chip', REGIONS[b.dataset.region].c); });
  const st = { range: '5', show: new Set() };
  const svg = d3.select(el).append('svg').attr('class', 'chart-svg');
  const defs = svg.append('defs');
  const gid = uid('g'), cid = uid('c');
  const grad = defs.append('linearGradient').attr('id', gid).attr('gradientUnits', 'userSpaceOnUse').attr('x1', 0).attr('x2', 0);
  gradientStops(grad, 6, -3, inkX);
  const aid = uid('a');
  const agrad = defs.append('linearGradient').attr('id', aid).attr('gradientUnits', 'userSpaceOnUse').attr('x1', 0).attr('x2', 0);
  gradientStops(agrad, 6, -3, colorX);
  const clipRect = defs.append('clipPath').attr('id', cid).append('rect');
  const gBands = svg.append('g'), gX = svg.append('g').attr('class', 'axis'), gY = svg.append('g').attr('class', 'axis');
  const plot = svg.append('g').attr('clip-path', `url(#${cid})`);
  const area = plot.append('path').attr('fill', `url(#${aid})`).attr('opacity', 0.22);
  const zero = plot.append('line').attr('class', 'zero');
  const gOthers = plot.append('g');
  const main = plot.append('path').attr('class', 'main-line').attr('stroke', `url(#${gid})`);
  const gPeaks = svg.append('g').attr('class', 'peaks');
  const gNow = svg.append('g').attr('class', 'now-mark');
  const nowDot = gNow.append('circle').attr('r', 5).attr('class', 'now-dot');
  const nowV = gNow.append('text').attr('class', 'end-v');
  const nowD = gNow.append('text').attr('class', 'end-d');
  const hoverG = svg.append('g').attr('class', 'hover').style('display', 'none');
  hoverG.append('line').attr('class', 'rule');
  const overlay = svg.append('rect').attr('class', 'ov').attr('fill', 'transparent');
  const tip = tooltip(el);
  const say = liveRegion(el);
  let x, y, m, W, vis = daily, hi = daily.length - 1, drawn = false;

  function render(anim) {
    W = el.clientWidth || 640;
    const H = W < 560 ? 260 : 360, narrow = W < 560;
    m = { t: 22, r: narrow ? 12 : 112, b: 26, l: 36 };
    const end = daily.at(-1).t, start = st.range === 'all' ? daily[0].t : d3.utcYear.offset(end, -+st.range);
    const keys = ['nino34', ...st.show];
    vis = daily.filter((d) => d.t >= start);
    const lo = d3.min(vis, (d) => d3.min(keys, (k) => d[k])), mx = d3.max(vis, (d) => d3.max(keys, (k) => d[k]));
    x = d3.scaleUtc([start, end], [m.l, W - m.r]);
    y = d3.scaleLinear([Math.min(-2.5, lo), Math.max(2.5, mx + 0.4)], [H - m.b, m.t]).nice();
    svg.attr('viewBox', `0 0 ${W} ${H}`).attr('height', H);
    clipRect.attr('x', m.l).attr('y', m.t - 2).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b + 4);
    overlay.attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b);
    const t = svg.transition().duration(anim ? DUR : 0).ease(d3.easeCubicInOut);
    const [y0, y1] = y.domain();

    // strength bands: one faint fill per band, thin threshold lines
    const th = [0.5, 1, 1.5, 2];
    const bands = th.flatMap((v, i) => [[v, th[i + 1] ?? y1], [-v, -(th[i + 1] ?? -y0)]]);
    gBands.selectAll('rect').data(bands, (d) => d[0]).join('rect')
      .attr('x', m.l).attr('width', W - m.l - m.r).attr('fill', (d) => color(d[0] * 1.5)).attr('opacity', (d) => 0.035 + Math.abs(d[0]) * 0.02)
      .transition(t).attr('y', (d) => y(Math.max(d[0], d[1]))).attr('height', (d) => Math.max(0, Math.abs(y(d[0]) - y(d[1]))));
    gBands.selectAll('line').data(th.flatMap((v) => [v, -v]), (d) => d).join('line').attr('class', 'th')
      .attr('x1', m.l).attr('x2', W - m.r).attr('stroke', (d) => ink(d * 1.2))
      .transition(t).attr('y1', (d) => y(d)).attr('y2', (d) => y(d));
    const names = { 0.5: 'weak', 1: 'moderate', 1.5: 'strong', 2: 'very strong' };
    gBands.selectAll('text').data(narrow ? [] : [0.5, 1, 1.5, 2, -0.5, -1, -1.5, -2], (d) => d).join('text')
      .attr('class', 'band-label').attr('x', W - m.r + 8).attr('fill', (d) => ink(d * 1.2))
      .text((d) => names[Math.abs(d)] + (Math.abs(d) === 0.5 ? (d > 0 ? ' El Niño' : ' La Niña') : ''))
      .transition(t).attr('y', (d) => y(d + Math.sign(d) * 0.25) + 4).attr('opacity', (d) => (d + Math.sign(d) * 0.25 < y0 || d + Math.sign(d) * 0.25 > y1 ? 0 : 1));

    grad.transition(t).attr('y1', y(6)).attr('y2', y(-3));
    agrad.transition(t).attr('y1', y(6)).attr('y2', y(-3));
    const line = (k) => d3.line().defined((d) => d[k] != null).x((d) => x(d.t)).y((d) => y(d[k]))(daily);
    main.transition(t).attr('d', line('nino34'));
    area.transition(t).attr('d', d3.area().defined((d) => d.nino34 != null).x((d) => x(d.t)).y0(y(0)).y1((d) => y(d.nino34))(daily));
    zero.transition(t).attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(0)).attr('y2', y(0));
    gOthers.selectAll('path').data([...st.show], (k) => k).join(
      (en) => en.append('path').attr('class', 'other-line').attr('stroke', (k) => REGIONS[k].c).attr('d', line).attr('opacity', 0)
        .call((s) => s.transition(t).attr('opacity', 0.9)),
      (up) => up.call((s) => s.transition(t).attr('d', line)),
      (ex) => ex.call((s) => s.transition(t).attr('opacity', 0).remove()),
    );
    const span = (end - start) / (365.25 * 864e5);
    const ax = d3.axisBottom(x).tickSizeOuter(0);
    if (span <= 1.5) ax.ticks(d3.utcMonth.every(W < 560 ? 3 : 2)).tickFormat(d3.utcFormat('%b'));
    else ax.ticks(d3.utcYear.every(span > 20 ? (W < 560 ? 10 : 5) : 1)).tickFormat(d3.utcFormat('%Y'));
    gX.attr('transform', `translate(0,${H - m.b})`).transition(t).call(ax);
    gY.attr('transform', `translate(${m.l},0)`).transition(t).call(d3.axisLeft(y).ticks(6).tickFormat((v) => sgn(v, 0)).tickSizeOuter(0));
    hoverG.select('.rule').attr('y1', m.t).attr('y2', H - m.b);

    // peaks of past El Niño episodes (not the current one, which has its own end label)
    // biggest peaks claim space first; labels are nudged inside the plot, never off it
    const eps = episodes(vis).filter((e) => !e.open).sort((a, b) => b.max.nino34 - a.max.nino34);
    const placed = [];
    const peaks = eps.filter((e) => {
      const w = e.label.length * 6.3;
      e.lx = Math.max(m.l + w / 2, Math.min(W - m.r - w / 2, x(e.max.t)));
      if (placed.some((p) => Math.abs(p.x - e.lx) < (p.w + w) / 2 + 6)) return false;
      placed.push({ x: e.lx, w }); return true;
    });
    gPeaks.selectAll('g').data(peaks, (e) => e.label).join((en) => {
      const g = en.append('g').attr('opacity', 0);
      g.append('line'); g.append('text');
      return g;
    }).call((g) => {
      g.select('line').attr('x1', (e) => x(e.max.t)).attr('x2', (e) => x(e.max.t)).attr('y1', (e) => y(e.max.nino34) - 4).attr('y2', (e) => y(e.max.nino34) - 10);
      g.select('text').attr('x', (e) => e.lx).attr('y', (e) => y(e.max.nino34) - 14).attr('text-anchor', 'middle').text((e) => e.label);
      g.transition(t).attr('opacity', 1);
    });

    // now marker + end label
    const last = daily.at(-1);
    nowDot.attr('fill', ink(last.nino34)).transition(t).attr('cx', x(last.t)).attr('cy', y(last.nino34));
    const lx = narrow ? x(last.t) - 10 : x(last.t) + 10, anchor = narrow ? 'end' : 'start';
    nowV.attr('text-anchor', anchor).attr('fill', ink(last.nino34)).text(`${sgn(last.nino34)} °C`).transition(t).attr('x', lx).attr('y', y(last.nino34) - (narrow ? 14 : 2));
    nowD.attr('text-anchor', anchor).text(`week of ${fmtShort(last.t)}`).transition(t).attr('x', lx).attr('y', y(last.nino34) + (narrow ? -2 : 12));
    hi = d3.bisector((d) => d.t).center(daily, end);
  }

  const bis = d3.bisector((d) => d.t).center;
  function readAt(i, py) {
    const d = daily[i];
    if (!d) return;
    hi = i;
    hoverG.style('display', null).select('.rule').attr('x1', x(d.t)).attr('x2', x(d.t));
    const keys = ['nino34', ...st.show];
    hoverG.selectAll('circle').data(keys, (k) => k).join('circle').attr('r', 4).attr('cx', x(d.t)).attr('cy', (k) => y(d[k] ?? 0))
      .attr('fill', (k) => (k === 'nino34' ? inkX(d[k]) : REGIONS[k].c));
    tip.show(`<b>Week of ${fmtDay(d.t)}</b>${keys.map((k) => `<span><i style="background:${k === 'nino34' ? inkX(d[k]) : REGIONS[k].c}"></i>${REGIONS[k].name} <b>${sgn(d[k])}°C</b></span>`).join('')}`, x(d.t), py ?? y(d.nino34));
    say(`Week of ${fmtDay(d.t)}: ${keys.map((k) => `${REGIONS[k].name} ${sgn(d[k])} °C`).join(', ')}`);
  }
  const move = (ev) => { const [px, py] = d3.pointer(ev); readAt(bis(daily, x.invert(px)), py); };
  const leave = (ev) => { if (!ev || isMouse(ev)) { hoverG.style('display', 'none'); tip.hide(); } };
  overlay.style('touch-action', 'pan-y').on('pointerdown pointermove', move).on('pointerleave pointercancel', leave);
  const first = () => daily.findIndex((d) => d.t >= x.domain()[0]);
  keySteps(el, {
    n: () => daily.length - first(), get: () => Math.max(0, hi - first()), set: (i) => readAt(first() + i),
    label: 'Niño 3.4 chart. Use left and right arrow keys to step through weeks.',
  });
  el.addEventListener('blur', () => leave());

  $$('#evolution [data-range]').forEach((b) => b.addEventListener('click', () => {
    st.range = b.dataset.range;
    $$('#evolution [data-range]').forEach((o) => o.setAttribute('aria-pressed', String(o === b)));
    render(true);
  }));
  $$('#evolution [data-region]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.region;
    st.show.has(k) ? st.show.delete(k) : st.show.add(k);
    b.setAttribute('aria-pressed', String(st.show.has(k)));
    render(true);
  }));
  render(false);
  // draw-on when first seen
  if (!REDUCE) {
    const len = main.node().getTotalLength();
    main.attr('stroke-dasharray', `${len} ${len}`).attr('stroke-dashoffset', len);
    gNow.attr('opacity', 0);
  }
  reveal(el, () => {
    if (REDUCE || drawn) return;
    drawn = true;
    main.transition().duration(1400).ease(d3.easeCubicInOut).attr('stroke-dashoffset', 0).on('end', () => main.attr('stroke-dasharray', null));
    gNow.transition().delay(1200).duration(400).attr('opacity', 1);
  });
  onResize(el, () => { main.attr('stroke-dasharray', null); gNow.attr('opacity', 1); render(false); });
}

// ---------------------------------------------------------------- analogs
function onsetYear(ix, daily) {
  const oni = ix?.oni || [];
  let i = oni.length - 1;
  if (i < 0 || oni[i].value < 0.5) return daily.at(-1)?.t.getUTCFullYear();
  while (i > 0 && oni[i - 1].value >= 0.5) i--;
  return oni[i].year;
}

export function analogChart(ix, daily) {
  const el = $('#analogs');
  const past = (ix?.analogs || []).filter((a) => a.series?.length);
  if (!past.length || !daily.length) return empty(el, 'Past-event comparison is unavailable.');
  const yr = onsetYear(ix, daily);
  const t0 = Date.UTC(yr, 0, 1), MO = 30.4375;
  const now = { label: `${yr}–${String(yr + 1).slice(2)}`, now: true, pts: daily.filter((d) => d.t >= t0 && d.nino34 != null).map((d) => ({ m: (d.t - t0) / 864e5 / MO, v: d.nino34, t: d.t })) };
  const series = [...past.map((a) => ({ label: a.label.replace('-', '–'), pts: a.series.map((p) => ({ m: p.day / MO, v: p.nino34 })) })), now];
  series.forEach((s) => { s.peak = d3.greatest(s.pts, (p) => p.v); });
  const last = now.pts.at(-1);
  // warmest past event at the same stage, from the series themselves
  const atNow = last ? series.filter((s) => !s.now).map((s) => { const p = s.pts[d3.bisector((q) => q.m).center(s.pts, last.m)]; return p && Math.abs(p.m - last.m) < 0.6 ? { s, v: p.v } : null; }).filter(Boolean) : [];
  const warmest = d3.greatest(atNow, (a) => a.v);
  el.setAttribute('aria-label', `Niño 3.4 for ${now.label} compared with ${past.map((a) => a.label).join(', ')}, aligned by month since January of each onset year.${last ? ` Now ${sgn(last.v)} °C.` : ''}${warmest ? ` The warmest past event at this stage, ${warmest.s.label}, was ${sgn(warmest.v)} °C.` : ''}`);
  const svg = d3.select(el).append('svg').attr('class', 'chart-svg');
  const gid = uid('g');
  const grad = svg.append('defs').append('linearGradient').attr('id', gid).attr('gradientUnits', 'userSpaceOnUse').attr('x1', 0).attr('x2', 0);
  gradientStops(grad, 6, -3, inkX);
  const tip = tooltip(el);
  const say = liveRegion(el);
  let drawn = false, pinned = null, x, y, curM = last ? Math.round(last.m) : 0;
  const extraH = levelWith(el, () => render());

  // hover/focus isolates an event; Enter, Space or click pins it until toggled off
  function highlight(s) {
    s = s ?? pinned;
    svg.selectAll('.an:not(.now)').classed('hot', (d) => d === s).classed('dim', (d) => s && d !== s);
    svg.selectAll('.an-l').classed('hot', (d) => d.s === s).classed('dim', (d) => s && d.s !== s).attr('aria-pressed', (d) => String(d.s === pinned));
  }
  const pin = (s) => { pinned = pinned === s ? null : s; highlight(s); };

  function render() {
    svg.selectAll('g,rect.ov').remove();
    const W = el.clientWidth || 480, narrow = W < 520;
    const H = (W < 480 ? 280 : 380) + extraH(), m = { t: 18, r: narrow ? 62 : 128, b: 26, l: 34 };
    const all = series.flatMap((s) => s.pts.map((p) => p.v));
    x = d3.scaleLinear([0, 24], [m.l, W - m.r]);
    y = d3.scaleLinear([Math.min(-2.5, d3.min(all)), Math.max(3, d3.max(all) + 0.3)], [H - m.b, m.t]).nice();
    svg.attr('viewBox', `0 0 ${W} ${H}`).attr('height', H);
    grad.attr('y1', y(6)).attr('y2', y(-3));
    const ticks = d3.range(0, 25, narrow ? 6 : 3);
    svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${H - m.b})`)
      .call(d3.axisBottom(x).tickValues(ticks).tickFormat((v) => `${['Jan', 'Apr', 'Jul', 'Oct'][(v / 3) % 4]}${v >= 12 ? (v === 24 ? ' +2' : ' +1') : ''}`).tickSizeOuter(0));
    svg.append('g').attr('class', 'axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(6).tickFormat((v) => sgn(v, 0)).tickSizeOuter(0));
    const g = svg.append('g');
    g.append('rect').attr('x', m.l).attr('width', W - m.l - m.r).attr('y', y(y.domain()[1])).attr('height', Math.max(0, y(2) - y(y.domain()[1]))).attr('fill', color(2.6)).attr('opacity', 0.07);
    g.append('line').attr('class', 'th').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(2)).attr('y2', y(2)).attr('stroke', ink(2));
    // right end of the band: past events are well under +2 there by then
    g.append('text').attr('class', 'band-label').attr('x', W - m.r - 4).attr('y', y(2) - 6).attr('text-anchor', 'end').attr('fill', ink(2.4)).text(narrow ? 'very strong' : 'very strong (> +2)');
    g.append('line').attr('class', 'zero').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(0)).attr('y2', y(0));
    const line = d3.line().x((p) => x(p.m)).y((p) => y(p.v)).curve(d3.curveMonotoneX);
    const cut = last ? last.m : 24;
    // past events: solid up to "now", dashed and faint after ("what they did next")
    const pastS = series.filter((s) => !s.now);
    g.selectAll('path.an.after').data(pastS).join('path').attr('class', 'an after').attr('d', (s) => line(s.pts.filter((p) => p.m >= cut - 0.3)));
    g.selectAll('path.an.before').data(pastS).join('path').attr('class', 'an before').attr('d', (s) => line(s.pts.filter((p) => p.m <= cut + 0.3)));
    if (last) {
      g.append('line').attr('class', 'now-rule').attr('x1', x(cut)).attr('x2', x(cut)).attr('y1', m.t).attr('y2', H - m.b);
      if (!narrow && x(cut) < W - m.r - 80) g.append('text').attr('class', 'after-l').attr('x', x(cut) + 8).attr('y', H - m.b - 8).text('what past events did next →');
    }
    const nowPath = g.append('path').datum(now).attr('class', 'an now').style('stroke', `url(#${gid})`).attr('d', line(now.pts));
    // right-end labels, stacked with 13 px minimum spacing
    const labs = pastS.map((s) => { const p = s.pts.at(-1); return { s, y: y(p.v) + 4, ty: y(p.v) + 4, py: y(p.v), px: x(p.m) }; }).sort((a, b) => a.y - b.y);
    for (let i = 1; i < labs.length; i++) if (labs[i].y - labs[i - 1].y < 13) labs[i].y = labs[i - 1].y + 13;
    const over = labs.length ? labs.at(-1).y - (H - m.b - 2) : 0;
    if (over > 0) labs.forEach((l) => { l.y -= over; });
    const lg = g.selectAll('g.an-lg').data(labs).join('g').attr('class', 'an-lg');
    lg.append('path').attr('class', 'lead').attr('d', (d) => `M${d.px + 2},${d.py}L${d.px + 8},${d.y - 4}`);
    lg.append('text').attr('class', 'an-l').attr('tabindex', 0).attr('role', 'button')
      .attr('aria-label', (d) => `Highlight ${d.s.label}, peak ${sgn(d.s.peak.v)} °C`)
      .attr('x', (d) => d.px + 10).attr('y', (d) => d.y)
      .text((d) => (narrow ? d.s.label : `${d.s.label} (peak ${sgn(d.s.peak.v)})`))
      .on('pointerenter focus', (ev, d) => highlight(d.s)).on('pointerleave blur', () => highlight(null))
      .on('click', (ev, d) => pin(d.s))
      .on('keydown', (ev, d) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); pin(d.s); } });
    highlight(null);
    if (last) {
      g.append('circle').attr('class', 'now-dot').attr('cx', x(last.m)).attr('cy', y(last.v)).attr('r', 5.5).attr('fill', ink(last.v));
      // annotation: right of the dot in the empty after-now corner (may use the right margin), wrapped to fit;
      // left of the dot only when the event has run close to the right edge
      const dx = x(last.m), dy = y(last.v);
      const sub = warmest ? `${Math.abs(last.v - warmest.v).toFixed(1)} °C ${last.v > warmest.v ? 'above' : 'below'} ${warmest.s.label} at this stage` : '';
      const measure = (cls, t) => { const n = g.append('text').attr('class', cls).text(t); const w = n.node().getComputedTextLength(); n.remove(); return w; };
      const title = `${now.label} now ${sgn(last.v)} °C`, tw = measure('now-l', title);
      const right = W - 4 - (dx + 12) >= tw, room = right ? W - 4 - (dx + 12) : dx - 12 - m.l;
      const lines = [[title, 'now-l']];
      if (sub) {
        let cur = '';
        for (const word of sub.split(' ')) {
          const next = cur ? `${cur} ${word}` : word;
          if (cur && measure('now-sub', next) > room) { lines.push([cur, 'now-sub']); cur = word; } else cur = next;
        }
        lines.push([cur, 'now-sub']);
      }
      const tx = right ? dx + 12 : dx - 12, anchor = right ? 'start' : 'end';
      let base = (right ? dy + 8 : dy - 14) - 14 * (lines.length - 1);
      if (base < 12) base = 12;
      lines.forEach(([t, cls], i) => g.append('text').attr('class', cls).attr('x', tx).attr('y', base + 14 * i).attr('text-anchor', anchor).text(t));
    }
    if (!REDUCE && !drawn) {
      const len = nowPath.node().getTotalLength();
      nowPath.attr('stroke-dasharray', `${len} ${len}`).attr('stroke-dashoffset', len);
      g.selectAll('.now-dot,.now-l,.now-sub').attr('opacity', 0);
      reveal(el, () => {
        drawn = true;
        nowPath.transition().duration(1600).ease(d3.easeCubicOut).attr('stroke-dashoffset', 0).on('end', function () { d3.select(this).attr('stroke-dasharray', null); });
        g.selectAll('.now-dot,.now-l,.now-sub').transition().delay(1400).duration(400).attr('opacity', 1);
      });
    }
    const rule = g.append('line').attr('class', 'rule').attr('y1', m.t).attr('y2', H - m.b).style('display', 'none');
    const readAt = (mo, py) => {
      curM = Math.max(0, Math.min(24, Math.round(mo)));
      const px = x(mo);
      rule.style('display', null).attr('x1', px).attr('x2', px);
      const rows = series.map((s) => { const p = s.pts[d3.bisector((q) => q.m).center(s.pts, mo)]; return p && Math.abs(p.m - mo) < 0.5 ? { s, v: p.v } : null; }).filter(Boolean);
      const mName = d3.utcFormat('%B')(new Date(Date.UTC(2001, Math.floor(mo) % 12, 1)));
      tip.show(`<b>${mName}${mo >= 12 ? ` (year ${Math.floor(mo / 12) + 1})` : ''}</b>${rows.map((r) => `<span><i style="background:${r.s.now ? inkX(r.v) : '#9fb3c3'}"></i>${esc(r.s.label)} <b>${sgn(r.v)}°C</b></span>`).join('')}`, px, py ?? m.t + 20);
      say(`${mName}: ${rows.map((r) => `${r.s.label} ${sgn(r.v)} °C`).join(', ')}`);
      // nearest past line to the pointer gets highlighted
      if (py != null) {
        const near = d3.least(rows.filter((r) => !r.s.now), (r) => Math.abs(y(r.v) - py));
        highlight(near && Math.abs(y(near.v) - py) < 18 ? near.s : null);
      }
    };
    svg.append('rect').attr('class', 'ov').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b).attr('fill', 'transparent')
      .style('touch-action', 'pan-y')
      .on('pointerdown pointermove', (ev) => { const [px, py] = d3.pointer(ev); readAt(x.invert(px), py); })
      .on('pointerleave pointercancel', (ev) => { if (isMouse(ev)) { rule.style('display', 'none'); tip.hide(); highlight(null); } });
    el._readAt = readAt;
  }
  keySteps(el, { n: () => 25, get: () => curM, set: (i) => el._readAt(i), label: 'Comparison with past great events. Use left and right arrow keys to step through months.' });
  render();
  onResize(el, render);
}

// ---------------------------------------------------------------- Hovmöller
export function hovmoller(hov) {
  const el = $('#hov');
  if (!hov?.lons?.length || !hov?.dates?.length || !hov?.anom?.length) return empty(el, 'The equatorial section could not be loaded.');
  const lons = hov.lons, dates = hov.dates.map(parseDay), A = hov.anom;
  const base = (String(hov.baseline || '').match(/\d{4}\s*[-–]\s*\d{4}/) || [''])[0].replace('-', '–');
  $('#hov-src').textContent = `Equatorial SST anomaly (${hov.lat_band || '5S–5N'}), ${hov.source || 'NOAA OISST v2.1'}, ${hov.baseline || ''}. Time runs downward. Hatched rows: no data.`;
  let maxV = -Infinity, maxI = 0, maxJ = 0;
  A.forEach((row, i) => row.forEach((v, j) => { if (v != null && v > maxV) { maxV = v; maxI = i; maxJ = j; } }));
  const wrap = d3.select(el);
  wrap.html('');
  const cv = wrap.append('canvas').attr('role', 'img').style('touch-action', 'pan-y')
    .attr('aria-label', `Heat map of sea surface temperature anomaly along the equator from ${lonLabel(lons[0])} to ${lonLabel(lons.at(-1))}, ${fmtDay(dates[0])} to ${fmtDay(dates.at(-1))}. Warmest: ${sgn(maxV)} °C near ${lonLabel(lons[maxJ])} on ${fmtDay(dates[maxI])}.`).node();
  const svg = wrap.append('svg').attr('class', 'hov-axes').attr('aria-hidden', 'true');
  const lg = wrap.append('div').attr('class', 'legend-line').node();
  legend(lg, { extended: true, width: 300 });
  d3.select(lg).append('span').attr('class', 'nodata-k').html('<i></i>no data');
  const tip = tooltip(el);
  const say = liveRegion(el);
  $('#hov-read').innerHTML = `Peak <b style="color:${inkX(maxV)}">${sgn(maxV)} °C</b> · ${lonLabel(lons[maxJ])} · ${fmtShort(dates[maxI])}`;
  const dlon = lons.length > 1 ? lons[1] - lons[0] : 2;
  const HALF = 3.5 * 864e5, CAP = 1.5 * HALF;
  // Each row spans to the midpoints with its neighbours (capped, so real gaps stay visible).
  const ext = dates.map((d, i) => [
    +d - (i ? Math.min(CAP, (d - dates[i - 1]) / 2) : HALF),
    +d + (i < dates.length - 1 ? Math.min(CAP, (dates[i + 1] - d) / 2) : HALF)]);
  let x, y, m, W, H, ci = dates.length - 1, cj = maxJ;

  function hatch(ctx) {
    const p = document.createElement('canvas');
    p.width = p.height = 6;
    const c = p.getContext('2d');
    c.strokeStyle = 'rgba(255,255,255,.16)'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(0, 6); c.lineTo(6, 0); c.moveTo(-1, 1); c.lineTo(1, -1); c.moveTo(5, 7); c.lineTo(7, 5); c.stroke();
    return ctx.createPattern(p, 'repeat');
  }

  function render() {
    W = el.clientWidth || 480; H = W < 480 ? 340 : 400;
    const narrow = W < 520;
    m = { t: 34, r: narrow ? 8 : 70, b: 22, l: 50 };
    x = d3.scaleLinear([lons[0] - dlon / 2, lons.at(-1) + dlon / 2], [m.l, W - m.r]);
    y = d3.scaleUtc([new Date(ext[0][0]), new Date(ext.at(-1)[1])], [m.t, H - m.b]);
    const dpr = window.devicePixelRatio || 1;
    cv.width = W * dpr; cv.height = H * dpr; cv.style.width = `${W}px`; cv.style.height = `${H}px`;
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const pat = hatch(ctx);
    const cw = x(lons[0] + dlon) - x(lons[0]);
    A.forEach((row, i) => {
      const yT = y(new Date(ext[i][0])), yB = y(new Date(ext[i][1]));
      row.forEach((v, j) => { ctx.fillStyle = v == null ? pat : colorX(v); ctx.fillRect(x(lons[j]) - cw / 2, yT, cw + 0.6, yB - yT + 0.6); });
    });
    svg.attr('viewBox', `0 0 ${W} ${H}`).attr('width', W).attr('height', H).html('');
    const ticks = (W < 520 ? [140, 180, 220, 260] : [140, 160, 180, 200, 220, 240, 260, 280]).filter((l) => l >= lons[0] && l <= lons.at(-1) + 1);
    svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickValues(ticks).tickFormat(lonLabel).tickSizeOuter(0));
    svg.append('g').attr('class', 'axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(6).tickFormat(d3.utcFormat('%b %y')).tickSizeOuter(0));
    svg.append('line').attr('class', 'dateline').attr('x1', x(180)).attr('x2', x(180)).attr('y1', m.t).attr('y2', H - m.b);
    // Niño 3.4 longitudes on top, labels above
    svg.append('rect').attr('class', 'n34').attr('x', x(190)).attr('width', x(240) - x(190)).attr('y', m.t - 8).attr('height', 4);
    svg.append('text').attr('class', 'n34-l').attr('x', (x(190) + x(240)) / 2).attr('y', m.t - 14).attr('text-anchor', 'middle').text('Niño 3.4');
    svg.append('text').attr('class', 'geo-l').attr('x', x(180) - 4).attr('y', m.t - 14).attr('text-anchor', 'end').text('Dateline');
    if (!narrow) svg.append('text').attr('class', 'geo-l').attr('x', W - m.r).attr('y', m.t - 14).attr('text-anchor', 'end').text('S. America →');
    if (base && !narrow) svg.append('text').attr('class', 'geo-l').attr('x', m.l).attr('y', m.t - 14).text(`${base} base`);
    // latest row marker
    const ly = (y(new Date(ext.at(-1)[0])) + y(new Date(ext.at(-1)[1]))) / 2;
    if (!narrow) svg.append('text').attr('class', 'latest-l').attr('x', W - m.r + 6).attr('y', ly + 4).text(`◀ ${fmtShort(dates.at(-1))}`);
    // warmest cell
    const mx = x(lons[maxJ]), my = (y(new Date(ext[maxI][0])) + y(new Date(ext[maxI][1]))) / 2;
    svg.append('circle').attr('class', 'max-c').attr('cx', mx).attr('cy', my).attr('r', 9);
    const right = mx > W - m.r - 150;
    // peak label on a solid chip (no-data rows are explained by the hatch key and the source line)
    const chip = svg.append('g').attr('class', 'max-chip');
    const ml = chip.append('text').attr('x', mx + (right ? -16 : 16)).attr('y', my - 12).attr('text-anchor', right ? 'end' : 'start')
      .text(`${sgn(maxV)} °C · ${lonLabel(lons[maxJ])} · ${fmtShort(dates[maxI])}`);
    const bb = ml.node().getBBox();
    chip.insert('rect', 'text').attr('x', bb.x - 5).attr('y', bb.y - 2).attr('width', bb.width + 10).attr('height', bb.height + 4).attr('rx', 3);
    svg.append('g').attr('class', 'cross').style('display', 'none').call((g) => { g.append('line').attr('class', 'cx'); g.append('line').attr('class', 'cy'); });
  }

  function readAt(i, j, px, py) {
    ci = i; cj = j;
    const v = A[i][j];
    const cx = x(lons[j]), cy = (y(new Date(ext[i][0])) + y(new Date(ext[i][1]))) / 2;
    const cross = svg.select('.cross').style('display', null);
    cross.select('.cx').attr('x1', cx).attr('x2', cx).attr('y1', m.t).attr('y2', H - m.b);
    cross.select('.cy').attr('x1', m.l).attr('x2', W - m.r).attr('y1', cy).attr('y2', cy);
    const txt = `${fmtDay(dates[i])} · ${lonLabel(lons[j])} · ${v == null ? 'no data' : `${sgn(v)} °C`}`;
    tip.show(`<b>${fmtDay(dates[i])}</b><span>${lonLabel(lons[j])} <b style="color:${v == null ? 'inherit' : inkX(v)}">${v == null ? 'no data' : `${sgn(v)} °C`}</b></span>`, px ?? cx, py ?? cy);
    say(txt);
  }
  const hide = () => { svg.select('.cross').style('display', 'none'); tip.hide(); };
  const move = (ev) => {
    const r = cv.getBoundingClientRect();
    const px = ev.clientX - r.left, py = ev.clientY - r.top;
    const j = Math.round((x.invert(px) - lons[0]) / dlon);
    const t = y.invert(py);
    const i = d3.bisector((d) => d).center(dates, t);
    if (j < 0 || j >= lons.length || t < ext[i][0] || t > ext[i][1]) return hide();
    readAt(i, j, px, py);
  };
  cv.addEventListener('pointermove', move);
  cv.addEventListener('pointerdown', move);
  cv.addEventListener('pointerleave', (ev) => { if (isMouse(ev)) hide(); });
  keySteps(cv, {
    n: () => lons.length, get: () => cj, set: (j) => readAt(ci, j),
    rows: () => dates.length, getRow: () => ci, setRow: (i) => readAt(i, cj),
  });
  cv.addEventListener('blur', hide);
  render();
  onResize(el, render);
}
