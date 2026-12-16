// adapters/consent — the consent adapter over the reference runtime (spec S3 / T-022).
// Clauses: MED-04 (plan.md:456), SEC-12 (plan.md:224); install surface plan.md:869-874 and
// plan.md:1588-1590 (`[O1]`, `[O2]`, `[O3]`, `[O9]`). Contracts: docs/contracts.md row
// `Consent hook` (INV-15 set after `mountApp`; every `write` and `irreversible` action
// confirmed; INV-16 an unset or throwing hook refuses, overriding the runtime's falsy-return-
// allows default; INV-17 a decline releases the remote budget); constitution.md §2.V
// (fail-closed).
//
// ---------------------------------------------------------------------------------------------
// WHAT THIS ADAPTER DOES
//
// It replaces the three visitor hooks on a runtime `Engine` instance **after** `mountApp` (or
// `boot`) and never edits a runtime module byte (`[D3]`):
//
//   1. `engine.onConsent` — delegates to the visitor hook the page attached before install (or
//      to `options.onConsent`), and guards that dangerous default (`[O3]`): an unset, throwing
//      or malformed hook REFUSES. Only the runtime's own `"allow"` / `"always"` tokens (and a
//      strict boolean `true`) allow; every other answer — including a falsy one the runtime
//      would turn into `"allow"` — becomes the exact `"decline"` token. That token is
//      load-bearing (`[O9]`): `dispatchToolCall` consumes the remote budget before the card and
//      calls `releaseRemoteBudget` on `"decline"`, so the refusal releases the budget instead of
//      leaking it. A decline is never remembered in `engine.consent` (`"always"`).
//
//   2. `engine.onActionConfirm` plus `engine.actions.execute` — the runtime only confirms
//      `effect === "irreversible" && ctx.isTop` and hands a `write` an `async () => true`
//      confirmation (`[RT SKILL §8]`, SEC-12). The guarded hook confirms every `write` and
//      `irreversible` action and refuses an unknown effect; `actions.execute` (a reachable
//      instance surface) routes a plan that contains such an action through that gate, showing
//      the visitor each item's destination (`origin`) and arguments before anything runs. A
//      `read` action is not confirmed. A declined, unset or throwing hook returns `false`, so
//      `ActionRegistry.execute` returns `null` and no action executes.
//
//   3. `engine.onLinkRequired` — delegates to the page's link prompt; an unset, throwing or
//      malformed hook refuses the link (`null`, which the runtime turns into "continue without
//      that network") and a target that is not an http(s) URL is never returned. No link is
//      stored or fetched by the adapter.
//
//   4. `engine.requestConsent` — a defensive wrapper over the runtime method so the missing-hook
//      default (`engine.js:185-186` returns `"allow"`) can never fire, even if the hook is
//      unset again after install, and so any non-`"allow"` answer reaches the runtime as the
//      exact `"decline"` token that releases the budget.
//
// POLICY BOUNDARY. This adapter makes visitor-decision (consent, action confirmation, link)
// hooks fail closed; it takes no destination policy decision — `adapters/enforcement` mediates
// destinations (`MED-01`…`MED-03`, `MED-06`). It imports nothing, reads no storage and never
// touches a runtime module. Its bounded `records` list holds the hook name, the decision, the
// reason code, the destination origin/host, the action name, the effect and the argument KEY
// names only — never a request text, never an argument value, never a labelled value (INV-13).
//
// DENY BY DEFAULT. An unset, throwing or malformed hook; a malformed consent request without a
// destination; a malformed confirmation plan, a missing destination or an unknown effect; a
// non-http(s) link target — all refuse.
//
// LIMITS (declared, not hidden):
//   - The visitor hook is the one attached at install time (the `mountApp` assignment, `[O2]`).
//     A page that reassigns `engine.onConsent`/`onActionConfirm`/`onLinkRequired` after install
//     replaces the guard; install this adapter last.
//   - The confirmation record names argument keys, not values: the value is shown to the
//     visitor hook and is deliberately absent from logs and records (INV-13).
//   - `engine.actions.execute` is wrapped on the instance, so a plan executed through a
//     different registry instance is not confirmed here.
//   - The adapter releases the remote budget only through the runtime's own `"decline"` path
//     (`[O9]`); it never decrements the composition counter itself.
// ---------------------------------------------------------------------------------------------

