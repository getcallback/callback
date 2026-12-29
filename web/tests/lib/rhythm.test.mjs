// One rhythm: every class in the app that sets a size, a space, a width, a corner, a column or a movement is a step of the set in globals.css.
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { listTree } from "../../../engine/lib/walk-tree.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const src = new URL("../../src/", import.meta.url);
const css = readFileSync(new URL("app/globals.css", src), "utf8");
const steps = (kind) => [...css.matchAll(new RegExp(`--${kind}-([a-z0-9]+):`, "g"))].map(([, step]) => step);

/** What is not a step of the set, and why it may stay. */
const ALLOWED = {
  "app/you/page.tsx": ["An A4 page, drawn small.", "w-[160px] w-[256px]"],
  "app/you/loading.tsx": ["The same page, before it is there.", "w-[160px] w-[256px]"],
  "components/you/cv-picture.tsx": ["The A4 page in it.", "w-[794px] h-[1123px] scale-[0.2015] scale-[0.3224]"],
  "components/applications/papers.tsx": ["A letter and a CV, drawn small.", "w-[13.5rem] w-[14.5rem] w-[25rem] text-[5.5px] leading-[1.7]"],
  "components/cv-page/cv-screen.tsx": ["The help under the page, which leaves the larger half to the page.", "max-h-[45%]"],
  "components/cv-page/toolbar.tsx": ["As long as their history, and never past the end of the window.", "max-h-[50dvh]"],
  "components/goto/goto.tsx": ["As high as what it found, and never past the end of the window.", "max-h-[80dvh]"],
  "components/start/introduction.tsx": ["Their whole CV in a frame, on any screen.", "h-[60dvh]"],
  "components/shell/menu.tsx": ["The menu, and the strip of signs in its place, which its news stands beside.", "w-[14rem] w-[5.25rem] ml-[5.75rem]"],
  "components/route-progress.tsx": ["The thin line while a page loads.", "h-[2px]"],
  "components/interviews/round-pane.tsx": ["A row is wider than its text.", "w-[calc(100%+1.5rem)]"],
  "components/corrections/wrong.tsx": ["Starts where the text does, not where its button did.", "w-[calc(100%-1rem)]"],
  "components/ui/tile.tsx": ["The ring over a logo has the corner of the logo.", "rounded-[inherit]"],
  "components/ui/button.tsx": ["Gives a little when pressed.", "scale-[0.98]"],
  "components/start/ask.tsx": ["Gives a little when pressed.", "scale-[0.98]"],
  // Three columns, or two that share the room in their own way.
  "components/applications/call-screen.tsx": ["However long their notes are, the button under them stays in sight.", "max-h-[50dvh]"],
  "components/applications/job-part.tsx": ["What they ask for, the proof, and the answer.", "grid-cols-[13rem_minmax(0,1fr)_auto]"],
  "components/start/plan.tsx": ["A name, what they said, and Change. A row is wider than its text.", "grid-cols-[10rem_minmax(0,1fr)_auto] w-[calc(100%+1.5rem)]"],
};

/** The kinds of class the set covers. A value in brackets is never a step. */
const KINDS = [
  [/^-?(?:p[xytrbl]?|m[xytrbl]?|gap(?:-[xy])?|space-[xy]|size|[hw]|(?:min|max)-[hw]|basis|top|right|bottom|left|inset(?:-[xy])?|scroll-[pm][tb]?)-(\[.+|[\d.]+|xs|sm|md|lg|\d?xl|prose)$/, (step) => steps("spacing").includes(step)],
  [/^text-(\[[\d.].*|\d?xs|sm|base|md|lg|\d?xl)$/, (step) => steps("text").includes(step)],
  [/^leading-(.+)$/, (step) => steps("leading").includes(step)],
  [/^tracking-(.+)$/, () => false],
  [/^font-(thin|\w*light|normal|medium|\w*bold|black|\[.+)$/, (step) => steps("font-weight").includes(step)],
  [/^rounded(?:-(?:[trbl]|[trbl][lr]))?(?:-(\[.+|none|xs|sm|md|\d?xl))?$/, (step) => steps("radius").includes(step)],
  [/^grid-cols-(.+)$/, (step) => /^\d$/.test(step) || steps("grid-template-columns").includes(step)],
  [/^(?:duration|delay|ease)-(.+)$/, () => false],
  [/^animate-(.+)$/, (step) => steps("animate").includes(step)],
  [/^scale-(.+)$/, (step) => step === "100"],
];
const outside = (name) => KINDS.some(([kind, inSet]) => { const found = name.match(kind); return found && !inSet(found[1]); });

/** Every class of a file, without what comes before its last colon outside brackets: `strip:finger:min-h-11` is `min-h-11`. */
const classesOf = (code) => code.split(/[\s"'`]+/).map((word) => word.replace(/^(?:(?:[^:[\]()]|\[[^\]]*\]|\([^)]*\))*:)+/, "")).filter((word) => /^-?[a-z]/.test(word));

test("the set is read from globals.css", () => {
  assert.deepEqual(steps("font-weight"), ["normal", "medium", "semibold"]);
  assert.equal(outside("mt-3"), false);
  for (const name of ["mt-7", "p-1.5", "mt-[13px]", "max-w-2xl", "text-4xl", "leading-tight", "font-bold", "rounded-md", "duration-300", "grid-cols-[1fr_2fr]"]) assert.equal(outside(name), true, name);
  assert.deepEqual(classesOf('"strip:max-words:mt-7 [&_:is(a,button)]:pt-1.5 @field:grid-cols-2"'), ["mt-7", "pt-1.5", "grid-cols-2"]);
});

test("the window decides only about the menu, and the room of the page or of a pane about everything in it", () => {
  assert.deepEqual(steps("breakpoint"), ["strip", "words"]);
  const wrong = listTree(fileURLToPath(src), { match: /\.tsx?$/ }).flatMap((file) => [...readFileSync(file, "utf8").matchAll(/(?<=["'`\s:])(?:max-)?(?:sm|md|lg|xl|2xl):[\w[@-]+/g)].map(([name]) => `${path.basename(file)}: ${name}`));
  assert.deepEqual(wrong, []);
});

test("every class is a step of the set, or allowed with a reason", () => {
  const found = {};
  for (const file of listTree(fileURLToPath(src), { match: /\.tsx?$/ }).map((name) => path.relative(fileURLToPath(src), name).replaceAll(path.sep, "/"))) {
    const names = [...new Set(classesOf(readFileSync(new URL(file, src), "utf8")).filter(outside))].sort();
    if (names.length) found[file] = names;
  }
  assert.deepEqual(found, Object.fromEntries(Object.entries(ALLOWED).map(([file, [, names]]) => [file, names.split(" ").sort()])));
});

test("a list without its marks still says that it is a list, which Safari and VoiceOver otherwise leave out", () => {
  const silent = listTree(fileURLToPath(src), { match: /\.tsx$/ }).flatMap((file) => [...readFileSync(file, "utf8").matchAll(/<(?:ul|ol)\b[^>]*/g)].map(([tag]) => tag).filter((tag) => !/role="list"|list-(?:disc|decimal)/.test(tag)).map((tag) => `${path.basename(file)}: ${tag}`));
  assert.deepEqual(silent, []);
});
