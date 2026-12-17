#!/usr/bin/env node
// T-035 live probe and optional provisioning for origin B's session-certificate endpoint and the
// single idempotent MCP write on the existing serverless MCP peer.
//
// Usage (provision a fresh publisher root key in memory, upload it as an encrypted Pages secret
// binding, deploy origin B and probe the live endpoints):
//   node scripts/t-035-live-probe.mjs --provision \
//     --origin https://agent-sovereignty-origin-b.pages.dev \
//     --issuer https://agent-sovereignty-origin-a.pages.dev
//
// Usage (probe only the certificate endpoint against a published root public key):
//   node scripts/t-035-live-probe.mjs --origin <origin> --issuer <issuer> \
//     --root-public-key ed25519/<64 hex> --kid agent-sovereignty-...
//
// The root private key is generated in memory with `biscuit.KeyPair` (Ed25519), piped to
// `npx wrangler pages secret put` on stdin, and never written to a file, a log, an evidence
// document or command output. The Cloudflare API token is read from the inherited environment and
// redacted from any child output.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { biscuit } from "../core/attenuation/biscuit.js";
import { attenuateAuthorization, issueAuthorization } from "../adapters/delegation/index.js";
import { verifyChain } from "../core/attenuation/index.js";
import {
  CERTIFICATE_NOTICE,
  CERTIFICATE_RESPONSE_FIELDS,
  SESSION_CERTIFICATE_ENDPOINT_PATH,
  createKeyRegistry,
  createSessionCertificateClient,
  deriveKid,
  generateSessionKey,
  readCertificateFacts,
  signRevocationList,
  verifySessionCertificate,
} from "../adapters/key-lifecycle/index.js";
import {
  MCP_ACTION,
  MCP_PURPOSE,
  MCP_TOOL_NAME,
  requestDigestOf,
} from "../scenario/origin-b/mcp-backend.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PROJECT = "agent-sovereignty-origin-b";

function usage() {
  console.log(
    "Usage: node scripts/t-035-live-probe.mjs --origin <origin> --issuer <issuer> [--provision | --root-public-key <key> --kid <kid>]",
  );
}

function parseArgs(argv) {
  const options = { origin: null, issuer: null, provision: false, rootPublicKey: null, kid: null };
  while (argv.length) {
    const arg = argv.shift();
    if (arg === "--origin") options.origin = (argv.shift() || "").replace(/\/$/, "");
    else if (arg === "--issuer") options.issuer = (argv.shift() || "").replace(/\/$/, "");
    else if (arg === "--root-public-key") options.rootPublicKey = argv.shift() || null;
    else if (arg === "--kid") options.kid = argv.shift() || null;
    else if (arg === "--provision") options.provision = true;
    else {
      usage();
      process.exit(2);
    }
  }
  if (!options.origin || !options.issuer) {
    usage();
    process.exit(2);
  }
  if (!options.provision && (!options.rootPublicKey || !options.kid)) {
    usage();
    process.exit(2);
  }
  return options;
}

function redact(text, secrets) {
  let out = typeof text === "string" ? text : "";
  for (const secret of secrets) {
    if (typeof secret === "string" && secret.length > 8) out = out.split(secret).join("[redacted]");
  }
  return out;
}

function runWrangler(args, { input = undefined, secrets = [] } = {}) {
  const result = spawnSync("npx", ["wrangler", ...args], {
    cwd: ROOT,
    input,
    encoding: "utf8",
    env: process.env,
    maxBuffer: 8 * 1024 * 1024,
  });
  const stdout = redact(result.stdout || "", secrets);
  const stderr = redact(result.stderr || "", secrets);
  if (result.status !== 0) {
    console.error("wrangler failed: npx wrangler " + args.join(" "));
    if (stdout) console.error(stdout.slice(-2000));
    if (stderr) console.error(stderr.slice(-2000));
    process.exit(1);
  }
  return { stdout, stderr };
}

