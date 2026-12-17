// scenario/origin-a/app.js — mounts Origin A's wallet panel and single-turn timeline inspector
// and runs the mediated single turn (spec S2 / T-031; E2E-SCN-01 visible flow).
//
// The page loads the synthetic declarations hosted beside it (`scenario/origin-a/fixtures/`,
// byte-identical copies of `scenario/fixtures`), installs the adapters on the booted runtime
// engine (`wiring.js`), and mediates the one turn hop by hop through `adapters/fail-closed`'s
// guarded `open()` (i.e. `adapters/enforcement` over the manifest's `sovereign_policy`
// declaration). Every decision is receipted asynchronously with the ephemeral session key of
// `adapters/key-lifecycle` (`core/receipts.issue`): the decision is never blocked or altered by
// the receipt step (RCP-01).
//
// No policy decision lives here: the hop requests come from `turn-model.js` (declaration shape
// only), the decision is `core/policy.mediate()` through the adapter, and the consent answer goes
// through the runtime's `requestConsent()` guarded by `adapters/consent`. A field value is never
// passed to the inspector, the consent card or the wallet view model (SEC-OBS-02).

import { walletRows } from "./wallet-model.js";
import { buildTurnPlan, turnView, TURN_ID } from "./turn-model.js";
import { renderWallet } from "./wallet.js";
import {
  renderConsentCard,
  renderConsentLog,
  renderDecisionList,
  renderTimeline,
  setInspectorState,
} from "./inspector.js";
import { ADAPTER_NAMES, installOriginALayer } from "./wiring.js";
import { issue } from "./layer/core/receipts/index.js";
import {
  buildConsentBoundaryPlan,
  createBoundaryComposition,
  runConsentBoundary,
} from "./cross-origin-consent.js";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const SITE_BASE = new URL("./", import.meta.url);

async function getJson(url) {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error("declaration fetch failed with status " + response.status);
  return response.json();
}

/** Refusal result used when the mediation adapter returns no MediationResult. */
function refusalResultOf(opened, hop) {
  const receipt = opened && opened.receipt ? opened.receipt : null;
  return {
    decision: "deny",
    reasonCode: receipt && typeof receipt.reasonCode === "string" ? receipt.reasonCode : "mediation-refused",
    labelsInvolved: receipt && Array.isArray(receipt.labelsInvolved) ? receipt.labelsInvolved : [],
    intentId: receipt && typeof receipt.intentId === "string" ? receipt.intentId : hop.intentId,
  };
}

