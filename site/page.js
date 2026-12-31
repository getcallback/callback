import { inOrder, newClaim, PLACES, whyNot } from './rules.mjs';

const { clipboard, platform = '' } = navigator;
const part = (id) => document.getElementById(id);
const all = (which) => [...document.querySelectorAll(which)];

// The page starts with the line for the computer it is open on. All three are in it, so without this script one press shows another.
const system = /^Win/.test(platform) ? 'windows' : /Linux/.test(platform) ? 'linux' : 'mac';
const systems = all('[name^="on"]');
const choose = (value) => { for (const one of systems) one.checked = one.value === value; }; // at the top and at the end of the page
choose(system);
for (const one of systems) one.addEventListener('change', () => choose(one.value));

if (system === 'windows') document.documentElement.classList.add('computer'); // with only a touch screen, style.css takes it for a tablet

async function copy(button, text, then, otherwise) {
  const label = button.dataset.label ??= button.textContent; // the second of two quick presses finds “Copied” there
  const done = await clipboard.writeText(text).then(() => true, () => false); // an app that shows web pages inside itself can say no
  button.textContent = done ? 'Copied' : 'Not copied';
  part('said').textContent = done ? `Copied. ${then}` : `Not copied. ${otherwise}`;
  setTimeout(() => { button.textContent = label; }, 2000);
}

for (const button of all('[data-copy]')) {
  button.hidden = !clipboard;
  button.addEventListener('click', () => copy(button, button.previousElementSibling.textContent, `Paste it into ${button.dataset.copy}.`, 'Select the text and copy it yourself.'));
}