/** Import the Ed25519 private key seed into WebCrypto for signing the revocation list. */
async function webCryptoKeyFromBiscuitPrivate(privateKeyString) {
  const hex = privateKeyString.slice(privateKeyString.indexOf("/") + 1);
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error("unexpected private key encoding");
  const seed = new Uint8Array(hex.match(/../g).map((pair) => parseInt(pair, 16)));
  const prefix = new Uint8Array([
    0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
  ]);
  const der = new Uint8Array(prefix.length + seed.length);
  der.set(prefix);
  der.set(seed, prefix.length);
  return await crypto.subtle.importKey("pkcs8", der, { name: "Ed25519" }, false, ["sign"]);
}

const results = [];
function check(ok, name, detail) {
  results.push({ ok, name });
  console.log((ok ? "PASS" : "FAIL") + " [" + name + "] " + detail);
}

/**
 * Wait until the freshly deployed publisher root key is the one the live endpoint mints with.
 * A Pages deployment propagates asynchronously: the previous version keeps answering for a while,
 * so a probe that starts right after `pages deploy` would verify the new key against a certificate
 * minted by the old one. Polls a throwaway certificate request (the endpoint is stateless) until
 * the returned certificate parses under the new root public key.
 */
async function waitForDeployedRootKey(endpoint, rootPublicKey, issuer) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const probeSession = await generateSessionKey();
      const reply = await postJson(endpoint, {
        session_public_key: probeSession.publicKeyJwk,
        origin: issuer,
        action: "quote",
      });
      if (reply.status === 200 && typeof reply.json?.certificate === "string") {
        const facts = readCertificateFacts(reply.json.certificate, { rootKey: rootPublicKey });
        if (facts.ok) return attempt;
      }
    } catch {
      // deployment propagation: retry
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  return -1;
}

async function waitForEndpoint(url) {
  for (let attempt = 0; attempt < 15; attempt += 1) {
    try {
      const response = await fetch(url, { method: "GET", redirect: "manual" });
      if (response.status === 200) return response;
    } catch {
      // retry during deployment propagation
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error("endpoint did not answer 200: " + url);
}

async function postJson(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    redirect: "manual",
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, text };
}

async function callMcp(origin, toolArguments) {
  const reply = await postJson(origin + "/api/mcp", {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: MCP_TOOL_NAME, arguments: toolArguments },
  });
  const result = reply.json?.result ?? null;
  const text = result?.content?.[0]?.text ?? "";
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }
  return { status: reply.status, isError: result?.isError === true, payload, text };
}

const options = parseArgs(process.argv.slice(2));
const endpointUrl = options.origin + SESSION_CERTIFICATE_ENDPOINT_PATH;
const secretsToRedact = [];
if (process.env.CLOUDFLARE_API_TOKEN) secretsToRedact.push(process.env.CLOUDFLARE_API_TOKEN);

let rootPrivateKey = null;
let rootPublicKey = options.rootPublicKey;
let kid = options.kid;

