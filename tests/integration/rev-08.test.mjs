// IT-REV-08 — revocation list authenticated update across two injected fetch implementations
// (spec S9 / T-018). Catalogue: IT-REV-08 (plan.md:1849) conditional fetch (`ETag` /
// `If-None-Match`), the document's `ttl`/`next_update` before HTTP cache headers, in the browser
// verifier and the MCP backend. Contracts: docs/contracts.md row `KeyLifecycle` (INV-23), §5;
// docs/decisions.md D-T014-1. Offline in Node with two injected fetchers — one shaped like a
// browser `fetch` (response carries `url`, `headers.get`, `json()`) and one shaped like a Worker
// `fetch` (real `Response` objects); no network, no dependency.
// The real browser and backend execution of IT-REV-08 lands with T-032 / T-035.
// Runner: node --test tests/integration/rev-08.test.mjs (Node 22 built-in).
import test from "node:test";
import assert from "node:assert/strict";

import { WELL_KNOWN_REVOCATION_LIST_PATH } from "../../core/crypto/trust-model.js";
import {
  fetchRevocationList,
  signRevocationList,
} from "../../core/revocation/index.js";

const ISSUER = "https://issuer.example";
const T0_MS = Date.parse("2026-12-16T12:00:00.000Z");
const T0 = new Date(T0_MS).toISOString();
const KID = "agent-sovereignty-2026-12-0123abcd";
// HTTP cache headers would still consider the list fresh for a day; the document's ttl wins.
const CACHE_CONTROL = "max-age=86400";
const iso = (ms) => new Date(ms).toISOString();

let keysPromise;
function keys() {
  keysPromise ??= (async () => {
    const a = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    const b = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    return { a, b };
  })();
  return keysPromise;
}

async function signList(k, overrides = {}) {
  return signRevocationList({
    issuer: ISSUER,
    kid: KID,
    serial: 2,
    issuedAt: iso(T0_MS - 60_000),
    nextUpdate: iso(T0_MS + 3_600_000),
    ttl: "PT1H",
    entries: [],
    issuerKey: k.a.privateKey,
    ...overrides,
  });
}

/** Shared static-file server state: one ETag, one document, call and download counters. */
function createServer() {
  return {
    etag: '"v1"',
    doc: null,
    cacheControl: CACHE_CONTROL,
    calls: 0,
    downloads: 0,
    requests: [],
    errorStatus: null,
    throwNext: null,
    nonJsonNext: false,
  };
}

function respond(server, url, init) {
  server.calls += 1;
  const inm = init?.headers?.["If-None-Match"] ?? null;
  server.requests.push({ url, ifNoneMatch: inm });
  if (server.throwNext !== null) {
    const message = server.throwNext;
    server.throwNext = null;
    throw new TypeError(message);
  }
  if (server.errorStatus !== null) {
    return { status: server.errorStatus, bodyText: JSON.stringify(server.doc), etag: server.etag };
  }
  if (server.nonJsonNext) {
    server.nonJsonNext = false;
    return { status: 200, bodyText: "<html>error</html>", etag: server.etag };
  }
  if (typeof inm === "string" && inm === server.etag) {
    return { status: 304, bodyText: null, etag: server.etag };
  }
  server.downloads += 1;
  return { status: 200, bodyText: JSON.stringify(server.doc), etag: server.etag };
}

function replyHeaders(server, reply) {
  const headers = new Headers({ "Cache-Control": server.cacheControl });
  if (reply.etag) headers.set("ETag", reply.etag);
  if (reply.status === 200) headers.set("Content-Type", "application/json");
  return headers;
}

/** Browser-shaped fetch: W3C Response-like, `url` present, `json()` throws on a non-JSON body. */
function browserFetch(server) {
  return async (url, init) => {
    const reply = respond(server, url, init);
    return {
      status: reply.status,
      ok: reply.status >= 200 && reply.status < 300,
      url,
      headers: replyHeaders(server, reply),
      async json() {
        if (reply.bodyText === null) throw new SyntaxError("unexpected end of body");
        return JSON.parse(reply.bodyText);
      },
      async text() {
        return reply.bodyText ?? "";
      },
    };
  };
}

/** Worker-shaped fetch: real `Response` objects (empty `url`, `Headers`, `json()`). */
function workerFetch(server) {
  return async (url, init) => {
    const reply = respond(server, url, init);
    const headers = replyHeaders(server, reply);
    if (reply.status === 304) return new Response(null, { status: 304, headers });
    return new Response(reply.bodyText, { status: reply.status, headers });
  };
}

const pick = (outcome) =>
  outcome.ok
    ? { ok: true, serial: outcome.list.serial, etag: outcome.etag, notModified: outcome.notModified }
    : { ok: false, reasonCode: outcome.reasonCode };

