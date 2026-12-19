import { d3, REDUCE, DUR, $, $$, color, ink, inkX, parseMonth, fmtMonth, sgn, empty, onResize, tooltip, reveal, isMouse, keySteps, liveRegion, levelWith } from './core.js';

// Linked highlight between the SOI bars and the coupling scatter, by month.
function hotMonth(date) {
  const root = $('#atmosphere');
  root.classList.toggle('linking', !!date);
  $$('[data-month]', root).forEach((n) => n.classList.toggle('hot', n.dataset.month === date));
}

export function soiChart(ix) {
  const el = $('#soi');
  const soi = (ix?.soi || []).map((d) => ({ ...d, t: parseMonth(d.date) })).filter((d) => d.t && d.value != null);
  if (!soi.length) return empty(el, 'SOI data could not be loaded.');
  const data = soi.filter((d) => d.t >= d3.utcYear.offset(soi.at(-1).t, -6));
  const svg = d3.select(el).append('svg').attr('class', 'chart-svg');
  const tip = tooltip(el);
  const say = liveRegion(el);
  let grown = REDUCE, x, y, cur = data.length - 1;
  const extraH = levelWith(el, () => render());
  function render() {
    svg.html('');
    const W = el.clientWidth || 600, H = (W < 560 ? 240 : 320) + extraH(), m = { t: 14, r: W < 560 ? 10 : 70, b: 26, l: 34 };
    x = d3.scaleBand(data.map((d) => d.date), [m.l, W - m.r]).padding(0.18);
    const ext = d3.max(data, (d) => Math.abs(d.value));
    y = d3.scaleLinear([-Math.max(2.5, ext), Math.max(2.5, ext)], [H - m.b, m.t]).nice();
    svg.attr('viewBox', `0 0 ${W} ${H}`).attr('height', H);
    svg.append('g').attr('class', 'axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat((v) => sgn(v, 0)).tickSizeOuter(0));
    svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${H - m.b})`)
      .call(d3.axisBottom(x).tickValues(data.filter((d) => d.t.getUTCMonth() === 0).map((d) => d.date)).tickFormat((v) => v.slice(0, 4)).tickSizeOuter(0));
    svg.append('rect').attr('x', m.l).attr('width', W - m.l - m.r).attr('y', y(-1)).attr('height', y(y.domain()[0]) - y(-1)).attr('fill', color(2)).attr('opacity', 0.07);
    svg.append('text').attr('class', 'band-label').attr('x', m.l + 6).attr('y', H - m.b - 8).attr('fill', ink(2)).text(`Strong El Niño-like (< ${'−'}1)`);
    svg.append('line').attr('class', 'zero').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(0)).attr('y2', y(0));
    const bars = svg.append('g').selectAll('rect').data(data).join('rect')
      .attr('data-month', (d) => d.date)
      .attr('x', (d) => x(d.date)).attr('width', x.bandwidth()).attr('fill', (d) => inkX(-d.value * 1.3)).attr('rx', 1)
      .on('pointerdown pointermove', (ev, d) => { const [px, py] = d3.pointer(ev, el); show(d, px, py); })
      .on('pointerleave', (ev) => { if (isMouse(ev)) { tip.hide(); hotMonth(null); } });
    const fin = (s) => s.attr('y', (d) => y(Math.max(0, d.value))).attr('height', (d) => Math.abs(y(d.value) - y(0)));
    if (grown) fin(bars);
    else {
      bars.attr('y', y(0)).attr('height', 0);
      reveal(el, () => { grown = true; fin(bars.transition().duration(DUR).delay((d, i) => i * 6)); });
    }
    const L0 = data.at(-1);
    if (W >= 560) {
      svg.append('text').attr('class', 'end-v').attr('x', x(L0.date) + x.bandwidth() + 8).attr('y', y(L0.value) + 6).attr('fill', ink(-L0.value)).text(sgn(L0.value));
      svg.append('text').attr('class', 'end-d').attr('x', x(L0.date) + x.bandwidth() + 8).attr('y', y(L0.value) + 20).text(fmtMonth(L0.t));
    }
  }
  function show(d, px, py) {
    cur = data.indexOf(d);
    tip.show(`<b>${fmtMonth(d.t)}</b><span>SOI <b>${sgn(d.value)}</b></span>`, px ?? x(d.date), py ?? y(d.value));
    hotMonth(d.date);
    say(`${fmtMonth(d.t)}: SOI ${sgn(d.value)}`);
  }
  keySteps(el, { n: () => data.length, get: () => cur, set: (i) => show(data[i]), label: 'Use left and right arrow keys to step through months.' });
  el.addEventListener('blur', () => { tip.hide(); hotMonth(null); });
  render();
  onResize(el, render);
}

function monthlyNino34(daily) {
  return d3.rollups(daily.filter((d) => d.nino34 != null), (v) => d3.mean(v, (d) => d.nino34), (d) => d.date.slice(0, 7));
}

export function coupling(ix, daily) {
  const el = $('#coupling');
  const state = ix?.state;
  const soi = ix?.soi || [];
  if (!soi.length || !daily.length) return empty(el, 'Coupling needs both ocean and atmosphere data, and one is unavailable.');
  const n34 = new Map(monthlyNino34(daily));
  const pairs = soi.filter((s) => n34.has(s.date) && s.value != null).slice(-24).map((s) => ({ date: s.date, t: parseMonth(s.date), x: n34.get(s.date), y: s.value }));
  if (pairs.length < 3) return empty(el, 'Not enough overlapping months to assess coupling.');
  const oni = state?.oni_latest ?? state?.nino34 ?? pairs.at(-1).x; // same rule as signals.py
  const soi3 = d3.mean(soi.slice(-3), (d) => d.value);
  const mx = d3.mean(pairs, (p) => p.x), my = d3.mean(pairs, (p) => p.y);
  const corr = d3.sum(pairs, (p) => (p.x - mx) * (p.y - my)) / Math.sqrt(d3.sum(pairs, (p) => (p.x - mx) ** 2) * d3.sum(pairs, (p) => (p.y - my) ** 2));
  let verdict, cls;
  if (oni >= 0.5 && soi3 <= -0.5) { verdict = 'Coupled El Niño'; cls = 'warm'; }
  else if (oni <= -0.5 && soi3 >= 0.5) { verdict = 'Coupled La Niña'; cls = 'cool'; }
  else if (Math.abs(oni) >= 0.5) { verdict = 'Ocean leading, air lagging'; cls = 'neutral'; }
  else { verdict = 'No coupled signal'; cls = 'neutral'; }
  el.innerHTML = `<p class="eyebrow">Verdict</p><p class="verdict ${cls}">${verdict}</p>
    <p class="small">ONI ${sgn(oni, 2)} with an SOI 3-month mean of ${sgn(soi3)}${state?.soi_latest != null ? ` (latest month ${sgn(state.soi_latest)})` : ''}. Over the last ${pairs.length} months the two moved together with r = ${sgn(corr, 2)} (strongly negative = coupled).</p>
    <div id="coup-chart" class="chart" role="img" aria-label="Scatter of monthly Niño 3.4 against SOI for the last ${pairs.length} months, from ${fmtMonth(pairs[0].t)} to ${fmtMonth(pairs.at(-1).t)}"></div>`;
  const box = $('#coup-chart');
  const svg = d3.select(box).append('svg').attr('class', 'chart-svg');
  const tip = tooltip(box);
  function render() {
    svg.html('');
    const W = box.clientWidth || 300, H = Math.min(300, Math.max(220, W * 0.82)), m = { t: 10, r: 10, b: 32, l: 40 };
    const xm = Math.max(3, d3.max(pairs, (p) => Math.abs(p.x))), ym = Math.max(2.5, d3.max(pairs, (p) => Math.abs(p.y)));
    const x = d3.scaleLinear([-xm, xm], [m.l, W - m.r]).nice(), y = d3.scaleLinear([-ym, ym], [H - m.b, m.t]).nice();
    svg.attr('viewBox', `0 0 ${W} ${H}`).attr('height', H);
    svg.append('rect').attr('x', x(0.5)).attr('y', y(-0.5)).attr('width', x(x.domain()[1]) - x(0.5)).attr('height', y(y.domain()[0]) - y(-0.5)).attr('fill', color(2.4)).attr('opacity', 0.14);
    svg.append('rect').attr('x', x(x.domain()[0])).attr('y', y(y.domain()[1])).attr('width', x(-0.5) - x(x.domain()[0])).attr('height', y(0.5) - y(y.domain()[1])).attr('fill', color(-2.4)).attr('opacity', 0.14);
    svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).ticks(5).tickFormat((v) => sgn(v, 0)).tickSizeOuter(0));
    svg.append('g').attr('class', 'axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat((v) => sgn(v, 0)).tickSizeOuter(0));
    svg.append('text').attr('class', 'ax-t').attr('x', W - m.r).attr('y', H - 2).attr('text-anchor', 'end').text('Niño 3.4 °C →');
    svg.append('text').attr('class', 'ax-t').attr('transform', `translate(9,${m.t}) rotate(-90)`).attr('text-anchor', 'end').text('SOI (negative = weaker trades)');
    svg.append('path').attr('class', 'trail').attr('d', d3.line().x((p) => x(p.x)).y((p) => y(p.y)).curve(d3.curveCatmullRom)(pairs));
    const n = pairs.length;
    const g = svg.selectAll('g.pt').data(pairs).join('g').attr('class', 'pt').attr('data-month', (p) => p.date)
      .attr('transform', (p) => `translate(${x(p.x)},${y(p.y)})`);
    g.append('circle').attr('class', 'dot').attr('r', (p, i) => (i === n - 1 ? 7 : 3.2)).attr('fill', (p) => ink(p.x))
      .attr('opacity', (p, i) => 0.45 + (0.55 * i) / (n - 1)).attr('stroke', (p, i) => (i === n - 1 ? '#fff' : 'none')).attr('stroke-width', 1.5);
    g.append('circle').attr('r', 12).attr('fill', 'transparent')
      .on('pointerdown pointerenter', (ev, p) => { tip.show(`<b>${fmtMonth(p.t)}</b><span>Niño 3.4 <b>${sgn(p.x)} °C</b></span><span>SOI <b>${sgn(p.y)}</b></span>`, x(p.x), y(p.y)); hotMonth(p.date); })
      .on('pointerleave', (ev) => { if (isMouse(ev)) { tip.hide(); hotMonth(null); } });
    // Labels go to the first candidate spot that clears every dot, earlier labels and the plot edge.
    const taken = pairs.map((p, i) => { const r = (i === n - 1 ? 7 : 3.2) + 2; return { x: x(p.x) - r, y: y(p.y) - r, w: 2 * r, h: 2 * r }; });
    // cost of a spot: leaving the plot is worst, then each dot or label it covers
    const cost = (b) => (b.x < m.l || b.x + b.w > W - m.r || b.y < m.t || b.y + b.h > H - m.b ? 1000 : 0)
      + taken.filter((o) => b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y).length;
    function place(text, cls, cands, fill) {
      const t = svg.append('text').attr('class', cls).text(text);
      if (fill) t.attr('fill', fill);
      const { width: w, height: h } = t.node().getBBox();
      const boxOf = ([cx, cy, a]) => ({ x: a === 'end' ? cx - w : a === 'middle' ? cx - w / 2 : cx, y: cy - h * 0.78, w, h });
      const c = d3.least(cands, (k) => cost(boxOf(k)));
      taken.push(boxOf(c));
      t.attr('x', c[0]).attr('y', c[1]).attr('text-anchor', c[2]);
    }
    const around = (p, r) => { const px = x(p.x), py = y(p.y); return [[px + r, py + 4, 'start'], [px - r, py + 4, 'end'], [px, py - r - 2, 'middle'], [px, py + r + 10, 'middle'],
      [px + r, py - r, 'start'], [px - r, py - r, 'end'], [px + r, py + r + 8, 'start'], [px - r, py + r + 8, 'end'],
      [px + 2, py - r - 16, 'end'], [px + 2, py + r + 24, 'end'], [px - 2, py - r - 16, 'start'], [px - 2, py + r + 24, 'start']]; };
    // quadrant names inside their own shaded corners, then the first and latest months beside their dots
    const qx = x(0.5), qy = y(-0.5), lx = x(-0.5), ly = y(0.5), qm = (qx + W - m.r) / 2, lm = (m.l + lx) / 2;
    place('coupled El Niño', 'q-l', [[W - m.r - 4, H - m.b - 6, 'end'], [qx + 4, H - m.b - 6, 'start'], [qm, H - m.b - 6, 'middle'],
      [W - m.r - 4, qy + 14, 'end'], [qx + 4, qy + 14, 'start'], [qm, qy + 14, 'middle']], ink(2.2));
    place('coupled La Niña', 'q-l', [[m.l + 4, m.t + 12, 'start'], [lx - 4, m.t + 12, 'end'], [lm, m.t + 12, 'middle'],
      [m.l + 4, ly - 6, 'start'], [lx - 4, ly - 6, 'end'], [lm, ly - 6, 'middle']], ink(-2.2));
    const F = pairs[0], L0 = pairs.at(-1);
    place(`${fmtMonth(L0.t)} (latest)`, 'now-l', around(L0, 12));
    place(fmtMonth(F.t), 'ax-t', around(F, 7));
  }
  render();
  onResize(box, render);
}
