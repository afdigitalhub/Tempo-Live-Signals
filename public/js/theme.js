// Light and dark themes: remembered on this device; pages can react when it changes.
const listeners = new Set();

export function getTheme() {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

export function setTheme(t) {
  const theme = t === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', theme);
  try { localStorage.setItem('tfx-theme', theme); } catch { /* storage unavailable */ }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#f5f7fb' : '#070d1a');
  listeners.forEach((fn) => { try { fn(theme); } catch { /* ignore */ } });
}

export function toggleTheme() { setTheme(getTheme() === 'light' ? 'dark' : 'light'); }

export function onThemeChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