export async function startOriginA(options = {}) {
  const engine = options.engine ?? (typeof window !== "undefined" && window.__nsweb ? window.__nsweb.engine : null);
  const status = document.querySelector("#turn-status");
  const walletList = document.querySelector("#wallet-fields");
  const inspector = document.querySelector("#inspector");
  const timeline = document.querySelector("#turn-timeline");
  const decisionList = document.querySelector("#decision-list");
  const consentCard = document.querySelector("#consent-card");
  const consentLog = document.querySelector("#consent-log");
  const adapterStatus = document.querySelector("#adapter-status");
  const standingConsent = document.querySelector("#standing-consent");
  const runButton = document.querySelector("#run-turn");
  if (!status || !walletList || !inspector) return null;

  let declarations;
  try {
    const [fixtureManifest, wallet, relocation, policyDeclarations, links, siteManifest] = await Promise.all([
      getJson(new URL("manifest.json", FIXTURES)),
      getJson(new URL("origin-a-wallet.json", FIXTURES)),
      getJson(new URL("origin-b-relocation.json", FIXTURES)),
      getJson(new URL("policy-declarations.json", FIXTURES)),
      getJson(new URL("links.json", SITE_BASE)),
      getJson(new URL("agent-manifest.json", SITE_BASE)),
    ]);
    declarations = { fixtureManifest, wallet, relocation, policyDeclarations, links, siteManifest };
  } catch {
    status.dataset.state = "refused";
    status.textContent = "The declarations could not be loaded, so the single turn is refused.";
    return null;
  }
  const origin = new URL("./", import.meta.url).origin;
  renderWallet(walletList, walletRows(declarations.wallet));

  const consentRecords = [];
  let pendingHop = null;
  let pendingAnswer = null;
  let forceInteractiveConsent = false;
  let onConsentShown = null;

  function recordConsent(info, answer) {
    const record = {
      destination: info && typeof info.peerOrigin === "string" ? info.peerOrigin : "",
      fields: pendingHop ? pendingHop.fields.join(", ") : "",
      labels: pendingHop ? pendingHop.labels.join(", ") : "",
      answer,
    };
    consentRecords.push(record);
    renderConsentLog(consentLog, consentRecords);
    return record;
  }

  async function consentHook(info) {
    if (!forceInteractiveConsent && standingConsent && standingConsent.checked) {
      const record = recordConsent(info, "allow");
      renderConsentCard(consentCard, record, { interactive: false, remembered: true });
      return "always";
    }
    const preview = { destination: info && typeof info.peerOrigin === "string" ? info.peerOrigin : "", fields: "", labels: "", answer: "" };
    const hop = pendingHop;
    preview.fields = hop ? hop.fields.join(", ") : "";
    preview.labels = hop ? hop.labels.join(", ") : "";
    renderConsentCard(consentCard, preview, { interactive: true });
    if (typeof onConsentShown === "function") onConsentShown();
    const answer = await new Promise((resolve) => {
      pendingAnswer = resolve;
    });
    const record = recordConsent(info, answer);
    renderConsentCard(consentCard, record, { interactive: false });
    return answer;
  }

  if (consentCard) {
    consentCard.addEventListener("click", (event) => {
      const target = event.target;
      if (!target || typeof target.closest !== "function") return;
      const button = target.closest("button[data-consent-answer]");
      if (!button || typeof pendingAnswer !== "function") return;
      const answer = button.dataset.consentAnswer === "allow" ? "allow" : "decline";
      const resolve = pendingAnswer;
      pendingAnswer = null;
      resolve(answer);
    });
  }

  if (!engine || typeof engine !== "object") {
    status.dataset.state = "refused";
    status.textContent = "The assistant engine is unavailable, so the mediated single turn is refused.";
    return null;
  }

  let layer;
  try {
    layer = await installOriginALayer({
      engine,
      manifest: declarations.siteManifest,
      links: declarations.links,
      wallet: declarations.wallet,
      intentId: TURN_ID,
      hooks: {
        onConsent: consentHook,
        onActionConfirm: async () => false,
        onLinkRequired: async () => null,
      },
      storage: { localStorage: window.localStorage, sessionStorage: window.sessionStorage },
    });
  } catch {
    status.dataset.state = "refused";
    status.textContent = "The mediation layer could not be installed, so the single turn is refused.";
    return null;
  }

  const session = layer.keyLifecycle.session;
  adapterStatus.dataset.policySource = layer.policySource.reasonCode;
  adapterStatus.dataset.enforcement = layer.failClosed.enforcement ? "installed" : "refused";
  adapterStatus.dataset.consent = layer.consent.installed ? "installed" : "refused";
  adapterStatus.dataset.delegation = layer.delegation.installed ? "installed" : "refused";
  adapterStatus.dataset.failClosed = layer.failClosed.installed ? "installed" : "refused";
  adapterStatus.dataset.llmGuard = layer.llmGuard.installed ? "installed" : "refused";
  adapterStatus.dataset.keyLifecycle = layer.keyLifecycle.installed ? "installed" : "refused";
  adapterStatus.dataset.sessionExtractable = String(session.privateKey.extractable);
  adapterStatus.textContent = "Adapters installed: " + ADAPTER_NAMES.join(", ");
  setInspectorState(inspector, {
    turnId: TURN_ID,
    sessionPublicKey: session.publicKeyJwk,
    extractable: session.privateKey.extractable,
    state: "ready",
  });

  async function runTurn() {
    status.dataset.state = "running";
    status.textContent = "Running the mediated single turn…";
    setInspectorState(inspector, { state: "running" });
    const peer = layer.resolvePeerIdentity(declarations.links, {
      sourceOrigin: origin,
      network: declarations.wallet.network,
      reference: "relocation",
    });
    if (!peer.ok) {
      status.dataset.state = "refused";
      status.textContent = "The turn was refused: " + peer.reasonCode + ".";
      setInspectorState(inspector, { state: "refused" });
      return null;
    }
    let plan;
    try {
      plan = buildTurnPlan({
        wallet: declarations.wallet,
        relocation: declarations.relocation,
        policyDeclarations: declarations.policyDeclarations,
        origin,
        peerOrigin: peer.peer.origin,
        labelOrder: declarations.fixtureManifest.labelVocabulary,
      });
    } catch {
      status.dataset.state = "refused";
      status.textContent = "The turn was refused: the declarations could not shape a mediated request.";
      setInspectorState(inspector, { state: "refused" });
      return null;
    }
    const decisions = [];
    let previous = null;
    for (const hop of plan) {
      pendingHop = hop;
      const opened = layer.failClosed.open({
        operation: hop.operation,
        destinationOrigin: hop.destinationOrigin,
        action: hop.action,
        purpose: hop.purpose,
        labels: hop.labels,
        intentId: hop.intentId,
        payloadRef: hop.payloadRef,
      });
      const result = opened && opened.result ? opened.result : refusalResultOf(opened, hop);
      let consent = null;
      if (result.decision === "require_consent") {
        consent = await engine.requestConsent({
          kind: "network",
          peerOrigin: new URL(hop.destinationOrigin).host,
          peerLabel: hop.to,
          requestText: hop.title,
        });
      }
      const receipt = await issue(result, session.privateKey, { previous, now: Date.now() });
      if (receipt.signedReceipt) previous = receipt.signedReceipt;
      decisions.push({ hop, result, consent, receipt });
    }
    pendingHop = null;
    const view = turnView({ turnId: TURN_ID, decisions });
    renderTimeline(timeline, view);
    renderDecisionList(decisionList, view);
    const allowed = view.decisions.filter((row) => row.decision === "allow").length;
    const consented = view.decisions.filter((row) => row.decision === "require_consent").length;
    const denied = view.decisions.filter((row) => row.decision === "deny").length;
    status.dataset.state = "complete";
    status.textContent =
      "Single turn complete: " +
      view.decisions.length +
      " decisions (" +
      allowed +
      " allowed, " +
      consented +
      " require consent, " +
      denied +
      " denied).";
    setInspectorState(inspector, { state: "complete" });
    if (typeof window !== "undefined") window.__originA = { engine, layer, plan, decisions, view };
    return view;
  }

  async function runConsentFlow() {
    status.dataset.state = "running";
    status.textContent = "Running the cross-origin consent boundary…";
    setInspectorState(inspector, { state: "running" });
    inspector.dataset.flow = "consent";
    const peer = layer.resolvePeerIdentity(declarations.links, {
      sourceOrigin: origin,
      network: declarations.wallet.network,
      reference: "relocation",
    });
    if (!peer.ok) {
      status.dataset.state = "refused";
      status.textContent = "The cross-origin boundary was refused: " + peer.reasonCode + ".";
      setInspectorState(inspector, { state: "refused" });
      return null;
    }
    let plan;
    try {
      plan = buildTurnPlan({
        wallet: declarations.wallet,
        relocation: declarations.relocation,
        policyDeclarations: declarations.policyDeclarations,
        origin,
        peerOrigin: peer.peer.origin,
        labelOrder: declarations.fixtureManifest.labelVocabulary,
      });
    } catch {
      status.dataset.state = "refused";
      status.textContent = "The cross-origin boundary was refused: the declarations could not shape a request.";
      setInspectorState(inspector, { state: "refused" });
      return null;
    }
    const hops = buildConsentBoundaryPlan(plan);
    const hopById = new Map(hops.map((hop) => [hop.id, hop]));
    const composition = createBoundaryComposition();
    const events = [];
    const shown = [];
    let consentShown = false;
    forceInteractiveConsent = true;
    onConsentShown = () => {
      consentShown = true;
      events.push("consent-shown");
    };
    let boundary;
    try {
      boundary = await runConsentBoundary({
        hops,
        composition,
        requestConsent: (info) => engine.requestConsent(info),
        send: async () => {
          if (!consentShown) throw new Error("send before consent");
          return true;
        },
        onEvent: (event, detail) => {
          events.push(event);
          shown.push({ event, hopId: detail && detail.hopId ? detail.hopId : "" });
          if (event === "consent-requested") pendingHop = hopById.get(detail.hopId) || null;
        },
      });
    } finally {
      forceInteractiveConsent = false;
      onConsentShown = null;
      pendingHop = null;
    }
    const consentBeforeSend =
      events.includes("consent-shown") &&
      (boundary.sentCount === 0 || events.indexOf("consent-shown") < events.indexOf("send"));
    inspector.dataset.boundaryState = boundary.state;
    inspector.dataset.sentCount = String(boundary.sentCount);
    inspector.dataset.budgetRemoteCalls = String(boundary.remoteCalls);
    inspector.dataset.budgetReleased = String(boundary.budgetReleased);
    inspector.dataset.consentShownBeforeSend = String(consentBeforeSend);
    inspector.dataset.boundaryEvents = JSON.stringify(events);
    status.dataset.state = boundary.state === "complete" ? "complete" : "refused";
    status.textContent =
      boundary.state === "complete"
        ? "Cross-origin boundary complete: " + boundary.sentCount + " hop(s) sent after consent."
        : "The cross-origin turn stopped: consent declined and the remote budget released; nothing was sent.";
    setInspectorState(inspector, { state: boundary.state === "complete" ? "complete" : "refused" });
    if (typeof window !== "undefined") {
      window.__originA = { engine, layer, plan, hops, boundary, events, shown };
    }
    return boundary;
  }

  const flow = typeof location !== "undefined" ? new URLSearchParams(location.search).get("flow") : null;
  if (runButton) {
    runButton.addEventListener("click", () => {
      if (flow === "consent") runConsentFlow();
      else runTurn();
    });
  }
  if (flow === "consent") return runConsentFlow();
  return runTurn();
}
