// Source status from data/meta.json: per-source footer list (ok/failed + fetch time) and the front-panel meter.
// Pure functions returning escaped HTML; the shell owns #sources and #srcs and decides where to put it.
import { esc, fmtUTC } from './core.js';

const list = (meta) => (Array.isArray(meta?.sources) ? meta.sources : []);
const when = (x) => (typeof x.fetched === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(x.fetched) ? fmtUTC(x.fetched) : null);

// {ok, n} for the issue line ("sources 7/7").
export const sourceCount = (meta) => { const s = list(meta); return { ok: s.filter((x) => x.ok).length, n: s.length }; };

// <ul class="srclist"> with one <li> per source. '' when meta has no sources.
export function sourceList(meta) {
  const s = list(meta);
  if (!s.length) return '';
  return `<ul class="srclist">${s.map((x) => {
    const t = when(x);
    return `<li class="${x.ok ? 'ok' : 'bad'}"><span aria-hidden="true">${x.ok ? '■' : '□'}</span> ${esc(x.name)}`
      + `<span class="sr-only">${x.ok ? ', ok' : ''}</span>${x.ok ? '' : ' · <b>failed</b>'}${t ? ` · ${x.ok ? 'fetched' : 'last fetched'} ${esc(t)}` : ''}</li>`;
  }).join('')}</ul>`;
}

// Inner HTML + aria-label for the front-panel meter link (#srcs). null when meta has no sources.
export function sourceMeter(meta) {
  const s = list(meta), { ok, n } = sourceCount(meta);
  if (!n) return null;
  const bad = s.filter((x) => !x.ok).map((x) => x.name);
  return {
    html: `<i aria-hidden="true">${s.map((x) => `<s class="${x.ok ? '' : 'bad'}"></s>`).join('')}</i>${ok}/${n} sources`,
    label: `${ok} of ${n} sources ok${bad.length ? `, failed: ${bad.join(', ')}` : ''}. Go to source list`,
  };
}
