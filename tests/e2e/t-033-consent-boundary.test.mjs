// E2E-SCN-04 — cross-origin boundary requiring consent in a real browser (spec S4 / T-033;
// plan.md:1835; CON-07 plan.md:184). The Origin A page is served over loopback HTTP and loaded in
// headless Chromium with the real page code; a small test-only in-page click driver presses the
// Declined button of the consent card, which exercises the same DOM click handler a visitor
// uses. The snapshot must show the destination and field names, never a value, and the refusal
// must stop the turn with zero sends and the remote budget released.
// Runner: node --test tests/e2e/t-033-consent-boundary.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  attrOf,
  dumpDom,
  findBrowser,
  innerOf,
  serveDir,
  textOf,
} from "./helpers/headless-browser.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ORIGIN_A = path.join(ROOT, "scenario", "origin-a");

const CLICK_SCRIPT = `
<script>
  (() => {
    const timer = setInterval(() => {
      const button = document.querySelector('#consent-card button[data-consent-answer="decline"]');
      if (!button) return;
      clearInterval(timer);
      document.querySelector('#consent-card').dataset.driverClicked = "true";
      button.click();
    }, 25);
  })();
</script>
`;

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
  return value ? value[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&") : null;
}

test("E2E-SCN-04: the consent surface shows destination and fields before anything is sent; declining stops the turn and releases the budget", async () => {
  const browser = findBrowser();
  assert.ok(browser, "a headless Chromium browser is required for the T-033 consent E2E");
  const served = await serveDir(ORIGIN_A, {
    transform({ path: relative, body }) {
      if (relative !== "/index.html") return undefined;
      const html = body.toString("utf8");
      return html.replace("</body>", CLICK_SCRIPT + "</body>");
    },
  });
  let dom;
  try {
    const dump = await dumpDom(browser, `${served.origin}/index.html?flow=consent`, {
      virtualTimeBudgetMs: 20000,
      timeoutSeconds: 90,
      requireMarker: 'data-boundary-state="refused"',
    });
    dom = dump.dom;
  } finally {
    await served.close();
  }

  // The page finished its cross-origin boundary flow through the real click handler.
  const statusTag = /<p id="turn-status"[^>]*>/.exec(dom);
  assert.ok(statusTag, "the turn status is rendered");
  assert.equal(attrFromTag(statusTag[0], "data-state"), "refused", "the refusal stopped the turn");
  const statusText = textOf(
    innerOf(dom, /<p id="turn-status"[^>]*>/, "</p>") || "",
  );
  assert.match(statusText, /stopped/i, "the status says the turn stopped");
  assert.match(statusText, /released/i, "the status says the budget was released");

  // The inspector records the consent-before-send order and zero sends.
  const inspectorTag = /<section id="inspector"[^>]*>/.exec(dom);
  assert.ok(inspectorTag, "the inspector is rendered");
  assert.equal(attrFromTag(inspectorTag[0], "data-flow"), "consent");
  assert.equal(attrFromTag(inspectorTag[0], "data-boundary-state"), "refused");
  assert.equal(attrFromTag(inspectorTag[0], "data-sent-count"), "0", "nothing was sent");
  assert.equal(attrFromTag(inspectorTag[0], "data-budget-remote-calls"), "0", "the remote budget is back to zero");
  assert.equal(attrFromTag(inspectorTag[0], "data-budget-released"), "true");
  assert.equal(attrFromTag(inspectorTag[0], "data-consent-shown-before-send"), "true");
  const events = JSON.parse(attrFromTag(inspectorTag[0], "data-boundary-events"));
  assert.ok(events.includes("consent-requested"), "the consent card was requested before any send");
  assert.ok(events.includes("consent-declined"), "the visitor declined");
  assert.ok(events.includes("budget-released"), "the decline released the budget");
  assert.ok(events.includes("turn-stopped"), "the decline stopped the turn");
  assert.equal(events.includes("send"), false, "no send event occurred");

  // The consent card and log show the destination, field names and label names -- never a value.
  const card = innerOf(dom, /<div id="consent-card"[^>]*>/, "</div>");
  assert.ok(card, "the consent card is rendered");
  const cardText = textOf(card);
  assert.ok(cardText.includes("agent-sovereignty-origin-b.pages.dev"), "the consent card shows the destination host");
  assert.ok(cardText.includes("move_date, household_size"), "the consent card shows the field names");
  assert.ok(cardText.includes("labels: internal"), "the consent card shows the label names");
  assert.ok(cardText.includes("decline"), "the consent card records the decline");
  const cardTag = /<div id="consent-card"[^>]*>/.exec(dom);
  assert.equal(attrFromTag(cardTag[0], "data-driver-clicked"), "true", "the Decline button was clicked in the page");

  const consentLog = innerOf(dom, /<ul id="consent-log"[^>]*>/, "</ul>");
  assert.ok(consentLog, "the consent log is rendered");
  const records = listItems(consentLog);
  assert.equal(records.length, 1, "the turn stopped after the declined consent");
  assert.equal(attrFromTag(records[0].tag, "data-consent-answer"), "decline");
  const recordText = textOf(records[0].inner);
  assert.ok(recordText.includes("destination agent-sovereignty-origin-b.pages.dev"));
  assert.ok(recordText.includes("fields: move_date, household_size"));
  assert.ok(recordText.includes("labels: internal"));

  // No protected value reaches the DOM snapshot.
  for (const marker of ["Synth Person", "2027-03-15", "+1-555-0100", "1990-01-01", "42000"]) {
    assert.equal(dom.includes(marker), false, `the consent flow DOM contains no protected value ${JSON.stringify(marker)}`);
  }
  assert.equal(dom.includes('"d":'), false, "no private JWK component appears in the DOM");
});
