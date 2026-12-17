// adapters/policy-source — the declarative policy source (spec S1 / T-020).
// Clauses: plan.md:782 (what this adapter may and may not do), plan.md:875 (policy declaration:
// additive keys in the manifest/network artifacts, read by this adapter).
// Contracts: docs/contracts.md row CON-10 — unknown manifest and network fields must not be
// rejected by any consumer; CT-TOL-01 and CT-TOL-02 hold with our keys present.
//
// ---------------------------------------------------------------------------------------------
// WHAT THIS ADAPTER DOES
//
// Reads our declarative policy out of the additive top-level key `POLICY_KEY`
// (`sovereign_policy`) of a manifest or of a network definition, and hands the declared block to
// `core/policy` untouched. The policy shape is `core/policy`'s (`{ version: 1, rules: [...] }`);
// this module deliberately does NOT re-implement that shape or its validation — there is one
// parser, in the core, and a second one here would drift from it.
//
// Tolerating unknown keys (CON-10): every key of the artifact that is not ours is ignored, never
// fatal, and never changes the result. That includes unknown keys inside blocks the runtime owns
// (`llm_router`, `peer_policy`, `networks[0]`) and inside the network definition.
//
// Never a partial-policy acceptance: the declared block is returned whole, by reference, never
// filtered, merged, normalised or mutated — and it is never validated rule by rule here. An
// unusable declaration (an unknown key in the block, a misspelled matcher field, a rule with an
// unknown decision, an empty `redactFields` on a non-redact rule) therefore reaches
// `core/policy.mediate()`, which refuses every request with `REASON_CODES.UNPARSABLE_INPUT`
// (INV-4 deny by default, INV-6 unparsable input denies). No valid subset of a broken
// declaration can ever be accepted.
//
// Fail-closed at the envelope: a missing declaration is refused (`policy-missing`), never
// accepted as an empty policy (`{ version: 1, rules: [] }` would deny everything but would also
// look like a deliberate declaration); a declaration that is not a plain object — or one whose
// property read throws — is refused as `policy-unparsable`; two declarations of one policy in the
// same artifact pair are refused as `policy-conflict` rather than silently picking one.
//
// No runtime module is read, patched or imported here (`[D3]`), and nothing in `core/` imports
// this adapter (constitution.md §2.II, CORE-10).
// ---------------------------------------------------------------------------------------------

/**
 * The additive top-level key that carries our declarative policy in a manifest or a network
 * definition. Our key only: every other key of the artifact is ignored (CON-10).
 */
export const POLICY_KEY = "sovereign_policy";

/**
 * The reason codes this module returns itself (frozen, distinct, stable). `POLICY_LOADED` is the
 * only success code; the other three are refusals, and a refused result always has `policy: null`.
 */
export const POLICY_SOURCE_REASON_CODES = Object.freeze({
  POLICY_LOADED: "policy-loaded",
  POLICY_MISSING: "policy-missing",
  POLICY_UNPARSABLE: "policy-unparsable",
  POLICY_CONFLICT: "policy-conflict",
});

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The result record: three keys in a fixed order, frozen. */
function resultOf(ok, reasonCode, policy) {
  return Object.freeze({ ok, reasonCode, policy: policy === undefined ? null : policy });
}

function loaded(policy) {
  return resultOf(true, POLICY_SOURCE_REASON_CODES.POLICY_LOADED, policy);
}

function missing() {
  return resultOf(false, POLICY_SOURCE_REASON_CODES.POLICY_MISSING, null);
}

function unparsable() {
  return resultOf(false, POLICY_SOURCE_REASON_CODES.POLICY_UNPARSABLE, null);
}

/**
 * Read our key out of one artifact. Total: any artifact that is not a plain object, and any
 * property read that throws, becomes a refusal instead of an exception (constitution.md §2.V).
 */
function readDeclaration(artifact) {
  try {
    if (!isPlainObject(artifact)) return missing();
    if (!Object.hasOwn(artifact, POLICY_KEY)) return missing();
    const declared = artifact[POLICY_KEY];
    if (declared === undefined) return missing();
    if (!isPlainObject(declared)) return unparsable();
    return loaded(declared);
  } catch {
    return unparsable();
  }
}

/**
 * Load the declarative policy declared by a manifest. Unknown manifest keys are ignored.
 * @param {unknown} manifest The parsed `agent-manifest.json`, or anything else.
 * @returns {{ ok: boolean, reasonCode: string, policy: object | null }} Frozen result record.
 */
export function loadPolicyFromManifest(manifest) {
  return readDeclaration(manifest);
}

/**
 * Load the declarative policy declared by a network definition. Unknown network keys are ignored.
 * @param {unknown} network The parsed `<network>.network.json`, or anything else.
 * @returns {{ ok: boolean, reasonCode: string, policy: object | null }} Frozen result record.
 */
export function loadPolicyFromNetwork(network) {
  return readDeclaration(network);
}

/**
 * Load the one declarative policy an artifact pair declares, from the manifest key or from the
 * network key. An unusable declaration in either artifact refuses the pair (`policy-unparsable`)
 * even when the other artifact declares a usable one: a broken declaration is never ignored.
 * Otherwise exactly one of the two artifacts must carry the policy — two declarations are
 * refused as `policy-conflict` (no silent precedence), and none as `policy-missing`.
 * @param {{ manifest?: unknown, network?: unknown } | unknown} artifacts
 * @returns {{ ok: boolean, reasonCode: string, policy: object | null }} Frozen result record.
 */
export function loadPolicy(artifacts) {
  try {
    const pair = isPlainObject(artifacts) ? artifacts : {};
    const fromManifest = readDeclaration(pair.manifest);
    const fromNetwork = readDeclaration(pair.network);
    const refused = [fromManifest, fromNetwork].find(
      (result) => result.reasonCode === POLICY_SOURCE_REASON_CODES.POLICY_UNPARSABLE,
    );
    if (refused) return refused;
    if (fromManifest.ok && fromNetwork.ok) {
      return resultOf(false, POLICY_SOURCE_REASON_CODES.POLICY_CONFLICT, null);
    }
    if (fromManifest.ok) return fromManifest;
    if (fromNetwork.ok) return fromNetwork;
    return missing();
  } catch {
    return unparsable();
  }
}
