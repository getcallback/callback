# One-Page CV

How to write the CV when the template is `one-page`. A house rule in `modes/_custom.md` wins over a default here. A section in `cv.locked_sections` stays as written, whatever its budget below.

The page has no room for a claim made twice, so there is no summary and no competency grid. The bullets carry the proof and the keywords.

## The page

| Part | Budget |
|---|---|
| `candidate.title` | One line. Never a title the candidate has not held |
| `summary`, `competencies` | Leave both out. Add a summary of at most 3 lines only when the bullets cannot show why this person fits, such as a career change |
| Most relevant role | 5-8 bullets, plus a one-line `context` when the employer is not well known and `cv.md` describes it |
| Other roles | 1-4 bullets each, fewer as they get older. Never drop a role if that opens a gap in the dates |
| `projects` | 0-5, one or two lines each. When there are few jobs, the best ones can have up to 3 `bullets` as well: a decision and its reason, what went wrong and how it was solved. Put the dates in `badge`. The name is the one in `cv.md` and nothing more, with its link: `"name": "[Tool](https://…)"` |
| `skills` | 5-7 rows that fit one line each, most relevant row first |
| `education`, `certifications`, `awards` | One line each. Publications can use `awards` with `"sections": {"awards": "Publications"}` |

A full Letter page holds about 600 words. The design has no photo: when a market expects one, use another template.

Separate skills with a bar: `"items": "Go | Kafka | PostgreSQL"`.

## Writing the bullets

1. **Select, then tighten.** Start from the bullets in `cv.md` and `article-digest.md`. Pick the ones this job needs, reorder them, and cut words. Keep the facts, the numbers and the ownership verb.
2. **Lead with the strongest proof for this job.** List the posting's top needs, then put the bullet that answers the first need first. A role that ships products leads with shipped systems and their results; a research role leads with the method and how it was measured.
3. **Name the thing.** A bullet says what was built, how it works, at what scale, and what changed. Give the baseline beside the result when the source has one: "5 minutes, against 2 hours by hand".
4. **Never let a bullet run past two lines.** That is about 20-45 words. Split a longer one or cut it; a check of the printed page names any that wrap to a third.
5. **Bold one thing in a bullet, eight words at most:** the result with its number, or the thing built when there is no number. A page that is half bold has nothing that stands out. Read only the bold down the page: it should tell the story alone. Here it does the summary's job.
6. **State each fact once.** Two wordings of one achievement count as one.
7. **Claim only finished results.** Work still running is described as running.
8. **Use the posting's own words** where they mean the same thing as the source. This is where the posting's keywords go, along with the skill rows.
9. **Make every word earn its place.** Go through each line word by word. If a word can go without losing a fact, proof or clarity, cut it. Spend the space on the next strongest proof.
