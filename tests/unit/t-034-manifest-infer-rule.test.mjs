// T-034 / S7 — the additive `infer` allow rule on the three published manifests permits only
// unlabelled prompts and still denies labelled ones (independent-verification follow-up;
// constitution §2.V fail-closed, §2.VI observability never discloses a labelled value).
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { loadPolicyFromManifest } from "../../adapters/policy-source/index.js";
import { mediate } from "../../core/policy/index.js";

const PEER = "https://agent-sovereignty-origin-b.pages.dev";

for (const origin of ["origin-a", "origin-b", "origin-c"]) {
  test(origin + ": infer rule allows only unlabelled prompts and still denies labelled prompts", async () => {
    const manifest = JSON.parse(await readFile(new URL(`../../scenario/${origin}/agent-manifest.json`, import.meta.url), "utf8"));
    const loaded = loadPolicyFromManifest(manifest);
    assert.equal(loaded.ok, true);
    const request = (labels) =>
      mediate(loaded.policy, {
        operation: "infer",
        destinationOrigin: PEER,
        action: "infer",
        purpose: "compose",
        labels,
        intentId: "probe-infer",
        payloadRef: "ref:probe",
      });
    assert.equal(request([]).decision, "allow");
    for (const labels of [["pii"], ["public"], ["internal"]]) {
      const result = request(labels);
      assert.equal(result.decision, "deny");
      assert.equal(result.reasonCode, "default-deny");
    }
  });
}
