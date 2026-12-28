import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractDomain,
  checkCompanyMatch,
  checkRoleMatch,
  checkRoleMatchExact,
  getAppDomains,
  matchCandidates,
  classifyReply
} from '../engine/reply-matcher.mjs';

// `===`, not .includes: CodeQL reads `.includes('<host>')` as a URL substring test.
const hasDomain = (domains, domain) => domains.some(d => d === domain);

test('extractDomain', () => {
  assert.equal(extractDomain('notice@fundeliver.com'), 'fundeliver.com');
  assert.equal(extractDomain('Jane Doe <jane.doe@lever.co>'), 'lever.co');
  assert.equal(extractDomain('invalid-email'), null);
});

test('checkCompanyMatch', () => {
  assert.ok(checkCompanyMatch('Interview with Acme Corp', 'Acme Corp'));
  assert.ok(checkCompanyMatch('Interview with acme corp', 'Acme Corp'));
  assert.ok(checkCompanyMatch('Interview with AcmeCorp', 'Acme Corp'));
  
  assert.ok(checkCompanyMatch('恭喜简历通过，杭州赢云贸易有限公司邀您面试', '杭州赢云贸易有限公司'));
  assert.ok(checkCompanyMatch('恭喜简历通过，杭州赢云贸易邀您面试', '杭州赢云贸易有限公司'));
  assert.equal(checkCompanyMatch('Interview with Random', 'Acme Corp'), false);
});

test('checkRoleMatch', () => {
  assert.ok(checkRoleMatch('Update for Software Engineer role', 'Software Engineer'));
  assert.ok(checkRoleMatch('邀请您参加PY01_python开发工程师的面试', 'python开发工程师'));
  assert.ok(checkRoleMatch('邀请您参加python开发工程师的面试', 'PY01_python开发工程师'));
});

test('checkRoleMatch - a role word inside a longer word is not a match', () => {
  // "Analytic" only as a prefix of "Analytics" is not a mention of the role.
  const boilerplate = 'Unfortunately we will not be moving forward. We will retain your '
    + 'data on file. Please watch our Analytics openings for future roles.';
  assert.equal(checkRoleMatch(boilerplate, 'Managing VP, Analytic & AI Product'), false);

  assert.equal(checkRoleMatch('We have moved to a new database vendor.', 'Data Engineer'), false);
  assert.equal(checkRoleMatch('Our platforms team will follow up.', 'Platform Lead'), false);
  assert.equal(checkRoleMatch('Please see the attached engineering brief.', 'Engineer'), false);

  assert.ok(checkRoleMatch('An update on the Analytic role you applied for.', 'Managing VP, Analytic & AI Product'));
});

test('checkRoleMatch - a common noun in a role title still matches as a whole word (limit)', () => {
  // A known limit: "data" is a real word in rejection prose.
  const boilerplate = 'Unfortunately we will not be moving forward. We will retain your '
    + 'data on file. Please watch our Analytics openings for future roles.';
  assert.ok(checkRoleMatch(boilerplate, 'Senior Director, AI Data'));
});

test('checkRoleMatch - stripping punctuation must not push a non-Latin part under the length gate', () => {
  // "工程师。" is three characters once the period is gone: the Latin length gate must not apply.
  assert.ok(checkRoleMatch('我们招聘工程师。欢迎申请。', 'PY_工程师。'));
  assert.ok(checkRoleMatch('我们招聘工程师，欢迎申请。', 'PY_工程师，'));
  assert.ok(checkRoleMatch('私たちはエンジ。を募集。', 'JP_エンジ。'));
});

test('checkRoleMatch - a mixed Latin+Han part is not Latin, so it keeps substring matching', () => {
  // One phrase of Latin and Chinese: no word boundary applies.
  assert.ok(checkRoleMatch('邀请您参加PY01_python开发工程师的面试', 'python开发工程师'));
  assert.ok(checkRoleMatch('邀请您参加python开发工程师的面试', 'PY01_python开发工程师'));
});

test('checkRoleMatch - non-Latin role words keep the substring test unchanged', () => {
  // Japanese has no separators and Korean glues particles to the noun, so the whole-word
  // rule is for Latin only.
  assert.ok(checkRoleMatch('私たちはエンジニアを募集しています。', 'PY02_エンジニア'));
  assert.ok(checkRoleMatch('私たちは上級エンジニアを募集しています。', '上級エンジニア'));
  assert.ok(checkRoleMatch('우리는 소프트웨어개발자를 찾고 있습니다.', 'KR_소프트웨어개발자'));
  assert.ok(checkRoleMatch('프로젝트매니저의 면접 일정을 안내드립니다.', 'KR_프로젝트매니저'));
  assert.ok(checkRoleMatch('Мы ищем Разработчика в команду.', 'RU_Разработчик'));
  assert.ok(checkRoleMatch('نبحث عن مهندس برمجيات للانضمام.', 'AR_مهندس_برمجيات'));
});

