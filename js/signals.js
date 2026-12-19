import { d3, REDUCE, $, parseDay, fmtDay, fmtTime, sgn, esc, empty, getJSON } from './core.js';

const SEV = { major: 0, notable: 1, watch: 2, info: 3 };

const metricName = (m) => String(m ?? '')
  .replace(/nino12/g, 'Niño 1+2').replace(/nino34/g, 'Niño 3.4').replace(/nino3/g, 'Niño 3').replace(/nino4/g, 'Niño 4')
  .replace(/_d(\d+)$/, ' $1-day change').replace(/_minus_/g, ' minus ').replace(/_vs_analog/, ' vs past event').replace(/_rank$/, ' rank').replace(/_threshold$/, ' threshold').replace(/_/g, ' ');

// Formatting only: sign and unit by metric pattern. Never a new number.
function metricValue(metric, v) {
  const m = String(metric ?? '');
  if (typeof v !== 'number') return esc(v);
  if (/_rank$/.test(m)) return `No. ${esc(v)}`;
  if (/_d\d+$|minus|_threshold$|_vs_analog$/.test(m)) return `${sgn(v)} °C`;
  if (/^oni$/i.test(m)) return sgn(v, 2);
  if (/^soi$/i.test(m)) return sgn(v);
  return esc(v);
}
const metric = (s) => (s.value != null ? `<p class="metric"><span>${esc(metricName(s.metric))}</span> <b>${metricValue(s.metric, s.value)}</b></p>` : '');

function renderBrief(b) {
  const el = $('#brief');
  if (!b || !Array.isArray(b.signals)) return empty(el, 'This brief could not be loaded.');
  const dd = parseDay(b.data_date || '');
  const list = b.signals.map((s, i) => ({ s, i })).sort((a, z) => (SEV[a.s.severity] ?? 9) - (SEV[z.s.severity] ?? 9) || a.i - z.i).map((x) => x.s)
    .filter((s) => s.id !== 'phase'); // the headline above already says it
  const major = list.filter((s) => s.severity === 'major');
  const notable = list.filter((s) => s.severity === 'notable');
  const rest = list.filter((s) => s.severity !== 'major' && s.severity !== 'notable');
  const sevTag = (s) => `<p class="sev"><span>${esc(s.severity)}</span>${s.region ? ` · ${esc(s.region)}` : ''}</p>`;
  el.innerHTML = `
    <div class="brief-top">
      <p class="headline">${esc(b.headline)}</p>
      <p class="summary">${esc(b.summary)}</p>
      <p class="small">Brief for ${b.date ? fmtDay(parseDay(b.date)) : '–'}${dd ? ` · index data through the week of ${fmtDay(dd)}` : ''}</p>
    </div>
    ${major.length ? `<ol class="sig-lead">${major.map((s) => `<li class="sig sev-${esc(s.severity)}">${sevTag(s)}<h3>${esc(s.title)}</h3><p>${esc(s.detail)}</p>${metric(s)}</li>`).join('')}</ol>` : ''}
    ${notable.length ? `<h4 class="sig-sub">Notable</h4><ol class="cards">${notable.map((s) => `<li class="sig card-sig sev-${esc(s.severity)}">${sevTag(s)}<h3>${esc(s.title)}</h3><p>${esc(s.detail)}</p>${metric(s)}</li>`).join('')}</ol>` : ''}
    ${rest.length ? `<h4 class="sig-sub">Watch &amp; context</h4><ul class="sig-compact">${rest.map((s) => `<li class="sig sev-${esc(s.severity)}"><span class="tag">${esc(s.severity)}</span><div><b>${esc(s.title)}</b><p>${esc(s.detail)}</p>${metric(s)}</div></li>`).join('')}</ul>` : ''}`;
  if (!REDUCE) d3.selectAll('#brief .sig').style('opacity', 0).style('transform', 'translateY(10px)')
    .transition().duration(500).delay((d, i) => 60 * i).style('opacity', 1).style('transform', 'translateY(0px)');
}

export function signalsSection(sig, sigIndex) {
  const sel = $('#sig-date');
  const dates = (Array.isArray(sigIndex) && sigIndex.length ? sigIndex : sig?.date ? [sig.date] : []).slice().sort().reverse();
  if (!dates.length && !sig) { sel.closest('label').hidden = true; return empty($('#brief'), 'No daily brief is available yet.'); }
  sel.innerHTML = dates.map((d) => `<option value="${esc(d)}">${fmtDay(parseDay(d))}</option>`).join('');
  sel.disabled = dates.length < 2;
  const cache = new Map(sig?.date ? [[sig.date, sig]] : []);
  let first = true;
  sel.addEventListener('change', async () => {
    first = false;
    const d = sel.value;
    try {
      if (!cache.has(d)) cache.set(d, await getJSON(`data/signals/${d}.json`));
      renderBrief(cache.get(d));
    } catch (e) { console.warn(e); empty($('#brief'), `The brief for ${fmtDay(parseDay(d))} could not be loaded.`); }
  });
  const go = () => { if (sig) renderBrief(sig); else sel.dispatchEvent(new Event('change')); };
  // first render waits until the section is close, so the card stagger is actually seen
  if (REDUCE || !('IntersectionObserver' in window)) go();
  else {
    $('#brief').innerHTML = '<div class="skel" style="height:420px"></div>';
    const io = new IntersectionObserver((es) => { if (first && es.some((e) => e.isIntersecting)) { first = false; io.disconnect(); go(); } }, { rootMargin: '0px 0px -10% 0px' });
    io.observe($('#signals'));
  }
}

export function sourcesFooter(meta) {
  const el = $('#sources');
  const src = meta?.sources || [];
  if (!src.length) return empty(el, 'Source status is unavailable.');
  const lay = meta.map?.sst_anomaly_layer;
  el.innerHTML = `<ul class="src">${src.map((s) => {
    const href = /^https?:\/\//.test(s.url) ? s.url : '';
    const f = s.fetched ? new Date(s.fetched) : null;
    return `<li><span class="st ${s.ok ? 'ok' : 'bad'}">${s.ok ? 'ok' : 'failed'}</span>
      ${href ? `<a href="${esc(href)}" rel="noopener">${esc(s.name)}</a>` : `<span>${esc(s.name)}</span>`}
      <small>${f ? `fetched ${fmtDay(f)} ${fmtTime(f)} UTC` : ''}</small></li>`;
  }).join('')}</ul>
  ${lay ? `<p class="small">Map imagery: ${esc(lay.dataset || lay.layer)}, latest ${esc(lay.latest_date || 'n/a')}. Basemap: NASA GIBS VIIRS Black Marble and coastlines. World map: Natural Earth via world-atlas.</p>` : ''}`;
  $('#foot-updated').textContent = `Data last updated ${meta.updated ? `${fmtDay(new Date(meta.updated))} ${fmtTime(new Date(meta.updated))} UTC` : '–'}`;
}

