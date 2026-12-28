// Public appointments and NHS Jobs keep a closed advert's page up under a banner, with controls that read as Apply.
import { pass, fail } from './helpers.mjs';
import { classifyLiveness } from '../engine/liveness-core.mjs';

console.log('\nliveness — closed Public Appointments and NHS Jobs adverts');

const PA_CLOSED_URL = 'https://apply-for-public-appointment.service.gov.uk/roles/1234';
const PA_OPEN_URL = 'https://apply-for-public-appointment.service.gov.uk/roles/1235';
const NHS_CLOSED_URL = 'https://www.jobs.nhs.uk/candidate/jobadvert/C1234-25-0001';
const NHS_OPEN_URL = 'https://www.jobs.nhs.uk/candidate/jobadvert/C1234-26-00002';

// The controls of each live page, with their aria-labels.
const PA_CHROME = ['Skip to main content', 'Apply for a public appointment', 'Back', 'How to apply , Show How to apply , Show this section'];
const NHS_ATTACHMENTS = ['Skip to main content', 'Role Profile.pdf (PDF, 154 KB)', 'HOW TO APPLY.pdf (PDF, 193 KB)'];

const ROLE_COPY = 'The board sets the strategy, holds the executive to account and oversees governance, risk and the use of public money. '.repeat(3);
const PA_BANNER = 'Important\nYou can’t apply for this appointment\nThe application deadline has passed or the appointment has been closed for applications.';

const classify = (url, bodyText, applyControls) =>
  classifyLiveness({ status: 200, requestedUrl: url, finalUrl: url, bodyText, applyControls });

function expect(label, verdict, result, code) {
  if (verdict.result === result && verdict.code === code) pass(`${label} -> ${result}/${code}`);
  else fail(`${label}: got ${verdict.result}/${verdict.code}, expected ${result}/${code} (${verdict.reason})`);
}

expect('closed public appointment, banner and the service\'s chrome',
  classify(PA_CLOSED_URL, `Apply for a public appointment\nBack\n${PA_BANNER}\nAppointment details\n${ROLE_COPY}`, PA_CHROME),
  'expired', 'expired_body');

expect('closed public appointment, the heading over the deadline sentence',
  classify(PA_CLOSED_URL, `Important\nYou cannot apply for this appointment\nThe application deadline has passed.\n${ROLE_COPY}`, PA_CHROME),
  'expired', 'expired_body');
expect('closed public appointment, the explanation alone',
  classify(PA_CLOSED_URL, `Important\nThe appointment has been closed for applications.\n${ROLE_COPY}`, PA_CHROME),
  'expired', 'expired_body');

// An open role whose text shares words with the banner.
const PA_OPEN_BODY = [
  'Apply for a public appointment', 'Appointment details', 'Example Standards Agency - Chair',
  'Application deadline\t11pm on 11 January 2027', 'Apply for this appointment', ROLE_COPY,
  'You can’t apply for this appointment if you are currently employed by the agency or its sponsor department.',
  'We cannot accept applications submitted after the closing date.',
].join('\n');
expect('open public appointment with eligibility copy',
  classify(PA_OPEN_URL, PA_OPEN_BODY, [...PA_CHROME, 'Apply for this appointment']), 'active', 'apply_control_visible');
expect('eligibility copy with no Apply control',
  classify(PA_OPEN_URL, PA_OPEN_BODY, []), 'uncertain', 'no_apply_control');

const NHS_CLOSED_BODY = `Example NHS Foundation Trust\nNon-Executive Director\nInformation:\nThis job is now closed\nJob summary\n${ROLE_COPY}`;
expect('closed NHS Jobs advert with a "HOW TO APPLY.pdf" attachment (read active before)',
  classify(NHS_CLOSED_URL, NHS_CLOSED_BODY, NHS_ATTACHMENTS), 'expired', 'expired_body');
expect('closed NHS Jobs advert with no Apply control (read uncertain before)',
  classify(NHS_CLOSED_URL, NHS_CLOSED_BODY, ['Skip to main content']), 'expired', 'expired_body');

expect('open NHS Jobs advert',
  classify(NHS_OPEN_URL,
    `Example NHS Foundation Trust\nHead of People Advisory\nThe closing date is 17 December 2026\nApply for this job\n${ROLE_COPY}\n` +
    'This vacancy may close early if we receive a high number of applications, so please apply as soon as you can.',
    ['Skip to main content', 'Apply for this job', 'Job Description.pdf (PDF, 388 KB)']),
  'active', 'apply_control_visible');

expect('"this role is now closed-loop" prose',
  classify(NHS_OPEN_URL, `This role is now closed-loop: the team owns the service end to end. ${ROLE_COPY}`, ['Apply for this job']),
  'active', 'apply_control_visible');

// Closed to one group of applicants is not closed.
for (const sentence of [
  'This role is now closed to external applicants; internal candidates can still apply.',
  'This role is now closed to internal candidates. External candidates can still apply.',
  'This role is closed to external applicants; internal candidates can still apply.',
  'This role is closed to internal candidates. External candidates can still apply.',
]) {
  expect(`"${sentence}" with an Apply control`,
    classify(NHS_OPEN_URL, `${sentence}\n${ROLE_COPY}`, ['Apply for this job']), 'active', 'apply_control_visible');
  expect(`"${sentence}" with no Apply control`,
    classify(NHS_OPEN_URL, `${sentence}\n${ROLE_COPY}`, []), 'uncertain', 'no_apply_control');
}

for (const sentence of [
  'This job is now closed to new applicants.',
  'This job is now closed to applications.',
  'This job is closed to new applicants.',
]) {
  expect(`"${sentence}"`,
    classify(NHS_CLOSED_URL, `${sentence}\n${ROLE_COPY}`, ['Apply for this job']), 'expired', 'expired_body');
}
