// Runs before the page is drawn, so the other language is never shown first.
const LANGUAGES = ['node', 'python'];
const page = document.documentElement;

function wantedLanguage() {
  const linked = new URLSearchParams(location.search).get('lang');
  if (LANGUAGES.includes(linked)) return linked;
  try {
    const saved = localStorage.getItem('language');
    if (LANGUAGES.includes(saved)) return saved;
  } catch {
    // Storage can be switched off.
  }
  return 'node';
}
page.dataset.language = wantedLanguage();

addEventListener('DOMContentLoaded', () => {
  const choice = document.getElementById('language');
  const buttons = [...choice.children];
  const mark = () => {
    for (const button of buttons)
      button.setAttribute(
        'aria-pressed',
        String(button.dataset.language === page.dataset.language),
      );
  };
  for (const button of buttons)
    button.addEventListener('click', () => {
      // The two languages differ in length, so keep what the reader looks at in place.
      const seen = [...document.querySelectorAll('.text h2, .text h3')].find(
        (heading) => heading.getBoundingClientRect().top >= 0,
      );
      const before = seen?.getBoundingClientRect().top;
      page.dataset.language = button.dataset.language;
      if (seen) scrollBy({ top: seen.getBoundingClientRect().top - before, behavior: 'instant' });
      mark();
      try {
        localStorage.setItem('language', page.dataset.language);
      } catch {
        // Without storage the choice lasts until the page is closed.
      }
    });
  choice.hidden = false;
  mark();

  for (const snippet of document.querySelectorAll('.snippet')) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Copy';
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(snippet.querySelector('code').textContent);
        button.textContent = 'Copied';
      } catch {
        button.textContent = 'Not copied';
      }
      setTimeout(() => (button.textContent = 'Copy'), 1500);
    });
    snippet.append(button);
  }

  // Shows in the contents which part is being read.
  const links = [...document.querySelectorAll('.side nav a')];
  const parts = links.map((link) => document.getElementById(link.hash.slice(1)));
  let waiting = false;
  const follow = () => {
    waiting = false;
    const passed = parts.filter((part) => part.getBoundingClientRect().top < innerHeight / 3);
    const atEnd = innerHeight + scrollY >= page.scrollHeight - 2;
    const current = atEnd ? parts.at(-1) : (passed.at(-1) ?? parts[0]);
    links.forEach((link, index) => {
      if (parts[index] === current) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    });
  };
  addEventListener(
    'scroll',
    () => {
      if (!waiting) requestAnimationFrame(follow);
      waiting = true;
    },
    { passive: true },
  );
  follow();
});
