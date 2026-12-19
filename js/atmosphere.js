// Atmosphere: monthly SOI bars + ocean–atmosphere coupling scatter (Niño 3.4 monthly mean × SOI), one selected month.
// SOI is not an SST anomaly, so it is drawn in ink, never in the anomaly bins.
import { $, sgn, fmtD, svgEl, empty, data, weekly, redrawOn } from './core.js';
import { set, selectFacts } from './state.js';
import { tag, line, text, pathD, innerW } from './evolution.js';

const phone = () => matchMedia('(max-width: 900px)').matches;
const mAdd = (m, k) => { const [y, mo] = m.split('-').map(Number), d = new Date(Date.UTC(y, mo - 1 + k, 1)); return d.toISOString().slice(0, 7); };

export async function mount(el) {
  el.innerHTML = `<div class="ph"><h2>Atmosphere</h2><span class="meta" id="atm-meta"></span><div class="r"><span class="lbl num" id="atm-read" aria-live="polite"></span></div></div>
    <div class="pb atm">
      <section class="blk"><div class="sub"><span class="lbl">SOI</span><span class="lbl q" id="soi-sub"></span></div>
        <svg id="soi-svg" tabindex="0" role="group" aria-roledescription="chart" aria-describedby="atm-help"></svg></section>
      <section class="blk"><div class="sub"><span class="lbl">Coupling</span><span class="lbl q" id="cpl-sub"></span></div>
        <svg id="cpl-svg" role="group" aria-roledescription="chart"></svg></section>
      <span class="sr-only" id="atm-help">Left and right arrows step through months.</span>
    </div>`;
  const [ix, rows, meta] = await Promise.all([data.ix, weekly, data.meta]);
  const soi = (ix?.soi || []).filter((r) => r.value != null && /^\d{4}-\d{2}$/.test(r.date));
  if (!soi.length) return empty($('.pb', el), 'SOI data could not be loaded.');
  const dates = [...(meta?.map?.sst_anomaly_layer?.available_dates || [])].sort();
  const soiAt = new Map(soi.map((r) => [r.date, r.value]));
  // monthly Niño 3.4 = mean of the CPC weekly values dated in that month (no monthly series ships in the data)
  const acc = new Map();
  for (const r of rows || []) if (r.nino34 != null) { const m = r.date.slice(0, 7), a = acc.get(m) || [0, 0]; a[0] += r.nino34; a[1]++; acc.set(m, a); }
  const n34 = new Map([...acc].map(([m, [s, n]]) => [m, +(s / n).toFixed(2)]));
  const pairs = soi.filter((r) => n34.has(r.date)).map((r) => ({ m: r.date, x: n34.get(r.date), y: r.value }));
  // correlation over every paired month (computed, never typed)
  let rr = null;
  if (pairs.length > 2) {
    const mx = pairs.reduce((a, p) => a + p.x, 0) / pairs.length, my = pairs.reduce((a, p) => a + p.y, 0) / pairs.length;
    let sxy = 0, sxx = 0, syy = 0;
    for (const p of pairs) { sxy += (p.x - mx) * (p.y - my); sxx += (p.x - mx) ** 2; syy += (p.y - my) ** 2; }
    rr = sxy / Math.sqrt(sxx * syy);
  }
  const last = soi[soi.length - 1].date;
  const lastRow = rows?.[rows.length - 1];
  // ponytail: onset year = this year from May on, else last year (same rule as the analog overlay).
  const oy = lastRow ? +lastRow.date.slice(0, 4) - (+lastRow.date.slice(5, 7) >= 5 ? 0 : 1) : null;
  const curLabel = oy && `${oy}-${String((oy + 1) % 100).padStart(2, '0')}`;
  $('#atm-meta', el).textContent = `CPC SOI standardized · monthly to ${fmtD(last)}`;
  $('#cpl-sub', el).textContent = `Niño 3.4 monthly mean × SOI${rr != null ? ` · r ${sgn(rr, 2)} · ${pairs.length} months` : ''}`;
  const soiSvg = $('#soi-svg', el), cpl = $('#cpl-svg', el), read = $('#atm-read', el);
  let curM = last;

  function pick(m) {
    if (!soiAt.has(m)) return;
    const inMonth = dates.filter((d) => d.startsWith(m));
    if (inMonth.length) return set({ d: inMonth[inMonth.length - 1], sel: null });
    const facts = [['SOI', sgn(soiAt.get(m))]];
    if (n34.has(m)) facts.push(['Niño 3.4, month mean', `${sgn(n34.get(m), 2)} °C`]);
    const m3 = [m, mAdd(m, -1), mAdd(m, -2)].map((k) => soiAt.get(k)).filter((v) => v != null);
    if (m3.length === 3) facts.push(['SOI 3-mo mean', sgn(m3.reduce((a, b) => a + b) / 3)]);
    selectFacts({ type: 'month', id: `soi@${m}`, title: `SOI · ${fmtD(m)}`, facts, src: 'CPC SOI (standardized); Niño 3.4 month mean of CPC weekly OISST' });
  }

  function drawBars(s, m) {
    const W = innerW(soiSvg.parentNode), H = phone() ? 220 : 280, L = 26, R = 8, T = 12, B = 22, pw = W - L - R, ph = H - T - B;
    const n = s.r === '1y' ? 12 : s.r === '5y' ? 60 : soi.length;
    const si = soi.findIndex((r) => r.date === m);
    const endI = si < soi.length - n ? Math.min(soi.length - 1, si + Math.floor(n / 2)) : soi.length - 1;
    const vis = soi.slice(Math.max(0, endI - n + 1), endI + 1);
    const ext = Math.ceil(Math.max(3, ...vis.map((r) => Math.abs(r.value))));
    const bw = pw / vis.length, X = (i) => L + i * bw, Y = (v) => T + ((ext - v) / (2 * ext)) * ph;
    soiSvg.innerHTML = '';
    soiSvg.setAttribute('viewBox', `0 0 ${W} ${H}`); soiSvg.setAttribute('width', W); soiSvg.setAttribute('height', H);
    soiSvg.setAttribute('aria-label', `Monthly SOI, ${fmtD(vis[0].date)} to ${fmtD(vis[vis.length - 1].date)}. Selected ${fmtD(m)} ${sgn(soiAt.get(m))}`);
    const ax = svgEl('g', { class: 'ax' }, soiSvg);
    for (let v = -ext; v <= ext; v++) { if (v) line(soiSvg, L, Y(v), L + pw, Y(v), 'grid'); text(ax, L - 6, Y(v) + 3, v ? sgn(v, 0) : '0', { 'text-anchor': 'end' }); }
    text(soiSvg, L + 6, Y(-ext) - 4, 'NEGATIVE · EL NIÑO-LIKE', { class: 'thl' });
    const g = svgEl('g', { class: 'bars' }, soiSvg), gap = bw > 4 ? 1 : 0;
    vis.forEach((r, i) => {
      const y0 = Y(Math.max(0, r.value)), h = Math.max(0.5, Math.abs(Y(r.value) - Y(0)));
      const b = svgEl('rect', { x: (X(i) + gap / 2).toFixed(2), y: y0.toFixed(2), width: Math.max(0.5, bw - gap).toFixed(2), height: h.toFixed(2), class: r.date === m ? 'on' : '' }, g);
      b.dataset.m = r.date;
    });
    line(ax, L, Y(0), L + pw, Y(0));
    // year ticks along the zero line's foot
    const by = vis.length <= 72 ? 1 : pw < 600 ? 20 : 10;
    vis.forEach((r, i) => {
      const [y, mo] = r.date.split('-').map(Number);
      if (vis.length <= 24 ? mo % 3 === 1 : mo === 1 && y % by === 0) {
        line(ax, X(i), T + ph, X(i), T + ph + 4);
        text(ax, X(i) + 2, T + ph + 14, vis.length <= 24 && mo !== 1 ? fmtD(r.date).slice(0, 3) : String(y));
      }
    });
    line(ax, L, T + ph, L + pw, T + ph);
    const i = vis.findIndex((r) => r.date === m);
    if (i >= 0) {
      const v = soiAt.get(m), cx = X(i) + bw / 2;
      line(soiSvg, cx, T, cx, T + ph, 'cx');
      // plate at the cursor's end in the band the bar points away from (top for a negative bar), clear of the bars
      tag(soiSvg, cx + (cx > L + pw * 0.7 ? -6 : 6), v < 0 ? T + 10 : T + ph - 6, `${fmtD(m)} ${sgn(v)}`, { on: true, anchor: cx > L + pw * 0.7 ? 'end' : 'start', W });
    }
    g.addEventListener('click', (e) => { const r = e.target.closest('rect[data-m]'); if (r) pick(r.dataset.m); });
  }

  function drawScatter(s, m) {
    const W = innerW(cpl.parentNode), H = phone() ? 260 : 280, L = 26, R = 10, T = 12, B = 22, pw = W - L - R, ph = H - T - B;
    if (!pairs.length) { cpl.innerHTML = ''; return; }
    const xl = Math.floor(Math.min(-2, ...pairs.map((p) => p.x))), xh = Math.ceil(Math.max(3, ...pairs.map((p) => p.x)));
    const ye = Math.ceil(Math.max(3, ...pairs.map((p) => Math.abs(p.y))));
    const X = (v) => L + ((v - xl) / (xh - xl)) * pw, Y = (v) => T + ((ye - v) / (2 * ye)) * ph;
    cpl.innerHTML = '';
    cpl.setAttribute('viewBox', `0 0 ${W} ${H}`); cpl.setAttribute('width', W); cpl.setAttribute('height', H);
    const ax = svgEl('g', { class: 'ax' }, cpl);
    for (let v = xl; v <= xh; v++) { line(ax, X(v), T + ph, X(v), T + ph + 4); text(ax, X(v), T + ph + 14, v ? sgn(v, 0) : '0', { 'text-anchor': 'middle' }); }
    for (let v = -ye; v <= ye; v++) text(ax, L - 6, Y(v) + 3, v ? sgn(v, 0) : '0', { 'text-anchor': 'end' });
    line(ax, L, T + ph, L + pw, T + ph);
    line(cpl, X(0), T, X(0), T + ph, 'zero'); line(cpl, L, Y(0), L + pw, Y(0), 'zero');
    text(cpl, L + pw - 4, T + ph - 6, 'EL NIÑO-LIKE', { class: 'thl', 'text-anchor': 'end' });
    text(cpl, L + 6, T + 10, 'LA NIÑA-LIKE', { class: 'thl' });
    const pg = svgEl('g', { class: 'pts' }, cpl);
    for (const p of pairs) svgEl('rect', { x: (X(p.x) - 1.5).toFixed(1), y: (Y(p.y) - 1.5).toFixed(1), width: 3, height: 3 }, pg);
    // selected analog's path (dashed ink) and the current event (cursor), Jan of onset year onward, 24 months
    const path = (y0) => pairs.filter((p) => p.m >= `${y0}-01` && p.m <= `${y0 + 1}-12`);
    const ay = /^\d{4}/.test(s.cmp) ? +s.cmp.slice(0, 4) : null, ap = ay ? path(ay) : [];
    if (ap.length > 1) svgEl('path', { d: pathD(ap.map((p) => ({ x: X(p.x), y: Y(p.y) }))), class: 'an on' }, cpl);
    if (oy) {
      const cp = path(oy);
      if (cp.length > 1) svgEl('path', { d: pathD(cp.map((p) => ({ x: X(p.x), y: Y(p.y) }))), class: 'now' }, cpl);
    }
    if (ap.length > 1) { const e = ap[ap.length - 1]; tag(cpl, X(e.x) + 5, Y(e.y) + 3, s.cmp, { W }); } // label above both paths
    const sp = pairs.find((p) => p.m === m);
    if (sp) {
      svgEl('rect', { x: X(sp.x) - 4, y: Y(sp.y) - 4, width: 8, height: 8, class: 'cdot' }, cpl);
      const right = X(sp.x) > L + pw * 0.6;
      // plate in the empty quadrant on the far side of zero (top for negative SOI), a cursor leader down to the point
      const ty = sp.y < 0 ? T + 10 : T + ph - 18;
      line(cpl, X(sp.x), sp.y < 0 ? ty + 4 : ty - 10, X(sp.x), Y(sp.y) + (sp.y < 0 ? -5 : 5), 'cx');
      tag(cpl, X(sp.x) + (right ? 4 : -4), ty, `${fmtD(m)} ${sgn(sp.x, 1)} °C · SOI ${sgn(sp.y)}`, { on: true, anchor: right ? 'end' : 'start', W });
    }
    cpl.setAttribute('aria-label', `Coupling scatter, ${pairs.length} months${curLabel ? `, ${curLabel} path in the cursor colour` : ''}${sp ? `. Selected ${fmtD(m)}: Niño 3.4 ${sgn(sp.x)} °C, SOI ${sgn(sp.y)}` : ''}`);
    cpl.onclick = (e) => {
      const b = cpl.getBoundingClientRect(), px = e.clientX - b.left, py = e.clientY - b.top;
      let best = null, bd = 144;
      for (const p of pairs) { const d = (X(p.x) - px) ** 2 + (Y(p.y) - py) ** 2; if (d < bd) { bd = d; best = p; } }
      if (best) pick(best.m);
    };
  }

  function draw(s) {
    // selected month: a picked month, else the month of d; SOI may lag d, so fall back to the last SOI month
    let m = s.sel?.type === 'month' ? s.sel.id.split('@')[1] : (s.d || last).slice(0, 7);
    const lag = !soiAt.has(m);
    if (lag) m = last;
    curM = m;
    $('#soi-sub', el).textContent = `${s.r.toUpperCase()} · cursor ${fmtD(m)}${lag && s.d ? ` · no SOI yet for ${fmtD(s.d.slice(0, 7))}` : ''}`;
    read.textContent = `${fmtD(m)} SOI ${sgn(soiAt.get(m))}${n34.has(m) ? ` · Niño 3.4 ${sgn(n34.get(m), 2)}` : ''}`;
    drawBars(s, m);
    drawScatter(s, m);
  }
  soiSvg.addEventListener('keydown', (e) => {
    const k = { ArrowLeft: -1, ArrowRight: 1, PageUp: -12, PageDown: 12 }[e.key];
    if (!k) return;
    e.preventDefault();
    const i = soi.findIndex((r) => r.date === curM);
    pick(soi[Math.max(0, Math.min(soi.length - 1, i + k))].date);
  });
  redrawOn(el, (s) => draw(s), ['d', 'r', 'cmp', 'sel']);
}
