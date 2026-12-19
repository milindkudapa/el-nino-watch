// Signals: the severity-grouped instrument log (console) and the full log with headline + archive select (signals view).
import { $, esc, sgn, minus, fmtD, empty, data, signalOrder, signalsFor, redrawOn, BOXES, SEVERITIES } from './core.js';
import { set } from './state.js';

const LEVEL = { info: 1, watch: 2, notable: 3, major: 4 };

// Value + unit for the right-hand column. Unknown metrics show the raw value and the metric name; never an invented unit.
export function sigValue(g) {
  const v = g?.value, m = String(g?.metric || '');
  if (v == null || Number.isNaN(+v)) return ['–', ''];
  if (/^(ONI|SOI)$/i.test(m)) return [sgn(v, m.toUpperCase() === 'ONI' ? 2 : 1), m.toUpperCase()];
  if (/_rank$/.test(m)) return [`#${v}`, 'rank'];
  if (/centroid_shift_deg/.test(m)) return [(+v).toFixed(1), '° lon'];
  if (/_d\d+$|_threshold$|_minus_|_vs_/.test(m)) return [sgn(v), '°C'];
  return [String(v), m];
}

// Signal → box key, by region name ("Niño 1+2") or metric prefix ("nino12_rank"). null when it is not about one box.
const boxFor = (g) => (BOXES.find((b) => b.name === g.region) || BOXES.find((b) => String(g.metric || '').startsWith(b.key + '_')))?.k || null;

export async function mount(el) {
  el.innerHTML = `<div class="ph"><h2>Signals</h2><span class="meta"></span>
    <div class="r"><select class="sq" aria-label="Signals issue date"></select></div></div>
    <div class="sg-head" hidden><h3></h3><p></p></div>
    <div class="pb"></div>`;
  const meta = $('.meta', el), sel = $('select', el), head = $('.sg-head', el), body = $('.pb', el);
  const [latest, index] = await Promise.all([data.sig, data.sigIndex]);
  const dates = (Array.isArray(index) && index.length ? [...index] : latest?.date ? [latest.date] : []).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().reverse();
  sel.innerHTML = dates.map((d) => `<option value="${esc(d)}">${esc(fmtD(d))}</option>`).join('');
  sel.disabled = dates.length < 2;
  sel.addEventListener('change', () => set({ issue: sel.value }));
  let cur = null; // the issue currently drawn, for click lookups

  body.addEventListener('click', (e) => {
    const b = e.target.closest('button.ent');
    if (!b || !cur) return;
    const g = cur.signals.find((x) => x.id === b.dataset.id);
    if (!g) return;
    const k = boxFor(g);
    // one call: select('box') would clear sig
    set({ sig: g.id, ...(k ? { box: k } : {}), region: null, sel: null });
  });

  let tok = 0;
  redrawOn(el, async (s) => {
    const t = ++tok, issue = s.issue || dates[0];
    if (issue) sel.value = issue;
    const sg = issue ? await signalsFor(issue) : latest;
    if (t !== tok) return;
    cur = Array.isArray(sg?.signals) ? sg : null;
    const full = s.view === 'signals';
    if (!cur) {
      meta.textContent = issue ? `no issue for ${fmtD(issue)}` : 'no issues';
      head.hidden = true;
      return empty(body, issue ? `No signals were published for ${fmtD(issue)}.` : 'Signals are unavailable.');
    }
    const list = signalOrder(cur);
    meta.innerHTML = `<span class="cnt">${list.length} ${list.length === 1 ? 'entry' : 'entries'} · </span>data to ${esc(fmtD(cur.data_date))}`;
    head.hidden = !full || !(cur.headline || cur.summary);
    $('h3', head).textContent = minus(cur.headline || '');
    $('p', head).textContent = minus(cur.summary || '');
    if (!list.length) return empty(body, `No signals in the ${fmtD(cur.date)} issue.`);
    // Walk the ordered list so numbering matches the map markers; a run of one severity = one group.
    let html = '', grp = null;
    list.forEach((g, i) => {
      const sv = SEVERITIES.includes(g.severity) ? g.severity : 'other';
      if (sv !== grp) {
        grp = sv;
        let n = 0; for (let j = i; j < list.length && (SEVERITIES.includes(list[j].severity) ? list[j].severity : 'other') === sv; j++) n++;
        html += `<li class="gh"><span class="lbl">${esc(sv)}</span><span class="lbl">${n}</span></li>`;
      }
      const lv = LEVEL[g.severity] || 0, on = g.id === s.sig, [v, u] = sigValue(g), pid = `sig:${g.id}`;
      html += `<li class="row${on ? ' on' : ''}">
        <button type="button" class="ent" data-id="${esc(g.id)}" aria-pressed="${on}">
          <span class="sev" aria-hidden="true">${[1, 2, 3, 4].map((k) => `<i${k <= lv ? ' class="f"' : ''}></i>`).join('')}</span>
          <span class="no" aria-hidden="true">${g.n}</span>
          <span class="tt"><span class="sr-only">${esc(sv)} severity, signal ${g.n}: </span>${esc(minus(g.title))}</span>
          <span class="mv num">${esc(v)}${u ? `<small>${esc(u)}</small>` : ''}</span>
          <span class="dt">${esc(minus(g.detail))}</span>
        </button>
        <button type="button" class="pin" data-pin="${esc(pid)}" aria-pressed="${s.pin.includes(pid)}" aria-label="Pin signal ${g.n}">+</button>
      </li>`;
    });
    // keep keyboard focus across the re-render (click → sig change → redraw)
    const a = document.activeElement, keep = body.contains(a) ? (a.dataset.id ? `[data-id="${a.dataset.id}"]` : a.dataset.pin ? `[data-pin="${a.dataset.pin}"]` : null) : null;
    body.innerHTML = `<ol class="log">${html}</ol>`;
    if (keep) $(keep, body)?.focus();
  }, ['issue', 'sig', 'pin']);
}