test('checkRoleMatch - a pathologically long role part does not crash the matcher', () => {
  // new RegExp(…, 'iu') overflows the V8 stack on a very long literal, and one bad tracker
  // row would stop the whole run.
  const huge = 'Word'.repeat(2500);
  assert.doesNotThrow(() => checkRoleMatch('unrelated rejection text', huge));
  assert.doesNotThrow(() => matchCandidates(
    [{ message_id: 'm', from: 'a@b.example', subject: 's', body_snippet: 'unrelated', signal: 'rejection' }],
    [{ num: 1, company: 'Acme', role: huge, status: 'Applied', notes: '' }],
    []
  ));
  assert.ok(checkRoleMatch(`we mentioned ${huge} once`, huge));

  // Exactly MAX_BOUNDARY_NEEDLE characters is still on the whole-word path.
  const atCeiling = 'a'.repeat(128);
  assert.equal(checkRoleMatch(`about the ${atCeiling}x team`, atCeiling), false);
  assert.ok(checkRoleMatch(`about the ${atCeiling} team`, atCeiling));
});

test('checkRoleMatch - the generic-word gate runs on the stripped form, not the raw part', () => {
  // Punctuation must not get a generic word past GENERIC_ROLE_WORDS.
  assert.equal(checkRoleMatch('Please contact our Recruiter, team lead, for more info.', 'Recruiter,'), false);
  // Only the generic word, so this takes the partial path.
  assert.equal(checkRoleMatch('Our Operations. team will be in touch.', 'People Operations.'), false);
});

test('checkRoleMatch - a combining mark keeps a Latin word on the whole-word path', () => {
  // "İ".toLowerCase() adds U+0307, a mark: the Latin gate needs \p{M}.
  assert.equal(checkRoleMatch('Bizim İstatistikler ekibi yanıt verecek.', 'İstatistik Uzmanı'), false);
  assert.ok(checkRoleMatch('Bizim İstatistik ekibi yanıt verecek.', 'İstatistik Uzmanı'));

  // So does NFD-decomposed text.
  const nfd = 'Ingénieur';           // e + combining acute, not U+00E9
  assert.equal(checkRoleMatch(`Notre équipe ${nfd}ie recrute.`, `${nfd} Logiciel`), false);
  assert.ok(checkRoleMatch(`Notre équipe ${nfd} recrute.`, `${nfd} Logiciel`));

  // A mark next to the needle means mid-word. Both lookarounds, one case each.
  assert.equal(checkRoleMatch('Our datá pipeline is unrelated.', 'Data Engineer'), false);
  assert.equal(checkRoleMatch('Attached: re\u0301sume\u0301data.pdf for review.', 'Data Engineer'), false);
});

test('checkRoleMatch - an NFD word ending in a combining mark keeps it', () => {
  // Escapes, for a word that ENDS in a combining mark: stripping must not peel it off.
  const charge = 'Charge\u0301';   // Chargé, mark terminal
  const cafe   = 'Cafe\u0301';     // Café, mark terminal
  const disena = 'Disen\u0303ador'; // Diseñador, mark interior

  // The part without the whole role, or the exact match hides the partial path.
  assert.ok(checkRoleMatch(`Le poste de ${charge} est ouvert.`, `${charge} de Mission`));
  assert.ok(checkRoleMatch(`Notre ${cafe} recrute.`, `${cafe} Manager`));
  assert.ok(checkRoleMatch(`Buscamos un ${disena} para el equipo.`, `${disena} Senior`));

  assert.equal(checkRoleMatch(`Le poste de ${charge}s est ouvert.`, `${charge} de Mission`), false);
});
test('checkRoleMatch - a Latin role word containing digits still gets the whole-word rule', () => {
  // \p{N}: "Web3" or "K8s" must count as Latin.
  assert.equal(checkRoleMatch('Our Web3D research group published a paper.', 'Web3 Platform Lead'), false);
  assert.ok(checkRoleMatch('An update on the Web3 role you applied for.', 'Web3 Platform Lead'));
});

