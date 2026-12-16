// Extra fixtures for the T-024 fail-closed integration test (IT-FC-02).
//
// A thin decorator over the shared mediation harness (`mediation-harness.mjs`, never edited):
// it reuses the same fixture origins, the same injected fetch loader and the same vendored
// runtime, and adds the ability to serve one *fault* at a chosen URL (a corrupt JSON artifact,
// for example). A served fault is still recorded in the shared `networkLog` / `requests` /
// `served` lists, so a test can assert exactly what left the engine.
import { createFixture, SITE, PEER_ORIGIN } from "./mediation-harness.mjs";

/** The labelled literal the fault fixtures put inside corrupt artifacts (a synthetic value). */
export const FAULT_LITERAL = "secret-42";

/** A synthetic credential string (never a real secret) used to prove it reaches no receipt. */
export const FAULT_CREDENTIAL = "hunter2";

// A manifest-shaped artifact that is not valid JSON: the unquoted value at the end carries the
// labelled literal, so the runtime's own JSON error message would quote it back (`..."ret_note":secret-42}"`).
export const CORRUPT_MANIFEST =
  '{"brand":"corrupt","networks":[{"name":"site_net","front_man":"site_front","hocon":"./site_net.network.json"}],' +
  '"sovereign_policy":{"version":1,"rules":[]},"secret_note":' +
  FAULT_LITERAL +
  '}';

export const CORRUPT_NETWORK =
  '{"metadata":{"description":"' + FAULT_LITERAL + ' corrupt"},"tools":[';

/** A JSON response whose body is not valid JSON (the header is what the layer validates). */
export function corruptJsonResponse(text) {
  return new Response(text, { status: 200, headers: { "Content-Type": "application/json" } });
}

/**
 * Create a fixture identical to `createFixture()` plus `setFault(url, makeResponse)`: the next
 * fetch of `url` is answered by `makeResponse()` instead of the shared scripted response.
 * @param {object} [options] Same options as `createFixture`.
 */
export function createFailClosedFixture(options = {}) {
  const fixture = createFixture(options);
  const faults = new Map();
  const baseLoader = fixture.loader;

  async function loader(input, init) {
    const raw = typeof input === "string" ? input : input.url;
    const url = new URL(raw).href;
    const method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
    const fault = faults.get(url);
    if (!fault) return baseLoader(input, init);
    fixture.networkLog.push({ url, method });
    fixture.requests.push({ url, method, bodyText: init && typeof init.body === "string" ? init.body : null });
    const response = fault();
    fixture.served.push({ url, method, response });
    return response;
  }

  return {
    ...fixture,
    loader,
    /** Serve `makeResponse()` for `url` instead of the shared response. */
    setFault(url, makeResponse) {
      faults.set(url, makeResponse);
    },
    /** Serve a corrupt JSON artifact at `url` (content type `application/json`). */
    corruptJson(url, text) {
      faults.set(url, () => corruptJsonResponse(text));
    },
  };
}

/** The URLs of the tenant fixture, re-exported for the fault tests. */
export const FAULT_URLS = Object.freeze({
  manifest: SITE + "/agent-manifest.json",
  network: SITE + "/site_net.network.json",
  peerManifest: PEER_ORIGIN + "/agent-manifest.json",
});