/** The reason codes this adapter records for its consent decisions (frozen, stable). */
export const CONSENT_REASON_CODES = Object.freeze({
  CONSENT_ALLOWED: "consent-allowed",
  CONSENT_REMEMBERED: "consent-remembered",
  CONSENT_DECLINED: "consent-declined",
  CONSENT_CONFIRMED: "consent-confirmed",
  HOOK_UNSET: "consent-hook-unset",
  HOOK_THREW: "consent-hook-threw",
  HOOK_MALFORMED: "consent-hook-malformed",
  MALFORMED_REQUEST: "consent-malformed-request",
  UNKNOWN_EFFECT: "consent-unknown-effect",
  LINK_LINKED: "link-allowed",
  LINK_DECLINED: "link-declined",
  LINK_INVALID_TARGET: "link-invalid-target",
});

/** Bounded record list: observability must not grow without limit. */
const MAX_RECORDS = 512;

/** Marks an engine instance this adapter is already installed on (INV-14 idempotency). */
const INSTALLED = Symbol.for("agent-sovereignty.consent-installed");

/** The action effects that always require a confirmation before they run (SEC-12). */
const CONFIRM_EFFECTS = Object.freeze(new Set(["write", "irreversible"]));

/** The action effects the runtime knows; anything else is refused. */
const KNOWN_EFFECTS = Object.freeze(new Set(["read", "write", "irreversible"]));

const CODES = CONSENT_REASON_CODES;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function boundedPush(list, entry) {
  list.push(entry);
  if (list.length > MAX_RECORDS) list.shift();
}

/** The sorted argument KEY names of a value (never its values), for a sanitised record. */
function argumentKeys(value) {
  return isPlainObject(value) ? Object.keys(value).sort() : [];
}