test('checkRoleMatch - a role word is not matched at a letter-adjacent prefix either', () => {
  // The left lookbehind alone.
  assert.equal(checkRoleMatch('The XAnalytic system flagged this for review.', 'Managing VP, Analytic & AI Product'), false);
  assert.equal(checkRoleMatch('Our metadata pipeline is unrelated.', 'Data Engineer'), false);
});

test('checkRoleMatch - a short root word is not made significant by attached punctuation', () => {
  // The length gate runs again after stripping: "AI!!" is two real characters.
  assert.equal(checkRoleMatch('Our team uses ai to triage applications.', 'AI!! Specialist'), false);
  assert.equal(checkRoleMatch('The ops team will follow up.', 'Ops. Lead'), false);
});

test('checkRoleMatch - the word boundary is defined on letters in any script, not \\w', () => {
  // Not \b: it sees a boundary between "data" and a CJK ideograph.
  assert.equal(checkRoleMatch('我们正在招聘data工程师。', 'Data Analyst'), false);

  // And it sees none at "_".
  assert.ok(checkRoleMatch('Subject: data_engineer role update', 'Data Engineer'));
});

test('checkRoleMatch - punctuation attached to a role word does not defeat the match', () => {
  // Splitting leaves "Director,", and \b after a comma fails before a space.
  assert.ok(checkRoleMatch('Congratulations on the Director offer.', 'Senior Director, AI Data'));
});

test('checkRoleMatch - generic recruiting words never match alone', () => {
  // A recruiter's signature ("Talent Acquisition") is not a role match.
  assert.equal(
    checkRoleMatch('Jane Doe, Talent Acquisition & Diversity, Contoso Inc.', 'Talent Acquisition Specialist'),
    false
  );
  assert.equal(checkRoleMatch('Our People Operations team will be in touch.', 'People Operations Coordinator'), false);
  assert.equal(checkRoleMatch('Please reach out to our recruiter for next steps.', 'Recruiter'), false);
});

test('checkRoleMatchExact - only a full contiguous role-title match counts', () => {
  assert.ok(checkRoleMatchExact('Update for Software Engineer role', 'Software Engineer'));
  assert.equal(
    checkRoleMatchExact('Jane Doe, Talent Acquisition & Diversity, Contoso Inc.', 'Talent Acquisition Specialist'),
    false
  );
  assert.equal(checkRoleMatchExact('邀请您参加python开发工程师的面试', 'PY01_python开发工程师'), false);
  // Chinese titles have no separators, so one part is still the whole role.
  assert.ok(checkRoleMatchExact('邀请您参加python开发工程师的面试', 'python开发工程师'));
});

test('checkRoleMatchExact - a single-word role, even a specific one, never counts standalone', () => {
  // One word is no more specific as a "whole role": it needs corroboration.
  assert.equal(checkRoleMatchExact('We are excited to have you interview as an Engineer.', 'Engineer'), false);
  // The boolean wrapper still matches; matchCandidates enforces corroboration.
  assert.ok(checkRoleMatch('We are excited to have you interview as an Engineer.', 'Engineer'));
});

test('checkRoleMatchExact - a whitespace-only role never matches', () => {
  // ''.includes('') is true: a blank role would match anything.
  assert.equal(checkRoleMatchExact('Completely unrelated message about anything at all.', '   '), false);
  assert.equal(checkRoleMatchExact('Completely unrelated message about anything at all.', ' '), false);
});

test('getAppDomains - drops prose tokens and filenames, keeps real hostnames', () => {
  const app = {
    num: 68,
    company: 'Northwind',
    role: 'VP, Demand Generation',
    notes: 'Near-bullseye remote VP-DG at enterprise SaaS; no hard blockers (MBA/vertical-pod soft gaps).; Applied via careers.northwind.com, Remote-US. Comp expectation submitted before the screen. CV: output/cv-vp-demand-generation-2026-06-23.pdf'
  };

  const domains = getAppDomains(app);

  assert.ok(hasDomain(domains, 'northwind.com'), 'company-domain guess must survive');
  assert.ok(hasDomain(domains, 'careers.northwind.com'), 'employer subdomain in notes must survive');
  for (const junk of ['gaps.', 'remote-us.', 'screen.', 'outputcv-vp-demand-generation-2026-06-23.pdf']) {
    assert.ok(!hasDomain(domains, junk), `expected junk token "${junk}" to be dropped`);
  }
});

