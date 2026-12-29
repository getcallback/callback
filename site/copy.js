const { clipboard, connection, platform = '' } = navigator;
const said = document.getElementById('said');

// The page starts with the line for the computer it is open on. All three are in it, so without this script one press shows another.
const system = /^Win/.test(platform) ? 'windows' : /Linux/.test(platform) ? 'linux' : 'mac';
const systems = [...document.querySelectorAll('[name^="on"]')];
const choose = (value) => { for (const one of systems) one.checked = one.value === value; }; // at the top and at the end of the page
choose(system);
for (const one of systems) one.addEventListener('change', () => choose(one.value));

if (system === 'windows') document.documentElement.classList.add('computer'); // with only a touch screen, style.css takes it for a tablet

async function copy(button, text, then, otherwise) {
  const label = button.textContent;
  const done = await clipboard.writeText(text).then(() => true, () => false); // an app that shows web pages inside itself can say no
  button.textContent = done ? 'Copied' : 'Not copied';
  said.textContent = done ? `Copied. ${then}` : `Not copied. ${otherwise}`;
  setTimeout(() => { button.textContent = label; }, 2000);
}

for (const button of document.querySelectorAll('[data-copy]')) {
  button.hidden = !clipboard;
  button.addEventListener('click', () => copy(button, button.previousElementSibling.textContent, `Paste it into ${button.dataset.copy}.`, 'Select the text and copy it yourself.'));
}

const address = location.href.split(/[?#]/)[0];
for (const button of document.querySelectorAll('[data-link]')) {
  button.hidden = !navigator.share && !clipboard;
  if (navigator.share) button.textContent = 'Send this page to your computer';
  button.addEventListener('click', () => (navigator.share
    ? navigator.share({ title: document.title, url: address }).catch(() => {}) // they closed it without sharing
    : copy(button, address, 'Open it on your computer.', 'Copy the address at the top of your browser.')));
}

// The film plays while it is on the screen, and never again by itself once somebody stopped it or it came to its end.
for (const film of document.querySelectorAll('video')) {
  if (connection?.saveData || matchMedia('(prefers-reduced-motion: reduce)').matches) continue;
  let [away, stopped] = [false, false];
  film.addEventListener('play', () => { stopped = false; });
  film.addEventListener('pause', () => { stopped = !away; });
  new IntersectionObserver((seen) => {
    away = seen.at(-1).intersectionRatio < 0.6;
    if (away) film.pause();
    else if (!stopped) film.play().catch(() => {}); // the phone saves its battery: it waits for a press
  }, { threshold: 0.6 }).observe(film);
}
