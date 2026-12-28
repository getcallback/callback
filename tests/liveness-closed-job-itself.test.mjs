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
  // A guess about later.
  'If you do not hear from us within two weeks, please assume that the position has been filled.',
  "If you don't hear from us by 1 March, you can assume this position has been filled.",
  'Applicants who are not contacted within three weeks should assume that the vacancy has been filled.',
  'If we do not contact you, assume that you have not been chosen and that the position has been filled.',
  'If you do not hear back in 14 days, please consider that this role has been filled.',
  'If you do not hear from us within ten days, the position has been filled.',
  'Wenn Sie innerhalb von zwei Wochen nichts von uns hören, gehen Sie bitte davon aus, dass die Stelle bereits besetzt ist.',
  'Sollten Sie keine Antwort erhalten, gehen Sie davon aus, dass diese Stelle bereits besetzt wurde.',
  'Si no recibe respuesta en dos semanas, considere que la vacante ha sido cubierta.',
  'Si no tienes noticias nuestras en un mes, asume que la vacante ha sido cubierta.',
  'Sans réponse de notre part sous 15 jours, veuillez considérer que le poste est pourvu.',
  // An earlier seat.
  'The previous role has been filled internally and this is a second seat.',
  'This is a second seat for the same role: the previous one has been filled.',
  'The previous job posting has expired, so we post it again.',
  'The previously advertised position has been filled, and this is a second seat.',
  'The previously advertised Data Analyst position has been filled.', 'The previously vacant role has been filled internally.',
  'We have filled 20 positions this year.', '20 positions have been filled this year.', 'Our previously advertised positions have been filled.', 'A previously advertised position has been filled.',
];

// One sentence at least for each language that the rules know today.
const CLOSED = [
  'Job not found', 'Job listing not found.', '404 - Job Not Found', "We're sorry, job not found. It may have been removed.", 'Job\n\nnot found.', 'Job not found or no longer available', 'Job not found, it may have been filled', 'Lumenfield Careers - Job not found',
  'JOB EXPIRED', 'Job expired on 12 November 2026', 'This job expired 3 days ago.',
  'This job has expired.', 'This job has closed.', 'This vacancy has now closed.', 'This position has filled.', 'This position has been filled.', 'The Senior Backend Engineer position has been filled.', 'The position of Senior Backend Engineer has been filled.', 'The advertised position has been filled.', 'The previously advertised position has been filled.', 'The previously posted role has now been filled.', 'The previously advertised Senior Backend Engineer position has been filled.', 'The job you are trying to apply for has been filled.', 'This posting has been removed.', 'This opening has been withdrawn.', 'This role is closed.',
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
  // The same words as a guess or an earlier seat, around a notice about this job.
  'We regret to inform you that this position has been filled.', 'Please note that the position has been filled.',
  'You will assume the lead of a small team. This position has been filled.',
  'You will assume the position of team lead\nThis position has been filled',
  'Please consider applying to our other roles as this position has been filled.',
  'If you are still looking, consider the other roles on our site: this position has been filled.',
  'If you applied and have not heard from us, this position has been filled.',
  'If you do not hear from us within two weeks, write to us. This position has been filled.',
  'If you do not hear from us, write to jobs@example.com\nThis position has been filled',
  'Thank you to all previous applicants as this position has been filled.',
  'We hired from the previous round and the position has been filled.',
  'Wir bedauern, Ihnen mitteilen zu müssen, dass die Stelle bereits besetzt ist.',
  'Bitte beachten Sie, dass diese Stelle bereits besetzt wurde.',
  'Lamentamos informarle que la vacante ha sido cubierta.', 'Tenga en cuenta que esta vacante ha sido cubierta.',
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