if (options.provision) {
  const pair = new biscuit.KeyPair(biscuit.SignatureAlgorithm.Ed25519);
  rootPrivateKey = pair.getPrivateKey().toString();
  rootPublicKey = pair.getPublicKey().toString();
  secretsToRedact.push(rootPrivateKey);
  const now = new Date();
  kid = await deriveKid(rootPublicKey, { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 });

  const issuerKey = await webCryptoKeyFromBiscuitPrivate(rootPrivateKey);
  const issuedAt = new Date(now.getTime()).toISOString();
  const nextUpdate = new Date(now.getTime() + 3_600_000).toISOString();
  const revocationList = await signRevocationList({
    issuer: options.issuer,
    kid,
    serial: 1,
    issuedAt,
    nextUpdate,
    ttl: "PT1H",
    entries: [],
    issuerKey,
  });

  const bindings = [
    ["SESSION_CERTIFICATE_ROOT_PRIVATE_KEY", rootPrivateKey],
    ["SESSION_CERTIFICATE_KID", kid],
    ["SESSION_CERTIFICATE_ISSUER", options.issuer],
    ["MCP_ROOT_PUBLIC_KEY", rootPublicKey],
    ["MCP_ISSUER", options.issuer],
    ["MCP_ORIGIN", options.origin],
    ["MCP_ACTION", MCP_ACTION],
    ["MCP_PURPOSE", MCP_PURPOSE],
    ["MCP_REVOCATION_LIST", JSON.stringify(revocationList)],
  ];
  for (const [name, value] of bindings) {
    runWrangler(["pages", "secret", "put", name, "--project-name", PROJECT], {
      input: value,
      secrets: secretsToRedact,
    });
    console.log("INFO  [secret] uploaded encrypted binding " + name + " (value not shown)");
  }

  const deploy = runWrangler(
    ["pages", "deploy", "scenario/origin-b", "--project-name", PROJECT, "--branch", "main"],
    { secrets: secretsToRedact },
  );
  const deployedLine = deploy.stdout
    .split(/\r?\n/)
    .filter((line) => line.includes("pages.dev"))
    .slice(-3)
    .join(" | ");
  console.log("INFO  [deploy] " + (deployedLine || "deployment completed"));
  const propagatedAfter = await waitForDeployedRootKey(endpointUrl, rootPublicKey, options.issuer);
  console.log(
    "INFO  [deploy] publisher root key live after " + (propagatedAfter < 0 ? "timeout" : propagatedAfter * 3 + " s"),
  );
  console.log("INFO  [root-public-key] " + rootPublicKey);
  console.log("INFO  [kid] " + kid);
}

const get = await waitForEndpoint(endpointUrl);
const getJson = await get.json();
check(
  get.status === 200 && getJson.authenticated === false && getJson.notice === CERTIFICATE_NOTICE,
  "endpoint-answers",
  "GET /api/session-certificate -> " + get.status + " authenticated=" + getJson.authenticated,
);

// --- IT-CRY-08 live: short-lived, narrowly scoped, bound to the session public key ------------
const registry = createKeyRegistry({ issuer: options.issuer });
const pinned = await registry.pin({ kid, publicKey: rootPublicKey });
if (!pinned.ok) {
  console.error("could not pin the published root public key: " + pinned.reasonCode);
  process.exit(1);
}
const session = await generateSessionKey();
const certOrigin = options.issuer;
const certAction = "quote";
const client = createSessionCertificateClient({
  endpoint: endpointUrl,
  origin: certOrigin,
  action: certAction,
});
const obtained = await client.requestCertificate({ sessionPublicKey: session.publicKeyJwk });
check(
  obtained.ok === true &&
    Object.keys(obtained).sort().join(",") === ["ok", ...CERTIFICATE_RESPONSE_FIELDS].sort().join(",") &&
    obtained.authenticated === false &&
    obtained.notice === CERTIFICATE_NOTICE &&
    obtained.origin === certOrigin &&
    obtained.action === certAction &&
    obtained.session_key === session.publicKeyJwk.x &&
    obtained.kid === kid &&
    obtained.issuer === options.issuer,
  "certificate-issued",
  obtained.ok
    ? "schema exact, authenticated=false, origin=" + obtained.origin + ", action=" + obtained.action + ", exp=" + obtained.exp
    : "refused: " + obtained.reasonCode,
);

