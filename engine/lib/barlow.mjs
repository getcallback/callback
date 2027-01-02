// Barlow inside a page that has to stand alone, because Callback itself may not answer while it is shown.
import { readFileSync } from 'node:fs';

/** The app's own font as CSS, or nothing where a file is missing: then the page takes the font of the computer. */
export const barlow = () => [400, 600].map((weight) => {
  try {
    return `@font-face{font-family:"Barlow Screen";font-weight:${weight};src:url(data:font/woff2;base64,${readFileSync(new URL(`../../templates/fonts/barlow-screen-${weight}.woff2`, import.meta.url), 'base64')})}`;
  } catch {
    return '';
  }
}).join('');
