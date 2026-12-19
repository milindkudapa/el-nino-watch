// Boot: theme, data, state, view router, control bar, footer, then each section's mount().
import { $, $$, esc, fmtD, fmtUTC, svgEl, empty, data, weekly, BOXES, REDUCE } from './js/core.js';
import { configure, subscribe, set, select, get, query } from './js/state.js';
import { themeToggle } from './js/theme.js';
import { mountFront, copy } from './js/front.js';
import { sourceList, sourceCount } from './js/sources.js';

// Rack arrangement per view: [panel, 'wide'?]. Order here = visual order. Panels not listed are hidden.
const LAYOUT = {
  console: [['pacific', 'wide'], ['signals'], ['analogs']],
  evolution: [['evolution', 'wide'], ['analogs', 'wide'], ['pacific', 'wide']],
  atmosphere: [['atmosphere', 'wide']],
  impacts: [['impacts', 'wide']],
  signals: [['signals', 'wide']],
};
const SECTIONS = ['pacific', 'signals', 'analogs', 'evolution', 'atmosphere', 'impacts'];

themeToggle($('#toggle'));

// ---------------------------------------------------------------- view router (runs before any panel subscriber)
subscribe((s, ch) => {
  if (!ch.has('*') && !ch.has('view')) return;
  document.documentElement.dataset.view = s.view;
  const lay = LAYOUT[s.view];
  for (const p of $$('.rack > .pan')) {
    const i = lay.findIndex(([n]) => n === p.dataset.panel);
    p.hidden = i < 0;
    p.classList.toggle('wide', i >= 0 && lay[i][1] === 'wide');
    p.classList.toggle('lead', i === 0);
    p.style.setProperty('--o', i < 0 ? 99 : i);
  }
  for (const a of $$('.views a')) a.dataset.view === s.view ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
});
for (const a of $$('.views a')) a.addEventListener('click', (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
  e.preventDefault();
  set({ view: a.dataset.view });
  a.scrollIntoView({ block: 'nearest', inline: 'nearest' });
});

// ---------------------------------------------------------------- control bar
let dates = [];
const idx = () => dates.indexOf(get().d);
const step = (k) => { const i = idx() + k; if (i >= 0 && i < dates.length) set({ d: dates[i] }); };
$('#dprev').addEventListener('click', () => step(-1));
$('#dnext').addEventListener('click', () => step(1));
$('#scrubin').addEventListener('input', (e) => set({ d: dates[+e.target.value] }));

let timer = null;
const play = $('#play');
if (REDUCE) { play.textContent = 'Step'; play.removeAttribute('aria-pressed'); play.setAttribute('aria-label', 'Step one day forward'); }
const stop = () => { clearInterval(timer); timer = null; if (!REDUCE) { play.textContent = 'Play'; play.setAttribute('aria-pressed', 'false'); } };
play.addEventListener('click', () => {
  if (REDUCE) return step(1);
  if (timer) return stop();
  if (idx() >= dates.length - 1) set({ d: dates[0] });
  play.textContent = 'Pause'; play.setAttribute('aria-pressed', 'true');
  timer = setInterval(() => (idx() >= dates.length - 1 ? stop() : step(1)), 400);
});

const seg = (el, items, onPick) => {
  el.innerHTML = items.map(([v, t]) => `<button type="button" data-v="${esc(v)}" aria-pressed="false">${esc(t)}</button>`).join('');
  el.addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) onPick(b.dataset.v); });
};
const pressed = (el, v) => $$('button', el).forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === v));

function controls(s) {
  const i = idx(), n = dates.length;
  $('#dout').textContent = s.d ? fmtD(s.d) : '–';
  $('#dprev').disabled = i <= 0;
  $('#dnext').disabled = i < 0 || i >= n - 1;
  const sc = $('#scrubin');
  sc.value = Math.max(0, i);
  sc.setAttribute('aria-valuetext', s.d ? fmtD(s.d) : 'no map dates');
  $$('#scrub rect').forEach((r, j) => {
    const on = j === i, m = r.classList.contains('m');
    r.classList.toggle('on', on);
    r.setAttribute('y', on ? 4 : m ? 8 : 14);
    r.setAttribute('height', on ? 20 : m ? 16 : 10);
  });
  pressed($('#boxseg'), s.box);
  pressed($('#rangeseg'), s.r);
  pressed($('#cmpseg'), s.cmp);
  pressed($('#seasonseg'), s.season);
  $('#cmpsel').value = s.cmp;
  $('#sectorsel').value = s.sector || '';
  // readout: values bold; every value escaped (the URL is untrusted input)
  $('#qs').innerHTML = esc(query(s)).replace(/=([^&]+)/g, '=<b>$1</b>');
}
$('#copy').addEventListener('click', () => copy(location.href, 'Link copied'));