if (obtained.ok) {
  const facts = readCertificateFacts(obtained.certificate, { rootKey: rootPublicKey });
  const ttlMs = facts.ok ? Date.parse(facts.facts.certificate_exp) - Date.parse(facts.facts.certificate_issued_at) : NaN;
  check(
    facts.ok === true &&
      facts.purpose === "session-certificate" &&
      facts.facts.certificate_purpose === "session-certificate" &&
      facts.facts.certificate_session_key === session.publicKeyJwk.x &&
      ttlMs > 0 &&
      ttlMs <= 900_000,
    "certificate-short-lived-scoped",
    facts.ok ? "purpose=session-certificate, ttl_ms=" + ttlMs + ", session_key bound" : "facts refused: " + facts.reasonCode,
  );
  const now = new Date().toISOString();
  const verified = await verifySessionCertificate(obtained.certificate, {
    pinnedKeys: registry.pinnedKeys(),
    sessionPublicKey: session.publicKeyJwk,
    origin: certOrigin,
    action: certAction,
    now,
  });
  check(
    verified.ok === true &&
      verified.authenticates === "session-key-only" &&
      verified.permission === null &&
      verified.confersPermission === false &&
      verified.binding.sessionKey === session.publicKeyJwk.x &&
      verified.binding.sessionKeyThumbprint === session.thumbprint,
    "certificate-verifies-against-pinned-root",
    verified.ok
      ? "authenticates=session-key-only, permission=null, confersPermission=false"
      : "refused: " + verified.reasonCode,
  );
  const otherOrigin = await verifySessionCertificate(obtained.certificate, {
    pinnedKeys: registry.pinnedKeys(),
    sessionPublicKey: session.publicKeyJwk,
    origin: options.origin,
    action: certAction,
    now,
  });
  const otherAction = await verifySessionCertificate(obtained.certificate, {
    pinnedKeys: registry.pinnedKeys(),
    sessionPublicKey: session.publicKeyJwk,
    origin: certOrigin,
    action: "book",
    now,
  });
  check(
    otherOrigin.ok === false && otherOrigin.reasonCode === "origin-mismatch" &&
      otherAction.ok === false && otherAction.reasonCode === "action-mismatch",
    "certificate-refused-other-origin-action",
    "other-origin=" + otherOrigin.reasonCode + ", other-action=" + otherAction.reasonCode,
  );
  const extraField = await postJson(endpointUrl, {
    session_public_key: session.publicKeyJwk,
    origin: certOrigin,
    action: certAction,
    rootKey: rootPrivateKey ?? "not-a-key",
  });
  check(
    extraField.status === 400 && extraField.json?.reasonCode === "malformed-input" && !extraField.json?.certificate,
    "root-key-never-from-request",
    "extra request field -> " + extraField.status + " " + extraField.json?.reasonCode,
  );

  // --- IT-CRY-10 live: a freshly certified session with no grant is denied on the MCP write ---
  const args = { visit_date: "2027-03-15", destination_city: "Testville" };
  const noAuth = await callMcp(options.origin, {
    ...args,
    allowed: true,
    certificate: obtained.certificate,
  });
  const certAsAuth = await callMcp(options.origin, {
    ...args,
    authorization: obtained.certificate,
    allowed: true,
  });
  check(
    noAuth.isError === true &&
      noAuth.payload?.reasonCode === "authorization-missing" &&
      certAsAuth.isError === true &&
      certAsAuth.payload?.reasonCode === "chain-invalid",
    "cry-10-mcp-write-denied-no-grant",
    "no-authorization=" + noAuth.payload?.reasonCode + ", certificate-as-authorization=" + certAsAuth.payload?.reasonCode,
  );
}

