// Front panel: the current reading, always on screen. Ends in the Selection block (the attach point: a later surface reads state.getSelection() and fills #sel-slot).
import { $, esc, sgn, minus, fmtD, svgEl, empty, data, weekly, BOXES, box, THRESHOLDS, delta, weekRank, analogAt, analogPeak, oniContext, dayOfYear, signalsFor } from './core.js';
import { subscribe, select, togglePin, get, query } from './state.js';
import { binColor, segments } from './scale.js';
import { sourceMeter } from './sources.js';
import { sigValue } from './signals.js';

let ix = null, rows = null, meta = null, imp = null, sigLatest = null;
const SHORT = { weak: 'WEAK', moderate: 'MOD', strong: 'STR', 'very strong': 'VERY STRONG' };

export async function mountFront() {
  [ix, rows, meta, imp, sigLatest] = await Promise.all([data.ix, weekly, data.meta, data.imp, data.sig]);
  if (!rows) {
    for (const id of ['f-ladder', 'f-deltas', 'f-pair']) $('#' + id).hidden = true;
    empty($('#f-boxes'), 'Weekly Niño indices are unavailable.');
  }
  sources();
  subscribe((s, ch) => {
    if (rows && (ch.has('*') || ch.has('box') || ch.has('cmp') || ch.has('d') || ch.has('pin'))) reading(s);
    renderSelection(s);
  });
  addEventListener('themechange', () => rows && reading(get()));
  let w = 0;
  new ResizeObserver(([e]) => { if (rows && Math.round(e.contentRect.width) !== w) { w = Math.round(e.contentRect.width); reading(get()); } }).observe($('#ladder'));

  $('#pinsel').addEventListener('click', async () => { const s = get(), id = pinId(s, await focus(s)); if (id) togglePin(id); });
  $('#cite').addEventListener('click', async () => copy(await citation(get()), 'Citation copied'));
  $('#copylink').addEventListener('click', () => copy(location.href, 'Link copied'));
}

// ---------------------------------------------------------------- reading: readout, phase, ladder, deltas, box table, ONI/SOI
function reading(s) {
  const b = box(s.box), last = rows[rows.length - 1], v = last[b.key];
  $('#bigk').textContent = `${b.name} · weekly`;
  $('#bigd').textContent = `wk of ${fmtD(last.date)}`;
  $('#bigv').textContent = sgn(v);
  const st = ix.state || {};
  $('#phase').innerHTML = st.phase ? `${esc(st.phase)}${st.strength ? `<span>${esc(st.strength)}</span>` : ''}` : '';
  ladder(b, v, s);
  const d30 = delta(rows, b.key, 30), d90 = delta(rows, b.key, 90);
  $('#d30').textContent = sgn(d30);
  $('#d90').textContent = sgn(d90);

  const tb = $('#chrows');
  tb.innerHTML = BOXES.map((c) => {
    const series = rows.slice(-53).map((r) => r[c.key]).filter((x) => x != null);
    const lo = Math.min(...series, 0), hi = Math.max(...series, 1);
    const px = (i) => (i / Math.max(1, series.length - 1)) * 72, py = (q) => 17 - ((q - lo) / (hi - lo)) * 16;
    const on = c.k === s.box, pin = `box:${c.k}@${s.d || last.date}`, val = last[c.key];
    return `<tr aria-selected="${on}" data-k="${c.k}">
      <td><button class="rowbtn" data-k="${c.k}" aria-pressed="${on}">${esc(c.name)}</button></td>
      <td><i class="sw" style="background:${binColor(val) || 'transparent'}"></i></td>
      <td class="v">${sgn(val)}</td>
      <td><svg viewBox="0 0 72 18" aria-hidden="true"><line x1="0" x2="72" y1="${py(0).toFixed(1)}" y2="${py(0).toFixed(1)}"/><path d="${series.map((q, i) => (i ? 'L' : 'M') + px(i).toFixed(1) + ',' + py(q).toFixed(1)).join('')}"/></svg></td>
      <td><button class="pin" data-pin="${esc(pin)}" aria-pressed="${s.pin.includes(pin)}" aria-label="Pin ${esc(c.name)} to bench">+</button></td></tr>`;
  }).join('');

  const oc = oniContext(ix.oni);
  $('#oni').textContent = oc ? sgn(oc.last.value, 2) : '–';
  $('#onin').innerHTML = oc ? `${esc(oc.last.season)} ${esc(oc.last.year)}${oc.prior ? `<br>${oc.record ? '<b>Record</b> · ' : ''}prior high ${sgn(oc.prior.value, 2)} (${esc(oc.prior.season)} ${esc(oc.prior.year)})` : ''}` : '';
  const soi = ix.soi || [];
  if (soi.length) {
    const lastS = soi[soi.length - 1], s3 = soi.slice(-3).reduce((a, q) => a + q.value, 0) / Math.min(3, soi.length);
    $('#soi').textContent = sgn(lastS.value);
    $('#soin').innerHTML = `${esc(fmtD(lastS.date))}<br>3-mo mean <b>${sgn(s3)}</b>`;
    soiBars(soi.slice(-12));
  }
}

