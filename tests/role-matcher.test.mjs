// Two titles are the same role, or two roles at one company.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pass, fail, ROOT } from './helpers.mjs';

// A weak matcher collapsed sibling roles at the same company when they shared
// generic title words such as "Full Stack Engineer". Every reader shares one now.
console.log('shared role matcher...');
try {
  const { roleFuzzyMatch, roleTokens } = await import(pathToFileURL(join(ROOT, 'engine/role-matcher.mjs')).href);

  if (!roleFuzzyMatch('Full Stack Engineer, Foundation', 'Full Stack Engineer, Guarded Releases')) {
    pass('role matcher keeps Full Stack Engineer sibling teams distinct');
  } else {
    fail('role matcher still collapses distinct Full Stack Engineer sibling teams');
  }

  if (!roleFuzzyMatch('Staff Software Engineer, API', 'Staff Software Engineer, SDK')) {
    pass('role matcher keeps short-acronym sibling teams distinct');
  } else {
    fail('role matcher collapsed API and SDK sibling teams');
  }

  if (roleFuzzyMatch('Staff Software Engineer, API', 'Staff Software Engineer, API Platform')) {
    pass('role matcher still uses short specialty acronyms for true overlaps');
  } else {
    fail('role matcher ignored a real short-acronym overlap');
  }

  // 'product' is a baseline token: "ai" is dropped by the tokenizer (2-letter,
  // not in SHORT_SPECIALTY), so without this these titles collapse to
  // [product, manager] and merge-tracker skips one as a false duplicate.
  if (!roleFuzzyMatch('Product Manager - Marketplace', 'Product Manager - AI')) {
    pass('role matcher keeps Product Manager sibling specialties distinct');
  } else {
    fail('role matcher collapsed Product Manager - Marketplace into Product Manager - AI');
  }

  if (roleFuzzyMatch('Product Manager - Marketplace', 'Product Manager - Marketplace')) {
    pass('role matcher still matches identical Product Manager titles');
  } else {
    fail('role matcher rejected an identical Product Manager title');
  }

  // A generic base title (no suffix of its own) shares every one of its tokens
  // with a specialized sibling, so the shared tokens alone used to cross the
  // Jaccard threshold — even though the sibling's extra word is exactly the
  // signal that these are two different, separately-postable openings.
  if (!roleFuzzyMatch('Senior Analytics Engineer', 'Senior Analytics Engineer, People Analytics')) {
    pass('role matcher keeps a base title distinct from its specialized-suffix sibling');
  } else {
    fail('role matcher collapsed a base title into its specialized-suffix sibling');
  }

  // A true repost of the same base title must still match.
  if (roleFuzzyMatch('Senior Analytics Engineer', 'Senior Analytics Engineer')) {
    pass('role matcher still matches an exact-title repost');
  } else {
    fail('role matcher rejected an exact-title repost');
  }

  // Seniority omitted on one side is not a specialization suffix — still a repost.
  if (roleFuzzyMatch('Data Engineer', 'Senior Data Engineer')) {
    pass('role matcher still matches when seniority is only stated on one side');
  } else {
    fail('role matcher rejected a repost that only adds a seniority word');
  }

  // A sub-baseline qualifier on ONE side is a level disagreement, not a loose
  // rewrite: the tokenizer drops seniority words as stopwords, so these pairs
  // otherwise tokenize identically and scored a perfect Jaccard ratio, silently
  // collapsing two genuinely different requisitions.
  for (const [lower, bare] of [
    ['Associate Product Manager, TeamName', 'Product Manager, TeamName'],
    ['Junior Product Manager, TeamName', 'Product Manager, TeamName'],
    ['Entry Level Data Engineer', 'Data Engineer'],
  ]) {
    if (!roleFuzzyMatch(lower, bare)) {
      pass(`role matcher keeps "${lower}" distinct from the bare title`);
    } else {
      fail(`role matcher collapsed "${lower}" into the bare title "${bare}"`);
    }
  }

  // Direction must not matter — the lone qualifier can be on either side.
  if (!roleFuzzyMatch('Product Manager, TeamName', 'Associate Product Manager, TeamName')) {
    pass('role matcher applies the sub-baseline gate in both argument orders');
  } else {
    fail('role matcher only applied the sub-baseline gate in one argument order');
  }

  // Both sides sub-baseline at the same level is still the same opening.
  if (roleFuzzyMatch('Associate Product Manager, TeamName', 'Associate Product Manager, TeamName')) {
    pass('role matcher still matches two same-level Associate reposts');
  } else {
    fail('role matcher rejected a genuine Associate-level repost');
  }

  // A repost annotation is tracking metadata, not a specialization — must still match.
  if (roleFuzzyMatch('Learning Development Designer III', 'Learning Development Designer III (Repost)')) {
    pass('role matcher does not treat a "(Repost)" annotation as a specialization marker');
  } else {
    fail('role matcher wrongly treated a "(Repost)" annotation as a distinct sibling role');
  }

  // "Member of Technical Staff" is a boilerplate level-prefix used by several
  // companies for senior IC titles. Without stripping it, "member" and
  // "technical" leaked through as apparently-discriminating tokens and made two
  // genuinely different roles register as a fuzzy-match false positive.
  if (!roleFuzzyMatch('Member of Technical Staff, Connector Platform', 'Member of Technical Staff, Backend Platform')) {
    pass('role matcher keeps distinct "Member of Technical Staff" sibling roles apart');
  } else {
    fail('role matcher collapsed distinct "Member of Technical Staff" sibling roles');
  }

  if (roleFuzzyMatch('Member of Technical Staff, Connector Platform', 'Member of Technical Staff, Connector Platform')) {
    pass('role matcher still matches an exact "Member of Technical Staff" repost');
  } else {
    fail('role matcher rejected an exact "Member of Technical Staff" repost');
  }

  // The MTS fix strips the literal "member of technical staff" phrase, not a
  // blanket stopword on "member"/"technical" — those words must keep their
  // normal discriminating role in titles where the phrase is not present.
  if (!roleFuzzyMatch('Technical Writer, API Docs', 'Technical Writer, Onboarding Guides')) {
    pass('role matcher still treats "technical" as discriminating outside the MTS phrase');
  } else {
    fail('role matcher over-stripped "technical" outside the MTS phrase');
  }

  // A blanket "technical" stopword would also break real reposts: stripped from
  // both sides here, only "recruiter" is left, which alone cannot clear the
  // 2-token overlap minimum. Phrase-aware stripping keeps "technical" as a
  // normal contributing token outside the MTS phrase, so the repost still matches.
  if (roleFuzzyMatch('Senior Technical Recruiter, EMEA', 'Technical Recruiter, EMEA')) {
    pass('role matcher still matches a real repost that happens to contain "technical"');
  } else {
    fail('role matcher rejected a real repost because "technical" was over-stripped');
  }

  // Stripping the MTS phrase can leave 0-1 tokens for a bare or short-suffix
  // title, which would otherwise fall short of the 2-token overlap minimum —
  // even for an exact repost of itself. The exact-match fast path in
  // roleFuzzyMatch guards this regardless of tokenization.
  if (roleFuzzyMatch('Member of Technical Staff', 'Member of Technical Staff')) {
    pass('role matcher matches a bare "Member of Technical Staff" exact repost');
  } else {
    fail('role matcher rejected a bare "Member of Technical Staff" exact repost');
  }

  if (roleFuzzyMatch('Member of Technical Staff, Backend', 'Member of Technical Staff, Backend')) {
    pass('role matcher matches an exact repost of a short-suffix MTS title');
  } else {
    fail('role matcher rejected an exact repost of a short-suffix MTS title');
  }

  // A non-identical repost (different punctuation) with a genuinely
  // discriminating one-word suffix still needs 2+ tokens to clear the
  // overlap minimum — the "engineer" filler (a BASELINE_TOKENS entry) pads
  // that count without ever being the sole reason two titles match.
  if (roleFuzzyMatch('Member of Technical Staff, Connector', 'Member of Technical Staff - Connector')) {
    pass('role matcher matches a punctuation-variant repost of a short-suffix MTS title');
  } else {
    fail('role matcher rejected a punctuation-variant repost of a short-suffix MTS title');
  }

  if (roleFuzzyMatch('Member of Technical Staff, Connector', 'Member of Technical Staff, Backend')) {
    fail('role matcher collapsed distinct one-word-suffix MTS roles via the "engineer" filler');
  } else {
    pass('role matcher keeps distinct one-word-suffix MTS roles apart despite the "engineer" filler');
  }

  // Slashed short acronyms used to vanish in tokenization ("(CI/CD)" → "ci cd"
  // → both dropped by the length filter), so a sibling req whose ONLY
  // distinguishing qualifier is a slashed acronym tokenized identically to the
  // bare title — the subset guard never saw an extra token — and
  // merge-tracker overwrote the Applied row's title/score/report.
  if (!roleFuzzyMatch(
    'Senior Software Engineer, Infrastructure',
    'Senior Software Engineer, Infrastructure (CI/CD)'
  )) {
    pass('role matcher keeps a slash-acronym-qualified sibling req distinct');
  } else {
    fail('role matcher still collapses sibling reqs whose only qualifier is a slashed acronym');
  }

  if (roleFuzzyMatch(
    'Senior Software Engineer, Infrastructure (CI/CD)',
    'Senior Software Engineer, Infrastructure CI/CD'
  )) {
    pass('role matcher still matches the same slash-acronym role across punctuation variants');
  } else {
    fail('role matcher stopped matching identical slash-acronym roles');
  }

  // Accented Latin titles used to split at the accent instead of folding it, so
  // "Sênior" tokenized to ["s", "nior"]: "s" fell to the length filter and
  // "nior" survived as a phantom token that is in no stopword list. Every
  // downstream rule then misfired at once.
  // Assert the whole token list, not just the absence of "nior": a fix that
  // merely deleted non-ASCII would still leave a phantom ("snior") and pass a
  // negative check.
  const accentTokens = roleTokens('Software Engineer Node.js Sênior');
  const plainTokens = roleTokens('Software Engineer Node.js Senior');
  if (JSON.stringify(accentTokens) === JSON.stringify(plainTokens)) {
    pass('role tokenizer folds accents onto the plain-ASCII token list');
  } else {
    fail(`accented title tokenized differently from its plain spelling: ${JSON.stringify(accentTokens)} vs ${JSON.stringify(plainTokens)}`);
  }

  // Folding must delete combining marks only. Standalone characters such as
  // "·" are separators in a title; deleting them would glue two words into a
  // single token and turn a real repost into a duplicate row.
  const separatorTokens = roleTokens('Backend Engineer·Payments');
  if (separatorTokens.includes('payments') && !separatorTokens.some(w => w.includes('engineerpayments'))) {
    pass('accent folding leaves standalone separator characters splitting words');
  } else {
    fail(`accent folding swallowed a separator character: ${JSON.stringify(separatorTokens)}`);
  }

  // The phantom token is shared by every accented title, so it acted as a
  // discriminating overlap and pushed two unrelated roles past the Jaccard
  // threshold — exactly what the baseline-token guard exists to prevent.
  if (!roleFuzzyMatch('Software Engineer Node.js Sênior', 'Software Engineer Flutter Sênior')) {
    pass('role matcher keeps accented sibling roles distinct');
  } else {
    fail('role matcher collapsed two accented sibling roles via the phantom accent token');
  }

  // Worse than a generic collision: "Sênior" and "Júnior" both reduce to the
  // same "nior" phantom, so opposite seniority levels matched each other while
  // the seniority-disagreement gate saw no seniority token at all.
  if (!roleFuzzyMatch('Engenheiro de Dados Sênior', 'Engenheiro de Dados Júnior')) {
    pass('role matcher keeps accented Sênior and Júnior requisitions distinct');
  } else {
    fail('role matcher merged an accented Sênior req into an accented Júnior req');
  }

  // The same defect also caused false negatives: a genuine repost written once
  // with the accent and once without tokenized differently and never matched.
  if (roleFuzzyMatch('Engenheiro de Software Sênior, Pagamentos', 'Engenheiro de Software Senior, Pagamentos')) {
    pass('role matcher matches a repost across accented and unaccented spellings');
  } else {
    fail('role matcher missed a repost that differs only by an accent');
  }

  // Folding must not over-merge: accented specialty words have to survive as
  // their own distinct tokens, not collapse into one another.
  if (!roleFuzzyMatch('Ingeniero de Software Sênior, Búsqueda', 'Ingeniero de Software Sênior, Pagos')) {
    pass('role matcher keeps accented specialty suffixes distinct after folding');
  } else {
    fail('accent folding collapsed two distinct accented specialty suffixes');
  }

  // Folding is what lets the seniority gate see an accented qualifier at all.
  // Before it, "Sênior"/"Júnior" both reduced to the same "nior" phantom, which
  // survived as a non-baseline token on the qualified side only — so the
  // specialization-marker rule (strict subset + extra non-baseline word) fired
  // and returned false for BOTH. The gate itself never ran: extractSeniorities
  // saw no seniority token either way. That produced a right answer for the
  // wrong reason on "Júnior" and a plain false negative on "Sênior".
  //
  // After folding, the two cases separate on their actual meaning (an earlier change's
  // SUB_BASELINE_SENIORITY rule): "senior" is routinely added or dropped
  // between reposts of one req, while "junior" marks a genuinely lower-level
  // req with its own scope and req ID.
  if (roleFuzzyMatch('Sênior Product Manager, Marketplace', 'Product Manager, Marketplace')) {
    pass('accent folding lets a lone accented "Sênior" be read as the same req');
  } else {
    fail('accented "Sênior" still blocked a repost of the same requisition');
  }

  if (!roleFuzzyMatch('Júnior Product Manager, Marketplace', 'Product Manager, Marketplace')) {
    pass('accent folding routes a lone accented "Júnior" through the sub-baseline gate');
  } else {
    fail('accented "Júnior" collapsed a sub-baseline req into the bare title');
  }

} catch (e) {
  fail(`shared role matcher tests crashed: ${e.message}`);
}