test('getAppDomains - keeps an employer contact domain but skips the confidential-marker guess', () => {
  const app = {
    num: 270,
    company: '?',
    role: 'Vice President of Marketing - Franchisor',
    notes: 'Recruiter search on behalf of an undisclosed franchisor client. Emailed resume to founder@franchise-search.example and asked whether the search is remote or location-tied. Their other posting (clientco.applytojob.com/apply/F2cqqwBuit) reads like a different client, so not applied to directly.'
  };

  const domains = getAppDomains(app);

  assert.ok(hasDomain(domains, 'franchise-search.example'), 'employer contact domain must survive');
  for (const junk of ['client.', 'location-tied.', 'directly.', '?.com', '?.co', '?.io']) {
    assert.ok(!hasDomain(domains, junk), `expected junk token "${junk}" to be dropped`);
  }
  assert.ok(
    !domains.some(d => d.includes('applytojob')),
    'a shared ATS host mentioned in notes must not become a candidate domain'
  );
});

test('getAppDomains - drops a score delta and keeps the recruiter domain', () => {
  const app = {
    num: 234,
    company: '?',
    role: 'Vice President Marketing',
    notes: 'Re-eval 2026-07-12, score 3.3/4.5. Build-from-scratch VP Mktg sourced via TalentPartners. Emailed resume to recruiter@talent-partners.example and asked about similar searches.'
  };

  const domains = getAppDomains(app);

  assert.ok(hasDomain(domains, 'talent-partners.example'), 'recruiter contact domain must survive');
  for (const junk of ['3.34.5.', 'talentpartners.', 'searches.', '?.com', '?.co', '?.io']) {
    assert.ok(!hasDomain(domains, junk), `expected junk token "${junk}" to be dropped`);
  }
});

test('getAppDomains - rejects bare filenames whose extension parses as a TLD', () => {
  const app = {
    num: 30,
    company: 'Initech',
    role: 'Head of Growth',
    notes: 'Tailored from cv.md. Proof points pulled from article-digest.md, cover draft saved as cover-letter.pdf. Recruiter is talent@initech-group.example.'
  };

  const domains = getAppDomains(app);

  assert.ok(hasDomain(domains, 'initech.com'), 'company-domain guess must survive');
  assert.ok(hasDomain(domains, 'initech-group.example'), 'employer contact domain must survive');
  for (const filename of ['cv.md', 'article-digest.md', 'cover-letter.pdf']) {
    assert.ok(!hasDomain(domains, filename), `expected filename "${filename}" to be dropped`);
  }
});

test('getAppDomains - drops shared ATS, job-board and webmail domains', () => {
  const app = {
    num: 12,
    company: 'Globex',
    role: 'Director of Marketing',
    notes: 'Applied via LinkedIn.com; req tracked at greenhouse.io for this team. Screener wrote from screening@gmail.com, hiring manager is manager@globex-hq.example. Also recruiter@outlook.com and talent@myworkday.com about scheduling.'
  };
  const domains = getAppDomains(app);

  assert.ok(hasDomain(domains, 'globex.com'), 'company-domain guess must survive');
  assert.ok(hasDomain(domains, 'globex-hq.example'), 'employer contact domain in notes must survive');
  for (const shared of ['linkedin.com', 'greenhouse.io', 'gmail.com', 'outlook.com', 'myworkday.com']) {
    assert.ok(!hasDomain(domains, shared), `expected shared domain "${shared}" to be dropped`);
  }
});

test('matchCandidates - high confidence with company + role', () => {
  const apps = [
    { num: 1, company: 'Acme Corp', role: 'Software Engineer', notes: '' },
    { num: 2, company: '杭州赢云贸易有限公司', role: 'PY01_python开发工程师', notes: '' }
  ];
  
  const candidates = [
    {
      message_id: 'msg1',
      from: 'notice@acmecorp.com',
      subject: 'Interview for Software Engineer at Acme Corp',
      body_snippet: 'We would like to invite you...',
      signal: 'interview_invite'
    },
    {
      message_id: 'msg2',
      from: 'Notice@fundeliver.com',
      subject: '恭喜简历通过，杭州赢云贸易有限公司邀您面试',
      body_snippet: '邀请您参加PY01_python开发工程师的面试... AI微信小程序面试',
      signal: 'interview_invite'
    }
  ];
  
  const results = matchCandidates(candidates, apps);
  
  assert.equal(results.length, 2);
  
  assert.equal(results[0].application_num, 1);
  assert.equal(results[0].confidence, 'high');
  assert.ok(results[0].signals.includes('company-name'));
  assert.ok(results[0].signals.includes('role-title'));
  
  assert.equal(results[1].application_num, 2);
  assert.equal(results[1].confidence, 'high');
  assert.equal(results[1].company_hint, '杭州赢云贸易有限公司');
});

