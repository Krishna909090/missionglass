// Runs before the page is drawn, so a saved theme never flashes in the other colours first.
try {
  const saved = localStorage.getItem('theme');
  if (saved === 'light' || saved === 'dark') document.documentElement.dataset.theme = saved;
} catch {
  // Storage can be switched off. The page then follows the computer.
}