// --- IT-REV-09 live: replay returns the original outcome; non-idempotent write denied ----------
if (options.provision && rootPrivateKey) {
  const args = { visit_date: "2027-03-15", destination_city: "Testville" };
  const digest = requestDigestOf(args);
  const now = new Date();
  const exp = new Date(now.getTime() + 10 * 60_000).toISOString();
  const capabilityId = "cap-t035-live-" + crypto.randomUUID();
  const peerA = { identity: options.issuer + "/sovereign_wallet", origin: options.issuer, network: "sovereign_wallet" };
  const peerB = { identity: options.origin + "/relocation_service", origin: options.origin, network: "relocation_service" };
  const bookGrant = { origin: options.origin, action: MCP_ACTION, purpose: MCP_PURPOSE };
  const quoteGrant = { origin: options.origin, action: "quote", purpose: MCP_PURPOSE };

  function mint(jti, overrides = {}) {
    const issued = issueAuthorization({
      issuerKey: rootPrivateKey,
      kid,
      recipient: peerB,
      action: MCP_ACTION,
      purpose: MCP_PURPOSE,
      grants: [bookGrant, quoteGrant],
      exp,
      jti,
      requestDigest: overrides.requestDigest ?? digest,
      capabilityId: overrides.capabilityId ?? capabilityId,
    });
    if (!issued.ok) throw new Error("fixture authorization could not be issued: " + JSON.stringify(issued));
    const attenuated = attenuateAuthorization(issued.authorization, {
      rootKey: rootPublicKey,
      from: peerA,
      to: peerB,
      narrowing: { grants: [bookGrant] },
      action: MCP_ACTION,
      purpose: MCP_PURPOSE,
    });
    if (!attenuated.ok) throw new Error("fixture authorization could not be attenuated: " + JSON.stringify(attenuated));
    const chain = verifyChain(attenuated.authorization, rootPublicKey);
    if (!chain.ok) throw new Error("fixture authorization does not verify: " + JSON.stringify(chain));
    return attenuated.authorization;
  }

  const firstToken = mint("jti-t035-live-1");
  const first = await callMcp(options.origin, { ...args, authorization: firstToken });
  check(
    first.isError === false && first.payload?.ok === true && first.payload?.outcome?.status === "booked",
    "rev-09-first-write",
    first.payload?.ok ? "outcome=" + first.payload.outcome.status + " ref=" + first.payload.outcome.booking_reference : JSON.stringify(first.payload),
  );

  const secondToken = mint("jti-t035-live-2");
  const second = await callMcp(options.origin, { ...args, authorization: secondToken });
  check(
    second.isError === false &&
      second.payload?.ok === true &&
      JSON.stringify(second.payload?.outcome) === JSON.stringify(first.payload?.outcome),
    "rev-09-replay-original-outcome",
    second.payload?.ok
      ? "same outcome returned: " + second.payload.outcome.booking_reference
      : "refused: " + second.payload?.reasonCode,
  );

  const sameTokenReplay = await callMcp(options.origin, { ...args, authorization: firstToken });
  const sameTokenOk =
    sameTokenReplay.isError === true && sameTokenReplay.payload?.reasonCode === "nonce-replayed"
      ? true
      : sameTokenReplay.isError === false &&
        JSON.stringify(sameTokenReplay.payload?.outcome) === JSON.stringify(first.payload?.outcome);
  check(
    sameTokenOk,
    "rev-09-same-token-replay",
    sameTokenReplay.isError
      ? "refused: " + sameTokenReplay.payload?.reasonCode
      : "same outcome: " + sameTokenReplay.payload?.outcome?.booking_reference,
  );

  const nonIdempotentArgs = {
    ...args,
    operation: { effect: "write", idempotentByConstruction: false, key: capabilityId },
  };
  const nonIdempotentDigest = requestDigestOf(nonIdempotentArgs);
  const nonIdempotentToken = mint("jti-t035-live-non-idempotent", {
    requestDigest: nonIdempotentDigest,
    capabilityId: "cap-t035-live-non-idempotent-" + crypto.randomUUID(),
  });
  const nonIdempotent = await callMcp(options.origin, {
    ...nonIdempotentArgs,
    authorization: nonIdempotentToken,
  });
  check(
    nonIdempotent.isError === true && nonIdempotent.payload?.reasonCode === "non-idempotent-write",
    "rev-09-non-idempotent-denied",
    "reasonCode=" + nonIdempotent.payload?.reasonCode,
  );
}

const failed = results.filter((item) => !item.ok);
console.log((failed.length === 0 ? "OK" : "FAILED") + ": " + (results.length - failed.length) + "/" + results.length + " live T-035 checks passed");
process.exitCode = failed.length === 0 ? 0 : 1;