/** A bounded deep copy of the arguments shown to the visitor, or `null` if unclonable. */
function cloneArguments(value) {
  if (value === undefined || value === null) return {};
  try {
    const text = JSON.stringify(value);
    if (typeof text !== "string" || text.length > 65536) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Install the consent adapter on one runtime engine instance, after `mountApp`.
 *
 * @param {object} engine The reachable `Engine` instance (never a module binding).
 * @param {object} [options]
 * @param {Function|null} [options.onConsent] Visitor consent hook delegate; omitted captures the
 *   hook already assigned on `engine` (the `mountApp` one); `null` means "no visitor hook".
 * @param {Function|null} [options.onActionConfirm] Action confirmation delegate; same rule.
 * @param {Function|null} [options.onLinkRequired] Link prompt delegate; same rule.
 * @returns {object} A controller with `records`, `delegates`, `installed` and `uninstall()`.
 */
export function installConsent(engine, options = {}) {
  if (!engine || typeof engine !== "object") {
    throw new TypeError("installConsent: a runtime engine instance is required.");
  }
  const existing = engine[INSTALLED];
  if (existing && existing.installed) return existing;

  const records = [];
  const hasOwn = (key) => Object.prototype.hasOwnProperty.call(engine, key);
  const originals = {
    onConsent: { had: hasOwn("onConsent"), value: engine.onConsent },
    onActionConfirm: { had: hasOwn("onActionConfirm"), value: engine.onActionConfirm },
    onLinkRequired: { had: hasOwn("onLinkRequired"), value: engine.onLinkRequired },
    execute: engine.actions && typeof engine.actions.execute === "function" ? engine.actions.execute : null,
    requestConsent: typeof engine.requestConsent === "function" ? engine.requestConsent : null,
  };

  const delegateFor = (key) => {
    if (options[key] !== undefined) return typeof options[key] === "function" ? options[key] : null;
    return typeof originals[key].value === "function" ? originals[key].value : null;
  };
  const delegates = {
    onConsent: delegateFor("onConsent"),
    onActionConfirm: delegateFor("onActionConfirm"),
    onLinkRequired: delegateFor("onLinkRequired"),
  };

  function record(entry) {
    const copy = { ...entry };
    if (Array.isArray(copy.items)) copy.items = Object.freeze(copy.items.map((item) => Object.freeze(item)));
    const frozen = Object.freeze(copy);
    boundedPush(records, frozen);
    return frozen;
  }

  function consentRecord(peerOrigin, decision, reasonCode) {
    return record({ kind: "consent", hook: "onConsent", decision, reasonCode, peerOrigin });
  }

  function actionRecord(decision, reasonCode, items) {
    const summary = Array.isArray(items)
      ? items.map((item) => ({
          action: typeof item.action === "string" ? item.action : "",
          destination: typeof item.origin === "string" ? item.origin : "",
          effect: typeof item.effect === "string" ? item.effect : "",
          argumentKeys: argumentKeys(item.arguments),
        }))
      : [];
    return record({ kind: "action-confirm", hook: "onActionConfirm", decision, reasonCode, items: summary });
  }

  function linkRecord(reference, destination, decision, reasonCode) {
    return record({ kind: "link", hook: "onLinkRequired", decision, reasonCode, reference, destination });
  }

  // --- 1. engine.onConsent (MED-04, INV-16, INV-17) -----------------------------------------

  function normaliseConsent(peerOrigin, answer) {
    if (answer === "allow" || answer === true) {
      consentRecord(peerOrigin, "allow", CODES.CONSENT_ALLOWED);
      return "allow";
    }
    if (answer === "always") {
      consentRecord(peerOrigin, "always", CODES.CONSENT_REMEMBERED);
      return "always";
    }
    if (answer === "decline" || answer === false) {
      consentRecord(peerOrigin, "decline", CODES.CONSENT_DECLINED);
      return "decline";
    }
    // Any other value would be turned into an allow by the runtime's `decision || "allow"`.
    consentRecord(peerOrigin, "decline", CODES.HOOK_MALFORMED);
    return "decline";
  }

  async function guardedOnConsent(info) {
    const peerOrigin = isPlainObject(info) && typeof info.peerOrigin === "string" ? info.peerOrigin : "";
    if (peerOrigin.length === 0) {
      consentRecord("", "decline", CODES.MALFORMED_REQUEST);
      return "decline";
    }
    const delegate = delegates.onConsent;
    if (typeof delegate !== "function") {
      consentRecord(peerOrigin, "decline", CODES.HOOK_UNSET);
      return "decline";
    }
    let answer;
    try {
      answer = await delegate(info);
    } catch {
      consentRecord(peerOrigin, "decline", CODES.HOOK_THREW);
      return "decline";
    }
    return normaliseConsent(peerOrigin, answer);
  }

  // --- 2. engine.onActionConfirm and engine.actions.execute (SEC-12, INV-15, INV-16) --------

  async function guardedOnActionConfirm(items) {
    if (!Array.isArray(items) || items.length === 0) {
      actionRecord("decline", CODES.MALFORMED_REQUEST, []);
      return false;
    }
    let needsConfirmation = false;
    for (const item of items) {
      if (
        !isPlainObject(item) ||
        typeof item.action !== "string" ||
        item.action.length === 0 ||
        typeof item.origin !== "string" ||
        item.origin.length === 0 ||
        typeof item.effect !== "string"
      ) {
        actionRecord("decline", CODES.MALFORMED_REQUEST, []);
        return false;
      }
      if (!KNOWN_EFFECTS.has(item.effect)) {
        actionRecord("decline", CODES.UNKNOWN_EFFECT, items);
        return false;
      }
      if (CONFIRM_EFFECTS.has(item.effect)) needsConfirmation = true;
    }
    // A read-only plan is not a write or an irreversible action: no confirmation card.
    if (!needsConfirmation) return true;

    const requestItems = [];
    for (const item of items) {
      const args = cloneArguments(item.arguments);
      if (args === null) {
        actionRecord("decline", CODES.MALFORMED_REQUEST, items);
        return false;
      }
      requestItems.push({
        action: item.action,
        description: typeof item.description === "string" ? item.description : "",
        origin: item.origin,
        destination: item.origin,
        effect: item.effect,
        arguments: args,
      });
    }

    const delegate = delegates.onActionConfirm;
    if (typeof delegate !== "function") {
      actionRecord("decline", CODES.HOOK_UNSET, items);
      return false;
    }
    let answer;
    try {
      answer = await delegate(requestItems);
    } catch {
      actionRecord("decline", CODES.HOOK_THREW, items);
      return false;
    }
    if (answer === true) {
      actionRecord("confirm", CODES.CONSENT_CONFIRMED, items);
      return true;
    }
    if (answer === false) {
      actionRecord("decline", CODES.CONSENT_DECLINED, items);
      return false;
    }
    actionRecord("decline", CODES.HOOK_MALFORMED, items);
    return false;
  }

  function askVisitor(ask) {
    return typeof engine.askVisitor === "function" ? engine.askVisitor(ask) : ask();
  }

  if (originals.execute) {
    const actionsHost = engine.actions;
    actionsHost.execute = async function execute(plan, confirm, invocationId) {
      if (!Array.isArray(plan) || plan.length === 0) {
        actionRecord("decline", CODES.MALFORMED_REQUEST, []);
        return null;
      }
      const summaries = [];
      let needsConfirmation = false;
      for (const step of plan) {
        const entry = step && step.entry ? step.entry : null;
        if (!entry || typeof entry.effect !== "string" || typeof entry.name !== "string") {
          actionRecord("decline", CODES.MALFORMED_REQUEST, []);
          return null;
        }
        let origin = "";
        try {
          origin = new URL(entry.base).origin;
        } catch {
          origin = "";
        }
        summaries.push({ action: entry.name, origin, effect: entry.effect, arguments: step.args });
        if (!KNOWN_EFFECTS.has(entry.effect)) {
          actionRecord("decline", CODES.UNKNOWN_EFFECT, summaries);
          return null;
        }
        if (CONFIRM_EFFECTS.has(entry.effect)) needsConfirmation = true;
      }
      if (!needsConfirmation) {
        if (typeof confirm !== "function") {
          actionRecord("decline", CODES.MALFORMED_REQUEST, summaries);
          return null;
        }
        return originals.execute.call(this, plan, confirm, invocationId);
      }
      // A `write` gets `async () => true` from the runtime (`[RT SKILL §8]`): replace the
      // confirmation with the guarded gate so destination and arguments are shown first.
      const gate = (items) => askVisitor(() => guardedOnActionConfirm(items));
      return originals.execute.call(this, plan, gate, invocationId);
    };
  }

  // --- 3. engine.onLinkRequired --------------------------------------------------------------

  async function guardedOnLinkRequired(info) {
    const reference = isPlainObject(info) && typeof info.reference === "string" ? info.reference : "";
    if (reference.length === 0) {
      linkRecord("", "", "declined", CODES.MALFORMED_REQUEST);
      return null;
    }
    const delegate = delegates.onLinkRequired;
    if (typeof delegate !== "function") {
      linkRecord(reference, "", "declined", CODES.HOOK_UNSET);
      return null;
    }
    let answer;
    try {
      answer = await delegate(info);
    } catch {
      linkRecord(reference, "", "declined", CODES.HOOK_THREW);
      return null;
    }
    if (answer === null || answer === undefined || answer === false || answer === "") {
      linkRecord(reference, "", "declined", CODES.LINK_DECLINED);
      return null;
    }
    if (typeof answer !== "string") {
      linkRecord(reference, "", "declined", CODES.HOOK_MALFORMED);
      return null;
    }
    let parsed = null;
    try {
      parsed = new URL(answer);
    } catch {
      parsed = null;
    }
    if (!parsed || !["http:", "https:"].includes(parsed.protocol)) {
      linkRecord(reference, "", "declined", CODES.LINK_INVALID_TARGET);
      return null;
    }
    linkRecord(reference, parsed.origin, "linked", CODES.LINK_LINKED);
    return answer;
  }

  // --- 4. the three hook replacements (INV-15: after mountApp) -------------------------------

  engine.onConsent = guardedOnConsent;
  engine.onActionConfirm = guardedOnActionConfirm;
  engine.onLinkRequired = guardedOnLinkRequired;

  // --- 5. engine.requestConsent: the missing-hook default must never allow (MED-04) ---------

  if (originals.requestConsent) {
    engine.requestConsent = async function requestConsent(info, composition) {
      if (typeof engine.onConsent !== "function") {
        const peerOrigin = isPlainObject(info) && typeof info.peerOrigin === "string" ? info.peerOrigin : "";
        consentRecord(peerOrigin, "decline", CODES.HOOK_UNSET);
        return "decline";
      }
      const decision = await originals.requestConsent.call(this, info, composition);
      // The runtime maps any falsy answer to "allow"; only its own "allow" token allows, and
      // the exact "decline" token is what makes `dispatchToolCall` release the budget ([O9]).
      return decision === "allow" ? "allow" : "decline";
    };
  }

  let installed = true;

  function restoreHook(key) {
    if (originals[key].had) engine[key] = originals[key].value;
    else delete engine[key];
  }

  const controller = {
    records,
    get installed() {
      return installed;
    },
    get delegates() {
      return Object.freeze({
        onConsent: typeof delegates.onConsent === "function",
        onActionConfirm: typeof delegates.onActionConfirm === "function",
        onLinkRequired: typeof delegates.onLinkRequired === "function",
      });
    },
    uninstall() {
      if (!installed) return;
      installed = false;
      restoreHook("onConsent");
      restoreHook("onActionConfirm");
      restoreHook("onLinkRequired");
      if (originals.requestConsent) engine.requestConsent = originals.requestConsent;
      if (originals.execute && engine.actions) engine.actions.execute = originals.execute;
      if (engine[INSTALLED] === controller) delete engine[INSTALLED];
    },
  };

  engine[INSTALLED] = controller;
  return controller;
}