function ladder(b, v, s) {
  const svg = $('#ladder');
  svg.innerHTML = '';
  const W = svg.clientWidth;
  if (!W || v == null) return;
  const max = Math.max(4, Math.ceil(v)), x = (t) => 1 + ((W - 2) * Math.max(0, Math.min(t, max))) / max;
  svg.setAttribute('aria-label', `${b.name} ${sgn(v)} °C on a 0 to +${max} strength scale`);
  for (const sg of segments(0, Math.max(0, v))) svgEl('rect', { x: x(sg.from), y: 26, width: Math.max(0, x(sg.to) - x(sg.from)), height: 7, fill: sg.color }, svg);
  svgEl('line', { x1: x(0), x2: x(max), y1: 33.5, y2: 33.5, class: 'base' }, svg);
  for (let t = 0; t <= max; t += 0.5) svgEl('line', { x1: x(t), x2: x(t), y1: 33, y2: t % 1 ? 36 : 38, class: 'tk' }, svg);
  for (let t = 0; t <= max; t++) svgEl('text', { x: x(t), y: 48, 'text-anchor': t ? (t === max ? 'end' : 'middle') : 'start' }, svg).textContent = t ? `+${t}` : '0';
  const roomy = x(1) - x(0.5) >= 28; // on a long ladder (Niño 1+2) only the top threshold is named
  for (const [t, n] of THRESHOLDS) {
    svgEl('line', { x1: x(t), x2: x(t), y1: 12, y2: 26, class: 'tk' }, svg);
    if (roomy || t === 2) svgEl('text', { x: x(t) + 3, y: 20 }, svg).textContent = SHORT[n];
  }
  const refs = [];
  const r = weekRank(rows, b.key);
  if (r.prev) refs.push([r.prev.v, `${sgn(r.prev.v)} · ${r.prev.y} THIS WK`]);
  const an = b.key === 'nino34' && (ix.analogs || []).find((a) => a.label === s.cmp);
  if (an) refs.push([analogPeak(an).nino34, `${sgn(analogPeak(an).nino34)} · ${an.label} PEAK`]);
  refs.forEach(([rv, txt], i) => {
    const y = 61 + i * 14, far = x(rv) > W * 0.5;
    svgEl('line', { x1: x(rv), x2: x(rv), y1: 24, y2: y + 1, class: 'ref' }, svg);
    svgEl('text', { x: x(rv) + (far ? -4 : 4), y, 'text-anchor': far ? 'end' : 'start', class: 'ref-t' }, svg).textContent = txt;
  });
  svg.style.height = `${50 + refs.length * 14}px`;
  const nx = x(v);
  svgEl('line', { x1: nx, x2: nx, y1: 22, y2: 38, class: 'needle' }, svg);
  svgEl('path', { d: `M${nx},22 l-4,-6 h8 z`, class: 'needle-h' }, svg);
}

function soiBars(s12) {
  const sb = $('#soibars');
  sb.innerHTML = '';
  const W = sb.clientWidth || 120, bw = W / s12.length, k = 10 / Math.max(1, ...s12.map((q) => Math.abs(q.value)));
  svgEl('line', { x1: 0, x2: W, y1: 11, y2: 11 }, sb);
  s12.forEach((q, i) => svgEl('rect', { x: i * bw + 1, width: Math.max(1, bw - 2), y: q.value > 0 ? 11 - q.value * k : 11, height: Math.max(1, Math.abs(q.value) * k), class: i === s12.length - 1 ? 'last' : '' }, sb));
}

// ---------------------------------------------------------------- sources meter
function sources() {
  const m = sourceMeter(meta);
  if (!m) { $('#srcs').hidden = true; return; }
  $('#srcs').innerHTML = m.html;
  $('#srcs').setAttribute('aria-label', m.label);
}

// ---------------------------------------------------------------- Selection
// Facts for the current focus: custom sel > region > sig > box.
let selTok = 0;
async function renderSelection(s) {
  const t = ++selTok;
  const fc = await focus(s), f = await facts(s, fc);
  if (t !== selTok) return;
  $('#selq').innerHTML = f.q;
  $('#seldl').innerHTML = f.rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('') + (f.note ? `<dd class="note">${esc(minus(f.note))}</dd>` : '');
  const id = pinId(s, fc);
  $('#pinsel').disabled = !id;
  $('#pinsel').setAttribute('aria-pressed', !!id && s.pin.includes(id));
  $('#pinsel').textContent = id && s.pin.includes(id) ? 'Unpin' : 'Pin to bench';
  $('#benchn').textContent = `${s.pin.length} pinned`;
  $('#pinq').textContent = s.pin.length ? `?pin=${s.pin.join(',')}` : '';
}

