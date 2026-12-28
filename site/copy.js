const said = document.getElementById('said');

// The page is written for Terminal. On Windows it is another line, in another window.
const windows = /^Win/.test(navigator.platform);
if (windows) {
  for (const line of document.querySelectorAll('[data-windows]')) line[line.href ? 'href' : 'textContent'] = line.dataset.windows;
}

async function copy(button, text, then) {
  const label = button.textContent;
  const done = await navigator.clipboard.writeText(text).then(() => true, () => false); // an app that shows web pages inside itself can say no
  button.textContent = done ? 'Copied' : 'Not copied';
  said.textContent = done ? `Copied. ${then}` : 'Not copied. Select the text and copy it yourself.';
  setTimeout(() => { button.textContent = label; }, 2000);
}

for (const button of document.querySelectorAll('[data-copy]')) {
  button.hidden = !navigator.clipboard;
  button.addEventListener('click', () => copy(button, document.getElementById(button.dataset.copy).textContent, `Paste it into ${windows ? 'PowerShell' : 'Terminal'}.`));
}

for (const button of document.querySelectorAll('[data-link]')) {
  button.hidden = !navigator.share && !navigator.clipboard;
  if (navigator.share) button.textContent = 'Send this page to your computer';
  button.addEventListener('click', () => (navigator.share
    ? navigator.share({ title: document.title, url: location.href }).catch(() => {}) // they closed it without sharing
    : copy(button, location.href, 'Open it on your computer.')));
}