test('matchCandidates - medium confidence domain match', () => {
  const apps = [
    { num: 3, company: 'Tech Startup', role: 'Data Scientist', notes: 'recruiter@techstartup.io' }
  ];
  
  const candidates = [
    {
      message_id: 'msg3',
      from: 'jane@techstartup.io',
      subject: 'Application Update',
      body_snippet: 'Thank you for applying to our open position.',
      signal: 'update'
    }
  ];
  
  const results = matchCandidates(candidates, apps);
  assert.equal(results[0].application_num, 3);
  assert.equal(results[0].confidence, 'medium');
  assert.ok(results[0].signals.includes('sender-domain'));
});

test('matchCandidates - ambiguous matches', () => {
  const apps = [
    { num: 4, company: 'BigBank', role: 'Backend Dev', notes: '' },
    { num: 5, company: 'BigBank', role: 'Frontend Dev', notes: '' }
  ];
  
  const candidates = [
    {
      message_id: 'msg4',
      from: 'recruiting@bigbank.com',
      subject: 'Interview with BigBank',
      body_snippet: 'We want to proceed with your application.',
      signal: 'interview_invite'
    }
  ];
  
  const results = matchCandidates(candidates, apps);
  assert.equal(results[0].application_num, null);
  assert.equal(results[0].confidence, 'low');
  assert.ok(results[0].signals.includes('ambiguous-match'));
});

test('matchCandidates - role-less rejection returns every date-eligible row at one company', () => {
  const apps = [
    { num: 40, date: '2026-08-01', company: 'Acme Air', role: 'Backend Engineer', status: 'Applied', notes: '' },
    { num: 41, date: '2026-08-02', company: 'Acme Air', role: 'Product Designer', status: 'Evaluated', notes: '' },
    { num: 42, date: '2026-08-03', company: 'Acme Air', role: 'Finance Analyst', status: 'Applied', notes: '' },
  ];
  const [result] = matchCandidates([{
    message_id: 'company-wide-1',
    received_at: '2026-08-20T12:00:00Z',
    from: 'careers@acmeair.com',
    subject: 'Thank you for your interest in Acme Air',
    body_snippet: 'Unfortunately, we will not be moving forward with your application.',
    signal: 'rejection',
  }], apps, []);

  assert.deepEqual(result.application_nums, [40, 41, 42]);
  assert.equal(result.application_num, null);
  assert.equal(result.confidence, 'medium');
  assert.deepEqual(result.signals, ['company-wide-rejection']);
});

test('matchCandidates - company-wide rejection excludes future and non-eligible lifecycle rows', () => {
  const apps = [
    { num: 43, date: '2026-08-01', company: 'Acme Air', role: 'Backend Engineer', status: 'Applied', notes: '' },
    { num: 44, date: '2026-08-21', company: 'Acme Air', role: 'Product Designer', status: 'Applied', notes: '' },
    { num: 45, date: '2026-08-02', company: 'Acme Air', role: 'Finance Analyst', status: 'Interview', notes: '' },
    { num: 46, date: '2026-08-03', company: 'Acme Air', role: 'Program Manager', status: 'Rejected', notes: '' },
  ];
  const [result] = matchCandidates([{
    message_id: 'company-wide-2', received_at: '2026-08-20', from: 'careers@acmeair.com',
    subject: 'Acme Air application update', body_snippet: 'We will not be moving forward.', signal: 'rejection',
  }], apps, []);

  assert.deepEqual(result.application_nums, [43]);
});

test('matchCandidates - a named tracked role preserves the existing single-row match', () => {
  const apps = [
    { num: 47, date: '2026-08-01', company: 'Acme Air', role: 'Backend Engineer', status: 'Applied', notes: '' },
    { num: 48, date: '2026-08-02', company: 'Acme Air', role: 'Product Designer', status: 'Applied', notes: '' },
  ];
  const [result] = matchCandidates([{
    message_id: 'company-wide-3', received_at: '2026-08-20', from: 'careers@acmeair.com',
    subject: 'Acme Air — Backend Engineer', body_snippet: 'We will not be moving forward.', signal: 'rejection',
  }], apps, []);

  assert.equal(result.application_num, 47);
  assert.equal(result.application_nums, undefined);
  assert.ok(result.signals.includes('role-title'));
});

