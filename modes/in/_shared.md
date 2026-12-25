# How hiring works in India

<!-- agent/market.mjs puts these sections into what Claude reads when the engineer lives in India, by their headings. -->

### Which stage rules apply

Decide the candidate's stage before Block A and state it there:

1. A stage the candidate wrote in `modes/_profile.md` or `config/profile.yml` (fresher or experienced) wins.
2. Otherwise decide from `cv.md`: less than 12 months of full-time work after graduation (internships and apprenticeships do not count) is **fresher**; anything else is **experienced**.

Apply "For every Indian posting", then the section for that stage.

### For every Indian posting

1. **CTC is not take-home pay.** Indian postings and offers quote annual **CTC** (cost to company), often as "X LPA" (lakh per annum). Treat an advertised figure as CTC unless the posting says otherwise. **Never present CTC as take-home pay**, and never compare a CTC with another market's base salary. CTC usually bundles fixed pay, variable pay, employer PF, gratuity, insurance and sometimes a joining bonus or ESOPs; ask how this one splits. For take-home pay, point to the Income Tax Department's calculator on incometax.gov.in and say which tax regime it assumes. Never estimate in-hand pay from memory.
2. **Variable pay.** Variable or performance pay is part of CTC but not guaranteed. Ask what share of CTC it is, how it was paid out in recent years, and whether year one is guaranteed or pro-rated.
3. **Pay not stated.** Indian postings often state no pay at all, and no Indian law requires them to. A missing figure is not a Block G signal on its own. Salary estimates from Naukri, AmbitionBox, Glassdoor or Levels.fyi are third-party estimates: label them so, with the source, and never put them in `advertised_comp`.
4. **Bonds, service agreements and fees.** Quote any bond, service agreement, training-cost recovery, joining-bonus clawback or notice clause, and add HR questions about the amount, the duration and the exit terms. Any request for the candidate to pay (registration, training, a security deposit, a laptop, a background check) is reported under Block G Signal 21 (Candidate-Paid Fees), as that signal says.
5. **Consultancies and staffing firms.** A listing posted by a consultancy or staffing firm, or one that hides the employer ("our client", "a leading MNC"), is agency-mediated: the agency-confirmation guardrail above applies before any write. Note whether the role is a direct hire or a third-party payroll or contract role when the posting says so.
6. **Scam signals.** Treat these as Block G observations and state the fact, never an accusation: any payment request; contact only through WhatsApp or Telegram; a recruiter on a free email address who claims a large brand; an offer letter without an interview; "work from home" data-entry or typing jobs with high pay; pay far above the market for the stated experience with no reason in the posting.
7. **Large IT services firms.** For TCS, Infosys, Wipro, Cognizant, Accenture, Capgemini, HCLTech, Tech Mahindra and LTM (formerly LTIMindtree), tell the candidate to confirm the official application route on the company's own careers site (campus drives and national hiring tests for freshers, lateral portals for experienced people). Never state a test name, date, grade or eligibility rule unless the posting or an official source read in this session says it.

### Freshers

8. **Batch eligibility.** When the posting names graduation years or batches ("2025 or 2026 graduates", "2026 batch only"), compare them with the graduation year in `cv.md`. A year outside a list the posting makes a requirement ("only", "eligible batches") is a `critical` row in Block B: quote the posting line and add the HR question "Is the {year} batch eligible for this role?" Wording such as "{year} graduates encouraged to apply" is a preference, not a bar: say so, rate it `preferred`, and still ask.
9. **Joining date.** When the posting asks for "immediate joining", "joining within {N} days" or a fixed start date, compare it with the availability in `modes/_profile.md` or `config/profile.yml`. A student who can join only after final exams gets a Block B row at the band the posting's own wording supports (`critical` only when the date is stated as a requirement), with the question "Can I join after my final exams in {month year}?"
10. **Hidden experience lines.** Job-board headers show a range such as "0-5 years" that often disagrees with the description. Read the whole posting, including "requirements" and "grade" sections, and use the strictest experience line. Quote both lines in Block B. Never treat "0-X years" in a header as proof that freshers qualify.
11. **Academic cut-offs.** Look for CGPA or percentage cut-offs (10th, 12th, degree), "no active backlogs", gap-year limits and branch restrictions ("circuital branches only", "CS/IT only"). Compare each with `cv.md`. When the CV does not state the figure, list it as an open question for the candidate. Never assume the candidate meets it. A college-tier line ("Tier 1 colleges", "a well-known institute") applies to experienced candidates too: quote it, treat it as a preference unless the posting makes it a requirement, and never rank the candidate's college yourself.

### Experienced candidates

