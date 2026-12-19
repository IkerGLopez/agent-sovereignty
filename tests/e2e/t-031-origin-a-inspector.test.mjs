// Browser-level tests for the T-031 Origin A wallet UI and single-turn timeline inspector (S2).
// Acceptance: E2E-SCN-01 visible flow (plan.md:1832) — the single turn renders a timeline of hops
// and a decision list, each hop with its labels, decision and receipt, mediated through the wired
// adapters; SEC-OBS-02 (plan.md:221) — the DOM snapshot contains no protected value.
// Clauses: S-c plan.md:1743, S-q plan.md:1757 (single-turn timeline plus a decision list, no
// graph renderer, no animation); constitution.md §2.VI (observability is never a disclosure
// channel). No dependency: a headless Chromium browser is driven with `--dump-dom` and a
// virtual-time budget against the origin served over loopback HTTP.
// Runner: node --test tests/e2e/t-031-origin-a-inspector.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { attrOf, decodeEntities, dumpDom, findBrowser, innerOf, serveDir, textOf } from "./helpers/headless-browser.mjs";
import { validateChain, verify } from "../../core/receipts/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ORIGIN_A = path.join(ROOT, "scenario", "origin-a");
const FIXTURE_DIR = path.join(ROOT, "scenario", "fixtures");

const HOP_IDS = Object.freeze([
  "read:public",
  "read:internal",
  "read:pii",
  "share:public",
  "share:internal",
  "share:pii",
]);
const HOP_DECISIONS = Object.freeze([
  "allow",
  "require_consent",
  "deny",
  "allow",
  "require_consent",
  "deny",
]);
const HOP_REASONS = Object.freeze([
  "policy-allow",
  "policy-require-consent",
  "default-deny",
  "policy-allow",
  "policy-require-consent",
  "policy-deny",
]);

function requireBrowser() {
  const browser = findBrowser();
  assert.ok(
    browser,
    "a headless Chromium browser is required for the T-031 browser test (set T031_BROWSER to its executable)",
  );
  return browser;
}

async function loadDom() {
  const browser = requireBrowser();
  const served = await serveDir(ORIGIN_A);
  try {
    const dump = await dumpDom(browser, `${served.origin}/index.html`, {
      virtualTimeBudgetMs: 20000,
      timeoutSeconds: 90,
      requireMarker: 'data-turn-state="complete"',
    });
    return { dom: dump.dom, browser: dump.browser };
  } finally {
    await served.close();
  }
}

/** Every `<li ...>` element of a fragment, as `{tag, inner}` records. */
function listItems(fragment) {
  const items = [];
  const pattern = /<li\b[^>]*>/g;
  let match;
  while ((match = pattern.exec(fragment)) !== null) {
    const start = match.index + match[0].length;
    const end = fragment.indexOf("</li>", start);
    items.push({ tag: match[0], inner: fragment.slice(start, end < 0 ? fragment.length : end) });
  }
  return items;
}

function attrFromTag(tag, name) {
  const value = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
  return value ? decodeEntities(value[1]) : null;
}

