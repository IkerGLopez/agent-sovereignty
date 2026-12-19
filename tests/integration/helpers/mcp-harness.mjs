// Offline harness for the T-032 serverless MCP peer (IT-MCP-01, IT-MCP-02, IT-CRY-06).
//
// It drives the Pages Function handler module directly with real `Request` objects: no network,
// no deployment, no dependency. The publisher root key pair is generated at runtime and never
// written to a file or committed. The single MCP tool is invoked through JSON-RPC 2.0 exactly as
// the browser runtime's `McpClient` invokes it (initialize -> tools/list -> tools/call).
import { biscuit } from "../../../core/attenuation/biscuit.js";
import { attenuateAuthorization, issueAuthorization, verifyAuthorization } from "../../../adapters/delegation/index.js";
import { verifyChain } from "../../../core/attenuation/index.js";
import {
  MCP_ACTION,
  MCP_PATH,
  MCP_PROTOCOL_VERSION,
  MCP_PURPOSE,
  MCP_TOOL_NAME,
  createMcpBackend,
  requestDigestOf,
} from "../../../scenario/origin-b/mcp-backend.js";

export const ORIGIN_A = "http://localhost:8181";
export const ORIGIN_B = "http://localhost:8082";
export const ORIGIN_C = "http://localhost:8083";
export const MCP_URL = ORIGIN_B + MCP_PATH;

export const ISSUER = ORIGIN_A;
export const KID = "agent-sovereignty-2026-12-12345678";
export const NOW = "2026-12-16T12:00:00Z";
export const EXP = "2026-12-17T12:00:00Z";
export const NBF = "2026-12-01T00:00:00Z";

export const PEER_A = Object.freeze({
  identity: ORIGIN_A + "/sovereign_wallet",
  origin: ORIGIN_A,
  network: "sovereign_wallet",
});
export const PEER_B = Object.freeze({
  identity: ORIGIN_B + "/relocation_service",
  origin: ORIGIN_B,
  network: "relocation_service",
});

export const BOOK_GRANT = Object.freeze({ origin: ORIGIN_B, action: MCP_ACTION, purpose: MCP_PURPOSE });
export const QUOTE_GRANT = Object.freeze({ origin: ORIGIN_B, action: "quote", purpose: MCP_PURPOSE });

export function freshRootKey() {
  const pair = new biscuit.KeyPair(biscuit.SignatureAlgorithm.Ed25519);
  return Object.freeze({
    privateKey: pair.getPrivateKey().toString(),
    publicKey: pair.getPublicKey().toString(),
  });
}

export function freshRevocationList(overrides = {}) {
  return Object.freeze({
    issuer: ISSUER,
    kid: KID,
    serial: 1,
    issued_at: NOW,
    next_update: "2026-12-16T13:00:00Z",
    ttl: "PT1H",
    entries: [],
    signature: "fixture-signature-not-verified-by-checkStatus",
    ...overrides,
  });
}

/** Base tool arguments for the single relocation booking tool (synthetic values only). */
export function bookingArguments(overrides = {}) {
  return Object.freeze({
    visit_date: "2027-03-15",
    destination_city: "Testville",
    ...overrides,
  });
}

/**
 * Mint one attenuated authorization for origin B's MCP tool. The authority grants both `book`
 * and `quote`; the single attenuation hop narrows it to `book` only (INV-8), so the token really
 * is attenuated before it reaches the independent validator.
 */
export function mintAttenuatedAuthorization(rootKey, { capabilityId, jti, requestDigest, action = MCP_ACTION, purpose = MCP_PURPOSE, origin = ORIGIN_B, exp = EXP, nbf = NBF, grants = [BOOK_GRANT, QUOTE_GRANT], narrowing = { grants: [BOOK_GRANT] } } = {}) {
  const issued = issueAuthorization({
    issuerKey: rootKey.privateKey,
    kid: KID,
    recipient: PEER_B,
    action,
    purpose,
    grants,
    exp,
    nbf,
    jti,
    requestDigest,
    capabilityId,
  });
  if (!issued.ok) throw new Error("fixture authorization could not be issued: " + JSON.stringify(issued));
  const attenuated = attenuateAuthorization(issued.authorization, {
    rootKey: rootKey.publicKey,
    from: PEER_A,
    to: PEER_B,
    narrowing,
    action,
    purpose,
  });
  if (!attenuated.ok) throw new Error("fixture authorization could not be attenuated: " + JSON.stringify(attenuated));
  const chain = verifyChain(attenuated.authorization, rootKey.publicKey);
  if (!chain.ok) throw new Error("fixture authorization does not verify: " + JSON.stringify(chain));
  return Object.freeze({
    authorization: attenuated.authorization,
    claims: chain.claims,
    requestDigest,
    capabilityId,
    jti,
    action,
    purpose,
    origin,
  });
}

export function createMcpFixture(options = {}) {
  const rootKey = options.rootKey ?? freshRootKey();
  const list = options.revocationList ?? freshRevocationList();
  const backend = createMcpBackend({
    rootPublicKey: rootKey.publicKey,
    issuer: ISSUER,
    revocationList: list,
    origin: ORIGIN_B,
    action: MCP_ACTION,
    purpose: MCP_PURPOSE,
    now: NOW,
    ...(options.backend ?? {}),
  });
  return { rootKey, list, backend };
}

let nextRpcId = 1;

/** POST one JSON-RPC message to the backend handler using a real Request object. */
export async function postRpc(backend, body) {
  const request = new Request(MCP_URL, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
  });
  const response = await backend.onRequestPost({ request });
  let json = null;
  const text = await response.text();
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { response, status: response.status, headers: response.headers, text, json };
}

export async function rpc(backend, method, params, { notification = false } = {}) {
  const body = { jsonrpc: "2.0", method, params: params ?? {} };
  if (!notification) body.id = nextRpcId++;
  return postRpc(backend, body);
}

/** Invoke the single MCP tool through tools/call and decode its JSON payload. */
export async function callTool(backend, toolArguments) {
  const reply = await rpc(backend, "tools/call", { name: MCP_TOOL_NAME, arguments: toolArguments });
  const result = reply.json?.result ?? null;
  const text = result?.content?.[0]?.text ?? "";
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }
  return {
    status: reply.status,
    json: reply.json,
    result,
    isError: result?.isError === true,
    text,
    payload,
  };
}

/** A valid tool call for one attenuated authorization over the given arguments. */
export function validCallArguments(authorization, overrides = {}) {
  return Object.freeze({ authorization, ...bookingArguments(overrides) });
}

export {
  MCP_ACTION,
  MCP_PATH,
  MCP_PROTOCOL_VERSION,
  MCP_PURPOSE,
  MCP_TOOL_NAME,
  requestDigestOf,
  verifyAuthorization,
};
