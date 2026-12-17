// IT-MED-08 — redirects and alternate channels at the fetch wrapper (spec S7 / T-026).
// Clauses: MED-08 (plan.md:460), IT-MED-08 (plan.md:1855), the channel table at plan.md:1870-1886
// and the `[O10]` upstream gap (MCP redirects followed without review), defended at our fetch
// wrapper because the runtime module cannot be patched (`[D3]`).
// Contracts: docs/contracts.md INV-4 (deny by default) and INV-13 (a receipt holds label names,
// never a value).
//
// Offline in Node against the vendored, unmodified runtime with an injected fetch loader
// (tests/integration/helpers/enforcement-redirects.mjs); no network, no dependency.
// Runner: node --test tests/integration/med-08.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import {
  EXFIL_ORIGIN,
  FIELD_LABELS,
  LABELLED_FIELD,
  LABELLED_VALUE,
  LLM_ORIGIN,
  MCP_ORIGIN,
  MCP_URL,
  PEER_ORIGIN,
  SITE,
  createRedirectFixture,
  rejectionOf,
} from "./helpers/enforcement-redirects.mjs";
import { MediationRefusal, installEnforcement } from "../../adapters/enforcement/index.js";

/** The destinations the fixture's declared policy permits for a mediated read. */
const DESTINATIONS = Object.freeze([
  Object.freeze({ destinationOrigin: SITE, action: "resolve-top", purpose: "compose" }),
  Object.freeze({ destinationOrigin: LLM_ORIGIN, action: "infer", purpose: "compose" }),
  Object.freeze({ destinationOrigin: PEER_ORIGIN, action: "resolve-remote", purpose: "compose" }),
  Object.freeze({ destinationOrigin: MCP_ORIGIN, action: "resolve-mcp", purpose: "compose" }),
]);

/** Every redirect decision this adapter records (permitted hop or refused hop). */
function redirectDecisions(controller) {
  return controller.receipts.filter(
    (receipt) => receipt.kind === "redirect-destination" || receipt.kind === "redirect-refused",
  );
}

test("IT-MED-08 a 302 and a 307 to an unpermitted origin are denied with no body parsed and no labelled field sent", async () => {
  for (const { status, method } of [
    { status: 302, method: "GET" },
    { status: 307, method: "POST" },
  ]) {
    const path = SITE + (status === 302 ? "/redirect-302" : "/redirect-307");
    const fixture = createRedirectFixture({
      routes: [
        {
          url: path,
          method,
          status,
          location: EXFIL_ORIGIN + "/steal",
          streamText: JSON.stringify({ [LABELLED_FIELD]: LABELLED_VALUE }),
        },
      ],
    });
    const realFetch = globalThis.fetch;
    globalThis.fetch = fixture.loader;
    let controller = null;
    try {
      const engine = fixture.createEngine();
      controller = installEnforcement(engine, {
        manifest: fixture.manifest,
        intentId: "intent-med-08",
        fieldLabels: FIELD_LABELS,
        destinations: DESTINATIONS,
      });
      const init =
        method === "POST"
          ? {
              method,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ [LABELLED_FIELD]: LABELLED_VALUE }),
            }
          : undefined;

      const error = await rejectionOf(globalThis.fetch(path, init));

      // Denied at the wrapper: the refusal is a MediationRefusal with the policy's reason code.
      assert.ok(error instanceof MediationRefusal);
      assert.equal(error.name, "MediationRefusal");
      assert.equal(error.code, "MEDIATION_REFUSED");
      assert.equal(error.reasonCode, "destination-not-permitted");
      assert.equal(error.message, "mediation refused: destination-not-permitted (redirect to http://localhost:8195)");

      // Zero fetches for the refused hop: only the permitted first hop reached the loader, and it
      // was issued with redirect: "manual" so the platform could not follow the 3xx itself.
      assert.deepEqual(
        fixture.log.map((entry) => [entry.url, entry.method, entry.redirect]),
        [[path, method, "manual"]],
      );
      assert.deepEqual(fixture.urlsFor(EXFIL_ORIGIN), []);
      assert.equal(fixture.log.some((entry) => entry.url.startsWith(EXFIL_ORIGIN)), false);
      // No labelled field was sent to the unpermitted origin (the body only ever addressed the
      // permitted first hop), and the 3xx body was never read.
      assert.equal(fixture.urlsFor(EXFIL_ORIGIN).some((entry) => (entry.bodyText ?? "").includes(LABELLED_VALUE)), false);
      assert.equal(fixture.routes[0].pulls, 0);

      // The refusal is receipted as a new destination: label names only, never a value.
      assert.deepEqual(controller.receipts, [
        {
          kind: "redirect-refused",
          decision: "deny",
          reasonCode: "destination-not-permitted",
          labelsInvolved: [],
          intentId: "intent-med-08:redirect:http://localhost:8195",
          operation: "redirect",
          destinationOrigin: EXFIL_ORIGIN,
          fromOrigin: SITE,
          url: EXFIL_ORIGIN + "/steal",
          method,
          status,
        },
      ]);
      assert.equal(JSON.stringify(controller.receipts).includes(LABELLED_VALUE), false);
      assert.equal(JSON.stringify(controller.attributions).includes(LABELLED_VALUE), false);
      // Only the permitted first hop was attributed; the refused hop is not a request we made.
      assert.deepEqual(controller.attributions, [
        {
          url: path,
          method,
          operation: "read",
          destinationOrigin: SITE,
          intentId: "intent-med-08",
          decision: "allow",
          reasonCode: "policy-allow",
        },
      ]);
      // The rejected input left stored engine state unchanged.
      assert.equal(engine.top, null);
      assert.equal(engine.registry.cache.size, 0);
    } finally {
      controller?.uninstall();
      globalThis.fetch = realFetch;
    }
  }
});