test('matchCandidates - role-less rejection without a reliable received date stays ambiguous', () => {
  const apps = [
    { num: 49, date: '2026-08-01', company: 'Acme Air', role: 'Backend Engineer', status: 'Applied', notes: '' },
    { num: 50, date: '2026-08-02', company: 'Acme Air', role: 'Product Designer', status: 'Applied', notes: '' },
  ];
  const [result] = matchCandidates([{
    message_id: 'company-wide-4', from: 'careers@acmeair.com',
    subject: 'Acme Air application update', body_snippet: 'We will not be moving forward.', signal: 'rejection',
  }], apps, []);

  assert.equal(result.application_num, null);
  assert.equal(result.application_nums, undefined);
  assert.deepEqual(result.signals, ['ambiguous-match']);
});

test('matchCandidates - impossible calendar dates fail closed', () => {
  const apps = [
    { num: 55, date: '2026-02-30', company: 'Acme Air', role: 'Backend Engineer', status: 'Applied', notes: '' },
    { num: 56, date: '2026-02-01', company: 'Acme Air', role: 'Product Designer', status: 'Applied', notes: '' },
  ];
  const [result] = matchCandidates([{
    message_id: 'company-wide-invalid-date', received_at: '2026-03-01', from: 'careers@acmeair.com',
    subject: 'Acme Air application update', body_snippet: 'We will not be moving forward.', signal: 'rejection',
  }], apps, []);

  assert.deepEqual(result.application_nums, [56]);
});

test('matchCandidates - ISO date-times require an explicit timezone', () => {
  const apps = [
    { num: 57, date: '2026-08-20', company: 'Acme Air', role: 'Backend Engineer', status: 'Applied', notes: '' },
    { num: 58, date: '2026-08-19', company: 'Acme Air', role: 'Product Designer', status: 'Applied', notes: '' },
  ];
  const run = (received_at) => matchCandidates([{
    message_id: `company-wide-zone-${received_at}`, received_at, from: 'careers@acmeair.com',
    subject: 'Acme Air application update', body_snippet: 'We will not be moving forward.', signal: 'rejection',
  }], apps, [])[0];

  assert.deepEqual(run('2026-08-20T00:30:00').signals, ['ambiguous-match']);
  assert.deepEqual(run('2026-08-20T00:30:00Z').application_nums, [57, 58]);
  assert.deepEqual(run('2026-08-20T00:30:00+00:00').application_nums, [57, 58]);
  assert.deepEqual(run('2026-02-30T00:00:00Z').signals, ['ambiguous-match']);
  assert.deepEqual(run('2026-02-30T00:00:00+00:00').signals, ['ambiguous-match']);
});

test('matchCandidates - approximate tracker dates are conservative and never crash', () => {
  const apps = [
    { num: 51, date: '~2026-05', company: 'Acme Air', role: 'Backend Engineer', status: 'Applied', notes: '' },
    { num: 52, date: '~2026-06', company: 'Acme Air', role: 'Product Designer', status: 'Applied', notes: '' },
  ];
  const run = (received_at) => matchCandidates([{
    message_id: `company-wide-${received_at}`, received_at, from: 'careers@acmeair.com',
    subject: 'Acme Air application update', body_snippet: 'We will not be moving forward.', signal: 'rejection',
  }], apps, [])[0];

  assert.doesNotThrow(() => run('2026-06-15'));
  assert.deepEqual(run('2026-06-15').application_nums, [51], 'same-month approximate date is not definitely before the email');
  assert.deepEqual(run('2026-07-01').application_nums, [51, 52]);
});

test('matchCandidates - unknown company remains no-match', () => {
  const apps = [
    { num: 53, date: '2026-08-01', company: 'Acme Air', role: 'Backend Engineer', status: 'Applied', notes: '' },
    { num: 54, date: '2026-08-02', company: 'Acme Air', role: 'Product Designer', status: 'Applied', notes: '' },
  ];
  const [result] = matchCandidates([{
    message_id: 'company-wide-5', received_at: '2026-08-20', from: 'no-reply@unknown.example',
    subject: 'Application update', body_snippet: 'We will not be moving forward.', signal: 'rejection',
  }], apps, []);

  assert.deepEqual(result.signals, ['no-match']);
  assert.equal(result.application_num, null);
});

test('matchCandidates - no match', () => {
  const apps = [
    { num: 6, company: 'SmallCo', role: 'Dev', notes: '' }
  ];
  
  const candidates = [
    {
      message_id: 'msg5',
      from: 'spam@spam.com',
      subject: 'Buy our product',
      body_snippet: '...',
      signal: null
    }
  ];
  
  const results = matchCandidates(candidates, apps);
  assert.equal(results[0].application_num, null);
  assert.equal(results[0].confidence, 'low');
  assert.ok(results[0].signals.includes('no-match'));
});

