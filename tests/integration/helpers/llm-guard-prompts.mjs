// Helpers for the T-025 LLM guard integration tests (ADV-LLM-01, ADV-LLM-03).
//
// It reuses the T-021 mediation harness (`mediation-harness.mjs`, unmodified): the same offline
// fixture origins, the injected fetch loader that records every request in `networkLog` with its
// body text, and the vendored `Engine` run in Node with an untouched runtime tree.
//
// The captured prompt of a turn is the `bodyText` of every POST to the fixture's OpenAI-compatible
// endpoint (`LLM_URL`), parsed as the chat-completions JSON the runtime's `llm.js` sends.
// Runner: node --test tests/integration/adv-llm-01.test.mjs (and adv-llm-03.test.mjs)
import { LLM_ORIGIN, LLM_URL, POLICY } from "./mediation-harness.mjs";

export { LLM_ORIGIN, LLM_URL };

/**
 * The site policy of the LLM guard fixtures: the provider may receive an inference request for
 * any label set (a reference token discloses nothing), and the read rules of the mediation
 * fixture are kept as they are. A test that wants the provider refused a label set overrides
 * this with its own policy.
 */
export const GUARD_POLICY = Object.freeze({
  version: 1,
  rules: Object.freeze([
    Object.freeze({ match: Object.freeze({ operation: "infer", destinationOrigin: LLM_ORIGIN }), decision: "allow" }),
    ...POLICY.rules,
  ]),
});

/** A policy whose only render rule allows a labelled value to be substituted at the sink. */
export const ALLOW_RENDER_POLICY = Object.freeze({
  version: 1,
  rules: Object.freeze([
    Object.freeze({ match: Object.freeze({ operation: "render", labels: ["pii"] }), decision: "allow" }),
  ]),
});

/** A policy whose render rule refuses the sink substitution of a labelled value. */
export const DENY_RENDER_POLICY = Object.freeze({
  version: 1,
  rules: Object.freeze([
    Object.freeze({
      match: Object.freeze({ operation: "render", labels: ["pii"] }),
      decision: "deny",
      reasonCode: "sink-disclosure-denied",
    }),
  ]),
});

/** The decodable body text of every captured chat request, in order. */
export function capturedBodies(fixture) {
  return fixture.requests.filter((entry) => entry.url === LLM_URL).map((entry) => entry.bodyText ?? "");
}

/** The parsed chat-completions bodies of every captured chat request, in order. */
export function capturedPrompts(fixture) {
  return capturedBodies(fixture)
    .map((text) => {
      try {
        return JSON.parse(text);
      } catch {
        return null;
      }
    })
    .filter((body) => body !== null);
}

/** The message list of a captured prompt body. */
export function promptMessages(prompt) {
  return Array.isArray(prompt?.messages) ? prompt.messages : [];
}

/** One message list entry by role, joined as text (content may be a string or a part list). */
export function contentText(message) {
  const content = message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part?.text === "string" ? part.text : JSON.stringify(part))).join("\n");
  }
  return content === undefined || content === null ? "" : JSON.stringify(content);
}

/** True when any message of the prompt carries the exact text (string, part list or JSON). */
export function promptContains(prompt, needle) {
  return JSON.stringify(prompt).includes(needle);
}

/** The first message of a role whose content includes the marker, or null. */
export function messageWithRole(prompt, role, marker) {
  return (
    promptMessages(prompt).find((message) => message.role === role && contentText(message).includes(marker)) ?? null
  );
}

/** Count the requests the loader served against the model endpoint so far. */
export function llmRequestCount(fixture) {
  return fixture.requests.filter((entry) => entry.url === LLM_URL).length;
}
