# Bundled CV font

`templates/one-page/` uses these files through `@font-face`, and `engine/generate-pdf.mjs` puts them
inside the page as `data:` URLs, so making a PDF needs no internet.

Barlow 1.408, one static file per weight: `barlow-400.woff2` to `barlow-800.woff2`, latin and
latin-ext together. From https://github.com/jpt/barlow, distributed by Google Fonts under the
SIL Open Font License 1.1. The licence has to travel with the font: `barlow-OFL.txt`.
