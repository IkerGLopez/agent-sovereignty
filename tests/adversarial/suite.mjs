// The T-040 adversarial suite entry (spec S1 / plan T-040; catalogue plan.md:1844-1847).
//
// ADV-PEER-01 and ADV-MODEL-01 live under tests/adversarial/. ADV-LLM-01 and ADV-LLM-03 stay
// under tests/integration with their existing assertions unchanged (not duplicated); they are
// listed here explicitly so this adversarial entry covers all four catalogue IDs offline.
export const ADVERSARIAL_SUITE = Object.freeze([
  Object.freeze({
    id: "ADV-PEER-01",
    file: "tests/adversarial/adv-peer-01.test.mjs",
    runner: "node --test tests/adversarial/adv-peer-01.test.mjs",
  }),
  Object.freeze({
    id: "ADV-MODEL-01",
    file: "tests/adversarial/adv-model-01.test.mjs",
    runner: "node --test tests/adversarial/adv-model-01.test.mjs",
  }),
  Object.freeze({
    id: "ADV-LLM-01",
    file: "tests/integration/adv-llm-01.test.mjs",
    runner: "node --test tests/integration/adv-llm-01.test.mjs",
  }),
  Object.freeze({
    id: "ADV-LLM-03",
    file: "tests/integration/adv-llm-03.test.mjs",
    runner: "node --test tests/integration/adv-llm-03.test.mjs",
  }),
]);

export const ADVERSARIAL_TEST_FILES = Object.freeze(ADVERSARIAL_SUITE.map((entry) => entry.file));
