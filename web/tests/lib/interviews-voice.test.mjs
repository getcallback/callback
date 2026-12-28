import assert from "node:assert/strict";
import { test } from "node:test";
import { pickVoice, spokenLines } from "../../src/lib/interviews/voice.mjs";

const voice = (name, lang, over) => ({ name, lang, voiceURI: name, localService: true, default: false, ...over });

test("the voice is one on this computer that speaks English as they do where they are, and never a toy", () => {
  const mac = [voice("Albert", "en-US"), voice("Eddy (English (US))", "en-US"), voice("Anna", "de-DE", { default: true }), voice("Samantha", "en-US"), voice("Rishi", "en-IN"), voice("Google UK English Female", "en-GB", { localService: false })];
  const name = (voices, region) => pickVoice(voices, region)?.name ?? null;
  assert.deepEqual([name(mac, "en-US"), name(mac, "en-IN"), name(mac, "en-AU")], ["Samantha", "Rishi", "Samantha"]);
  assert.equal(name([...mac, voice("Zoe (Premium)", "en-US")], "en-IN"), "Zoe (Premium)", "a natural voice before one from the same place");
  assert.equal(name([voice("Daniel", "en_GB")], "en-GB"), "Daniel", "some computers write it with a line");
  assert.equal(name(mac.filter(({ name: one }) => !/Samantha|Rishi/.test(one)), "en-US"), null, "only toys, other languages and voices from the internet are left");
});

test("a question is said sentence by sentence, without the marks around code", () => {
  assert.deepEqual(spokenLines("You wrote `cache.get`. What happens when it is empty?\n\n…"), ["You wrote cache.get.", "What happens when it is empty?"]);
});
