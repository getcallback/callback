/** What a country's own pages say about leaving a job. Each rule was read on the page it links to, on RULES_CHECKED. `unread`: that page refuses software, so I read the rule elsewhere and the person opens it to check. */
const RULES_CHECKED = '2026-12-24';

const page = (name, url, unread = false) => ({ name, url, ...(unread && { unread }) });
const CODE_ON_WAGES = page('Code on Wages 2019, section 17', 'https://egazette.gov.in/WriteReadData/2019/210356.pdf');
const SOCIAL_SECURITY = page('Code on Social Security 2020, sections 53 and 56', 'https://apps.labour.gov.in/cgit/sites/default/files/Social%20Security%20Code,%202020.pdf');
const CONTRACT_ACT = page('Indian Contract Act, sections 27 and 74', 'https://indiacode.gov.in/server/api/core/bitstreams/e7571d39-11a7-4a2c-86e3-c515ae43e617/content');
const GRATUITY_YEARS = 4.5; // near enough to five that they should count the days

/** `when`: 'old' is for them to get from the job they leave, 'before' is to do by the last day, 'new' is what the next employer asks for. */
const item = (id, when, what, why, link = null) => ({ id, when, what, why, link });

const everywhere = [
  item('papers', 'before', 'Save your own papers', 'Payslips, your contract and every raise letter. Your login may stop on your last day.'),
  item('claims', 'before', 'Claim what they owe you', 'Send in your expenses, and ask what happens with the leave you have not taken.'),
  item('handover', 'before', 'Hand your work over', 'Write down what only you know, and who has it now. It is what they will remember you by.'),
  item('return', 'before', 'Give back the laptop and badge', 'Take your personal files off first, leave their work behind, and ask for a receipt.'),
  item('stock', 'before', 'Ask about your stock options, if you have any', 'There is often a last day to buy them after you leave.'),
];
const check = (more) => item('check', 'new', 'What a background check asks for', `They compare your CV with your papers. Have your degree certificate and ${more} from each job ready, and check that the dates match.`);
/** By section 18g of the German residence act. */
export const BLUE_CARD = 'With an EU Blue Card, a new job needs no approval. In the first twelve months of the work you have it for, you have to tell the immigration office about the change, and it has 30 days to stop it.';
const visa = { what: 'If you are there on a work visa, ask before you resign what a new employer means for it.', link: null };

/** How much notice an employee gives, where that is the only rule I have read. Each one was read on NOTICE_CHECKED, on the page it links to. */
const NOTICE_CHECKED = '2026-12-28';
const NOTICE = {
  australia: { what: 'Your award, your agreement or your contract says how much notice you give.', link: page('Fair Work Ombudsman, resignation', 'https://www.fairwork.gov.au/ending-employment/resignation', true) },
  austria: { what: 'As a salaried employee you give one month, to the last day of a month. Your contract can ask for up to six months or name another day.', link: page('Austrian Economic Chambers, resignation', 'https://www.wko.at/arbeitsrecht/arbeitnehmerkuendigung') },
  brazil: { what: 'With monthly pay you give 30 days, unless a collective agreement says otherwise. If you leave sooner, they may take the missing days from your last pay.', link: page('Ministry of Labour, questions and answers', 'https://www.gov.br/trabalho-e-emprego/pt-br/acesso-a-informacao/acoes-e-programas/programas-projetos-acoes-obras-e-atividades/proteja/duvidas-frequentes') },
  canada: { what: 'It depends on your province, so look yours up. In Alberta you give a week in writing after 90 days there, and two weeks after two years.', link: page('Alberta, termination and notice', 'https://www.alberta.ca/termination-pay') },
  ireland: { what: 'After 13 weeks there you give at least a week, and more if your contract says so.', link: page('Workplace Relations Commission, minimum notice', 'https://www.workplacerelations.ie/en/what_you_should_know/ending-the-employment-relationship/minimum-notice/') },
  netherlands: { what: 'With a permanent contract you give one month, and it counts from the first day of the next month. Your contract can ask for up to six.', link: page('Government of the Netherlands, notice period', 'https://www.rijksoverheid.nl/documenten/vraag-en-antwoord/ontslag/ontslag-nemen-opzegtermijn-werknemer') },
  norway: { what: 'You give one month, two after five years and three after ten, unless you agreed something else in writing. It counts from the first day of the next month.', link: page('Working Environment Act, section 15-3', 'https://arbeidstilsynet.no/en/laws-and-regulations/laws/the-working-environment-act/17/section15-3') },
  poland: { what: 'You give two weeks in your first six months, then one month, and three months after three years. Months end on the last day of a month, and weeks on a Saturday.', link: page('Ministry of Family and Labour, the end of a job', 'https://www.gov.pl/web/rodzina/ustanie-stosunku-pracy') },
  portugal: { what: 'You give 30 days when you have been there for up to two years, and 60 days after that. Your contract can ask for more when you lead or answer for others.', link: page('Labour Code, article 400', 'https://diariodarepublica.pt/dr/legislacao-consolidada/lei/2009-34546475-211441930', true) },
  switzerland: { what: 'You give one month in your first year, two up to the ninth and three from the tenth, to the end of a month. Your contract can say otherwise. It counts on the day they get it.', link: page('State Secretariat for Economic Affairs, notice', 'https://www.seco.admin.ch/seco/de/home/Arbeit/Personenfreizugigkeit_Arbeitsbeziehungen/Arbeitsrecht/FAQ_zum_privaten_Arbeitsrecht/kuendigung.html') },
};

