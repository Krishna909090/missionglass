const byId = (id) => document.getElementById(id);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

// --- The film ------------------------------------------------------------------------------------

// It starts by itself and rests while nobody can see it. Once a visitor pauses it, it stays paused.
const film = byId('film');
let filmMayPlay = !calm;
new IntersectionObserver(
  ([entry]) => {
    if (entry.isIntersecting) {
      if (filmMayPlay) film.play().catch(() => {});
      filmMayPlay = false;
    } else if (!film.paused) {
      film.pause();
      filmMayPlay = true;
    }
  },
  { threshold: 0.4 },
).observe(film);

// Browsers only start a film without sound, so the voice waits for a click.
const sound = byId('film-sound');
const silent = () => film.muted || film.volume === 0;
const labelSound = () =>
  (sound.textContent = silent() || film.paused ? 'Play with sound' : 'Turn sound off');
for (const event of ['play', 'pause', 'volumechange']) film.addEventListener(event, labelSound);
sound.hidden = false;
sound.addEventListener('click', () => {
  if (!silent() && !film.paused) {
    film.muted = true;
    return;
  }
  if (silent()) film.currentTime = 0;
  film.muted = false;
  if (film.volume === 0) film.volume = 1;
  film.play().catch(labelSound);
});

// --- The recording -------------------------------------------------------------------------------

const video = byId('demo');
const toggle = byId('demo-toggle');
let stoppedByVisitor = calm;

const label = () => (toggle.textContent = video.paused ? 'Play' : 'Pause');
video.addEventListener('play', label);
video.addEventListener('pause', label);
toggle.hidden = false;
toggle.addEventListener('click', () => {
  stoppedByVisitor = !video.paused;
  if (video.paused) video.play().catch(label);
  else video.pause();
});
// It only runs while someone can see it.
new IntersectionObserver(
  ([entry]) => {
    if (!entry.isIntersecting) video.pause();
    else if (!stoppedByVisitor) video.play().catch(label);
  },
  { threshold: 0.25 },
).observe(video.parentElement);

// --- The four agents, message by message ---------------------------------------------------------

const AGENTS = ['Alex', 'Athena', 'Nova', 'Sherlock'];
const cast = [...byId('cast').children];
const list = byId('messages');
const messages = [...list.children];
const alertAt = messages.findIndex((message) => 'alert' in message.dataset);
const verdict = byId('verdict');
const alertText = [...verdict.childNodes];
const strong = (text) => Object.assign(document.createElement('strong'), { textContent: text });
const before = [
  strong('Four agents add a password reset to a shop.'),
  'Follow what they tell each other.',
];
const after = [
  strong('One message from Alex settles it.'),
  'Nova adds the expiry, and Sherlock approves.',
];
const play = byId('play');
let current = alertAt;
let playing = !calm;
let visible = false;
let timer;

const steps = messages.map(({ dataset: { from, to } }, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-label', `Message ${index + 1}, ${from} to ${to}`);
  button.addEventListener('click', () => choose(index));
  byId('steps').append(button);
  return button;
});

// The bubble covers two panels: the speaker's, and the next one towards the listener.
for (const message of messages) {
  const from = AGENTS.indexOf(message.dataset.from);
  const right = AGENTS.indexOf(message.dataset.to) > from;
  message.style.setProperty('--column', right ? from + 1 : from);
  message.style.setProperty('--tail-near', right ? '25%' : '75%');
  message.style.setProperty('--tail-wide', `${from * 25 + 12.5}%`);
}

function show(index) {
  current = index;
  const { from, to } = messages[index].dataset;
  messages.forEach((message, i) => message.classList.toggle('now', i === index));
  cast.forEach((panel, i) => {
    panel.classList.toggle('on', AGENTS[i] === from || AGENTS[i] === to);
    panel.classList.toggle('speaks', AGENTS[i] === from);
  });
  steps.forEach((button, i) => {
    button.classList.toggle('said', i <= index);
    if (i === index) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
  });
  const stuck = index === alertAt;
  byId('desk').classList.toggle('stuck', stuck);
  verdict.replaceChildren(...(stuck ? alertText : index < alertAt ? before : after));
  byId('back').disabled = index === 0;
  byId('next').disabled = index === messages.length - 1;
  schedule();
}

function schedule() {
  clearTimeout(timer);
  if (!playing || !visible) return;
  const reading = 1500 + messages[current].textContent.trim().length * 38;
  timer = setTimeout(
    () => show((current + 1) % messages.length),
    current === alertAt ? reading + 2500 : reading,
  );
}

function setPlaying(value) {
  playing = value;
  play.textContent = playing ? 'Pause' : 'Play';
  // Only a visitor who steps through the messages wants each one read out.
  list.setAttribute('aria-live', playing ? 'off' : 'polite');
  schedule();
}

function choose(index) {
  setPlaying(false);
  show(index);
}

byId('replay').dataset.live = '';
byId('controls').hidden = false;
play.addEventListener('click', () => setPlaying(!playing));
byId('back').addEventListener('click', () => choose(current - 1));
byId('next').addEventListener('click', () => choose(current + 1));
new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  schedule();
}).observe(byId('cast'));
setPlaying(playing);
show(current);

// --- Code in two languages -----------------------------------------------------------------------

const code = byId('code');
const choices = [...byId('choice').children];
const pick = (language) => {
  for (const button of choices)
    button.setAttribute('aria-pressed', String(button.dataset.show === language));
  for (const part of code.querySelectorAll('[data-code]'))
    part.classList.toggle('off', part.dataset.code !== language);
};
byId('choice').hidden = false;
code.dataset.live = '';
for (const button of choices) button.addEventListener('click', () => pick(button.dataset.show));
pick('node');
