// IT-MED-05 — the fetch catch-all preserves a readable `Response` body for the runtime's SSE
// reader and does not alter the observable behaviour of a turn (spec S2 / T-021). Catalogue:
// IT-MED-05 (plan.md:1853, probe P-5 of plan.md:944); MED-05 (plan.md:457); MED-01 (plan.md:453).
// The runtime's `llm.js` `_readSse` consumes `resp.body.getReader()`, so the catch-all must hand
// back a readable, unread stream.
//
// Offline in Node against the vendored, unmodified runtime with an injected fetch loader whose
// chat-completion replies are real streamed `Response` bodies; no network, no dependency.
// Runner: node --test tests/integration/med-05.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import {
  FIELD_LABELS,
  LLM_ORIGIN,
  LLM_URL,
  SITE,
  createFixture,
  readSseContent,
} from "./helpers/mediation-harness.mjs";
import { installEnforcement } from "../../adapters/enforcement/index.js";

const SITE_DESTINATIONS = [
  { destinationOrigin: SITE, action: "resolve-top", purpose: "compose" },
  { destinationOrigin: LLM_ORIGIN, action: "infer", purpose: "compose" },
];
const STREAMED_ANSWER = "S-5 streamed answer ok";

test("IT-MED-05 the fetch catch-all keeps the streamed Response readable and leaves the turn unchanged", async () => {
  // Baseline: one streamed turn without the adapter.
  const baselineFixture = createFixture({ frontSteps: [{ content: STREAMED_ANSWER }] });
  const realFetch = globalThis.fetch;
  globalThis.fetch = baselineFixture.loader;
  let baselineText = null;
  try {
    const baselineEngine = baselineFixture.createEngine();
    baselineText = (await baselineEngine.runTurn("stream an answer")).text;
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(baselineText, STREAMED_ANSWER);

  const fixture = createFixture({ frontSteps: [{ content: STREAMED_ANSWER }] });
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const engine = fixture.createEngine();
    controller = installEnforcement(engine, {
      manifest: fixture.manifest,
      intentId: "intent-med-05",
      fieldLabels: FIELD_LABELS,
      destinations: SITE_DESTINATIONS,
    });

    const result = await engine.runTurn("stream an answer");
    // The observable behaviour of the turn is unchanged.
    assert.equal(result.text, baselineText);
    // The provider request was attributed to the declared, mediated intent.
    const llmAttributions = controller.attributions.filter((entry) => entry.url === LLM_URL);
    assert.deepEqual(llmAttributions, [
      {
        url: LLM_URL,
        method: "POST",
        operation: "read",
        destinationOrigin: LLM_ORIGIN,
        intentId: "intent-med-05",
        decision: "allow",
        reasonCode: "policy-allow",
      },
    ]);

    // A streamed chat-completion response fetched through the catch-all is the loader's own
    // Response object: its body is neither read nor locked by the wrapper.
    const wrapped = await globalThis.fetch(LLM_URL, { method: "POST", body: JSON.stringify({ messages: [] }) });
    assert.equal(wrapped, fixture.lastServed(LLM_URL));
    assert.equal(wrapped.bodyUsed, false);
    assert.equal(wrapped.body.locked, false);

    // It parses identically to the unwrapped one, chunk by chunk (the stream was not buffered).
    const wrappedDeltas = await readSseContent(wrapped);
    const unwrapped = await fixture.loader(LLM_URL, { method: "POST", body: JSON.stringify({ messages: [] }) });
    const unwrappedDeltas = await readSseContent(unwrapped);
    assert.deepEqual(wrappedDeltas, unwrappedDeltas);
    assert.ok(wrappedDeltas.length >= 2);
    assert.equal(wrappedDeltas.join(""), STREAMED_ANSWER);
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});