const RULES = {
  india: ({ now, years, city }) => ({
    papers: [
      item('letters', 'old', 'Relieving letter and experience letter', `The next company will probably ask for both. I found no law that promises you a relieving letter, so ask when you resign, and get the day they will send it in writing.`),
      item('settlement', 'old', 'Full and final settlement', 'The law gives them two working days to pay your last wages. Bonus, leave and gratuity can come later, so ask for a sheet with every amount and its date.', CODE_ON_WAGES),
      item('form130', 'old', 'Form 130, the yearly tax statement', 'It took the place of Form 16 for pay from April 2026. It comes by 15 June after the tax year, so give HR an email address you will still have.', page('Income Tax Department, Form 130', 'https://www.incometaxindia.gov.in/documents/d/guest/form-130-faqs', true)),
      ...(years >= GRATUITY_YEARS ? [item('gratuity', 'old', 'Gratuity', `It is owed after five years without a break, and you have been at ${now.company} about that long. They have 30 days to pay it.`, SOCIAL_SECURITY)] : []),
      ...everywhere,
      item('insurance', 'before', 'Ask which day your health cover ends', 'If the new one starts later, buy your own for the days in between.'),
      item('ids', 'new', 'PAN, Aadhaar, bank details and your UAN', 'Give them the same UAN, so your PF stays under one number.'),
      check('the offer and relieving letters'),
      item('form122', 'new', 'Form 122, with what you have earned this tax year', 'It lets them take the right tax for the whole year. It took the place of Form 12B.', page('Income Tax Department, Form 122', 'https://www.incometaxindia.gov.in/documents/d/guest/form-122-faqs', true)),
      item('pf', 'new', 'Check that your PF moved', 'Look in the EPFO member portal after your first month. If the old balance has not moved, ask for the transfer there.', page('EPFO, questions and answers', 'https://www.epfo.gov.in/faq-epfo/')),
      item('exit', 'new', 'Check your exit date in the EPFO member portal', `If ${now?.company ?? 'your old employer'} has not entered it two months after you left, you can enter it yourself under Mark Exit.`, page('EPFO booklet for employees', 'https://www.epfo.gov.in/wp-content/themes/epfo-child/assets/pdfs/Employees_Information_Booklet.pdf')),
    ],
    careful: [
      !/\bdelhi\b/i.test(city) ? { what: 'Your contract sets the notice. Your state can have a rule of its own, and I have not read it, so ask HR.', link: null }
        : { what: 'Your contract sets the notice. In Delhi the law asks for at least a month, in writing, once you have worked there for three months, or you pay a month of pay instead.', link: page('Delhi Shops and Establishments Act, section 30', 'https://indiacode.gov.in/server/api/core/bitstreams/956ac45e-8b35-4a9e-8934-28ceb1f8ae8e/content') },
      { what: 'If they ask for money under a bond, or for a joining bonus back, get the amount in writing. The law allows them reasonable compensation, up to the amount in the contract. Ask a labour lawyer before you pay.', link: CONTRACT_ACT },
      { what: 'If they say you cannot join a competitor, ask a labour lawyer. The law makes most promises like that void.', link: CONTRACT_ACT },
    ],
  }),
  'united kingdom': () => ({
    papers: [
      item('p45', 'old', 'Your P45', 'It shows your pay and tax so far this year. They give it to you when you leave, and the new payroll needs it.', page('GOV.UK, P45', 'https://www.gov.uk/paye-forms-p45-p60-p11d/p45')),
      item('final', 'old', 'Your last pay', 'It should come on your normal payday.', page('Acas, final pay', 'https://www.acas.org.uk/final-pay-when-someone-leaves-a-job')),
      item('holiday', 'old', 'Pay for holiday you have not taken', 'They must pay you for the untaken part of the holiday the law gives you.', page('GOV.UK, holiday when you leave', 'https://www.gov.uk/holiday-entitlement-rights/taking-holiday-before-leaving-a-job')),
      ...everywhere,
      item('work', 'new', 'Proof that you may work in the UK', 'They must see it before your first day.', page('GOV.UK, prove your right to work', 'https://www.gov.uk/prove-right-to-work')),
      item('payroll', 'new', 'Your P45, National Insurance number and bank details', 'Without the P45 you may pay too much tax at first.'),
      check('the contract'),
    ],
    careful: [
      { what: 'You must give at least a week, and more if your contract says so. It starts the day after you tell them, unless your contract says otherwise.', link: page('GOV.UK, giving notice', 'https://www.gov.uk/handing-in-your-notice/giving-notice') },
      { what: 'If your contract limits where you can work next, ask Acas or a solicitor what it means before you resign.', link: null },
      // Read on 28 December 2026.
      { what: 'If you are there on a Skilled Worker visa, do not start the new job before you have the answer that updates it. It usually comes within eight weeks. You can work out your notice meanwhile, if you apply before your visa ends. With another visa, ask before you resign what a new employer means for it.', link: page('GOV.UK, change your job or employer', 'https://www.gov.uk/skilled-worker-visa/update-your-visa-if-you-change-job-or-employer') },
    ],
  }),
  germany: ({ register_by }) => ({
    papers: [
      { ...item('register', 'before', 'Register as looking for work', 'The law asks you to, even with a new contract signed: three months before the end, or within three days once you know the date. It is free, and it protects you if the new job falls through.', page('SGB III, section 38', 'https://www.gesetze-im-internet.de/sgb_3/__38.html')), by: register_by ?? null },
      item('zeugnis', 'old', 'Arbeitszeugnis, your written reference', 'You have a right to one. Ask for the full kind, which covers how you worked.', page('GewO, section 109', 'https://www.gesetze-im-internet.de/gewo/__109.html')),
      item('leave', 'old', 'A note of the leave you took this year', 'They must give you one. Leave you cannot take any more has to be paid out.', page('BUrlG, sections 6 and 7', 'https://www.gesetze-im-internet.de/burlg/__6.html')),
      item('tax', 'old', 'Lohnsteuerbescheinigung, your tax statement', 'They send it to the tax office, and you need your copy for your tax return.', page('EStG, section 41b', 'https://www.gesetze-im-internet.de/estg/__41b.html')),
      ...everywhere,
      item('ids', 'new', 'Tax ID, date of birth, social insurance number and health insurer', 'With the tax ID they look up how much tax to take.', page('EStG, section 39e', 'https://www.gesetze-im-internet.de/estg/__39e.html')),
      check('the Arbeitszeugnis'),
    ],
    careful: [
      { what: 'Resign on paper, signed by hand. An email does not count, and leaving earlier than your notice also needs paper with both signatures.', link: page('BGB, section 623', 'https://www.gesetze-im-internet.de/bgb/__623.html') },
      { what: 'The law asks for four weeks, to the 15th or the end of a month. In an agreed probation, for six months at most, it is two weeks, to any day. Your contract or a collective agreement can say otherwise, so check the date I worked out against it.', link: page('BGB, section 622', 'https://www.gesetze-im-internet.de/bgb/__622.html') },
      { what: 'If your contract limits where you can work next, ask an employment lawyer before you resign.', link: null },
      // Read on 29 December 2026.
      { what: `${BLUE_CARD} So in those months, ask the office before you resign. With another permit for work, ask it too.`, link: page('AufenthG, section 18g', 'https://www.gesetze-im-internet.de/aufenthg_2004/__18g.html') },
    ],
  }),
  'united states': () => ({
    papers: [
      item('final', 'old', 'Your last pay', 'Federal law does not say they must pay it at once. Your state’s law may.', page('US Department of Labor, last paycheck', 'https://www.dol.gov/general/topic/wages/lastpaycheck')),
      item('cobra', 'old', 'The letter about keeping your health plan', 'At a company of 20 people or more, COBRA gives you 60 days to decide, and you pay for it yourself. Ask which day your cover ends.', page('US Department of Labor, COBRA', 'https://www.dol.gov/agencies/ebsa/about-ebsa/our-activities/resource-center/faqs/cobra-continuation-health-coverage-workers')),
      ...everywhere,
      item('401k', 'before', 'Decide what happens to your 401(k)', 'If you move it, ask for a direct rollover. When it is paid to you first, 20% is held back for tax.', page('IRS, rollovers', 'https://www.irs.gov/retirement-plans/plan-participant-employee/rollovers-of-retirement-plan-and-ira-distributions')),
      item('i9', 'new', 'Form I-9 and proof that you may work', 'You sign your part no later than your first day.', page('USCIS, Form I-9', 'https://www.uscis.gov/i-9-central/completing-form-i-9/completing-section-1-employee-information-and-attestation')),
      item('w4', 'new', 'Form W-4', 'It tells them how much tax to take.', page('IRS, Form W-4', 'https://www.irs.gov/taxtopics/tc753')),
      check('the offer letters'),
    ],
    careful: [
      { what: 'I found no federal law that sets a notice. Your contract or your state may.', link: null },
      { what: 'If you signed anything that limits where you can work next, or you hold stock, ask an employment lawyer or a tax adviser before you resign.', link: null }, visa,
    ],
  }),
};
const ALSO = { holland: 'netherlands', 'the netherlands': 'netherlands', uk: 'united kingdom', 'great britain': 'united kingdom', england: 'united kingdom', scotland: 'united kingdom', deutschland: 'germany', usa: 'united states', us: 'united states', 'united states of america': 'united states' };
/** The country as the rules name it. */
export const ruleCountry = (name) => { const said = String(name ?? '').trim().toLowerCase(); return ALSO[said] ?? said; };

