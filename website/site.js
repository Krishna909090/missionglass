const byId = (id) => document.getElementById(id);

// --- The recording -------------------------------------------------------------------------------

const video = byId('demo');
const toggle = byId('demo-toggle');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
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

// --- The mission, message by message -------------------------------------------------------------

const AGENTS = ['Alex', 'Athena', 'Nova', 'Sherlock'];
/** From the demo mission: who ran a tool, from when to when in seconds, and whether it failed. */
const TOOLS = [
  ['Athena', 4.3, 5.2],
  ['Nova', 9.8, 10.5],
  ['Nova', 11.2, 12.4, true],
  ['Nova', 13.1, 14.2],
  ['Nova', 23.2, 23.9],
];
const LENGTH = 27.8;
const list = byId('messages');
const messages = [...list.children];
const lanes = byId('lanes');
const position = byId('position');
let marks = [];

function draw() {
  const width = lanes.clientWidth;
  if (width === 0) return;
  const small = width < 560;
  const left = small ? 74 : 110;
  const row = small ? 40 : 48;
  const x = (seconds) => left + (seconds / LENGTH) * (width - left - 8);
  const y = (agent) => 14 + AGENTS.indexOf(agent) * row;
  const height = 28 + 3 * row;
  const parts = AGENTS.map(
    (agent) =>
      `<text x="0" y="${y(agent) + 5}">${agent}</text>
       <line class="lane" x1="${left}" x2="${width}" y1="${y(agent)}" y2="${y(agent)}"/>`,
  );
  for (const [agent, from, to, failed] of TOOLS)
    parts.push(
      `<rect class="tool${failed ? ' failed' : ''}" x="${x(from)}" y="${y(agent) - 5}" width="${x(to) - x(from)}" height="10" rx="2"/>`,
    );
  messages.forEach(({ dataset: { t, from, to, repeat } }, index) =>
    parts.push(
      `<g class="talk${repeat ? ' repeat' : ''}" data-index="${index}">
         <line x1="${x(t)}" x2="${x(t)}" y1="${y(from)}" y2="${y(to)}"/>
         <circle cx="${x(t)}" cy="${y(from)}" r="5"/>
         <circle class="to" cx="${x(t)}" cy="${y(to)}" r="5"/>
         <rect x="${x(t) - 9}" y="0" width="18" height="${height}"/>
       </g>`,
    ),
  );
  // Everything in this text comes from this page, not from a visitor.
  lanes.innerHTML = `<svg viewBox="0 0 ${width} ${height}" height="${height}" aria-hidden="true">${parts.join('')}</svg>`;
  marks = [...lanes.querySelectorAll('.talk')];
  show();
}

function show(index = Number(position.value) - 1) {
  position.value = index + 1;
  const { from, to } = messages[index].dataset;
  position.setAttribute('aria-valuetext', `${index + 1} of ${messages.length}, ${from} to ${to}`);
  messages.forEach((message, i) => message.classList.toggle('now', i === index));
  marks.forEach((mark, i) => {
    mark.classList.toggle('now', i === index);
    mark.classList.toggle('later', i > index);
  });
  byId('back').disabled = index === 0;
  byId('next').disabled = index === messages.length - 1;
  const third = messages.findIndex((message) => message.dataset.repeat === '3');
  byId('verdict').classList.toggle('waiting', index < third);
}

lanes.hidden = byId('controls').hidden = false;
list.dataset.live = '';
list.setAttribute('aria-live', 'polite');
position.addEventListener('input', () => show());
byId('back').addEventListener('click', () => show(Number(position.value) - 2));
byId('next').addEventListener('click', () => show(Number(position.value)));
lanes.addEventListener('click', (event) => {
  const mark = event.target.closest('.talk');
  if (mark) show(Number(mark.dataset.index));
});
new ResizeObserver(draw).observe(lanes);

// --- Code in two languages -----------------------------------------------------------------------

const code = byId('code');
const choices = [...byId('choice').children];
const choose = (language) => {
  for (const button of choices)
    button.setAttribute('aria-pressed', String(button.dataset.show === language));
  for (const part of code.querySelectorAll('[data-code]'))
    part.classList.toggle('off', part.dataset.code !== language);
};
byId('choice').hidden = false;
code.dataset.live = '';
for (const button of choices) button.addEventListener('click', () => choose(button.dataset.show));
choose('node');
