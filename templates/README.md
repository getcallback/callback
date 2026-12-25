# Templates

Callback's own files: an update replaces them. Put yours in `data/templates/` (last section).

| File | Read by | What it is |
|------|---------|------------|
| `one-page/` | `agent/cv.mjs`, through `engine/build-cv-html.mjs` | The CV design the app uses |
| `cv-template.html` with `sections/` | `engine/build-cv-html.mjs` | The plain design used when no other is named |
| `ats-rules.yml` | `engine/cv-templates.mjs` (`atsLint`) | What makes a CV hard to read for the systems employers use, as data |
| `states.yml` | `engine/set-status.mjs`, `engine/merge-tracker.mjs`, `web/` | The states an application can be in, and their other names |
| `portals.example.yml` | `engine/onboard-write.mjs` | The start of a person's `portals.yml` |
| `discard-reasons.yml` | `engine/analyze-patterns.mjs` | Why a job was left |
| `benchmarks.yml` | `engine/funnel-velocity.mjs` | How long each stage usually takes. Your own go in `config/benchmarks.yml` |
| `jurisdiction-relocation-tax.yml` | `engine/salary-gap.mjs` | Income tax brackets by place, to compare pay after a move. Simplified, and not tax advice. Every entry needs an official source, a `tax_year` and an `as_of` date |
| `blacklist.example.md` | A person | The shape of `data/blacklist.md` |
| `story-bank.template.md` | `agent/interview.mjs` | The start of `interview-prep/story-bank.md` |
| `voice-dna.template.md` | `agent/first-meeting.mjs` | The start of a person's `voice-dna.md`: how they write |
| `aggregator-domains.txt` | `engine/scan.mjs`, `engine/url-key.mjs` | Sites that copy jobs from others, so the employer's own post wins |
| `cv-example.md` | A person | The shape of `cv.md` |
| `fonts/` | `engine/generate-pdf.mjs`, `web/` | Barlow, the font of the CV |

## CV designs

A design is an HTML file with placeholders such as `{{NAME}}` and `{{EXPERIENCE}}`. `engine/build-cv-html.mjs` fills it and `engine/generate-pdf.mjs` prints it.

- **One column, always.** A CV with two columns is read in the wrong order by many systems.
- **An empty section goes away with its heading.** It runs to the next section marker, so the last section needs a `<!-- END -->` comment after it. Without one the heading stays and nothing else is lost.
- **`{{PHOTO}}` and `{{CONSENT}}` are off by default**, and then leave nothing on the page.
- **The printer drops some things without a word:** scripts, embedded pages, `on*` handlers, anything loaded from the internet. `renderLint` names them, `atsLint` names what is hard for an employer's system to read.

```bash
node engine/cv-templates.mjs list                       # every design and its name
node engine/cv-templates.mjs lint one-page              # what is hard for an employer's system to read
node engine/cv-templates.mjs lint one-page --render     # what the printer drops
```

### Packs

A design that needs its own HTML for each section is a folder: `cv-template.<name>.html` beside its own `sections/`. The name comes from the file, never the folder. `one-page/` is one; `modes/pdf/one-page.md` has its writing rules, and it brings its font, Barlow.

There are seven sections: `competencies`, `experience`, `projects`, `education`, `certifications`, `awards` and `skills`. A section without a file is built by code. To make a missing or broken file an error instead, say which sections the pack owns, at the top of the design:

```html
<!-- callback-template
name: One page
sections: all
-->
```

`--max-lines: 3` on a CSS rule makes `engine/generate-pdf.mjs` warn when that element runs past three lines or ends on a line with only a word or two.

## Your own designs

The app always uses `one-page/`. To print a CV with a design of your own, save it in `data/templates/` in your data folder, with the same names (`cv-template.<name>.html`, or a pack). An update never touches it, and yours is used when both folders have the name.

```bash
node engine/build-cv-html.mjs <payload.json> <out.html> "$(node engine/cv-templates.mjs resolve <name>)"
node engine/generate-pdf.mjs <out.html> <out.pdf>
```
