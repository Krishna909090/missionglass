export type Theme = 'dark' | 'light' | 'system';

export function savedTheme(): Theme {
  const value = localStorage.getItem('theme');
  return value === 'light' || value === 'system' ? value : 'dark';
}

export function applyTheme(theme: Theme) {
  localStorage.setItem('theme', theme);
  document.documentElement.dataset.theme = theme;
}
