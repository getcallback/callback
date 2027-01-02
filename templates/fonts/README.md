# Barlow, the font of Callback

The CV designs use these files through `@font-face`, and `engine/generate-pdf.mjs` puts them
inside the page as `data:` URLs, so making a PDF needs no internet.

Barlow 1.408, one static file per weight: `barlow-400.woff2` to `barlow-800.woff2`, latin and
latin-ext together. From https://github.com/jpt/barlow, distributed by Google Fonts under the
SIL Open Font License 1.1. The licence has to travel with the font: `barlow-OFL.txt`.

Barlow has few of the letters of Vietnamese, and no "≤", "≥", "≈", "≠", "μ", "CO₂" or "10⁶". `letters.py` added them,
made of Barlow's own shapes. Run it again after an update of the font, with `fonttools` and `brotli` installed.

`barlow-screen-*.woff2` are for the app, the window on a Mac and the website. `screen.py` makes them from the files above, so run it
after `letters.py`, and copy them to `site/fonts/`. A test compares the two folders.