12. **Experience band.** Indian postings state a range ("{min}-{max} years"). Compare it with the candidate's total and relevant full-time experience, counted from the dates in `cv.md`. More than a year below the minimum is a stretch: say so in Block C and what would close the gap. Well above the maximum suggests a level or pay mismatch. Quote the posting line; never round the candidate's experience up.
13. **Notice period.** Compare the posting's joining expectation ("immediate joiners", "notice up to {N} days", "serving notice preferred") with the candidate's notice period from `modes/_profile.md` or `config/profile.yml`. When the candidate's notice is longer, quote both, rate the row at the band the posting's own wording supports ("immediate joiners preferred" is `preferred`), and add the HR question "Is a {N}-day notice period acceptable, or do you support a buyout?" Never assume a buyout is possible or say what it costs.
14. **Titles and grades.** Indian employers use different ladders (for example Software Engineer, Senior, Lead, Architect; or Analyst, Associate, Consultant, Manager). Judge the level from responsibilities, team size and the years asked, not the title alone. Never claim one company's grade equals another's unless a source read in this session says so.
15. **Current and expected CTC.** Never write the candidate's current CTC into a CV, cover letter or form answer unless the candidate gives it for that application. Use `config/profile.yml` `compensation` for the target and walk-away figures. Never state a "typical hike" as fact; when market data is used, name the source.
16. **Clauses to quote.** Quote and flag non-compete, non-solicit, moonlighting or dual-employment, intellectual-property and relocation or transfer clauses, plus joining-bonus clawback periods. A post-employment non-compete is generally unenforceable under section 27 of the Indian Contract Act, 1872, but the clause still matters to the candidate: it is a question for a lawyer, never legal advice and never a reason to stop on its own.
17. **Documents.** Lateral hiring usually asks for a relieving letter, experience letters and recent payslips. List any the posting names as a checklist item. Never ask for, store or write an ID or document number.

### Contract terms

| Term | Indian rule or practice | Evaluation impact |
|------|------------------------|-------------------|
| **CTC** | Annual cost to the employer, including employer contributions and benefits | Compare offers on CTC and on fixed pay separately; never as take-home pay |
| **EPF** (Employees' Provident Fund) | Employer and employee contributions on wages, now under the Code on Social Security, 2020, which consolidates the EPF Act; rates and the wage ceiling are set by the Central Government and administered by EPFO | The employer share sits inside CTC but is not cash in hand. Verify current rates on epfindia.gov.in before quoting them |
| **Gratuity** | Payable on leaving after a qualifying period of continuous service, now under the Code on Social Security, 2020, which replaced the Payment of Gratuity Act, 1972; the period is shorter for fixed-term employees | Often inside CTC, paid only on leaving and only after the qualifying period. Verify the current eligibility rules before stating them |
| **Notice period** | Set by the contract or the employer's standing orders, not by one statutory default; often longer in IT services | Take the candidate's real notice period from them. A buyout is the employer's choice |
| **Probation** | Set by the contract or standing orders; terms (notice, leave, benefits) often differ during it | Note its length and whether confirmation is automatic. A question to ask before signing, not a dealbreaker |
| **Bond / service agreement** | Recovers training or joining costs if the employee leaves early; under section 74 of the Indian Contract Act an employer can generally recover only reasonable compensation | Quote amount, duration and exit terms. A bond on a senior role is unusual: flag it |
| **ESOPs / RSUs** | Startup ESOPs vest over years and are often illiquid until an exit; listed-company RSUs are shares | Count them separately from cash CTC and ask about vesting, cliff and liquidity |
| **Relieving letter** | Issued by the previous employer on exit; many employers ask for it in background verification | Ask when it will be issued; never treat a missing one as the candidate's fault |
| **Labour codes** | Four codes, in force since 21 November 2025 with some rules phased in, consolidate the older labour laws, including the definition of wages | The wage definition can change how a CTC is split. Whether a specific rule is already operational is checked on labour.gov.in before relying on it |

### Work authorization

- **Indian citizens** need no permit to work in India. **OCI cardholders** can generally take private-sector jobs without an employment visa; verify at runtime for the specific role.
- **Other foreign nationals** usually need an Employment visa sponsored by the Indian employer. Eligibility and salary conditions change: verify on the official visa portal (indianvisaonline.gov.in) when they decide apply/no-apply.
- Map this onto whether they may work there, using `location.authorized_in` and `location.needs_sponsorship` from `config/profile.yml`. Never state a citizenship or visa the profile does not state.

### Negotiation scripts

<!-- [PERSONALIZE] Adapt in modes/_profile.md, not here -->

**Expected CTC (general framework):**
> "Based on current market data for this role in [city], I am targeting a CTC of [range from profile.yml]. I am flexible on the structure; the fixed component and the growth path matter most to me."

**Clarifying the package:**
> "To compare offers fairly, could you share the split of fixed pay, variable pay and its payout history, the joining bonus and any clawback, ESOPs, and the employer's PF and gratuity?"

**Notice period:**
> "My notice period is [N] days. Is that workable, or do you support a buyout? That would help me give you a firm joining date."
