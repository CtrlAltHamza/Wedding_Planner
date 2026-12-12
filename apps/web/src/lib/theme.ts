export function preferredTheme() {
  try {
    const saved = localStorage.getItem('wedding-planner-theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    /* Preference storage is optional. */
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
export function applyTheme(theme: 'light' | 'dark') {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem('wedding-planner-theme', theme);
  } catch {
    /* Preference storage is optional. */
  }
}