function buildControls(meta, ix, imp) {
  dates = [...(meta?.map?.sst_anomaly_layer?.available_dates || [])].sort();
  const sc = $('#scrubin');
  sc.max = Math.max(0, dates.length - 1);
  sc.disabled = dates.length < 2;
  play.disabled = dates.length < 2;
  // scrubber ticks: month starts taller, current day is the cursor bar (CSS .on)
  const svg = $('#scrub'), W = 180, w = W / Math.max(1, dates.length);
  dates.forEach((d, j) => svgEl('rect', { x: (j * w).toFixed(2), width: Math.max(1, w - 1).toFixed(2), class: d.endsWith('-01') ? 'm' : '' }, svg));
  svg.setAttribute('viewBox', `0 0 ${W} 28`);

  seg($('#boxseg'), BOXES.slice().reverse().map((b) => [b.k, b.short]), (v) => select('box', v));
  seg($('#rangeseg'), [['1y', '1Y'], ['5y', '5Y'], ['all', 'All']], (v) => set({ r: v }));
  const labels = (ix?.analogs || []).map((a) => a.label);
  seg($('#cmpseg'), labels.map((l) => [l, l]), (v) => select('cmp', v));
  $('#cmpsel').innerHTML = labels.map((l) => `<option value="${esc(l)}">${esc(l)}</option>`).join('');
  $('#cmpsel').addEventListener('change', (e) => select('cmp', e.target.value));
  if (!labels.length) $('#g-cmp').hidden = true;

  seg($('#seasonseg'), [...['DJF', 'MAM', 'JJA', 'SON'].map((x) => [x, x]), ['all', 'All']], (v) => set({ season: v }));
  const sectors = [...new Set((imp?.regions || []).flatMap((r) => r.sectors || []))].sort();
  $('#sectorsel').innerHTML = `<option value="">All sectors</option>` + sectors.map((x) => `<option value="${esc(x)}">${esc(x)}</option>`).join('');
  $('#sectorsel').addEventListener('change', (e) => set({ sector: e.target.value || null }));
  return sectors;
}

// ---------------------------------------------------------------- footer
function footer(meta, ix, rows) {
  const el = $('#sources');
  const { ok, n } = sourceCount(meta);
  const last = rows?.[rows.length - 1];
  const issue = [
    last && `Ocean data <b>wk of ${esc(fmtD(last.date))}</b>`,
    ix?.baseline && `index baseline <b>${esc(ix.baseline.replace('-', '–'))}</b>`,
    meta?.updated && `issued <b>${esc(fmtUTC(meta.updated))}</b>`,
    n && `sources <b>${ok}/${n}</b>`,
  ].filter(Boolean).join(' · ');
  el.innerHTML = `${issue ? `<p class="issue">${issue}</p>` : ''}
    ${n ? sourceList(meta) : '<p class="issue">Source status is unavailable.</p>'}
    <p>Imagery courtesy NASA EOSDIS GIBS · <a href="https://milindkudapa.com/">milindkudapa.com</a></p>`;
}

// ---------------------------------------------------------------- boot
(async () => {
  const [meta, ix, imp, sig, sigIndex, rows] = await Promise.all([data.meta, data.ix, data.imp, data.sig, data.sigIndex, weekly]);
  const sectors = buildControls(meta, ix, imp);
  footer(meta, ix, rows);
  subscribe((s) => controls(s));
  await mountFront();
  // Sections: each owns js/<name>.js and mounts into #p-<name>. One failing section never blanks the page.
  await Promise.all(SECTIONS.map((name) => import(`./js/${name}.js`)
    .then((m) => m.mount($(`#p-${name}`)))
    .catch((e) => { console.warn(name, e); empty($(`#p-${name} .pb`) || $(`#p-${name}`), 'This panel could not be drawn.'); })));
  configure({
    d: dates.length ? dates : null,
    cmp: (ix?.analogs || []).map((a) => a.label),
    sig: null, // ids differ between archive issues: pattern-checked only; unknown ids fall back to the box
    region: Array.isArray(imp?.regions) ? imp.regions.map((r) => r.id) : null,
    issue: Array.isArray(sigIndex) && sigIndex.length ? [...sigIndex].sort() : sig?.date ? [sig.date] : null,
    sector: sectors.length ? sectors : null,
  });
  if (!meta && !ix && !sig) empty($('#f-read'), 'Data could not be loaded. Please reload the page.');
})();

