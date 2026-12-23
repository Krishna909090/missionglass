// Runs before the page is drawn, so a saved theme never flashes in the other colours first.
const root = document.documentElement;
try {
  const saved = localStorage.getItem('theme');
  if (saved === 'light' || saved === 'dark') root.dataset.theme = saved;
} catch {
  // Storage can be switched off. The page then follows the computer.
}

addEventListener('DOMContentLoaded', () => {
  const button = document.getElementById('theme');
  const system = matchMedia('(prefers-color-scheme: dark)');
  const isDark = () => (root.dataset.theme ? root.dataset.theme === 'dark' : system.matches);
  const describe = () => {
    button.title = isDark() ? 'Use the white theme' : 'Use the dark theme';
    button.setAttribute('aria-label', button.title);
  };
  button.addEventListener('click', () => {
    root.dataset.theme = isDark() ? 'light' : 'dark';
    describe();
    try {
      localStorage.setItem('theme', root.dataset.theme);
    } catch {
      // Without storage the choice lasts until the page is closed.
    }
  });
  system.addEventListener('change', describe);
  button.hidden = false;
  describe();
});
