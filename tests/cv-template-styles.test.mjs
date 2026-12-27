// The CV design handles Japanese and Chinese, ligatures and an optional photo.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pass, fail, ROOT } from './helpers.mjs';

console.log('CJK CV rendering (lang="ja" font fallback)');

try {
  // The bundled webfonts are Latin-only, so a Japanese CV (html lang="ja")
  // needs a CJK system-font fallback or it renders as tofu (□) in headless
  // Chromium. This mirrors the existing lang="ar" handling.
  const template = readFileSync(join(ROOT, 'templates', 'cv-template.html'), 'utf-8');

  if (/html\[lang="ja"\]\s+body/.test(template)) {
    pass('cv-template.html has a lang="ja" body rule for CJK text');
  } else {
    fail('cv-template.html is missing a lang="ja" font fallback — Japanese CVs render as tofu (□)');
  }

  // The fallback must name a real CJK font family, not just rely on sans-serif
  // (the generic sans-serif has no CJK glyphs on minimal/CI environments).
  const cjkFonts = ['Hiragino Sans', 'Yu Gothic', 'Noto Sans CJK JP', 'Noto Sans JP', 'Meiryo', 'MS PGothic'];
  const jaBlock = template.slice(template.indexOf('html[lang="ja"]'));
  if (cjkFonts.some((f) => jaBlock.includes(f))) {
    pass('lang="ja" rules name a concrete CJK font family');
  } else {
    fail('lang="ja" rules do not name any CJK font family — CJK fallback will not work');
  }

  for (const templateName of ['cv-template.html']) {
    const zhTemplate = readFileSync(join(ROOT, 'templates', templateName), 'utf-8');
    const zhStart = zhTemplate.indexOf('html[lang="zh-CN"] body');
    const zhBlock = zhStart >= 0 ? zhTemplate.slice(zhStart) : '';
    const zhFonts = ['PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', 'Noto Sans SC', 'Source Han Sans SC'];

    if (zhStart >= 0 && zhFonts.some((font) => zhBlock.includes(font))) {
      pass(`${templateName} has concrete zh-CN font fallbacks`);
    } else {
      fail(`${templateName} is missing concrete zh-CN font fallbacks`);
    }

    if (/line-break:\s*strict/.test(zhBlock) && /overflow-wrap:\s*break-word/.test(zhBlock)) {
      pass(`${templateName} applies strict Chinese line breaking without clipping long mixed tokens`);
    } else {
      fail(`${templateName} is missing zh-CN line-breaking safeguards`);
    }

    if (/html\[lang="zh-CN"\]\s+\.contact-row/.test(zhBlock)) {
      pass(`${templateName} applies an explicit zh-CN fallback to contact details`);
    } else {
      fail(`${templateName} is missing an explicit zh-CN contact-row fallback`);
    }
  }

} catch (e) {
  fail(`CJK rendering test crashed: ${e.message}`);
}

console.log('ATS ligature suppression');

try {
  // Headless Chromium substitutes fi/fl/ffi with the Unicode ligature glyphs
  // U+FB01/FB02/FB03 at PDF layout time. PDF text extractors (what ATS reads)
  // decode them back to those codepoints, so "verification" parses as
  // "veriﬁcation" and a literal keyword search misses it. The templates disable
  // common, contextual, and discretionary ligatures in CSS so the output stays
  // font-independent. A live render-and-extract test is font and OS dependent
  // (the bug only appears where a ligature-bearing font is installed), so it is
  // not reliable in CI; this guards the CSS source, which is the fix itself.
  const LIGATURE_TEMPLATES = [
    'cv-template.html',
  ];
  const variantRe = /font-variant-ligatures:\s*none/;
  const featureRe = /font-feature-settings:\s*"liga"\s*0\s*,\s*"clig"\s*0\s*,\s*"dlig"\s*0/;

  for (const name of LIGATURE_TEMPLATES) {
    const css = readFileSync(join(ROOT, 'templates', name), 'utf-8');
    if (variantRe.test(css) && featureRe.test(css)) {
      pass(`${name} disables ligatures (font-variant-ligatures + font-feature-settings)`);
    } else {
      fail(`${name} is missing ligature suppression (PDF text extraction would read "veriﬁcation" not "verification")`);
    }
  }
} catch (e) {
  fail(`ATS ligature suppression test crashed: ${e.message}`);
}

console.log('Optional profile photo (opt-in, DACH/European)');

try {
  const cvTemplate = readFileSync(join(ROOT, 'templates', 'cv-template.html'), 'utf-8');

  // The opt-in photo must exist as a .cv-photo CSS rule.
  if (/\.cv-photo\s*\{/.test(cvTemplate)) {
    pass('cv-template.html defines a .cv-photo rule');
  } else {
    fail('cv-template.html is missing a .cv-photo rule, so the opt-in photo is not wired');
  }

  // It MUST be floated (taken out of normal flow) so a present photo is wrapped
  // by the text beside it (the classic DACH top-corner photo) and an absent one
  // leaves the layout unchanged. Anchor the check to the .cv-photo rule block so
  // it cannot accidentally read another rule (e.g. the lang="ar" float:left
  // mirror) via offset slicing.
  const photoRule = cvTemplate.match(/\.cv-photo\s*\{[^}]*\}/);
  if (photoRule && /float:\s*right/.test(photoRule[0])) {
    pass('.cv-photo floats right (text wraps when present; absent ⇒ unchanged layout)');
  } else {
    fail('.cv-photo must float so a present photo sits beside the text and an absent one does not shift the layout');
  }

  // The photo is an opt-in {{PHOTO}} slot, empty by default. The agent fills it
  // only when config/profile.yml sets candidate.photo; otherwise it stays empty.
  if (cvTemplate.includes('{{PHOTO}}')) {
    pass('cv-template.html exposes a {{PHOTO}} opt-in slot (empty by default)');
  } else {
    fail('cv-template.html is missing the {{PHOTO}} opt-in slot');
  }

  // The slot MUST sit before the header (outside .header): the float anchors at
  // the top of the page, and removing the line when absent cannot then perturb
  // the header's own structure. Guards against a regression that moves the slot
  // inside .header (which would shift the photoless layout).
  const photoIdx = cvTemplate.indexOf('{{PHOTO}}');
  const headerIdx = cvTemplate.indexOf('<!-- HEADER -->');
  if (photoIdx !== -1 && headerIdx !== -1 && photoIdx < headerIdx) {
    pass('{{PHOTO}} slot precedes the header (outside .header — keeps the photoless layout intact)');
  } else {
    fail('{{PHOTO}} slot must sit before <!-- HEADER --> so an absent photo leaves the header unchanged');
  }

  // The shipped template must NOT carry an active <img>: photos are opt-in,
  // never the default (recruiters in the US/UK/many markets penalize photos).
  if (!/<img[^>]*class="cv-photo"/.test(cvTemplate)) {
    pass('default template has no active <img class="cv-photo"> (opt-in, not default)');
  } else {
    fail('cv-template.html ships an active photo <img> — photos must be opt-in, never default');
  }

  // RTL (Arabic) must mirror the photo to the opposite corner, like the other
  // lang="ar" rules in this template.
  if (/html\[lang="ar"\]\s+\.cv-photo/.test(cvTemplate)) {
    pass('lang="ar" mirrors .cv-photo to the opposite corner');
  } else {
    fail('cv-template.html is missing an RTL mirror for .cv-photo');
  }

} catch (e) {
  fail(`profile photo test crashed: ${e.message}`);
}
