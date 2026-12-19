// scenario/origin-a/peer-policy.js — enforces the published manifest peer policy at the
// reachable engine instance surface (spec S4 / T-033; CON-07 plan.md:184).
//
// The reference runtime adds any resolved `links.json` target to `runtimeAllowedPeers`, which
// lets a link target bypass `allowed_peers` / `peer_policy.deny_origins`. This small scenario
// wrapper checks `manifestAllowsPeer` (with no runtime-granted set) before the runtime's
// resolve path starts, so an origin outside the declared peer policy is refused fail-closed
// with zero fetches. It attaches only to `engine.resolveRemote` and `engine.resolveMcp` and is
// idempotent; no runtime module byte is edited.

import { manifestAllowsPeer } from "./runtime/engine.js";

const INSTALLED = Symbol.for("agent-sovereignty.peer-policy-installed");

export class PeerPolicyRefusal extends Error {
  constructor(origin, sourceNetwork, reasonCode) {
    const host = (() => {
      try {
        return new URL(origin).host;
      } catch {
        return String(origin || "");
      }
    })();
    super(
      reasonCode === "unknown-destination"
        ? "Policy: the destination origin is invalid; refusing to contact it."
        : `Policy: ${host} is not in ${sourceNetwork}'s allowed_peers; refusing to contact it.`,
    );
    this.name = "PeerPolicyRefusal";
    this.code = "PEER_POLICY_REFUSED";
    this.reasonCode = reasonCode;
  }
}

function originOf(ref, base) {
  let raw = null;
  try {
    if (typeof ref === "string") raw = ref;
    else if (ref && typeof ref.href === "string") raw = ref.href;
    else if (ref && typeof ref.url === "string") raw = ref.url;
  } catch {
    return null;
  }
  if (typeof raw !== "string" || raw.length === 0) return null;
  try {
    return (base ? new URL(raw, base) : new URL(raw)).origin;
  } catch {
    return null;
  }
}

/**
 * Install the manifest peer-policy gate on one runtime engine instance.
 * @param {object} engine the reachable Engine instance
 * @param {{manifest?: object}} [options] the published manifest carrying `allowed_peers` / `peer_policy`
 * @returns {object} controller `{installed, uninstall(), refused[]}`
 */
export function installPeerPolicy(engine, options = {}) {
  if (!engine || typeof engine !== "object") {
    throw new TypeError("installPeerPolicy: a runtime engine instance is required");
  }
  const existing = engine[INSTALLED];
  if (existing && existing.installed) return existing;
  const settings = options !== null && typeof options === "object" ? options : {};
  const manifest = settings.manifest ?? (engine.top ? engine.top.manifest : null);
  const sourceNetwork =
    manifest && Array.isArray(manifest.networks) && manifest.networks[0] && typeof manifest.networks[0].name === "string"
      ? manifest.networks[0].name
      : "calling network";
  const refused = [];
  const originalResolveRemote = engine.resolveRemote;
  const originalResolveMcp = engine.resolveMcp;

  function check(ref, base) {
    const origin = originOf(ref, base || (engine.top ? engine.top.base : engine.originUrl));
    if (origin === null) {
      refused.push(Object.freeze({ origin: "", reasonCode: "unknown-destination" }));
      throw new PeerPolicyRefusal("", sourceNetwork, "unknown-destination");
    }
    if (!manifestAllowsPeer(origin, manifest, new Set())) {
      refused.push(Object.freeze({ origin, reasonCode: "peer-origin-denied" }));
      throw new PeerPolicyRefusal(origin, sourceNetwork, "peer-origin-denied");
    }
    return origin;
  }

  engine.resolveRemote = async function peerPolicyResolveRemote(ref, chain, parentSpan, sourceManifest, sourceBase) {
    check(ref, sourceBase);
    return originalResolveRemote.apply(this, arguments);
  };
  engine.resolveMcp = async function peerPolicyResolveMcp(ref, parentSpan, slyData, sourceManifest) {
    check(ref, engine.top ? engine.top.base : engine.originUrl);
    return originalResolveMcp.apply(this, arguments);
  };

  let installed = true;
  const controller = {
    refused,
    get installed() {
      return installed;
    },
    uninstall() {
      if (!installed) return;
      installed = false;
      engine.resolveRemote = originalResolveRemote;
      engine.resolveMcp = originalResolveMcp;
      if (engine[INSTALLED] === controller) delete engine[INSTALLED];
    },
  };
  engine[INSTALLED] = controller;
  return controller;
}