// roleTokens ran an [a-z0-9\s] strip, so every non-Latin role title tokenized
// to []. merge-tracker's dedup then never matched two spellings of the SAME
// role at the same company, and a re-evaluation was appended as a duplicate row
// instead of updating the existing one — while the Latin equivalent merged
// cleanly. normalizeTitle also stripped every \p{Mn}, folding Devanagari
// matras, Cyrillic breve and Japanese dakuten onto their bases.
console.log('role tokenization across scripts...');
try {
  const { roleTokens, roleFuzzyMatch } = await import(pathToFileURL(join(ROOT, 'engine/role-matcher.mjs')).href);

  const empty = ['\u0411\u044D\u043A\u0435\u043D\u0434-\u0440\u0430\u0437\u0440\u0430\u0431\u043E\u0442\u0447\u0438\u043A', '\u0938\u0949\u092B\u094D\u091F\u0935\u0947\u092F\u0930 \u0907\u0902\u091C\u0940\u0928\u093F\u092F\u0930'].filter((t) => roleTokens(t).length === 0);
  empty.length === 0
    ? pass('space-separated non-Latin role titles produce tokens')
    : fail(`role titles still tokenize to nothing: ${empty.join(', ')}`);

  const samePairs = [
    ['Backend Engineer, Payments', 'Backend Engineer (Payments)'],
    ['\u0411\u044D\u043A\u0435\u043D\u0434-\u0440\u0430\u0437\u0440\u0430\u0431\u043E\u0442\u0447\u0438\u043A, \u043F\u043B\u0430\u0442\u0435\u0436\u0438', '\u0411\u044D\u043A\u0435\u043D\u0434-\u0440\u0430\u0437\u0440\u0430\u0431\u043E\u0442\u0447\u0438\u043A (\u043F\u043B\u0430\u0442\u0435\u0436\u0438)'],
  ];
  const notMatched = samePairs.filter(([a, b]) => !roleFuzzyMatch(a, b));
  notMatched.length === 0
    ? pass('the same role written with different punctuation matches in every script')
    : fail(`same-role pairs did not match: ${notMatched.map(([a]) => a).join('; ')}`);

  const diffPairs = [
    ['Backend Engineer', 'Data Scientist'],
    ['\u0411\u044D\u043A\u0435\u043D\u0434-\u0440\u0430\u0437\u0440\u0430\u0431\u043E\u0442\u0447\u0438\u043A', '\u0410\u043D\u0430\u043B\u0438\u0442\u0438\u043A \u0434\u0430\u043D\u043D\u044B\u0445'],
  ];
  const wronglyMatched = diffPairs.filter(([a, b]) => roleFuzzyMatch(a, b));
  wronglyMatched.length === 0
    ? pass('different roles stay distinct in every script')
    : fail(`widening merged different roles: ${wronglyMatched.map(([a, b]) => `${a}/${b}`).join('; ')}`);

  // Marks that carry meaning survive; Latin accent-folding is unchanged.
  const marks = [
    ['\u0915\u0902\u092A\u0928\u0940', '\u0915\u092A\u0928\u0940', false, 'Devanagari matra'],
    ['\u0419\u043E\u0433\u0443\u0440\u0442', '\u0418\u043E\u0433\u0443\u0440\u0442', false, 'Cyrillic breve'],
    ['S\u00EAnior Backend Engineer', 'Senior Backend Engineer', true, 'Latin accent folding'],
  ];
  const markWrong = marks.filter(([a, b, must]) => (roleTokens(a).join(' ') === roleTokens(b).join(' ')) !== must);
  markWrong.length === 0
    ? pass('meaningful marks survive while Latin accents still fold')
    : fail(`mark handling wrong: ${markWrong.map(([a, b, m, why]) => `${a}/${b} expected ${m ? 'same' : 'different'} (${why})`).join('; ')}`);
} catch (e) {
  fail(`role tokenization guard crashed: ${e.message}`);
}
