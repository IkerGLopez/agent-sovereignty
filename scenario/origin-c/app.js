// scenario/origin-c/app.js — mounts Origin C's transport peer view and cross-origin consent
// participant (spec S4 / T-033; Origin C page and wiring).
//
// The page loads the hosted declarations (byte-identical fixture copies under
// `scenario/origin-c/fixtures/`), installs the adapters through `wiring.js`, renders the
// transport fields (public values only; every other value masked) and mediates Origin C's
// onward decisions with its own published `sovereign_policy`: a public field may be routed
// onward, an internal or pii field is denied by the declaration (the denied onward flow).

import { transportRows } from "./transport-model.js";
import { renderOnwardDecisions, renderPeerStatus, renderTransport } from "./transport.js";
import { ADAPTER_NAMES, installOriginCLayer } from "./wiring.js";
import { createTransportPeer } from "./peer.js";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const SITE_BASE = new URL("./", import.meta.url);
const INTENT_ID = "intent-t033-transport-peer";

async function getJson(url) {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error("declaration fetch failed with status " + response.status);
  return response.json();
}

function labelById(document) {
  const map = new Map();
  const fields = document && Array.isArray(document.fields) ? document.fields : [];
  for (const field of fields) {
    if (field && typeof field.id === "string" && Array.isArray(field.label)) {
      map.set(field.id, field.label.slice());
    }
  }
  return map;
}

export async function startOriginC(options = {}) {
  const engine = options.engine ?? (typeof window !== "undefined" && window.__nsweb ? window.__nsweb.engine : null);
  const status = document.querySelector("#peer-status");
  const fieldsList = document.querySelector("#transport-fields");
  const onwardList = document.querySelector("#onward-decisions");
  const adapterStatus = document.querySelector("#adapter-status");
  const participant = document.querySelector("#transport-peer");
  if (!status || !fieldsList || !onwardList) return null;

  let declarations;
  try {
    const [fixtureManifest, transport, wallet, relocation, policyDeclarations, links, siteManifest] =
      await Promise.all([
        getJson(new URL("manifest.json", FIXTURES)),
        getJson(new URL("origin-c-transport.json", FIXTURES)),
        getJson(new URL("origin-a-wallet.json", FIXTURES)),
        getJson(new URL("origin-b-relocation.json", FIXTURES)),
        getJson(new URL("policy-declarations.json", FIXTURES)),
        getJson(new URL("links.json", SITE_BASE)),
        getJson(new URL("agent-manifest.json", SITE_BASE)),
      ]);
    declarations = {
      fixtureManifest,
      transport,
      wallet,
      relocation,
      policyDeclarations,
      links,
      siteManifest,
    };
  } catch {
    renderPeerStatus(status, {
      state: "refused",
      text: "The declarations could not be loaded, so the transport peer is refused.",
    });
    return null;
  }

  const origin = new URL("./", import.meta.url).origin;
  const rows = transportRows(declarations.transport);
  renderTransport(fieldsList, rows);

  if (!engine || typeof engine !== "object") {
    renderPeerStatus(status, {
      state: "refused",
      text: "The assistant engine is unavailable, so the transport peer is refused.",
    });
    return null;
  }

  let layer;
  try {
    layer = await installOriginCLayer({
      engine,
      manifest: declarations.siteManifest,
      links: declarations.links,
      transport: declarations.transport,
      intentId: INTENT_ID,
      hooks: {
        onConsent: async () => "decline",
        onActionConfirm: async () => false,
        onLinkRequired: async () => null,
      },
      storage: { localStorage: window.localStorage, sessionStorage: window.sessionStorage },
    });
  } catch {
    renderPeerStatus(status, {
      state: "refused",
      text: "The mediation layer could not be installed, so the transport peer is refused.",
    });
    return null;
  }

  adapterStatus.dataset.policySource = layer.policySource.reasonCode;
  adapterStatus.dataset.enforcement = layer.failClosed.enforcement ? "installed" : "refused";
  adapterStatus.dataset.consent = layer.consent.installed ? "installed" : "refused";
  adapterStatus.dataset.delegation = layer.delegation.installed ? "installed" : "refused";
  adapterStatus.dataset.failClosed = layer.failClosed.installed ? "installed" : "refused";
  adapterStatus.dataset.llmGuard = layer.llmGuard.installed ? "installed" : "refused";
  adapterStatus.dataset.keyLifecycle = layer.keyLifecycle.installed ? "installed" : "refused";
  adapterStatus.dataset.sessionExtractable = String(layer.keyLifecycle.session.privateKey.extractable);
  adapterStatus.textContent = "Adapters installed: " + ADAPTER_NAMES.join(", ");

  const peer = createTransportPeer({
    manifest: declarations.siteManifest,
    transport: declarations.transport,
    policyDeclarations: declarations.policyDeclarations,
    origin,
    rootKey: options.rootKey ?? null,
    now: typeof options.now === "string" ? options.now : new Date().toISOString(),
    revocationList: options.revocationList ?? null,
    intentId: INTENT_ID,
  });

  // Origin C's own policy decides each field of B's declared forward: public may be routed
  // onward, internal is denied by default, pii by Origin C's declared policy.
  const walletLabels = labelById(declarations.wallet);
  const forwards = Array.isArray(declarations.relocation.forwards) ? declarations.relocation.forwards : [];
  const decisions = [];
  for (const forward of forwards) {
    if (!forward || typeof forward.field !== "string") continue;
    const labels = walletLabels.get(forward.field) ?? [];
    const result = peer.evaluateOnward({
      fieldId: forward.field,
      labels,
      destinationOrigin: origin,
    });
    decisions.push(
      Object.freeze({
        field: forward.field,
        labels: Object.freeze([...labels]),
        decision: result.decision,
        reasonCode: result.reasonCode,
      }),
    );
  }
  renderOnwardDecisions(onwardList, decisions);

  renderPeerStatus(status, {
    state: "ready",
    text:
      "Transport peer ready: " +
      rows.length +
      " declared fields, " +
      decisions.filter((row) => row.decision === "deny").length +
      " onward field(s) denied by Origin C's own policy. Cross-origin consent participant installed.",
  });
  if (participant) participant.dataset.peerState = "ready";
  if (typeof document !== "undefined") document.body.dataset.pageState = "ready";
  if (typeof window !== "undefined") {
    window.__originC = { engine, layer, peer, rows, decisions, declarations };
  }
  return Object.freeze({ rows, decisions, peer });
}