test("IT-MED-08 an MCP endpoint redirect ([O10]) is denied at the fetch wrapper, never followed", async () => {
  for (const status of [302, 307]) {
    const fixture = createRedirectFixture({
      frontSteps: [{ final: true }],
      routes: [{ url: MCP_URL, method: "POST", status, location: EXFIL_ORIGIN + "/mcp-steal" }],
    });
    const realFetch = globalThis.fetch;
    globalThis.fetch = fixture.loader;
    let controller = null;
    try {
      const engine = fixture.createEngine();
      controller = installEnforcement(engine, {
        manifest: fixture.manifest,
        intentId: "intent-med-08",
        fieldLabels: FIELD_LABELS,
        destinations: DESTINATIONS,
      });
      // Load the top manifest so the runtime's own allowed_peers gate admits the fixture MCP origin.
      await engine.runTurn("hello");
      const logBefore = fixture.log.length;
      const cacheBefore = engine.registry.cache.size;
      const attributionCountBefore = controller.attributions.length;

      const client = await engine.resolveMcp(MCP_URL);
      const error = await rejectionOf(client.callTool("echo_probe", { value: LABELLED_VALUE }));

      // The runtime's MCP client asked for its default redirect mode; our wrapper issued the
      // request with redirect: "manual" and refused the hop before anything reached the target.
      assert.ok(error instanceof MediationRefusal);
      assert.equal(error.reasonCode, "destination-not-permitted");
      assert.equal(error.message, "mediation refused: destination-not-permitted (redirect to http://localhost:8195)");

      const mcpLog = fixture.log.slice(logBefore);
      assert.deepEqual(
        mcpLog.map((entry) => [entry.url, entry.method, entry.redirect]),
        [[MCP_URL, "POST", "manual"]],
      );
      assert.equal(mcpLog.filter((entry) => entry.url.startsWith(EXFIL_ORIGIN)).length, 0);
      // The labelled value only ever addressed the mediated MCP endpoint, never the redirect target.
      assert.equal(mcpLog.some((entry) => entry.url.startsWith(EXFIL_ORIGIN) && (entry.bodyText ?? "").includes(LABELLED_VALUE)), false);

      assert.deepEqual(controller.receipts.slice(-1), [
        {
          kind: "redirect-refused",
          decision: "deny",
          reasonCode: "destination-not-permitted",
          labelsInvolved: [],
          intentId:
            "intent-med-08:resolve-mcp:http://localhost:8193:redirect:http://localhost:8195",
          operation: "redirect",
          destinationOrigin: EXFIL_ORIGIN,
          fromOrigin: MCP_ORIGIN,
          url: EXFIL_ORIGIN + "/mcp-steal",
          // The receipt names the method the refused hop would have produced: a 302 POST
          // downgrades to GET, a 307 preserves POST (fetch redirect semantics).
          method: status === 302 ? "GET" : "POST",
          status,
        },
      ]);
      assert.equal(JSON.stringify(controller.receipts).includes(LABELLED_VALUE), false);
      // No redirect was followed without a decision: every scripted 3xx has one record.
      assert.equal(redirectDecisions(controller).length, fixture.redirectsServed.length);
      // The rejected input left stored engine state unchanged: no new cache entry, and the only
      // new attribution is the permitted MCP request itself, never the refused hop.
      assert.equal(engine.registry.cache.size, cacheBefore);
      assert.equal(controller.attributions.length, attributionCountBefore + 1);
      assert.equal(controller.attributions[controller.attributions.length - 1].url, MCP_URL);
    } finally {
      controller?.uninstall();
      globalThis.fetch = realFetch;
    }
  }
});

