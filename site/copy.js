const said = document.getElementById('said');

async function copy(button, text, then) {
  const label = button.textContent;
  await navigator.clipboard.writeText(text);
  button.textContent = 'Copied';
  said.textContent = `Copied. ${then}`;
  setTimeout(() => { button.textContent = label; }, 2000);
}

for (const button of document.querySelectorAll('[data-copy]')) {
  button.hidden = !navigator.clipboard;
  button.addEventListener('click', () => copy(button, document.getElementById(button.dataset.copy).textContent, 'Paste it into Terminal.'));
}

for (const button of document.querySelectorAll('[data-link]')) {
  button.hidden = !navigator.share && !navigator.clipboard;
  if (navigator.share) button.textContent = 'Share this page';
  button.addEventListener('click', () => (navigator.share
    ? navigator.share({ title: document.title, url: location.href }).catch(() => {}) // they closed it without sharing
    : copy(button, location.href, 'Open it on your computer.')));
}