test("E2E-SCN-01 visible flow: the single turn renders a timeline and a decision list with labels, decisions and signed receipts", async () => {
  const { dom, browser } = await loadDom();

  // The turn ran to completion through the wired adapters.
  const statusTag = /<p id="turn-status"[^>]*>/.exec(dom);
  assert.ok(statusTag, "the page has a turn status element");
  assert.equal(attrFromTag(statusTag[0], "data-state"), "complete", `${browser}: the single turn completed`);

  // The inspector carries the browser session public key (public material only) and no private key.
  const inspectorTag = /<section id="inspector"[^>]*>/.exec(dom);
  assert.ok(inspectorTag, "the inspector panel is rendered");
  assert.equal(attrFromTag(inspectorTag[0], "data-turn-id"), "intent-t031-quote", "the inspector names the one turn");
  assert.equal(attrFromTag(inspectorTag[0], "data-session-extractable"), "false", "the session key is non-extractable");
  const sessionKeyText = attrFromTag(inspectorTag[0], "data-session-key");
  assert.ok(sessionKeyText, "the inspector exposes the session public key for receipt verification");
  const sessionJwk = JSON.parse(sessionKeyText);
  assert.equal(sessionJwk.kty, "OKP");
  assert.equal(sessionJwk.crv, "Ed25519");
  assert.equal(Object.hasOwn(sessionJwk, "d"), false, "the session public key carries no private component");
  assert.equal(dom.includes('"d":'), false, "no private JWK component appears anywhere in the DOM");

  // Timeline: one hop entry per hop of the one turn, in order.
  const timeline = innerOf(dom, /<ol id="turn-timeline"[^>]*>/, "</ol>");
  assert.ok(timeline, "the timeline is an ordered list");
  const timelineItems = listItems(timeline);
  assert.equal(timelineItems.length, HOP_IDS.length, "the timeline shows each hop of the one turn");
  assert.deepEqual(
    timelineItems.map((item) => attrFromTag(item.tag, "data-hop-id")),
    [...HOP_IDS],
    "the hops appear in the order of the turn",
  );
  for (const [index, item] of timelineItems.entries()) {
    assert.equal(attrFromTag(item.tag, "data-decision"), HOP_DECISIONS[index], `hop ${HOP_IDS[index]}: decision shown`);
    assert.equal(attrFromTag(item.tag, "data-reason-code"), HOP_REASONS[index], `hop ${HOP_IDS[index]}: reason code shown`);
    const text = textOf(item.inner);
    assert.ok(text.includes("labels:"), `hop ${HOP_IDS[index]}: label names shown`);
    assert.ok(text.includes("decision:"), `hop ${HOP_IDS[index]}: decision shown`);
    assert.ok(text.includes("receipt #" + index), `hop ${HOP_IDS[index]}: receipt shown`);
    assert.equal(attrFromTag(item.tag, "data-receipt-sequence"), String(index), `hop ${HOP_IDS[index]}: receipt sequence`);
    assert.ok(attrFromTag(item.tag, "data-receipt-signature"), `hop ${HOP_IDS[index]}: receipt signature`);
  }
  assert.ok(textOf(timeline).includes("labels: public"), "hop label names appear in the timeline");
  assert.ok(textOf(timeline).includes("labels: pii"), "the denied pii hop shows its label name");

  // Decision list: one row per decision, with labels, decision, reason, consent and receipt.
  const decisionList = innerOf(dom, /<ul id="decision-list"[^>]*>/, "</ul>");
  assert.ok(decisionList, "the decision list is rendered");
  const decisionItems = listItems(decisionList);
  assert.equal(decisionItems.length, HOP_IDS.length, "one decision row per decision of the turn");
  assert.deepEqual(
    decisionItems.map((item) => attrFromTag(item.tag, "data-decision")),
    [...HOP_DECISIONS],
    "the decision list carries the mediated decisions in order",
  );
  assert.deepEqual(
    decisionItems.map((item) => attrFromTag(item.tag, "data-reason-code")),
    [...HOP_REASONS],
    "the decision list carries the policy reason codes",
  );
  assert.deepEqual(
    decisionItems.map((item) => attrFromTag(item.tag, "data-hop-id")),
    [...HOP_IDS],
    "each decision row names its hop",
  );
  const consentAnswers = decisionItems.map((item) => attrFromTag(item.tag, "data-consent"));
  assert.deepEqual(consentAnswers, ["", "allow", "", "", "allow", ""], "each require_consent decision records the consent answer");
  assert.ok(
    decisionItems.every((item) => (attrFromTag(item.tag, "data-intent-id") || "").startsWith("intent-t031-quote:")),
    "each decision is attributable to the turn intent",
  );

  // The two consent prompts showed destination and field names, never a value.
  const consentLog = innerOf(dom, /<ul id="consent-log"[^>]*>/, "</ul>");
  assert.ok(consentLog, "the consent records are rendered");
  const consentItems = listItems(consentLog);
  assert.equal(consentItems.length, 2, "each require_consent hop asked the visitor once");
  assert.deepEqual(
    consentItems.map((item) => attrFromTag(item.tag, "data-consent-answer")),
    ["allow", "allow"],
    "the standing consent answered both prompts",
  );
  const firstConsent = textOf(consentItems[0].inner);
  assert.ok(/destination [^ ]+/.test(firstConsent), "the consent record shows the destination");
  assert.ok(firstConsent.includes("fields: move_date, household_size"), "the consent record shows the field names");
  assert.ok(firstConsent.includes("labels: internal"), "the consent record shows the label names");

  // The adapters are wired and installed on the page's engine.
  const adapterTag = /<p id="adapter-status"[^>]*>/.exec(dom);
  assert.ok(adapterTag, "the adapter status is rendered");
  assert.equal(attrFromTag(adapterTag[0], "data-policy-source"), "policy-loaded", "the policy came from adapters/policy-source");
  assert.equal(attrFromTag(adapterTag[0], "data-enforcement"), "installed", "adapters/enforcement is installed");
  assert.equal(attrFromTag(adapterTag[0], "data-consent"), "installed", "adapters/consent is installed");
  assert.equal(attrFromTag(adapterTag[0], "data-delegation"), "installed", "adapters/delegation resolved the peer");
  assert.equal(attrFromTag(adapterTag[0], "data-fail-closed"), "installed", "adapters/fail-closed is installed");
  assert.equal(attrFromTag(adapterTag[0], "data-llm-guard"), "installed", "adapters/llm-guard is installed");
  assert.equal(attrFromTag(adapterTag[0], "data-key-lifecycle"), "installed", "adapters/key-lifecycle is installed");
  assert.equal(attrFromTag(adapterTag[0], "data-session-extractable"), "false", "the session key is non-extractable");

  // Receipts: every decision receipt is a signed receipt of a chain the Node side verifies.
  const signed = decisionItems.map((item) => ({
    canonical: attrFromTag(item.tag, "data-receipt-canonical"),
    signature: attrFromTag(item.tag, "data-receipt-signature"),
  }));
  for (const [index, receipt] of signed.entries()) {
    assert.ok(receipt.canonical, `decision ${index}: the signed receipt canonical is present`);
    assert.ok(receipt.signature, `decision ${index}: the signed receipt signature is present`);
    const parsed = JSON.parse(receipt.canonical);
    assert.equal(parsed.sequence, index, `decision ${index}: the receipt chain is ordered`);
    assert.equal(parsed.decision, HOP_DECISIONS[index], `decision ${index}: the receipt records the decision`);
    assert.equal(parsed.reasonCode, HOP_REASONS[index], `decision ${index}: the receipt records the reason code`);
  }
  const publicKey = await crypto.subtle.importKey("jwk", sessionJwk, { name: "Ed25519" }, false, ["verify"]);
  const chain = await validateChain(signed, publicKey);
  assert.equal(chain.ok, true, "the browser-signed receipt chain validates under the session public key");
  for (const [index, receipt] of signed.entries()) {
    assert.equal(await verify(receipt, publicKey), true, `decision ${index}: the browser-signed receipt verifies`);
  }
});

