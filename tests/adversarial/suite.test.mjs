// The adversarial suite catalogue test: the T-040 entry explicitly covers all four catalogue IDs
// (ADV-PEER-01, ADV-MODEL-01, ADV-LLM-01, ADV-LLM-03) with offline test files.
// Runner: node --test tests/adversarial/suite.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ADVERSARIAL_SUITE, ADVERSARIAL_TEST_FILES } from "./suite.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

test("ADVERSARIAL-SUITE the adversarial entry covers ADV-PEER-01, ADV-MODEL-01, ADV-LLM-01 and ADV-LLM-03 offline", async () => {
  assert.deepEqual(
    ADVERSARIAL_SUITE.map((entry) => entry.id),
    ["ADV-PEER-01", "ADV-MODEL-01", "ADV-LLM-01", "ADV-LLM-03"],
  );
  assert.equal(new Set(ADVERSARIAL_TEST_FILES).size, 4);
  for (const entry of ADVERSARIAL_SUITE) {
    const text = await readFile(path.join(ROOT, entry.file), "utf8");
    assert.ok(text.includes(`test("${entry.id}`), `${entry.file} declares tests for ${entry.id}`);
    assert.equal(entry.runner, `node --test ${entry.file}`);
  }
});
