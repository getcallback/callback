// One rule says whether a page speaks of a closed job, for the three readers that ask: a post, a page and an API text.
// It looks at the job itself: a list, a queue at work or a sentence about the duties closes nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withApiTextClosure } from '../engine/browser-extract.mjs';
import { visibleClosureEvidence } from '../engine/lib/jd-page-fetch.mjs';
import { classifyLiveness, isClosureEvidence } from '../engine/liveness-core.mjs';

const URL_ = 'https://boards.example.com/lumenfield/12345';
const POST = 'Senior Backend Engineer at Lumenfield, Bengaluru. You will design APIs, own our queue and mentor two engineers. Apply with your CV. ';
const readers = {
  'a post': (text) => isClosureEvidence(classifyLiveness({ status: 200, requestedUrl: URL_, finalUrl: URL_, bodyText: text })),
  'a page': (text) => Boolean(visibleClosureEvidence(`<p>${text.replace(/\n/g, '</p><p>')}</p>`, URL_)),
  'an API text': (text) => Boolean(withApiTextClosure({ text, title: 'Senior Backend Engineer' }, URL_, 'greenhouse').closed),
};
const around = (line) => `${POST}\n${line}\n${POST.repeat(3)}`;

const OPEN = [
  'Since 2019, people like you made 40,000 jobs found on Lumenfield.',
  'Our scheduler page shows "12 jobs found" and you will rebuild it.',
  'Similar jobs\n24 jobs found\nData Engineer',
  'You will own the alerts for when a job expired in our Sidekiq queue.',
  'You will fix the error our API gives for a job not found in the queue.',
  'You will fix the error that our API gives for a\njob not found in the queue.',
  'Filters: hide job expired',
  'What happens when a job expired?',
  'This position has removed all travel.',
  'This role has filled a gap in our team since 2022.',
  'This position is not available for visa sponsorship.',
  'This opportunity is currently not available to agencies.',
  'This role is closed to agencies.',
  'Troubleshooting notes - job not found in the queue',
  // News about another job.
  'The Data Analyst position has been filled.', 'Our Data Analyst role has been filled!', 'The position of Data Analyst has been filled.', 'The data analyst vacancy has been filled.',
];

// One sentence at least for each language that the rules know today.
const CLOSED = [
  'Job not found', 'Job listing not found.', '404 - Job Not Found', "We're sorry, job not found. It may have been removed.", 'Job\n\nnot found.', 'Job not found or no longer available', 'Job not found, it may have been filled', 'Lumenfield Careers - Job not found',
  'JOB EXPIRED', 'Job expired on 12 November 2026', 'This job expired 3 days ago.',
  'This job has expired.', 'This job has closed.', 'This vacancy has now closed.', 'This position has filled.', 'This position has been filled.', 'The Senior Backend Engineer position has been filled.', 'The position of Senior Backend Engineer has been filled.', 'The advertised position has been filled.', 'The job you are trying to apply for has been filled.', 'This posting has been removed.', 'This opening has been withdrawn.', 'This role is closed.',
  'The job you are looking for may have closed.', 'Applications for this job are now closed.', 'This job is no longer available.', 'Posting no longer available.', 'Sorry, this job was removed at 08:47 p.m.',
  'You cannot apply for this appointment. The application deadline has passed.', 'This opportunity is currently not available.', 'No job openings match this URL',
  'Diese Stelle ist bereits besetzt.', 'Diese Stellenanzeige ist nicht mehr verfügbar.', 'Die Bewerbungsfrist ist abgelaufen.',
  'Deze vacature is niet meer gepubliceerd.', 'Deze vacature is vervuld.',
  "Cette offre n'est plus disponible.", 'Cette offre a expiré.', 'Le poste a été pourvu.', 'Les candidatures sont closes.', 'Recrutement terminé',
  'Oferta cerrada el 12/11/2026', 'Esta oferta ya no está disponible.', 'Esta vacante ha sido cerrada.',
  'O anúncio que procura expirou.', 'Esta vaga foi encerrada.',
  'Questa posizione è chiusa.', "L'offerta non è più disponibile.",
  'Ogłoszenie wygasło', 'Pracodawca zakończył zbieranie zgłoszeń', 'Oferta archiwalna',
  'Søknadsfristen er utløpt.', 'Stillingen er besatt.',
  'Данная вакансия закрыта.', 'この求人は掲載を終了しました。', '该职位已关闭', '此職缺已額滿', 'Hết hạn nộp 01/02/2020',
];

for (const [reader, closes] of Object.entries(readers)) {
  test(`${reader} is not closed by words about something else`, () => {
    for (const line of OPEN) assert.equal(closes(around(line)), false, line);
  });
  test(`${reader} that says the job is over is closed, in every language the rules know`, () => {
    for (const line of CLOSED) assert.equal(closes(around(line)), true, line);
  });
}

test('a notice that names a job closes the page of that job, and a page that shows nothing else', () => {
  const closes = (bodyText, expectedTitle) => isClosureEvidence(classifyLiveness({ status: 200, requestedUrl: URL_, finalUrl: URL_, bodyText, expectedTitle }));
  const notice = 'The Data Analyst position has been filled.';
  assert.equal(closes(notice), true);
  assert.equal(closes(notice, 'Data Analyst (m/f/d)'), true);
  assert.equal(closes(notice, 'Night Baker'), false);
  assert.equal(closes(`Other jobs: Data Analyst\n${around(notice)}`, 'Senior Backend Engineer'), false);
});
