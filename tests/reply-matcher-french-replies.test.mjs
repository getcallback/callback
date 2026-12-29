// classifyReply() reads French. Sentences about what may happen later ("sans réponse sous 15 jours", "si votre
// profil correspond") are not an answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyReply } from '../engine/reply-matcher.mjs';

const type = (subject, body) => classifyReply({ from: 'rh@acme.fr', subject, body_snippet: body }).type;

test('a French rejection is Rejected', () => {
  for (const body of [
    'Nous vous remercions pour votre candidature. Malheureusement, nous ne donnerons pas suite à votre candidature.',
    'Après étude de votre dossier, nous avons le regret de vous informer que votre profil n’a pas été retenu.',
    'Nous avons décidé de poursuivre avec d’autres candidats dont le profil correspond davantage.',
    'Nous ne pouvons pas donner une suite favorable à votre candidature.',
    'Le poste a été pourvu. Nous conservons votre CV.',
  ]) assert.equal(type('Votre candidature', body), 'Rejected', body);
});

test('a French receipt is an Auto-confirmation, even with its conditional wording', () => {
  for (const body of [
    'Nous avons bien reçu votre candidature et reviendrons vers vous rapidement.',
    'Votre candidature a bien été enregistrée. Sans réponse de notre part sous 15 jours, considérez que votre candidature n’a pas été retenue.',
    'Accusé de réception : si votre profil correspond à nos besoins, nous vous contacterons pour organiser un entretien.',
  ]) assert.equal(type('Confirmation de candidature', body), 'Auto-confirmation', body);
});

test('a French interview invite is an Interview', () => {
  for (const body of [
    'Nous souhaiterions vous rencontrer pour un entretien la semaine prochaine. Quelles sont vos disponibilités ?',
    'Nous avons bien reçu votre candidature et aimerions vous proposer un entretien téléphonique.',
    'Votre profil a retenu notre attention : seriez-vous disponible pour un échange téléphonique jeudi ?',
  ]) assert.equal(type('Votre candidature chez Acme', body), 'Interview', body);
});

test('a French assessment request or offer is read as one', () => {
  assert.equal(type('Étape suivante', 'Nous vous invitons à réaliser un test technique en ligne avant vendredi.'), 'Need Action');
  assert.equal(type('Proposition', 'Nous avons le plaisir de vous proposer le poste de développeur.'), 'Offer');
  assert.equal(type('Votre promesse d’embauche', 'Vous trouverez ci-joint votre promesse d’embauche.'), 'Offer');
});

test('a postponed French interview is not a rejection', () => {
  assert.notEqual(type('Entretien', 'Nous devons malheureusement reporter notre entretien à la semaine prochaine.'), 'Rejected');
});

test('English replies classify as before', () => {
  assert.equal(type('Your application', 'Unfortunately we decided not to move forward.'), 'Rejected');
  assert.equal(type('Application received', 'Thank you for applying. We received your application.'), 'Auto-confirmation');
  assert.equal(type('Interview', 'We would like to schedule an interview with you.'), 'Interview');
});

const classify = (subject, body) => classifyReply({ from: 'rh@acme.fr', subject, body_snippet: body });

test('a promised follow-up is not a refusal', () => {
  assert.notEqual(type('Votre candidature', 'Nous avons bien reçu votre candidature. Nous ne manquerons pas de donner suite à votre candidature.'), 'Rejected');
  assert.equal(type('Votre candidature', 'Nous avons décidé de ne pas donner suite à votre candidature.'), 'Rejected');
  assert.equal(type('Votre candidature', 'Nous ne sommes pas en mesure de donner suite à votre candidature.'), 'Rejected');
});

test('a refused offer is a rejection, not an Offer', () => {
  for (const body of [
    'Nous ne sommes pas en mesure de vous adresser une proposition d’embauche.',
    'Nous ne pouvons pas vous faire de proposition de contrat pour ce poste.',
  ]) assert.equal(type('Votre candidature', body), 'Rejected', body);
});

test('the standalone conditional receipt is an Auto-confirmation', () => {
  assert.equal(type('Votre candidature', 'Sans réponse de notre part sous 15 jours, considérez que votre candidature n’a pas été retenue.'), 'Auto-confirmation');
});

test('a condition only covers its own sentence', () => {
  assert.equal(type('Votre candidature', 'Nous avons bien reçu votre candidature et aimerions vous proposer un entretien téléphonique. Si vous n’avez pas de disponibilités cette semaine, proposez une autre date.'), 'Interview');
  assert.equal(type('Votre candidature', 'Malheureusement, votre profil n’a pas été retenu. Si vous souhaitez un retour, répondez à ce message.'), 'Rejected');
});

