import { $, $$, REDUCE, getJSON, section, parseDay, ribbon, setRibbonData, empty, sgn, fmtMonth, parseMonth } from './js/core.js';
import { statePanel, signalStrip, heroRibbon, heroMap } from './js/hero.js';
import { evolutionDek, seriesChart, analogChart, hovmoller } from './js/evolution.js';
import { soiChart, coupling } from './js/atmosphere.js';
import { impactsSection } from './js/impacts.js';
import { signalsSection, sourcesFooter } from './js/signals.js';

// Each file loads on its own; each section renders as soon as its data is in. A failed file is null.
const load = (f) => getJSON(f).catch(() => { console.warn('unavailable:', f); return null; });
const P = {
  meta: load('data/meta.json'),
  ix: load('data/indices.json'),
  hov: load('data/hovmoller.json'),
  imp: load('data/impacts.json'),
  sig: load('data/signals.json'),
  sigIndex: load('data/signals/index.json'),
};

// ---------------------------------------------------------------- chrome: ribbons, scrollspy, reveals
$$('canvas.ribbon').forEach(ribbon);

// chip rows fade at the edge only when they actually scroll
const chipOver = (c) => c.classList.toggle('over', c.scrollWidth > c.clientWidth + 1);
const chipRO = new ResizeObserver((es) => es.forEach((e) => chipOver(e.target)));
$$('.chips').forEach((c) => chipRO.observe(c));
document.fonts?.ready.then(() => $$('.chips').forEach(chipOver));

const links = new Map($$('.masthead nav a').map((a) => [a.getAttribute('href').slice(1), a]));
if ('IntersectionObserver' in window) {
  const spy = new IntersectionObserver((es) => {
    for (const e of es) {
      if (!e.isIntersecting) continue;
      links.forEach((a, id) => (id === e.target.id ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
      const a = links.get(e.target.id);
      const nav = a?.parentElement;
      if (a && nav && nav.scrollWidth > nav.clientWidth) { const l = a.offsetLeft - nav.offsetLeft, pad = 16; if (l - pad < nav.scrollLeft || l + a.offsetWidth + pad > nav.scrollLeft + nav.clientWidth) nav.scrollTo({ left: Math.max(0, l - pad), behavior: REDUCE ? 'auto' : 'smooth' }); }
    }
  }, { rootMargin: '-45% 0px -50% 0px' });
  links.forEach((_, id) => { const s = document.getElementById(id); if (s) spy.observe(s); });

  const rv = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); rv.unobserve(e.target); } }), { threshold: 0.12 });
  $$('[data-reveal]').forEach((el, i) => { if (REDUCE) el.classList.add('in'); else rv.observe(el); });
} else $$('[data-reveal]').forEach((el) => el.classList.add('in'));

// Phone: the section row tucks away while scrolling down and comes back on any scroll up (CSS ignores .tuck on wide screens).
const mast = $('.masthead');
let lastY = scrollY;
addEventListener('scroll', () => {
  const y = scrollY, d = y - lastY;
  if (Math.abs(d) < 6) return;
  mast.classList.toggle('tuck', d > 0 && y > 160);
  lastY = y;
}, { passive: true });

// ---------------------------------------------------------------- sections
P.meta.then((meta) => {
  section('map', '#hero-map', () => heroMap(meta, P.ix), 'The Pacific map could not be drawn.');
  section('sources', '#sources', () => sourcesFooter(meta), 'Source status could not be shown.');
});

P.hov.then((hov) => {
  setRibbonData(hov);
  section('ribbon', '#eq-ribbon', () => heroRibbon(hov), '');
  section('hovmoller', '#hov', () => hovmoller(hov), 'The equatorial section could not be drawn.');
});

P.ix.then((ix) => {
  const daily = (ix?.daily || []).map((d) => ({ ...d, t: parseDay(d.date) })).filter((d) => d.t).sort((a, b) => a.t - b.t);
  section('state', '#state', () => statePanel(ix), 'The current ENSO state could not be shown.');
  section('evo-dek', '#evo-dek', () => evolutionDek(daily), '');
  section('series', '#series', () => seriesChart(daily), 'The Niño 3.4 chart could not be drawn.');
  section('analogs', '#analogs', () => analogChart(ix, daily), 'The past-event comparison could not be drawn.');
  section('soi', '#soi', () => soiChart(ix), 'The SOI chart could not be drawn.');
  section('coupling', '#coupling', () => coupling(ix, daily), 'The coupling indicator could not be drawn.');
  const s = ix?.state;
  if (s?.soi_latest != null) {
    const d = parseMonth(s.soi_date || '');
    $('#atm-dek').textContent = `The Southern Oscillation Index, a pressure see-saw across the Pacific, read ${sgn(s.soi_latest)} for ${d ? fmtMonth(d) : 'the latest month'}. When it stays negative, the trade winds are slackening and the atmosphere is reinforcing the warm ocean.`;
  }
});

Promise.all([P.imp, P.ix, P.hov]).then(([imp, ix, hov]) => {
  section('impacts', '.imp-layout', () => impactsSection(imp, ix?.state || null, hov), 'The impacts map could not be drawn.');
});

Promise.all([P.sig, P.sigIndex]).then(([sig, idx]) => {
  section('signal-strip', '#sig-strip', () => signalStrip(sig), '');
  section('signals', '#brief', () => signalsSection(sig, idx), 'The daily brief could not be shown.');
});

// Nothing at all? Say so once at the top.
Promise.all(Object.values(P)).then((all) => { if (all.every((x) => x == null)) empty($('#now-dek'), 'Data could not be loaded. Please reload the page.'); });