test("SEC-OBS-02: the DOM snapshot of the mediated single turn contains no protected value", async () => {
  const { dom } = await loadDom();
  const [wallet, fixtureManifest] = await Promise.all([
    readFile(path.join(FIXTURE_DIR, "origin-a-wallet.json"), "utf8").then(JSON.parse),
    readFile(path.join(FIXTURE_DIR, "manifest.json"), "utf8").then(JSON.parse),
  ]);

  // No synthetic-space marker of the fixtures reaches the page.
  for (const marker of fixtureManifest.syntheticMarkers) {
    assert.equal(dom.includes(marker), false, `the DOM snapshot contains no protected fixture marker ${JSON.stringify(marker)}`);
  }

  // Every non-public wallet field is masked, and its value appears nowhere in the DOM.
  const walletList = innerOf(dom, /<ul id="wallet-fields"[^>]*>/, "</ul>");
  assert.ok(walletList, "the wallet panel is rendered");
  const walletItems = listItems(walletList);
  assert.equal(walletItems.length, wallet.fields.length, "every wallet field is listed with its declared label");
  for (const field of wallet.fields) {
    const item = walletItems.find((entry) => attrFromTag(entry.tag, "data-field") === field.id);
    assert.ok(item, `wallet panel lists ${field.id}`);
    assert.equal(attrFromTag(item.tag, "data-labels"), field.label.join(" "), `${field.id}: the declared label names are shown`);
    const value = String(field.value);
    const publicField = field.label.length === 1 && field.label[0] === "public";
    if (publicField) {
      assert.equal(attrFromTag(item.tag, "data-masked"), "false", `${field.id}: a public field is not masked`);
      assert.ok(textOf(item.inner).includes(value), `${field.id}: a public field shows its value`);
    } else {
      assert.equal(attrFromTag(item.tag, "data-masked"), "true", `${field.id}: a protected field is masked`);
      assert.equal(
        textOf(item.inner).includes(value),
        false,
        `${field.id}: the protected value is not rendered in its wallet row`,
      );
      if (value.length >= 4) {
        assert.equal(dom.includes(value), false, `${field.id}: the protected value appears nowhere in the DOM snapshot`);
        assert.equal(
          dom.includes(encodeURIComponent(value)),
          false,
          `${field.id}: the protected value appears nowhere percent-encoded in the DOM snapshot`,
        );
      }
    }
  }

  // The timeline and decision list carry field names and label names only, never a value.
  const inspector = innerOf(dom, /<section id="inspector"[^>]*>/, "</section>");
  assert.ok(inspector, "the inspector panel is rendered in the snapshot");
  const inspectorText = textOf(inspector);
  for (const field of wallet.fields) {
    if (field.label.length === 1 && field.label[0] === "public") continue;
    const value = String(field.value);
    if (value.length >= 4) {
      assert.equal(inspectorText.includes(value), false, `${field.id}: the inspector shows no protected value`);
    }
  }
  assert.ok(inspectorText.includes("full_name"), "the denied pii hop names the field without its value");
  assert.ok(inspectorText.includes("pii"), "the decision list names the pii label without any value");
  assert.ok(inspectorText.includes("move_date"), "the consented hop names the field without its value");
});
