import assert from "node:assert/strict";
import { test } from "node:test";
import { saysSent } from "../../src/lib/apply/sent-words.mjs";

test("a page that thanks them for applying is a sent application, and a form with a fault is not", () => {
  for (const page of ["Thank you for applying!\nWe will be in touch.", "Your application was successfully submitted", "Application submitted", "We’ve received your application", "Hi Ada! Your application has been received, and we will write if it fits.", "Hi Om, thank you for applying to Acme.", "Po Chen, your application has been submitted"]) assert.ok(saysSent(page), page);
  for (const page of ["", "Submit application", "Please fix the errors below. Resume is required.", "Sign in to finish your application", "Enter the code we sent to your email", "Applications are reviewed weekly",
    "Step 2 of 3. Thank you for your interest in Acme.", "Once your application is submitted, our team reads it.", "Once your application has been submitted, you cannot change it.", "Please make sure your application is complete before you press Submit.", "We could not confirm your application was submitted.", "Thank you for your interest. This job is no longer accepting applications.", "You applied to 3 jobs. Sign in"]) assert.equal(saysSent(page), null, page);
});

test("the same in the languages that most pages of employers are in", () => {
  for (const page of [
    "Application complete", "We got your application!", "Vielen Dank für Ihre Bewerbung!", "Deine Bewerbung wurde erfolgreich übermittelt.", "Wir haben Ihre Bewerbung erhalten.", "Merci pour votre candidature", "Votre candidature a bien été envoyée.", "Nous avons bien reçu votre candidature.",
    "¡Gracias por postularte a Acme!", "Tu solicitud ha sido enviada", "Hemos recibido tu candidatura.", "Obrigado por se candidatar!", "Sua candidatura foi enviada com sucesso", "Grazie per la tua candidatura!", "La tua candidatura è stata inviata.",
    "Bedankt voor je sollicitatie!", "Je sollicitatie is verzonden.", "We hebben je sollicitatie goed ontvangen.", "Tack för din ansökan!", "Din ansökan har skickats", "Tak for din ansøgning", "Takk for din søknad!", "Dziękujemy za aplikację!", "Twoja aplikacja została wysłana.", "ご応募いただきありがとうございます。", "応募が完了しました",
  ]) assert.ok(saysSent(page), page);
  for (const page of [
    "Bewerbung senden", "Sobald Ihre Bewerbung eingegangen ist, melden wir uns.", "Vielen Dank für Ihr Interesse.", "Une fois que votre candidature a été envoyée, nous la lisons.", "Merci de votre intérêt.", "Cuando tu solicitud ha sido enviada, recibes un correo.", "Gracias por tu interés.",
    "Assim que sua candidatura foi enviada, avisamos.", "Quando la tua candidatura è stata inviata, ti scriviamo.", "Zodra je sollicitatie is ontvangen, hoor je van ons.", "När din ansökan har skickats får du ett mejl.", "応募が完了しましたら、ご連絡します。", "Po tym, jak aplikacja została wysłana, piszemy.",
  ]) assert.equal(saysSent(page), null, page);
});
