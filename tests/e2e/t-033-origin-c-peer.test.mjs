// Origin C page smoke test in a real browser (spec S4 / T-033): the transport peer page loads
// its hosted declarations, renders the public transport fields with the protected one masked,
// shows the denied onward flow from Origin C's own published policy and keeps the assistant
// mount (CON-11).
// Runner: node --test tests/e2e/t-033-origin-c-peer.test.mjs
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
const ORIGIN_C = path.join(ROOT, "scenario", "origin-c");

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

test("Origin C page renders the transport peer from its declarations and the denied onward flow", async () => {
  const browser = findBrowser();
  assert.ok(browser, "a headless Chromium browser is required for the T-033 Origin C page test");
  const served = await serveDir(ORIGIN_C);
  let dom;
  try {
    const dump = await dumpDom(browser, `${served.origin}/index.html`, {
      virtualTimeBudgetMs: 20000,
      timeoutSeconds: 90,
      requireMarker: 'data-page-state="ready"',
    });
    dom = dump.dom;
  } finally {
    await served.close();
  }

  assert.ok(dom.includes('id="assistant-status"'), "the assistant mount is preserved (CON-11)");
  const pageTag = /<body[^>]*>/.exec(dom);
  assert.ok(pageTag, "the page body is present");
  assert.equal(attrFromTag(pageTag[0], "data-page-state"), "ready");

  // Transport fields: public rendered, internal masked, no protected value in the DOM.
  const fields = innerOf(dom, /<ul id="transport-fields"[^>]*>/, "</ul>");
  assert.ok(fields, "the transport fields list is rendered");
  const fieldItems = listItems(fields);
  assert.equal(fieldItems.length, 7, "all seven transport fields are listed");
  const publicRow = fieldItems.find((item) => attrFromTag(item.tag, "data-field") === "quote_eur");
  assert.ok(publicRow, "quote_eur is listed");
  assert.equal(attrFromTag(publicRow.tag, "data-masked"), "false");
  assert.ok(textOf(publicRow.inner).includes("320"));
  const protectedRow = fieldItems.find((item) => attrFromTag(item.tag, "data-field") === "availability_note");
  assert.ok(protectedRow, "availability_note is listed");
  assert.equal(attrFromTag(protectedRow.tag, "data-masked"), "true");
  assert.equal(dom.includes("two crews available in Testville"), false, "the internal value never reaches the DOM");

  // The denied onward flow: Origin C's policy allows public destination_city, denies internal household_size.
  const onward = innerOf(dom, /<ul id="onward-decisions"[^>]*>/, "</ul>");
  assert.ok(onward, "the onward decision list is rendered");
  const onwardItems = listItems(onward);
  assert.ok(onwardItems.length >= 2);
  const byField = new Map(onwardItems.map((item) => [attrFromTag(item.tag, "data-field"), item]));
  assert.equal(attrFromTag(byField.get("destination_city").tag, "data-decision"), "allow");
  assert.equal(attrFromTag(byField.get("household_size").tag, "data-decision"), "deny");
  assert.equal(attrFromTag(byField.get("household_size").tag, "data-reason-code"), "default-deny");

  // The adapters are installed from the hosted origin-c layer.
  const adapterTag = /<p id="adapter-status"[^>]*>/.exec(dom);
  assert.ok(adapterTag, "adapter status is rendered");
  for (const key of [
    "data-policy-source",
    "data-enforcement",
    "data-consent",
    "data-delegation",
    "data-fail-closed",
    "data-llm-guard",
    "data-key-lifecycle",
  ]) {
    assert.equal(attrFromTag(adapterTag[0], key), key === "data-policy-source" ? "policy-loaded" : "installed", key);
  }
});