// A phone has its own way to pass a page on. Where there is none, the link writes an email to nobody yet, and the message for a friend is copied.
const address = location.href.split(/[?#]/)[0];
const share = (text) => navigator.share({ title: document.title, url: address, ...(text && { text }) }).catch(() => {}); // they closed it without sharing
for (const link of all('[data-link]')) link.addEventListener('click', (event) => {
  if (!navigator.share) return;
  event.preventDefault();
  share();
});
for (const button of all('[data-friend]')) {
  const words = part('message').textContent;
  button.hidden = !navigator.share && !clipboard;
  if (navigator.share) button.textContent = 'Send it to a friend';
  button.addEventListener('click', () => (navigator.share ? share(words) : copy(button, `${words} ${address}`, 'Paste it into a message to your friend.', 'Copy the address at the top of your browser.')));
}

// What moves goes from where it was to where it is, so nobody has to look for it. What is new only appears.
const calm = matchMedia('(prefers-reduced-motion: reduce)');
// Read when something moves: in Safari this script can run before the style sheet is there.
const spring = () => (CSS.supports('transition-timing-function', 'linear(0, 1)') && getComputedStyle(document.documentElement).getPropertyValue('--spring')) || 'ease-out';
function move(things, change, travels = () => true) {
  const before = new Map(things.map((one) => [one, one.getBoundingClientRect()]));
  for (const one of things) for (const running of one.getAnimations()) running.cancel();
  change();
  if (calm.matches) return;
  for (const one of things) {
    const [was, now] = [before.get(one), one.getBoundingClientRect()];
    if (!now.height) continue;
    if (was.x === now.x && was.y === now.y && was.height) continue;
    if (!was.height || !travels(one)) one.animate({ opacity: [0, 1] }, { duration: 420, easing: 'ease-out' });
    else one.animate({ translate: [`${was.x - now.x}px ${was.y - now.y}px`, '0 0'] }, { duration: 420, easing: spring() });
  }
}
// The button that is theirs. Asked to press it, I say no, with the word itself.
const [submit, please, answer, never] = ['submit', 'please', 'answer', 'never'].map(part);
const mine = answer.textContent;
let asked = 0;
const rest = (off) => {
  submit.disabled = off;
  submit.textContent = off ? 'Submitted' : 'Submit application';
  please.textContent = off ? 'Start again' : 'Press it for me';
};
submit.addEventListener('click', () => {
  rest(true);
  answer.textContent = 'That was you, not me. On this page it sends nothing.';
  please.focus({ preventScroll: true });
});
please.addEventListener('click', () => {
  if (submit.disabled) { rest(false); asked = 0; answer.textContent = mine; return; }
  answer.textContent = asked++ ? 'Still no. Code keeps me off this button.' : 'No. That is the one thing I never do.';
  if (!calm.matches) never.animate({ translate: ['0', '-0.05em', '0.045em', '-0.03em', '0.015em', '0'] }, { duration: 420, easing: 'ease-in-out' });
});

/** Text with some of it marked, built without HTML, because people write in it. */
const say = (where, ...parts) => where.replaceChildren(...parts.map((one) => (Array.isArray(one) ? Object.assign(document.createElement(one[0] === 'b' ? 'b' : 'mark'), { textContent: one[1], className: one[2] ?? '' }) : one)));

// One day, moment by moment. style.css shows the one that is `now`, and keeps room for the longest.
const hour = part('hour');
const moments = [...document.querySelector('.moments').children];
const hours = [...hour.nextElementSibling.children];
const passed = () => {
  const now = moments[hour.value];
  hour.setAttribute('aria-valuetext', now.querySelector('h3').textContent.replace(/m /, 'm, '));
  hour.style.setProperty('--at', `${(100 * hour.value) / hour.max}%`);
  if (now.classList.contains('now')) return;
  for (const line of [moments, hours]) line.forEach((one, at) => one.classList.toggle('now', at === Number(hour.value)));
  if (!calm.matches) now.animate({ opacity: [0, 1] }, { duration: 160, easing: 'ease-out' });
};
hour.value = hour.defaultValue;
hour.addEventListener('input', passed);
hours.forEach((name, at) => name.addEventListener('click', () => { hour.value = at; passed(); }));
passed();

// Twenty-four posts against three wishes.
const wish = document.querySelector('.wish');
const list = document.querySelector('.posts');
const posts = [...list.children];
const others = document.querySelector('.more-posts');
let last = '';
function weigh() {
  const { home, remote, least } = wish.elements;
  const sum = PLACES[home.value].say(least.value);
  wish.querySelector('output').textContent = sum;
  least.setAttribute('aria-valuetext', sum);
  least.style.setProperty('--at', `${(100 * (least.value - least.min)) / (least.max - least.min)}%`);
  const why = new Map(posts.map((post) => [post, whyNot(post.dataset, { home: home.value, remote: remote.checked, least: Number(least.value) })]));
  const same = [...why.values()].join();
  if (same === last) return;
  last = same;
  const stay = posts.filter((post) => !why.get(post));
  const rank = (post) => (post.dataset.not ? 0 : /^Below/.test(why.get(post)) ? 1 : 2); // what somebody would not guess comes first
  const gone = posts.filter((post) => why.get(post)).sort((a, b) => rank(a) - rank(b));
  move(posts, () => {
    for (const post of posts) {
      post.classList.toggle('gone', Boolean(why.get(post)));
      post.lastElementChild.textContent = why.get(post) ?? '';
    }
    list.append(...stay, ...gone);
  }, (post) => !why.get(post)); // the eye follows those that stay
  say(document.querySelector('.count'), ['b', stay.length ? `${stay.length} of ${posts.length}` : 'None of them'], stay.length > 1 ? ' are worth a closer look.' : stay.length ? ' is worth a closer look.' : ' is worth a closer look. Ask for a little less, and I look again.');
}
for (const one of wish.elements.home) one.addEventListener('change', () => {
  const { least, most, step, start: usual } = PLACES[one.value];
  Object.assign(wish.elements.least, { min: least, max: most, step, value: usual });
});
wish.addEventListener('input', weigh);
wish.addEventListener('change', weigh);
wish.addEventListener('submit', (event) => event.preventDefault());
wish.reset(); // a browser that comes back to the page keeps what was chosen
weigh();
others.hidden = false; // style.css hides it where all of them have room
others.addEventListener('click', () => { list.classList.add('all'); others.hidden = true; });

// Four of them, by what matters most. Each brings the sentence for its new place along.
const ranks = document.querySelector('.ranks');
const best = [...ranks.children];
for (const most of all('[name="most"]')) {
  most.checked = most.defaultChecked;
  most.addEventListener('change', () => {
    move(best, () => {
      for (const says of ranks.querySelectorAll('[data-for]')) says.hidden = says.dataset.for !== most.value;
      ranks.append(...inOrder(best, most.value));
    });
    if (!calm.matches) for (const says of ranks.querySelectorAll('[data-for]:not([hidden])')) says.animate({ opacity: [0, 1] }, { duration: 420, easing: 'ease-out' });
    part('said').textContent = `First now: ${ranks.querySelector('h3').textContent}`;
  });
}

// One line of a CV that they write in, against what Tara told me: every line of her page, and two that are longer or on neither of them.
const field = part('line');
const verdict = part('verdict');
const vouch = part('vouch');
const told = [...all('.sheet li').map((one) => one.textContent), 'Taught 6 backend engineers to read an evaluation report, so they could release without waiting for the team', 'Runs the on-call rota with two other engineers, and wrote the guide that took the usual outage from 50 minutes to 12'];
const words = (text) => new Set(text.toLowerCase().match(/[a-z]{4,}|\d[\d.,]*\d/g) ?? []);
let vouched = [];
function check() {
  const line = field.value;
  const found = newClaim(line, told, vouched);
  const at = found ? line.indexOf(found.claim) : -1;
  say(field.nextElementSibling, ...(found ? [line.slice(0, at), ['mark', found.claim], line.slice(at + found.claim.length)] : [line]), '\n');
  vouch.hidden = !found;
  const [said, theirs] = [document.createElement('p'), document.createElement('blockquote')];
  const mine = words(line);
  const [near] = told.map((text) => ({ text, shared: [...words(text)].filter((word) => mine.has(word)).length })).sort((a, b) => b.shared - a.shared);
  if (!line.trim()) say(said, 'Write something, or press one of these.');
  else if (!found) say(said, ['b', 'It stays.', 'fine'], vouched.some((one) => line.toLowerCase().includes(one)) ? ' You said that it is true, so I write it down as your word and use it from now on.' : ' It has no number, tool or team that Tara did not tell me about. Whether the rest is true, only you can say.');
  else if (found.kind === 'led') say(said, ['b', `“${found.claim}” claims more than Tara’s work does. Is it true?`, 'careful'], ' Until you say so, it is not saved.');
  else say(said, ['b', `“${found.claim}” is new to me. Is it true?`, 'careful'], ' Tara’s work does not say it yet, so it is not saved.');
  theirs.textContent = near.text;
  return verdict.replaceChildren(said, ...(line.trim() && near.shared > 1 ? [theirs] : []));
}
field.value = field.defaultValue;
field.addEventListener('input', check);
for (const button of all('[data-line]')) button.addEventListener('click', () => { vouched = []; field.value = button.dataset.line; check(); });
vouch.addEventListener('click', () => {
  vouched.push(field.nextElementSibling.querySelector('mark').textContent.toLowerCase());
  check();
  field.focus({ preventScroll: true });
});
check();

// One person, two jobs: her page in the order that each of them needs.
const page = part('page');
const lists = [...page.querySelectorAll('.sheet ul')].map((one) => ({ one, lines: [...one.children] }));
const onSheet = [...page.querySelectorAll('.sheet li, .sheet h4, .sheet .role')];
const jobs = [...page.querySelectorAll('[name="page"]')];
const turn = (job) => {
  if (job.value === (page.dataset.page ?? 'search')) return;
  job.checked = true;
  move(onSheet, () => {
    page.dataset.page = job.value;
    for (const { one, lines } of lists) {
      for (const each of lines) each.hidden = !each.dataset[job.value];
      one.append(...[...lines].sort((a, b) => (a.dataset[job.value] ?? 9) - (b.dataset[job.value] ?? 9)));
    }
  });
};
for (const job of jobs) {
  job.checked = job.defaultChecked;
  job.addEventListener('change', () => turn(job));
}
// Where style.css holds the paper still, the second job turns it when it passes the middle of the window, and the first one when it leaves again. A press does the same.
const desk = page.querySelector('.desk');
new IntersectionObserver(([{ isIntersecting }]) => {
  if (getComputedStyle(desk).position === 'sticky') turn(jobs[isIntersecting ? 1 : 0]);
}, { rootMargin: '99999px 0px -50%' }).observe(jobs[1].closest('.job'));
