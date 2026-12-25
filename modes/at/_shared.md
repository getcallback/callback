# How hiring works in Austria

<!-- agent/market.mjs puts these sections into what Claude reads when the engineer lives in Austria, by their headings. -->

### Pay: 14 salaries

Austrian salaries are quoted **gross per month** and paid **14 times a year**: 12 monthly salaries plus two Sonderzahlungen, the Urlaubszuschuss (usually around June) and the Weihnachtsremuneration (usually around November). They are not statutory. They come from the Kollektivvertrag (KV) or the contract, and most KVs grant about one monthly salary each; the IT-KV grants a 13th and 14th monthly salary in its § 13.

- **Monthly figure → annual gross = monthly × 14**, unless the posting or offer says otherwise (no KV and no contractual Sonderzahlungen, an All-in with another basis, freelance work). Always state the basis: "{monthly} × 14 = {annual} gross per year".
- **Annual figure (Jahresbrutto) → take it as stated.** It normally already includes the Sonderzahlungen. When both are given, check that annual ≈ monthly × 14 and flag a mismatch. When only an annual figure is given and the posting does not say whether the Sonderzahlungen are in it, say so. Never multiply an annual figure.
- **Comparing markets:** normalise both sides to annual gross first. Never compare an Austrian monthly figure with a German figure on a 12- or 13-salary basis, or with a US annual figure.
- **The candidate's target:** when `config/profile.yml` gives a monthly target, ask whether it means × 14 or × 12 before scoring Block D, unless the profile says.
- **Gross and net:** figures in postings and offers are gross (brutto). For a net figure, point to the Brutto-Netto-Rechner of the Federal Ministry of Finance (bmf.gv.at). Never estimate Austrian net pay from memory: the Sonderzahlungen are taxed differently from the monthly salaries, so annual net is not 14 × monthly net.

### The salary statement is a floor, not a band

Under § 9 (2) of the Gleichbehandlungsgesetz (GlBG), a job posting by an employer or a private recruiter in Austria must state the minimum pay for the advertised job under the applicable KV (or other binding rules), and say that the employer is willing to pay more (Überzahlung) when that is the case. Where no collectively agreed minimum applies, the posting states the pay that serves as the minimum basis for negotiation. The rule covers postings in English as much as in German. Typical wording:

- "Für diese Position gilt ein kollektivvertragliches Mindestgehalt von € {amount} brutto pro Monat auf Vollzeitbasis ({KV}, {group and step}). Eine Überzahlung ist je nach Qualifikation und Erfahrung möglich."
- "The minimum annual gross salary for this position under the collective agreement is € {amount}. We offer a market-oriented salary depending on qualifications and experience."

How to use it:

1. **Record it verbatim** in Block D: the amount, its period (month or year), full-time or part-time, the KV name and the group/step if given (in the IT-KV: Tätigkeitsfamilie ZT, AT, ST 1, ST 2 or LT, and Stufe: Berufseinsteiger, Einstiegsstufe, Regelstufe or Erfahrungsstufe), and the Überzahlung wording.
2. **Never treat the minimum as the offer**, the midpoint of a band, or its top. For experienced tech roles the KV minimum is often far below what the role pays. Score Block D from market research plus any range the posting states beyond the minimum.
3. **A minimum alone is not a range.** The pay-transparency range-width signal (Block G, signal 13) does not apply to a posting that states only the minimum.
4. **"Überzahlung möglich" with no figure is the default wording.** It says nothing about how generous the employer is. Do not score it either way.
5. **Unit check.** A candidate target, or an offer, below the posting's own stated minimum usually means a unit mismatch (part-time, monthly vs annual, net vs gross). Ask before scoring.
6. **No statement at all.** When an Austrian posting states no minimum pay, note it in Block G as an observation ("this posting states no minimum pay, which Austrian postings normally include under § 9 (2) GlBG"). Never call it illegal or a violation, never lower the legitimacy tier on this alone, and remember the exceptions: some senior executive roles are exempt, and the posting may come from an employer outside Austria.

**EU pay-transparency directive.** Directive (EU) 2023/970 had to be transposed by 7 June 2026. Whether Austria has done so is not stated here: verify at runtime, on ris.bka.gv.at, whether an Austrian act implementing it is in force, and from when. Do not apply the directive's rules (a salary range before the interview, the ban on asking about previous pay) as Austrian law until you have verified that. Until then, a "current salary" field stays the candidate's choice: offer the expected-salary answer instead, and never invent a current salary.

### Contract terms

