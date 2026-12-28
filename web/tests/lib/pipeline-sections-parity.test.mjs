// The web's copy of pipeline-sections.mjs must agree with the core's for every heading, in every language a mode ships.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveCodeRoot } from "../../src/lib/core/code-root.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MIRROR = path.join(HERE, "..", "..", "src", "lib", "core", "pipeline-sections.mjs");
// The core table is in the checkout, so take the code root: a CALLBACK_ROOT with only data must not switch this test off.
const CORE_ROOT = resolveCodeRoot(path.join(HERE, "..", ".."));
const CORE = path.join(CORE_ROOT, "engine", "lib", "pipeline-sections.mjs");

const mirror = await import(pathToFileURL(MIRROR).href);
const core = fs.existsSync(CORE) ? await import(pathToFileURL(CORE).href) : null;

// Every heading a mode writes, plus accents and lower case typed by hand, and lines that are no section heading.
const HEADINGS = [
  "## Pending", "## Processed",
  "## Pendientes", "## Procesadas",
  "## Pendentes", "## Processadas",
  "## Offen", "## Verarbeitet",
  "## En attente", "## Traitees", "## Traitées",
  "## In attesa", "## Elaborati",
  "## In afwachting", "## Verwerkt",
  "## Afventer", "## Behandlede",
  "## Venter", "## Behandlet",
  "## Oczekujące", "## Przetworzone",
  "## Bekleyenler", "## İşlenenler",
  "## Menunggu", "## Diproses",
  "## Ожидающие", "## Обработанные",
  "## Очікуючі", "## Оброблені",
  "## लंबित", "## संसाधित",
  "## 대기", "## 처리 완료",
  "## pending", "##   Offen  ",
  "# Pending", "### Pending", "## Something else", "not a heading", "",
];

test("mirror sectionKind matches the core for every heading and variant", { skip: core ? false : "core engine/lib/pipeline-sections.mjs not resolvable" }, () => {
  for (const line of HEADINGS) {
    assert.equal(
      mirror.sectionKind(line),
      core.sectionKind(line),
      `sectionKind disagreed on ${JSON.stringify(line)}`,
    );
  }
});

test("mirror recognizes a Pending heading in every shipped language", () => {
  const pendings = [
    "## Pending", "## Pendientes", "## Pendentes", "## Offen", "## En attente",
    "## In attesa", "## In afwachting", "## Afventer", "## Oczekujące",
    "## Bekleyenler", "## Menunggu", "## Ожидающие", "## Очікуючі",
    "## लंबित", "## 대기",
  ];
  for (const line of pendings) {
    assert.equal(mirror.sectionKind(line), "pending", `expected pending for ${JSON.stringify(line)}`);
  }
});