test('matchCandidates - a shared ATS domain in one application does not capture unrelated mail', () => {
  const apps = [
    { num: 20, company: 'Initech', role: 'Head of Growth', notes: 'Applied through greenhouse.io for this req' },
    { num: 21, company: 'Umbrella', role: 'Marketing Director', notes: '' }
  ];

  const candidates = [
    {
      message_id: 'msg6',
      from: 'no-reply@greenhouse.io',
      subject: 'Your application to Umbrella',
      body_snippet: 'Thanks for your interest.',
      signal: null
    }
  ];

  const results = matchCandidates(candidates, apps);

  assert.equal(results.length, 1);
  assert.equal(results[0].application_num, 21);
  assert.ok(
    !results[0].signals.includes('sender-domain'),
    'a shared ATS sender must not score a domain match against an unrelated application'
  );
});

test('matchCandidates - a generic role-title word from an unrelated sender does not match', () => {
  const apps = [
    { num: 30, company: 'Contoso', role: 'Talent Acquisition Specialist', notes: '' }
  ];

  const candidates = [
    {
      message_id: 'msg7',
      // The only overlap is a generic phrase in another recruiter's signature.
      from: 'jane.doe@fabrikam.example',
      subject: 'Following up on your application to Fabrikam',
      body_snippet: 'Best,\nJane Doe\nTalent Acquisition & Diversity, Fabrikam',
      signal: null
    }
  ];

  const results = matchCandidates(candidates, apps);

  assert.equal(results.length, 1);
  assert.equal(results[0].application_num, null, 'a bare generic-word overlap must not be attributed to the tracker row');
  assert.ok(!results[0].signals.includes('role-title'));
});

test('matchCandidates - a partial role-word match corroborated by company name still matches', () => {
  const apps = [
    { num: 31, company: 'Northwind Traders', role: 'PY01_Senior Backend Engineer', notes: '' }
  ];

  const candidates = [
    {
      message_id: 'msg8',
      from: 'careers@northwindtraders.example',
      subject: 'Interview with Northwind Traders — Backend Engineer role',
      body_snippet: 'We would like to invite you to interview.',
      signal: 'interview_invite'
    }
  ];

  const results = matchCandidates(candidates, apps);

  assert.equal(results[0].application_num, 31);
  assert.ok(results[0].signals.includes('company-name'));
  assert.ok(results[0].signals.includes('role-title'));
  assert.equal(results[0].confidence, 'high');
});

test('matchCandidates - a partial role-word match corroborated by sender domain alone still matches', () => {
  const apps = [
    {
      num: 32,
      company: 'Fabrikam Systems',
      role: 'PY01_Senior Backend Engineer',
      notes: 'Recruiter contact: talent@fabrikam-careers.example'
    }
  ];

  const candidates = [
    {
      message_id: 'msg10',
      // No company name in the text: only the sender domain can match.
      from: 'jane@fabrikam-careers.example',
      subject: 'Backend Engineer — next steps',
      body_snippet: 'We would like to invite you to interview.',
      signal: 'interview_invite'
    }
  ];

  const results = matchCandidates(candidates, apps);

  assert.equal(results[0].application_num, 32);
  assert.ok(results[0].signals.includes('sender-domain'));
  assert.ok(results[0].signals.includes('role-title'));
  assert.ok(!results[0].signals.includes('company-name'));
  assert.equal(results[0].confidence, 'high');
});

test('matchCandidates - a genuinely specific role match still works standalone', () => {
  const apps = [
    { num: 1, company: 'Acme Corp', role: 'Software Engineer', notes: '' }
  ];

  const candidates = [
    {
      message_id: 'msg9',
      from: 'no-reply@unrelated.example',
      subject: 'Update for Software Engineer role',
      body_snippet: '',
      signal: null
    }
  ];

  const results = matchCandidates(candidates, apps);
  assert.equal(results[0].application_num, 1);
  assert.ok(results[0].signals.includes('role-title'));
});

test('classifyReply - high confidence interview fixtures', () => {
  const fixtures = [
    '恭喜简历通过，杭州赢云贸易有限公司邀您面试',
    '我司首轮面试是AI微信小程序面试',
    '面试形式：AI微信小程序面试',
    '面试时长：约15~30分钟',
    'Interview invitation: Senior Frontend Developer'
  ];
  for (const text of fixtures) {
    const res = classifyReply({ subject: text, body_snippet: '' });
    assert.equal(res.type, 'Interview');
    assert.equal(res.suggestedTrackerUpdate, 'Interview');
    assert.ok(res.evidence.length > 0);
  }
});