/** The countries whose own pages I have read. */
export const RULED = Object.keys(RULES);

/** @param {string} country from `ruleCountry` @param {{ company: string, now: { company: string } | null, years: number | null, register_by?: string | null, city?: string }} job `city`: where they live, because in India each state has its own rule. `register_by`: the day the law sets for it, once they have resigned */
export function leavingRules(country, job) {
  const known = RULES[country]?.(job);
  if (known) return { checked: RULES_CHECKED, ...known };
  const notice = NOTICE[country];
  return {
    checked: notice ? NOTICE_CHECKED : null,
    papers: [
      item('letters', 'old', 'A letter with your title and dates', 'The next employer may ask for it, and HR writes it faster while you are still there.'),
      item('final', 'old', 'Your last pay, and pay for leave you have not taken', 'Ask for each amount and its date in writing.'),
      ...everywhere, check('the contract'),
    ],
    careful: [...(notice ? [notice] : []), { what: notice ? 'I have read only that rule for where you live. For anything about money or where you may work next, ask an employment lawyer there.' : 'I have not checked the law on leaving a job where you live. Your contract says how long your notice is. For anything about money or where you may work next, ask an employment lawyer there.', link: null }],
  };
}

/** A paper from an employer in that country, which somebody who comes from another one does not have. */
const FROM_THERE = new Set(['payroll']);
/** What the new employer asks for, by the country the job is in. What is about the job they leave follows the country they leave. @param {string} there '' when I do not know it @param {string} home */
export function startingRules(there, home, job) {
  const asked = (country) => leavingRules(country, job).papers.filter(({ when }) => when === 'new');
  if (there === home) return asked(home);
  return [...asked(there).filter(({ id }) => id !== 'check' && !FROM_THERE.has(id)), ...asked(home).filter(({ id }) => id === 'check' || id === 'exit')];
}