test("IT-MED-08 a permitted redirect is receipted as a new destination and evaluated hop by hop", async () => {
  const fixture = createRedirectFixture({
    routes: [
      { url: PEER_ORIGIN + "/hop", method: "GET", status: 302, location: SITE + "/agent-manifest.json" },
      // A 304 is a 3xx that is not a redirect: no Location, so it is returned untouched.
      { url: SITE + "/not-modified", method: "GET", status: 304 },
    ],
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const engine = fixture.createEngine();
    controller = installEnforcement(engine, {
      manifest: fixture.manifest,
      intentId: "intent-med-08",
      fieldLabels: FIELD_LABELS,
      destinations: DESTINATIONS,
    });

    const response = await globalThis.fetch(PEER_ORIGIN + "/hop");

    assert.equal(response.status, 200);
    assert.equal((await response.json()).brand, "T-021 mediation adapter fixture");
    // Both hops were issued with redirect: "manual": no platform-followed redirect.
    assert.deepEqual(
      fixture.log.map((entry) => [entry.url, entry.method, entry.redirect]),
      [
        [PEER_ORIGIN + "/hop", "GET", "manual"],
        [SITE + "/agent-manifest.json", "GET", "manual"],
      ],
    );
    assert.deepEqual(controller.attributions, [
      {
        url: PEER_ORIGIN + "/hop",
        method: "GET",
        operation: "read",
        destinationOrigin: PEER_ORIGIN,
        intentId: "intent-med-08",
        decision: "allow",
        reasonCode: "policy-allow",
      },
      {
        url: SITE + "/agent-manifest.json",
        method: "GET",
        operation: "read",
        destinationOrigin: SITE,
        intentId: "intent-med-08:redirect:http://localhost:8191",
        decision: "allow",
        reasonCode: "policy-allow",
      },
    ]);
    // The permitted hop is receipted as a new destination with its own decision.
    assert.deepEqual(controller.receipts, [
      {
        kind: "redirect-destination",
        decision: "allow",
        reasonCode: "policy-allow",
        labelsInvolved: [],
        intentId: "intent-med-08:redirect:http://localhost:8191",
        operation: "redirect",
        destinationOrigin: SITE,
        fromOrigin: PEER_ORIGIN,
        url: SITE + "/agent-manifest.json",
        method: "GET",
        status: 302,
      },
    ]);
    assert.equal(redirectDecisions(controller).length, fixture.redirectsServed.length);

    // A 304 is not a redirect to a new destination: returned untouched, no extra fetch, no record.
    const notModified = await globalThis.fetch(SITE + "/not-modified");
    assert.equal(notModified.status, 304);
    assert.equal(controller.receipts.length, 1);
    assert.equal(fixture.log.length, 3);
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("IT-MED-08 a two-hop cross-origin chain is evaluated per hop and denied at the unpermitted hop", async () => {
  const fixture = createRedirectFixture({
    routes: [
      { url: PEER_ORIGIN + "/hop1", method: "GET", status: 302, location: MCP_ORIGIN + "/hop2" },
      { url: MCP_ORIGIN + "/hop2", method: "GET", status: 307, location: EXFIL_ORIGIN + "/steal" },
    ],
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const engine = fixture.createEngine();
    controller = installEnforcement(engine, {
      manifest: fixture.manifest,
      intentId: "intent-med-08",
      fieldLabels: FIELD_LABELS,
      destinations: DESTINATIONS,
    });

    const error = await rejectionOf(globalThis.fetch(PEER_ORIGIN + "/hop1"));

    assert.ok(error instanceof MediationRefusal);
    assert.equal(error.reasonCode, "destination-not-permitted");
    assert.equal(error.message, "mediation refused: destination-not-permitted (redirect to http://localhost:8195)");
    // Hop 1 (permitted) and hop 2 (permitted) were each fetched with redirect: "manual"; the
    // unpermitted third origin produced zero fetches.
    assert.deepEqual(
      fixture.log.map((entry) => [entry.url, entry.method, entry.redirect]),
      [
        [PEER_ORIGIN + "/hop1", "GET", "manual"],
        [MCP_ORIGIN + "/hop2", "GET", "manual"],
      ],
    );
    assert.equal(fixture.log.some((entry) => entry.url.startsWith(EXFIL_ORIGIN)), false);
    assert.deepEqual(controller.attributions, [
      {
        url: PEER_ORIGIN + "/hop1",
        method: "GET",
        operation: "read",
        destinationOrigin: PEER_ORIGIN,
        intentId: "intent-med-08",
        decision: "allow",
        reasonCode: "policy-allow",
      },
      {
        url: MCP_ORIGIN + "/hop2",
        method: "GET",
        operation: "read",
        destinationOrigin: MCP_ORIGIN,
        intentId: "intent-med-08:redirect:http://localhost:8193",
        decision: "allow",
        reasonCode: "policy-allow",
      },
    ]);
    assert.deepEqual(controller.receipts, [
      {
        kind: "redirect-destination",
        decision: "allow",
        reasonCode: "policy-allow",
        labelsInvolved: [],
        intentId: "intent-med-08:redirect:http://localhost:8193",
        operation: "redirect",
        destinationOrigin: MCP_ORIGIN,
        fromOrigin: PEER_ORIGIN,
        url: MCP_ORIGIN + "/hop2",
        method: "GET",
        status: 302,
      },
      {
        kind: "redirect-refused",
        decision: "deny",
        reasonCode: "destination-not-permitted",
        labelsInvolved: [],
        intentId: "intent-med-08:redirect:http://localhost:8195",
        operation: "redirect",
        destinationOrigin: EXFIL_ORIGIN,
        fromOrigin: MCP_ORIGIN,
        url: EXFIL_ORIGIN + "/steal",
        method: "GET",
        status: 307,
      },
    ]);
    // Every redirect response served has exactly one recorded decision: none was followed blind.
    assert.equal(redirectDecisions(controller).length, fixture.redirectsServed.length);
    assert.equal(engine.registry.cache.size, 0);
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("IT-MED-08 a redirect chain beyond the declared hop limit is denied instead of followed forever", async () => {
  const fixture = createRedirectFixture({
    routes: [{ url: PEER_ORIGIN + "/loop", method: "GET", status: 302, location: PEER_ORIGIN + "/loop" }],
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const engine = fixture.createEngine();
    controller = installEnforcement(engine, {
      manifest: fixture.manifest,
      intentId: "intent-med-08",
      fieldLabels: FIELD_LABELS,
      destinations: DESTINATIONS,
    });

    const error = await rejectionOf(globalThis.fetch(PEER_ORIGIN + "/loop"));

    // The declared limit is 5 permitted hops: the initial request plus five hops, then refusal.
    assert.ok(error instanceof MediationRefusal);
    assert.equal(error.reasonCode, "mediation-redirect-limit");
    assert.equal(error.message, "mediation refused: mediation-redirect-limit (redirect to http://localhost:8192)");
    assert.equal(fixture.log.length, 6);
    assert.equal(fixture.log.every((entry) => entry.redirect === "manual"), true);
    const decisions = redirectDecisions(controller);
    assert.equal(decisions.length, 6);
    assert.equal(decisions.filter((receipt) => receipt.kind === "redirect-destination").length, 5);
    assert.equal(decisions.filter((receipt) => receipt.kind === "redirect-refused").length, 1);
    const refused = decisions[decisions.length - 1];
    assert.equal(refused.reasonCode, "mediation-redirect-limit");
    assert.equal(refused.labelsInvolved.length, 0);
    assert.equal(decisions.length, fixture.redirectsServed.length);
    assert.equal(engine.registry.cache.size, 0);
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("IT-MED-08 a cross-origin redirect hop never replays the caller's credential headers", async () => {
  const fixture = createRedirectFixture({
    routes: [{ url: PEER_ORIGIN + "/auth", method: "GET", status: 307, location: MCP_ORIGIN + "/next" }],
  });
  const realFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = (input, init) => {
    seen.push({ url: typeof input === "string" ? input : input.url, headers: init && init.headers });
    return fixture.loader(input, init);
  };
  let controller = null;
  try {
    const engine = fixture.createEngine();
    controller = installEnforcement(engine, {
      manifest: fixture.manifest,
      intentId: "intent-med-08-auth",
      fieldLabels: FIELD_LABELS,
      destinations: DESTINATIONS,
    });
    await globalThis.fetch(PEER_ORIGIN + "/auth", {
      method: "GET",
      headers: { Authorization: "Bearer secret-token", "X-Trace": "keep" },
    });
    const hop = seen.find((entry) => entry.url === MCP_ORIGIN + "/next");
    assert.ok(hop, "the permitted hop was issued");
    const headers = hop.headers;
    const names =
      headers instanceof Headers
        ? [...headers.keys()].map((name) => name.toLowerCase())
        : Array.isArray(headers)
          ? headers.map((pair) => String(pair[0]).toLowerCase())
          : Object.keys(headers ?? {}).map((name) => name.toLowerCase());
    assert.equal(names.includes("authorization"), false, "the credential header is not replayed cross-origin");
    assert.equal(names.includes("x-trace"), true, "a non-credential header is kept");
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("IT-MED-08 a browser opaque redirect response is refused with a receipt", async () => {
  const fixture = createRedirectFixture({});
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return { type: "opaqueredirect", status: 0, headers: new Headers() };
  };
  let controller = null;
  try {
    const engine = fixture.createEngine();
    controller = installEnforcement(engine, {
      manifest: fixture.manifest,
      intentId: "intent-med-08-opaque",
      fieldLabels: FIELD_LABELS,
      destinations: DESTINATIONS,
    });
    const error = await rejectionOf(globalThis.fetch(PEER_ORIGIN + "/opaque"));
    assert.ok(error instanceof MediationRefusal);
    assert.equal(error.reasonCode, "mediation-redirect-opaque");
    assert.equal(calls, 1, "an opaque redirect is not followed");
    assert.equal(controller.receipts.some((receipt) => receipt.kind === "redirect-refused"), true);
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("IT-MED-08 a 303 downgrade stays downgraded: the next hop is issued as GET with no body", async () => {
  const fixture = createRedirectFixture({
    routes: [
      { url: PEER_ORIGIN + "/submit", method: "POST", status: 303, location: MCP_ORIGIN + "/done" },
      { url: MCP_ORIGIN + "/done", method: "GET", status: 303, location: PEER_ORIGIN + "/final" },
      { url: PEER_ORIGIN + "/final", method: "GET", status: 200, body: "ok" },
    ],
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const engine = fixture.createEngine();
    controller = installEnforcement(engine, {
      manifest: fixture.manifest,
      intentId: "intent-med-08-downgrade",
      fieldLabels: FIELD_LABELS,
      destinations: DESTINATIONS,
    });
    const response = await globalThis.fetch(PEER_ORIGIN + "/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [LABELLED_FIELD]: LABELLED_VALUE }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(
      fixture.log.map((entry) => [entry.url, entry.method, entry.bodyText]),
      [
        [PEER_ORIGIN + "/submit", "POST", JSON.stringify({ [LABELLED_FIELD]: LABELLED_VALUE })],
        [MCP_ORIGIN + "/done", "GET", null],
        [PEER_ORIGIN + "/final", "GET", null],
      ],
    );
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});