async function focus(s) {
  if (s.sel) return { type: 'sel', o: s.sel };
  if (s.region) { const o = imp?.regions?.find((r) => r.id === s.region); if (o) return { type: 'region', o }; }
  if (s.sig) {
    const sg = s.issue ? await signalsFor(s.issue) : sigLatest; // a missing archive issue has no signals: never fall back to latest
    const o = sg?.signals?.find((x) => x.id === s.sig);
    if (o) return { type: 'sig', o, issue: sg };
  }
  return { type: 'box' };
}

async function facts(s, fc) {
  const cmp = `<br>against <em>${esc(s.cmp)}</em>`;
  if (fc.type === 'sel') return { q: `<em>${esc(fc.o.title)}</em>`, rows: (fc.o.facts || []).map(([k, v]) => [k, minus(v)]), note: fc.o.src };
  if (fc.type === 'region') {
    const r = fc.o;
    return { q: `<em>${esc(r.name)}</em><br>${esc(r.phase || '')}`, rows: [['Effect', r.effect], ['Season', r.season], ['Sectors', (r.sectors || []).join(', ')]], note: r.note };
  }
  if (fc.type === 'sig') {
    const g = fc.o;
    return { q: `<em>${esc(g.title)}</em><br>issued ${esc(fmtD(fc.issue?.date))}`, rows: [['Severity', g.severity], ['Value', sigValue(g).join(' ').trim()], ['Region', g.region || '–'], ['Data to', fmtD(fc.issue?.data_date)]], note: g.detail };
  }
  const b = box(s.box);
  if (!rows) return { q: `<em>${esc(b.name)}</em>${cmp}`, rows: [['Map day', fmtD(s.d)]] };
  const last = rows[rows.length - 1], v = last[b.key], r = weekRank(rows, b.key), out = [['Anomaly', `${sgn(v)} °C`], ['Rank, this week', `${r.rank} of ${r.n} yrs`]];
  if (r.prev) out.push(['Prior high', `${sgn(r.prev.v)} (${r.prev.y})`]);
  const an = b.key === 'nino34' && (ix.analogs || []).find((a) => a.label === s.cmp);
  if (an) out.push([`${an.label}, same day`, sgn(analogAt(an, dayOfYear(last.date)).nino34)]);
  if (s.d) out.push(['Map day', fmtD(s.d)]);
  return { q: `<em>${esc(b.name)}</em> · wk of ${esc(fmtD(last.date))}${cmp}`, rows: out };
}

// Pin id for what Selection shows (fc = focus(s)): a sig that the shown issue lacks pins the box instead.
function pinId(s, fc) {
  if (s.sel?.id) return `cell:${s.sel.id}`;
  if (fc.type === 'region') return `region:${s.region}${fc.o.season ? '@' + fc.o.season : ''}`;
  if (fc.type === 'sig') return `sig:${s.sig}`;
  return `box:${s.box}@${s.d || rows?.[rows.length - 1]?.date || ''}`.replace(/@$/, '');
}

// Plain-text citation from the state and its sources.
async function citation(s) {
  const today = new Date().toISOString().slice(0, 10), url = `milindkudapa.com/el-nino/${query(s)}`;
  let what;
  const fc = await focus(s);
  if (s.sel) what = `${s.sel.title} (${(s.sel.facts || []).map(([k, v]) => `${k} ${v}`).join(', ')}${s.sel.src ? `; ${s.sel.src}` : ''})`;
  else if (fc.type === 'region') { const r = fc.o; what = `${r.name} (${r.effect}, ${r.season}; curated El Niño impacts)`; }
  else if (fc.type === 'sig') { const g = fc.o; what = `signal "${g.title}" (${sigValue(g).join(' ').trim()}), issued ${fc.issue?.date}`; }
  else if (rows) { const b = box(s.box), last = rows[rows.length - 1]; what = `${b.name} wk of ${last.date} (${sgn(last[b.key])} °C, CPC weekly OISST, base ${(ix.baseline || '').replace('-', '–')})`; }
  else what = box(s.box).name;
  return `El Niño Watch, ${what}, accessed ${today}, ${url}`;
}

// Clipboard with a spoken result; headless and insecure contexts reject, which is reported, not thrown.
export function copy(text, ok) {
  const say = (m) => { $('#live').textContent = m; };
  if (!navigator.clipboard) return say('Copy is unavailable here');
  navigator.clipboard.writeText(text).then(() => say(ok), () => say('Copy is unavailable here'));
}

// Row and pin clicks (delegated once).
document.addEventListener('click', (e) => {
  const p = e.target.closest('[data-pin]');
  if (p) { e.stopPropagation(); togglePin(p.dataset.pin); return; }
  const r = e.target.closest('#chrows tr[data-k], #chrows .rowbtn');
  if (r) select('box', r.dataset.k);
});