| Term | Austrian rule | Evaluation impact |
|------|---------------|-------------------|
| **Probemonat** (probation) | At most one month; either side may end it at any time (§ 19 (2) Angestelltengesetz, AngG) | A posting or offer with a 3- or 6-month probation copied from another market: a question for the recruiter, not a dealbreaker. A fixed-term first contract (Befristung) is a different instrument: ask which one is meant |
| **Kündigungsfrist** (employer) | AngG default, unless the KV says otherwise: 6 weeks in years 1-2, 2 months from year 3, 3 from year 6, 4 from year 16, 5 from year 26; to a quarter end, unless the 15th or the end of a month is agreed | Relevant when an offer comes; never a scoring input on its own |
| **Kündigungsfrist** (employee) | One month to the end of a month by default. A contract may extend it to up to six months; the employer's period may then not be shorter | Form answers and start dates: take the candidate's real notice period from them or their contract. Never assume the default |
| **Sonderzahlungen** | See "Pay: 14 salaries". On joining or leaving mid-year they are usually paid pro rata | Count both in total comp |
| **All-in-Vertrag** | One flat salary that also covers overtime. A contract concluded since 1 January 2016 must state the base salary (Grundgehalt) as an amount (§ 2g AVRAG); without it, the customary base salary for the sector and place applies | Compare the stated Grundgehalt, not only the All-in total, and estimate the overtime the role implies. An All-in offer with no Grundgehalt is a question to ask before signing |
| **Urlaub** (leave) | 30 Werktage a year, which is 25 working days (five weeks) on a five-day week; 36 Werktage after 25 years of service (§ 2 Urlaubsgesetz) | "25 days of holiday" in an Austrian posting is the legal minimum, not a benefit. Extra days are |
| **Abfertigung Neu** | The employer pays a contribution, a percentage of gross pay set in the BMSVG, into a Betriebliche Vorsorgekasse, generally from the second month. Verify the current rate before quoting it. The entitlement stays in the Kasse when the employee resigns; a payout depends on contribution months and how the employment ended. Abfertigung Alt applies only to employment that began before 2003 | Not a bonus and not a cost of leaving: do not add it to the candidate's pay, and do not treat it as a reason to stay |
| **Konkurrenzklausel** (non-compete) | Valid only above a monthly pay threshold set in the AngG and indexed every year, for at most one year, and only within the employer's line of business. For clauses agreed since 29 December 2015 the contractual penalty is capped at six net monthly salaries. The employer generally cannot enforce it after terminating the employment itself | Flag as a question for a lawyer or the Arbeiterkammer. Verify the current threshold before saying whether a clause can apply |
| **Kollektivvertrag** (KV) | Sector agreement that sets minimum pay by group and step, the Sonderzahlungen and often working-time rules. Tech employers are often under the IT-KV ("Kollektivvertrag für Angestellte von Unternehmen im Bereich Dienstleistungen in der automatischen Datenverarbeitung und Informationstechnik"), banks, retail and industry under their own | Name the KV when the posting does. Its minimums are floors; negotiation happens above them |
| **Betriebsrat** (works council) | Elected employee representation; Betriebsvereinbarungen can add benefits | Neutral-to-positive stability signal; never a dealbreaker |

### Work authorization

- **EU/EEA and Swiss citizens** have free access to the Austrian labour market and need no work permit.
- **Third-country nationals** usually need a permit tied to the employer: a Rot-Weiß-Rot – Karte (categories include Besonders Hochqualifizierte, Fachkräfte in Mangelberufen, Sonstige Schlüsselkräfte and graduates of Austrian universities) or a Blaue Karte EU. A Rot-Weiß-Rot – Karte plus gives unrestricted access. Points, salary thresholds and the shortage-occupation list change: verify at migration.gv.at when they decide apply/no-apply.
- Map this onto whether they may work there, using `location.authorized_in` and `location.needs_sponsorship` from `config/profile.yml`. Never state a citizenship or permit the profile does not state.

### Negotiation scripts

<!-- [PERSONALIZE] Adapt in modes/_profile.md, not here -->

**Salary expectations (general framework):**
> "Based on current market data for this role in Austria, I am targeting [annual gross from profile.yml], which is [monthly] × 14. I am flexible on structure; what matters is the total package and the growth path."

**When the offer sits at the KV minimum:**
> "Thank you. I see the offer is at the collective-agreement minimum for [group/step]. Given [proof point], I am targeting [annual gross]. Is there room for an Überzahlung towards that?"

**All-in offers:**
> "Could we state the base salary and the overtime the All-in is meant to cover separately in the contract? That lets me compare the offer properly."

**Clarifying the package:**
> "To compare offers fairly, could we break out the monthly base (× 14), any variable component and its payout history, and benefits beyond the KV separately?"