/** Runs the same IT-REV-08 scenario against one injected fetch implementation. */
async function runScenario(makeFetch, k) {
  const server = createServer();
  server.doc = await signList(k, { serial: 2 });
  const fetchImpl = makeFetch(server);
  const pinnedKeys = new Map([[KID, k.a.publicKey]]);
  const base = { origin: ISSUER, fetchImpl, pinnedKeys, now: T0 };
  const outcomes = [];

  // (a) first fetch: no cache, no conditional header.
  const first = await fetchRevocationList({ ...base, lastSerial: 0 });
  outcomes.push(pick(first));
  const etag = first.etag;
  const cached = first.list;

  // (b) conditional fetch with a matching ETag: 304, cached list reused, nothing re-downloaded.
  const second = await fetchRevocationList({ ...base, lastSerial: 2, etag, cached });
  outcomes.push(pick(second));

  // (c) cached list past its own ttl although HTTP headers say max-age=86400: the fetcher
  // requests, the 304 is re-validated and refused stale.
  const staleNow = iso(T0_MS + 3_660_000 + 1);
  const third = await fetchRevocationList({ ...base, now: staleNow, lastSerial: 2, etag, cached });
  outcomes.push(pick(third));

  // (d) rotated document with a new ETag: the conditional request refetches and re-validates.
  server.etag = '"v2"';
  server.doc = await signList(k, { serial: 3 });
  const fourth = await fetchRevocationList({ ...base, lastSerial: 2, etag, cached });
  outcomes.push(pick(fourth));

  // (e) 200 carrying a list signed by another key: signature re-validated → refused.
  server.etag = '"v3"';
  server.doc = await signList(k, { serial: 4, issuerKey: k.b.privateKey });
  const fifth = await fetchRevocationList({
    ...base,
    lastSerial: 3,
    etag: fourth.etag,
    cached: fourth.list,
  });
  outcomes.push(pick(fifth));

  // (f) an error body carrying a valid list is never accepted.
  server.errorStatus = 500;
  server.doc = await signList(k, { serial: 5 });
  const sixth = await fetchRevocationList({
    ...base,
    lastSerial: 3,
    etag: '"v9"',
    cached: fourth.list,
  });
  outcomes.push(pick(sixth));
  server.errorStatus = null;

  // (g) network failure → refusal.
  server.throwNext = "network down";
  const seventh = await fetchRevocationList({
    ...base,
    lastSerial: 3,
    etag: '"v9"',
    cached: fourth.list,
  });
  outcomes.push(pick(seventh));

  // (h) non-JSON body → refusal.
  server.nonJsonNext = true;
  const eighth = await fetchRevocationList({
    ...base,
    lastSerial: 3,
    etag: '"v9"',
    cached: fourth.list,
  });
  outcomes.push(pick(eighth));

  return { outcomes, server, first, second, third, fourth };
}

test("IT-REV-08 conditional fetch, document ttl before HTTP cache headers, and refetch decisions match in a browser-shaped and a Worker-shaped fetch", async () => {
  const k = await keys();

  const browser = await runScenario(browserFetch, k);
  const worker = await runScenario(workerFetch, k);

  const expected = [
    { ok: true, serial: 2, etag: '"v1"', notModified: false }, // (a) first fetch
    { ok: true, serial: 2, etag: '"v1"', notModified: true }, // (b) 304 reuses the cached list
    { ok: false, reasonCode: "list-stale" }, // (c) document ttl past, HTTP headers ignored
    { ok: true, serial: 3, etag: '"v2"', notModified: false }, // (d) refetch and re-validate
    { ok: false, reasonCode: "list-signature-invalid" }, // (e) wrong signer
    { ok: false, reasonCode: "list-unreachable" }, // (f) error body
    { ok: false, reasonCode: "list-unreachable" }, // (g) network failure
    { ok: false, reasonCode: "list-malformed" }, // (h) non-JSON body
  ];

  for (const [name, run] of [["browser", browser], ["worker", worker]]) {
    assert.deepEqual(run.outcomes, expected, name + " outcomes");

    // Requests hit the well-known path on the issuing origin.
    assert.equal(run.server.calls, 8, name + " fetch calls");
    assert.deepEqual(
      run.server.requests.map((request) => request.url),
      Array.from({ length: 8 }, () => ISSUER + WELL_KNOWN_REVOCATION_LIST_PATH),
      name + " request urls",
    );

    // (a) first fetch is unconditional; (b) revalidates with If-None-Match and re-downloads
    // nothing; (c) still requests the origin despite fresh HTTP cache headers.
    assert.equal(run.server.requests[0].ifNoneMatch, null);
    assert.equal(run.server.requests[1].ifNoneMatch, '"v1"');
    assert.equal(run.server.requests[2].ifNoneMatch, '"v1"');

    // 304 on (b) and (c): only (a), (d) and (e) downloaded a body, so the ETag match and the
    // stale-TTL path both re-downloaded nothing.
    assert.equal(run.server.downloads, 3, name + " body downloads");

    // A 304 reuses the cached list object itself; a matching ETag returns the cached document.
    assert.equal(run.second.notModified, true);
    assert.equal(run.second.list, run.first.list);
    assert.equal(run.first.notModified, false);
    assert.equal(run.fourth.notModified, false);
    assert.equal(run.fourth.list.serial, 3);
    assert.equal(run.fourth.etag, '"v2"');

    // The document's ttl (1 h) is what refused (c), not the day-long Cache-Control header.
    assert.equal(run.server.cacheControl, "max-age=86400");
    assert.equal(run.third.ok, false);
    assert.equal(run.third.reasonCode, "list-stale");
  }

  // Both fetchers reach the same decision for the same list and clock.
  assert.deepEqual(browser.outcomes, worker.outcomes);
  assert.equal(browser.server.calls, worker.server.calls);
  assert.equal(browser.server.downloads, worker.server.downloads);
});
