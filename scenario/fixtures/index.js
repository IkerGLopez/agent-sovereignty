// scenario/fixtures — declaration index for the synthetic relocation fixtures (plan T-030, [P5]).
//
// Environment-agnostic ESM: no Node-only API (no fs, no process, no require), no I/O and no
// clock. The fixtures themselves are plain JSON documents next to this module, so a browser can
// fetch them and Node can read or import them; this module only names the documents and resolves
// their URLs relative to itself (a `file:` URL in Node, an `http(s):` URL in a browser).

/** Version of the fixture declaration set. Matches `manifest.json` `version`. */
export const FIXTURES_VERSION = 1;

/** The fixture manifest that indexes every document below. */
export const MANIFEST_FILE = "manifest.json";

/** The additive manifest key that carries the declared policy (`adapters/policy-source`). */
export const POLICY_KEY = "sovereign_policy";

/** The three-origin relocation documents and the per-field policy declarations. Frozen. */
export const DOCUMENT_FILES = Object.freeze({
  originA: "origin-a-wallet.json",
  originB: "origin-b-relocation.json",
  originC: "origin-c-transport.json",
  policy: "policy-declarations.json",
});

/**
 * Resolve one fixture document to an absolute URL relative to this module.
 * @param {string} file One of the `DOCUMENT_FILES` values, or `MANIFEST_FILE`.
 * @param {string} [base] Base URL; defaults to this module's own URL.
 * @returns {string} Absolute URL string.
 */
export function fixtureUrl(file, base = import.meta.url) {
  return new URL(file, base).href;
}