test('classifyReply - noise / job lead fixtures', () => {
  const fixtures = [
    '邀请投递测试工程师岗位',
    '现在沟通，抢面试先机',
    '近期热招职位',
    '立即投递',
    'Zhaopin job alert'
  ];
  for (const text of fixtures) {
    const res = classifyReply({ subject: text, body_snippet: '' });
    assert.equal(res.type, 'Noise');
    assert.equal(res.suggestedTrackerUpdate, 'none');
    assert.ok(res.evidence.length > 0);
  }
});

test('classifyReply - needs review / process activity', () => {
  const fixtures = [
    '邀请您在面试/入职之前更新或补充最新的应聘信息'
  ];
  for (const text of fixtures) {
    const res = classifyReply({ subject: text, body_snippet: '' });
    assert.equal(res.type, 'Unknown');
    assert.equal(res.suggestedTrackerUpdate, 'Needs Review');
  }
});

test('classifyReply - rejection fixtures', () => {
  const fixtures = [
    '很遗憾',
    '暂不匹配',
    '不合适',
    '未能进入下一轮',
    'Unfortunately we decided not to proceed'
  ];
  for (const text of fixtures) {
    const res = classifyReply({ subject: text, body_snippet: '' });
    assert.equal(res.type, 'Rejected');
    assert.equal(res.suggestedTrackerUpdate, 'Rejected');
    assert.ok(res.evidence.length > 0);
  }
});

test('classifyReply - rejection wording "not to move forward" (Ashby-style, no "unfortunately")', () => {
  // This Ashby subject carries no signal, so the body alone types it.
  const body = 'After careful consideration by the team, we have decided not to move forward '
    + 'with your CV at this time as there were other candidates more closely aligned.';
  const res = classifyReply({
    subject: 'Acme - Your Application Update for Machine Learning Engineering Manager',
    body_snippet: body
  });
  assert.equal(res.type, 'Rejected');
  assert.equal(res.suggestedTrackerUpdate, 'Rejected');

  const progress = classifyReply({ subject: 'Update', body_snippet: 'We have decided not to progress your application.' });
  assert.equal(progress.type, 'Rejected');
});

test('classifyReply - offer fixtures', () => {
  const res = classifyReply({ subject: 'Offer of Employment', body_snippet: 'We are pleased to offer you...' });
  assert.equal(res.type, 'Offer');
  assert.equal(res.suggestedTrackerUpdate, 'Offer');
});

test('classifyReply - rejection wins over offer substring (regression)', () => {
  // A rejection with offer-like wording must not be typed as an Offer.

  const a = classifyReply({ subject: '', body_snippet: 'Unfortunately, we are unable to offer you the position.' });
  assert.equal(a.type, 'Rejected');
  assert.equal(a.suggestedTrackerUpdate, 'Rejected');
  assert.ok(a.evidence.includes('unable to offer'));

  // An upstream rejection signal wins over "offer" in the body.
  const b = classifyReply({ signal: 'rejection', body_snippet: 'We cannot extend an offer at this time.' });
  assert.equal(b.type, 'Rejected');
  assert.equal(b.suggestedTrackerUpdate, 'Rejected');

  // Has the specific "offer letter" phrase, so only the order of the rules saves it.
  const e = classifyReply({ subject: '', body_snippet: 'Unfortunately, we will not be sending you an offer letter.' });
  assert.equal(e.type, 'Rejected');
  assert.equal(e.suggestedTrackerUpdate, 'Rejected');

  const d = classifyReply({ subject: '', body_snippet: "We've decided not to proceed." });
  assert.equal(d.type, 'Rejected');
  assert.equal(d.suggestedTrackerUpdate, 'Rejected');

  const c1 = classifyReply({ subject: '', body_snippet: 'We are pleased to send your offer letter.' });
  assert.equal(c1.type, 'Offer');
  assert.equal(c1.suggestedTrackerUpdate, 'Offer');

  const c2 = classifyReply({ signal: 'offer', body_snippet: '' });
  assert.equal(c2.type, 'Offer');
  assert.equal(c2.suggestedTrackerUpdate, 'Offer');
});

test('classifyReply - need action vs scheduling', () => {
  const actionRes = classifyReply({ subject: 'Please complete assessment test', body_snippet: '' });
  assert.equal(actionRes.type, 'Need Action');
  assert.equal(actionRes.suggestedTrackerUpdate, 'Responded');

  const scheduleRes = classifyReply({ subject: 'Please pick a time to schedule our interview', body_snippet: '' });
  assert.equal(scheduleRes.type, 'Need Action');
  assert.equal(scheduleRes.suggestedTrackerUpdate, 'Interview');
});

