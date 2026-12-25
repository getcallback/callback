# Application forms in Singapore

<!-- agent/market.mjs puts this section into what Claude reads before it answers a form, by its heading. -->

## Singapore-specific fields

- **Work authorization / right to work:** read the candidate's Singapore work
  status from `config/profile.yml` (`sg.work_status`: `citizen` | `pr` |
  `pass-holder` | `foreign`). When the profile is silent, default to `foreign`
  ("Employment Pass sponsorship required. I am not currently authorized to
  work in Singapore.") and say so in the Notes. Never select or imply a
  status the profile does not support. If the form only offers "Are you
  authorized to work in Singapore? Yes/No" with no sponsorship nuance,
  answer from the profile status and add the sponsorship need in a free-text
  field.
- **Require sponsorship (now or in the future)?** Answer from the same
  profile status, never from a default the profile contradicts:
  `citizen` or `pr` → No. `pass-holder` → ask the candidate, because the
  answer depends on the pass they hold. `foreign`, or a silent profile → Yes,
  plainly: this is the field that decides EP feasibility; never soften it.
- **Expected salary:** monthly base in SGD from `profile.yml`
  (e.g. "S$20,000/month base"). If the form asks annual, annualise explicitly:
  monthly x 12, and note AWS/variable separately. Never enter a US-annual
  figure into an SGD-monthly field.
- **Notice period:** answer in the unit the form asks (weeks or months),
  matching the candidate's real availability. Singapore tech contracts commonly
  specify 1–3 months.
- **Current location / relocation:** state current location honestly and add
  "willing to relocate to Singapore" where the form allows free text.
- **"How did you hear about us?":** use the candidate's actual source. Never
  select LinkedIn unless it genuinely was the source.
- **Languages:** state plainly (e.g. "English (fluent)"). No CEFR-style scale
  is standard in Singapore — do not invent proficiency frameworks.
- **Cover letter:** business-English tone — direct, concrete, no flattery.
  Maximum 1 page, PDF matching the CV design, posting quotes mapped to proof
  points. Include it whenever the form allows.
