// Theme: html[data-theme], localStorage 'theme' (shared with milindkudapa.com). The inline <head> script sets it first.
// On change: one 'themechange' event on window, detail {theme}. Everything drawn in JS repaints on it.

export const theme = () => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';

export function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('theme', t); } catch { /* private mode: theme still applies for this page */ }
  dispatchEvent(new CustomEvent('themechange', { detail: { theme: t } }));
}

// The button names the theme you will switch to: the visible word is CSS (#toggle::after), right at first paint.
export function themeToggle(btn) {
  const label = () => {
    const next = theme() === 'dark' ? 'Light' : 'Dark';
    btn.setAttribute('aria-label', `Switch to ${next.toLowerCase()} theme`);
  };
  btn.addEventListener('click', () => { setTheme(theme() === 'dark' ? 'light' : 'dark'); label(); });
  // Another tab of this site or the parent site changed it.
  addEventListener('storage', (e) => { if (e.key === 'theme' && (e.newValue === 'dark' || e.newValue === 'light') && e.newValue !== theme()) { setTheme(e.newValue); label(); } });
  label();
}