test('a French invite that asks for an action still suggests Interview', () => {
  const r = classify('Entretien', 'Votre entretien téléphonique est confirmé. Merci de compléter ce formulaire.');
  assert.equal(r.type, 'Need Action');
  assert.equal(r.suggestedTrackerUpdate, 'Interview');
  assert.equal(classify('Étape suivante', 'Nous vous invitons à réaliser un test technique en ligne.').suggestedTrackerUpdate, 'Responded');
});

test('a receipt that describes the process stays a receipt; one that asks for an action is Need Action', () => {
  assert.equal(type('Votre candidature', 'Nous avons bien reçu votre candidature. Notre processus de recrutement comprend un entretien téléphonique.'), 'Auto-confirmation');
  assert.equal(type('Votre candidature', 'Nous avons bien reçu votre candidature. Merci de compléter le questionnaire en ligne.'), 'Need Action');
});

test('a refusal with "plus" or an adverb before "pas" is Rejected', () => {
  assert.equal(type('Votre candidature', 'Nous ne donnerons plus suite à votre candidature.'), 'Rejected');
  assert.equal(type('Votre candidature', 'Nous ne pouvons malheureusement pas donner suite à votre candidature.'), 'Rejected');
  assert.equal(type('Proposition d’embauche', 'Nous ne pouvons malheureusement pas donner suite à votre candidature.'), 'Rejected');
  assert.notEqual(type('Votre candidature', 'Nous ne manquerons pas de donner suite à votre candidature.'), 'Rejected');
});

test('an idiom with "ne ... pas" before an offer is not a refused offer', () => {
  for (const body of [
    'N’hésitez pas à consulter votre proposition d’embauche ci-jointe.',
    'N’oubliez pas de signer votre promesse d’embauche avant vendredi.',
  ]) assert.equal(type('Votre proposition', body), 'Offer', body);
});

test('an abbreviation does not end the conditional sentence', () => {
  assert.equal(type('Votre candidature', 'Nous avons bien reçu votre candidature. Si votre profil correspond aux attentes de M. Dupont, nous vous contacterons pour organiser un entretien téléphonique.'), 'Auto-confirmation');
});

test('a condition in a later clause does not suspend an invitation before it', () => {
  assert.equal(type('Votre candidature', 'Nous avons bien reçu votre candidature. Nous souhaitons vous proposer un entretien téléphonique jeudi, et nous vous recontacterons si vous avez une question.'), 'Interview');
  assert.equal(type('Votre candidature', 'Nous avons bien reçu votre candidature. Nous vous contacterons pour organiser un entretien si votre profil correspond.'), 'Auto-confirmation');
});

test('an assessment that may come later is a receipt, not a Need Action', () => {
  assert.equal(type('Votre candidature', 'Nous avons bien reçu votre candidature. Si votre profil correspond à nos besoins, nous vous inviterons à réaliser un test technique.'), 'Auto-confirmation');
  assert.equal(type('Votre candidature', 'Nous avons bien reçu votre candidature. Merci de compléter le questionnaire en ligne.'), 'Need Action');
});

test('a plain receipt is one in other languages too, and next to a no or an invitation nothing is said', () => {
  for (const body of [
    'Vielen Dank für Ihre Bewerbung. Wir haben Ihre Bewerbung erhalten und melden uns in Kürze.',
    'Hiermit bestätigen wir den Eingang Ihrer Bewerbung als Data Engineer.',
    'Bedankt! We hebben je sollicitatie goed ontvangen.',
    'Hemos recibido tu candidatura y la revisaremos pronto.',
    'Recebemos a sua candidatura. Obrigado!',
    'Abbiamo ricevuto la tua candidatura.',
    'この度はご応募いただき、誠にありがとうございます。応募を受け付けました。書類選考の結果は後日ご連絡いたします。',
    '지원해 주셔서 감사합니다. 지원서가 정상적으로 접수되었습니다.',
  ]) assert.equal(type('', body), 'Auto-confirmation', body);
  for (const body of [
    'Wir haben Ihre Bewerbung erhalten. Leider müssen wir Ihnen heute absagen.',
    'Wir haben Ihre Bewerbung erhalten und möchten Sie gern zu einem Gespräch einladen.',
    '応募を受け付けました。つきましては面接の日程をご相談させてください。',
    '応募書類を拝受しました。慎重に検討した結果、今回は見送りとさせていただきます。',
    'Hemos recibido tu candidatura. Lamentamos decirte que seguimos con otros candidatos.',
  ]) assert.notEqual(type('', body), 'Auto-confirmation', body);
});
