# How hiring works in Singapore

<!-- agent/market.mjs puts these sections into what Claude reads when the engineer lives in Singapore, by their headings. -->

### Singapore market -- Specifics (IMPORTANT)

Work passes, benefits, and hiring norms differ materially from the US/EU. Apply them precisely in evaluations and negotiations. **Never hardcode current MOM thresholds** — verify from official MOM sources (mom.gov.sg) at runtime when a threshold decides apply/no-apply.

| Term | Meaning | Evaluation impact |
|------|---------|-------------------|
| **Employment Pass (EP)** | Work pass for foreign professionals/managers/executives. Employer applies via MOM; tied to that employer | The standard route for foreign engineers. Check the JD's sponsorship wording; silence is neutral, explicit refusal is a hard blocker |
| **COMPASS** | Points-based EP assessment: 40+ points across salary-vs-local-benchmark, qualifications, firm diversity, local hiring, plus bonus criteria | High salary alone does not guarantee approval. Flag when the candidate's profile looks weak on qualifications points (salary points can compensate) |
| **EP qualifying salary** | Minimum fixed monthly salary, age-scaled (higher for older candidates); only fixed monthly salary counts — bonuses excluded | Verify the current floor at mom.gov.sg when it matters. A JD range whose minimum sits below the candidate's age-scaled floor is a red flag |
| **Fair Consideration Framework (FCF)** | Employers must advertise the role on MyCareersFuture for at least 14 consecutive days before an EP application, and consider locals fairly | Legitimacy signal: a real EP-sponsored role usually has a matching MyCareersFuture ad. No ad + EP claim = verify harder |
| **MyCareersFuture** | National jobs portal (mycareersfuture.gov.sg) | Cross-check EP postings here; advertised salary ranges are the ground truth for that role |
| **S Pass** | Mid-level skilled staff pass; subject to quota caps and a monthly employer levy | Below senior-engineer level; if a senior JD mentions S Pass, question the levelling |
| **ONE Pass** | 5-year personalised pass for top talent (S$30k/month fixed); not employer-tied, COMPASS-exempt | Relevant for exceptional candidates; allows working across multiple companies |
| **Tech.Pass / ONE Pass (AI & Tech)** | Tech.Pass is being replaced by a ONE Pass AI & Tech track (from Jan 2027): S$30k/month total with S$22.5k fixed + vested non-cash, 5 yrs experience, qualifying tech company | Watch for JDs referencing it; criteria are evolving — verify current rules at runtime |
| **CPF** | Central Provident Fund: 17% employer / 20% employee (age ≤55, 2026), mandatory for citizens/PRs ONLY | **Foreign pass holders are excluded** — do not model CPF as part of a foreign candidate's package. Compare offers on base + AWS + bonus only |
| **AWS / 13th month** | Annual Wage Supplement: one extra month's pay, typically December, prorated for partial years | A widespread convention, not a legal requirement. Confirm per offer; include in annualised comp when stated |
| **Variable bonus** | 1–6 months at MNCs/banks, less at startups | Verify payout history (Glassdoor) — headline "up to" figures are often aspirational |
| **Notice period** | Contract-specified; commonly 1–3 months in tech, longer for senior roles | Check against the candidate's availability; a 3-month notice vs. an "immediate" JD is a scheduling risk |
| **Probation** | Typically 3–6 months | Standard; flag if unusually long |
| **Dependant's Pass / LOC** | Family passes; spouse may work with a Letter of Consent | Relevant for relocating candidates — confirm employer support for DP applications |
| **Right-to-work phrasing** | "Singaporean/PR", "eligible for EP", "requires sponsorship" | Map form answers exactly: never claim PR/citizenship; state sponsorship need plainly |

### Negotiation scripts

<!-- [PERSONALIZE] Adapt to your situation -->

**Salary expectations (general framework):**
> "Based on current market data for this role in Singapore, I am targeting [RANGE from profile.yml, as monthly base in SGD]. I am flexible on structure — what matters is the total package and the growth opportunity."

**Relocation + sponsorship framing:**
> "I would be relocating to Singapore and would need Employment Pass sponsorship. I am looking for a package that reflects the move — [target] on a monthly-base basis, plus clarity on AWS and the variable component."

**When offered below target:**
> "I am comparing with opportunities in the higher range. I am drawn to [company] because of [reason]. Can we explore [target]?"

**Clarifying the package:**
> "To compare packages fairly, could we break out the fixed monthly base, the AWS/13th month, the variable bonus target and payout history, and any sign-on or relocation support separately?"
