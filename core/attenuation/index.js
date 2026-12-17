// core/attenuation/index.js — the attenuation operator, offline chain verification and the
// separate status predicate (task T-013, spec S4; docs/contracts.md row `Capability`, INV-8,
// INV-9, INV-10, and §5 of the trust model frozen by T-012).
//
// A capability (authorization) is one Biscuit token (`TOKEN_FORMAT` of core/crypto/trust-model.js,
// D-T009-2; no second format). Its Datalog facts carry:
//   authority block  capability_id("<128-bit identifier>")      the revocation identifier
//                    binding("<claim>", "<value>")              kid, origin, action, purpose,
//                                                               exp, jti, request_digest, [nbf]
//                    grant("<origin>", "<action>", "<purpose>") the permitted set
//   hop block i      hop(i, "<sha256 hex of block sources 0..i-1>")   the chain link
//                    narrowing("<origin>", "<action>", "<purpose>")  the narrowed permitted set
//                    expires("<iso instant>")                        optional, earlier `exp`
// Fact names are snake_case because Biscuit Datalog identifiers cannot contain a hyphen.
//
// Nothing here signs a receipt: the refusal record of `attenuate` is a recordable plain record
// for T-015 (`core/receipts`), which is not imported. No network, no clock: `status` takes `now`
// explicitly, `verifyChain` reads none. Every export is total and returns a frozen result: a
// refusal object, never a throw.
//
// No Node-only API: the digests are computed by core/attenuation/digest.js and the Biscuit wasm
// instance is not loaded here. The environment binds it — the Node entry
// core/attenuation/biscuit.js on import, or `instantiateBiscuit(glue, bytes)` from
// core/attenuation/biscuit-core.js in a browser or Worker — and every export that needs the
// library checks the bound instance before it reads its input.
import {
  CLOCK_SKEW_SECONDS,
  OPTIONAL_AUTHORIZATION_CLAIMS,
  REQUIRED_AUTHORIZATION_CLAIMS,
  SIGNATURE_ENCODING,
  TOKEN_FORMAT,
  TRUST_MODEL_REASON_CODES,
} from "../crypto/trust-model.js";
import { getBiscuit } from "./biscuit-core.js";
import { fromBase64Url, sha256, toBase64Url, toHex, utf8Decode, utf8Encode } from "./digest.js";

/**
 * Every reason code this module returns. `chain-invalid` is the trust model's own code
 * (docs/contracts.md §5.7); `widening-refused` is distinct from it and from every other code,
 * so a refusal to widen is never mistaken for a broken chain (INV-8, PT-ATT-03).
 * @type {Readonly<Record<string, string>>}
 */
export const ATTENUATION_REASON_CODES = Object.freeze({
  WIDENING_REFUSED: "widening-refused",
  CHAIN_INVALID: "chain-invalid",
  MALFORMED_INPUT: "malformed-input",
  BINDING_MISSING: "binding-missing",
  BINDING_INVALID: "binding-invalid",
  CAPABILITY_ID_MISSING: "capability-id-missing",
  CAPABILITY_ID_INVALID: "capability-id-invalid",
});

// Static coherence guard: only `chain-invalid` may coincide with a reserved trust-model code.
for (const code of Object.values(ATTENUATION_REASON_CODES)) {
  if (code !== ATTENUATION_REASON_CODES.CHAIN_INVALID && TRUST_MODEL_REASON_CODES.includes(code)) {
    throw new Error("core/attenuation: reason code collides with a trust-model code: " + code);
  }
}

const REASONS = ATTENUATION_REASON_CODES;

/** Claim name -> binding fact key (`requestDigest` -> `request_digest`), from the frozen lists. */
function claimFactKey(claim) {
  return claim.replace(/[A-Z]/g, (letter) => "_" + letter.toLowerCase());
}

const REQUIRED_FACT_KEYS = Object.freeze(REQUIRED_AUTHORIZATION_CLAIMS.map(claimFactKey));
const OPTIONAL_FACT_KEYS = Object.freeze(OPTIONAL_AUTHORIZATION_CLAIMS.map(claimFactKey));
const BINDING_FACT_KEYS = new Set([...REQUIRED_FACT_KEYS, ...OPTIONAL_FACT_KEYS]);

/** Bounds on hostile input: the module is total, so every loop is bounded. */
const MAX_TOKEN_LENGTH = 65536;
const MAX_BLOCKS = 64;
const MAX_FACTS_PER_BLOCK = 2048;
const MAX_GRANTS = 512;
const MAX_SYMBOLS = 4096;
const MAX_PROTO_FIELDS = 4096;
const MAX_ENTRIES = 100000;

/**
 * The bound symbol table of the pinned `biscuit-wasm` 0.6.0 (indices 0..27), read from the
 * library by probe. A symbol reference below 1024 is an entry of this table; at or above 1024
 * it indexes the block's own symbol table (`ref - 1024`).
 */
const DEFAULT_SYMBOLS = Object.freeze([
  "read", "write", "resource", "operation", "right", "time", "role", "owner",
  "tenant", "namespace", "user", "team", "service", "admin", "email", "group",
  "member", "ip_address", "client", "client_ip", "domain", "path", "version",
  "cluster", "node", "hostname", "nonce", "query",
]);
const SYMBOL_BASE = 1024;

// --- small frozen helpers ---

function refuse(reasonCode) {
  return Object.freeze({ ok: false, reasonCode });
}

function compare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sha256Hex(text) {
  return toHex(sha256(utf8Encode(text)));
}

function sha256Base64Url(text) {
  return toBase64Url(sha256(utf8Encode(text)));
}

/** Chain link of hop blocks: sha256 over the concatenated block sources 0..i-1. */
function chainDigest(sources) {
  return sha256Hex(sources.join(""));
}

const REFUSED_MALFORMED = refuse(REASONS.MALFORMED_INPUT);
const REFUSED_CAPABILITY_ID_MISSING = refuse(REASONS.CAPABILITY_ID_MISSING);
const REFUSED_CAPABILITY_ID_INVALID = refuse(REASONS.CAPABILITY_ID_INVALID);

/**
 * A value written into a Datalog string literal: non-empty, bounded, printable ASCII with no
 * quote, no backslash, no field separator (`|` is the permitted-set separator) and no control
 * character. Nothing can break out of the literal or blur two grants into one key.
 */
function isSafeValue(value, maxLength) {
  if (typeof value !== "string" || value.length === 0 || value.length > maxLength) return false;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f || code === 0x22 || code === 0x5c || code === 0x7c) return false;
  }
  return true;
}

/** An ISO 8601 instant that parses without consulting the clock. */
function isInstant(value) {
  return isSafeValue(value, 40) && Number.isFinite(Date.parse(value));
}

function parseGrant(entry) {
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return null;
  const keys = Object.keys(entry);
  if (keys.length !== 3) return null;
  if (!keys.includes("origin") || !keys.includes("action") || !keys.includes("purpose")) return null;
  const { origin, action, purpose } = entry;
  if (!isSafeValue(origin, 256) || !isSafeValue(action, 128) || !isSafeValue(purpose, 128)) return null;
  return { origin, action, purpose, key: origin + "|" + action + "|" + purpose };
}

// --- block source reading ---

const FACT_LINE = /^([a-z][a-z0-9_]*)\((.*)\);$/;

/** Arguments of a printed fact: `"string"` or integer literals. `null` when unparsable. */
function parseArgs(body) {
  const args = [];
  const length = body.length;
  let index = 0;
  const skipSpace = () => {
    while (index < length && body[index] === " ") index += 1;
  };
  skipSpace();
  if (index >= length) return args;
  for (;;) {
    skipSpace();
    if (index >= length) return null;
    if (body[index] === '"') {
      index += 1;
      let text = "";
      while (index < length && body[index] !== '"') {
        if (body[index] === "\\") return null;
        text += body[index];
        index += 1;
      }
      if (index >= length) return null;
      index += 1;
      args.push({ kind: "string", value: text });
    } else {
      const start = index;
      if (body[index] === "-") index += 1;
      while (index < length && body[index] >= "0" && body[index] <= "9") index += 1;
      if (index === start || (index === start + 1 && body[start] === "-")) return null;
      args.push({ kind: "int", value: Number(body.slice(start, index)) });
    }
    skipSpace();
    if (index >= length) return args;
    if (body[index] !== ",") return null;
    index += 1;
  }
}

function stringArgs(fact, count) {
  if (fact.args.length !== count) return null;
  const values = [];
  for (const arg of fact.args) {
    if (arg.kind !== "string") return null;
    values.push(arg.value);
  }
  return values;
}

function grantFromFact(fact) {
  const values = stringArgs(fact, 3);
  if (values === null) return null;
  const [origin, action, purpose] = values;
  if (!isSafeValue(origin, 256) || !isSafeValue(action, 128) || !isSafeValue(purpose, 128)) return null;
  return { origin, action, purpose, key: origin + "|" + action + "|" + purpose };
}

/** One block's Datalog source as a fact list; `null` for anything this module does not write. */
function parseBlockSource(source) {
  if (typeof source !== "string") return null;
  const facts = [];
  for (const rawLine of source.split("\n")) {
    const line = rawLine.trim();
    if (line === "") continue;
    const matched = FACT_LINE.exec(line);
    if (matched === null) return null;
    const args = parseArgs(matched[2]);
    if (args === null) return null;
    facts.push({ name: matched[1], args });
    if (facts.length > MAX_FACTS_PER_BLOCK) return null;
  }
  return facts;
}

// --- key handling: strings or library key objects ---

function toPrivateKey(value) {
  let text = null;
  if (typeof value === "string") text = value;
  else if (value !== null && typeof value === "object" && typeof value.toString === "function") {
    const printed = String(value);
    if (printed !== "[object Object]") text = printed;
  }
  if (text === null || text.length === 0 || text.length > 512) return null;
  try {
    return getBiscuit().PrivateKey.fromString(text);
  } catch {
    return null;
  }
}

/** Accepts the `ed25519/<hex>` printed form, the bare hex, or a PublicKey object. */
function toPublicKey(value) {
  let text = null;
  if (typeof value === "string") text = value;
  else if (value !== null && typeof value === "object" && typeof value.toString === "function") {
    const printed = String(value);
    if (printed.startsWith("ed25519/")) text = printed;
  }
  if (text === null) return null;
  const hex = text.startsWith("ed25519/") ? text.slice("ed25519/".length) : text;
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) return null;
  try {
    const library = getBiscuit();
    return library.PublicKey.fromString(hex, library.SignatureAlgorithm.Ed25519);
  } catch {
    return null;
  }
}

// --- chain inspection (shared by verifyChain, permittedSet and attenuate) ---

/**
 * Verify one parsed token: block count, hop links, monotone hops and the trust-model bindings.
 * @returns {{ok: true, claims: object, token: object, sources: string[]} | {ok: false, reasonCode: string}}
 */
function verifyToken(token) {
  let count;
  try {
    count = token.countBlocks();
  } catch {
    return refuse(REASONS.CHAIN_INVALID);
  }
  if (!Number.isInteger(count) || count < 1 || count > MAX_BLOCKS) return refuse(REASONS.CHAIN_INVALID);

  const sources = [];
  for (let index = 0; index < count; index += 1) {
    let source;
    try {
      source = token.getBlockSource(index);
    } catch {
      return refuse(REASONS.CHAIN_INVALID);
    }
    if (typeof source !== "string") return refuse(REASONS.CHAIN_INVALID);
    sources.push(source);
  }
  const blocks = sources.map(parseBlockSource);
  if (blocks.some((block) => block === null)) return refuse(REASONS.CHAIN_INVALID);

  // Authority block: one capability identifier, the trust-model bindings, the grants.
  let capabilityIdValue = null;
  const bindings = new Map();
  const granted = new Set();
  for (const fact of blocks[0]) {
    if (fact.name === "capability_id") {
      const values = stringArgs(fact, 1);
      if (values === null || capabilityIdValue !== null) return refuse(REASONS.CAPABILITY_ID_INVALID);
      capabilityIdValue = values[0];
    } else if (fact.name === "binding") {
      const values = stringArgs(fact, 2);
      if (values === null) return refuse(REASONS.BINDING_INVALID);
      const [key, value] = values;
      if (!BINDING_FACT_KEYS.has(key) || bindings.has(key)) return refuse(REASONS.BINDING_INVALID);
      bindings.set(key, value);
    } else if (fact.name === "grant") {
      const grant = grantFromFact(fact);
      if (grant === null) return refuse(REASONS.CHAIN_INVALID);
      granted.add(grant.key);
    } else {
      return refuse(REASONS.CHAIN_INVALID);
    }
  }
  if (capabilityIdValue === null) return refuse(REASONS.CAPABILITY_ID_MISSING);
  if (!isSafeValue(capabilityIdValue, 128)) return refuse(REASONS.CAPABILITY_ID_INVALID);

  for (const key of REQUIRED_FACT_KEYS) {
    if (!bindings.has(key)) return refuse(REASONS.BINDING_MISSING);
  }
  for (const [key, value] of bindings) {
    if (!isSafeValue(value, key === "exp" || key === "nbf" ? 40 : 256)) return refuse(REASONS.BINDING_INVALID);
  }
  if (!isInstant(bindings.get("exp"))) return refuse(REASONS.BINDING_INVALID);
  const nbf = bindings.has("nbf") ? bindings.get("nbf") : null;
  if (nbf !== null && !isInstant(nbf)) return refuse(REASONS.BINDING_INVALID);

  // Hops: each block links to the signed prefix before it and may only narrow (INV-8).
  let permits = [...granted].sort(compare);
  let permitted = new Set(permits);
  let effectiveExp = bindings.get("exp");
  for (let hop = 1; hop < count; hop += 1) {
    let hopFacts = 0;
    const narrowed = new Set();
    let expires = null;
    for (const fact of blocks[hop]) {
      if (fact.name === "hop") {
        if (fact.args.length !== 2 || fact.args[0].kind !== "int") return refuse(REASONS.CHAIN_INVALID);
        const digest = fact.args[1].kind === "string" ? fact.args[1].value : null;
        hopFacts += 1;
        if (fact.args[0].value !== hop) return refuse(REASONS.CHAIN_INVALID);
        if (digest !== chainDigest(sources.slice(0, hop))) return refuse(REASONS.CHAIN_INVALID);
      } else if (fact.name === "narrowing") {
        const grant = grantFromFact(fact);
        if (grant === null) return refuse(REASONS.CHAIN_INVALID);
        narrowed.add(grant.key);
      } else if (fact.name === "expires") {
        const values = stringArgs(fact, 1);
        if (values === null || expires !== null || !isInstant(values[0])) {
          return refuse(REASONS.CHAIN_INVALID);
        }
        expires = values[0];
      } else {
        return refuse(REASONS.CHAIN_INVALID);
      }
    }
    if (hopFacts !== 1) return refuse(REASONS.CHAIN_INVALID);
    for (const key of narrowed) {
      if (!permitted.has(key)) return refuse(REASONS.CHAIN_INVALID);
    }
    permits = [...narrowed].sort(compare);
    permitted = new Set(permits);
    if (expires !== null) {
      if (Date.parse(expires) > Date.parse(effectiveExp)) return refuse(REASONS.CHAIN_INVALID);
      effectiveExp = expires;
    }
  }

  const claims = Object.freeze({
    format: TOKEN_FORMAT,
    capabilityId: capabilityIdValue,
    capabilityDigest: sha256Base64Url(capabilityIdValue),
    kid: bindings.get("kid"),
    origin: bindings.get("origin"),
    action: bindings.get("action"),
    purpose: bindings.get("purpose"),
    exp: effectiveExp,
    nbf,
    jti: bindings.get("jti"),
    requestDigest: bindings.get("request_digest"),
    permits: Object.freeze(permits),
    hops: count - 1,
  });
  return { ok: true, claims, token, sources };
}

/** Verify the envelope signature chain (offline, against `rootKey`) and inspect the chain. */
function inspect(authorization, rootKey) {
  if (decodeTokenString(authorization) === null) return REFUSED_MALFORMED;
  const publicKey = toPublicKey(rootKey);
  if (publicKey === null) return REFUSED_MALFORMED;
  let token;
  try {
    token = getBiscuit().Biscuit.fromBase64(authorization, publicKey);
  } catch {
    return refuse(REASONS.CHAIN_INVALID);
  }
  return verifyToken(token);
}

/**
 * The bytes of a token string, or `null` when the string is not a token: Biscuit prints
 * base64url, padded with `=` when the last group needs it, so either form is accepted.
 */
function decodeTokenString(authorization) {
  if (typeof authorization !== "string" || authorization.length === 0 || authorization.length > MAX_TOKEN_LENGTH) {
    return null;
  }
  const unpadded = authorization.replace(/={1,2}$/, "");
  if (unpadded.length === 0 || !/^[A-Za-z0-9_-]+$/.test(unpadded)) return null;
  const raw = fromBase64Url(unpadded);
  if (raw === null || raw.length < 8) return null;
  return raw;
}

// --- capability identifier read from the token bytes (no root key, no verification) ---

function readVarint(bytes, offset) {
  let value = 0;
  let scale = 1;
  let index = offset;
  for (let read = 0; read < 8; read += 1) {
    if (index >= bytes.length) return null;
    const byte = bytes[index];
    index += 1;
    value += (byte & 0x7f) * scale;
    if ((byte & 0x80) === 0) return { value, next: index };
    scale *= 128;
  }
  return null;
}

/** Length-delimited protobuf fields of one message; `null` on anything malformed. */
function readProtoFields(bytes) {
  const fields = [];
  let offset = 0;
  while (offset < bytes.length) {
    const tag = readVarint(bytes, offset);
    if (tag === null) return null;
    offset = tag.next;
    const field = Math.floor(tag.value / 8);
    const wire = tag.value & 7;
    if (field <= 0) return null;
    if (wire === 0) {
      const value = readVarint(bytes, offset);
      if (value === null) return null;
      offset = value.next;
      fields.push({ field, wire, value: value.value });
    } else if (wire === 2) {
      const length = readVarint(bytes, offset);
      if (length === null) return null;
      offset = length.next;
      const end = offset + length.value;
      if (end > bytes.length) return null;
      fields.push({ field, wire, bytes: bytes.subarray(offset, end) });
      offset = end;
    } else if (wire === 1 || wire === 5) {
      const size = wire === 1 ? 8 : 4;
      if (offset + size > bytes.length) return null;
      offset += size;
      fields.push({ field, wire });
    } else {
      return null;
    }
    if (fields.length > MAX_PROTO_FIELDS) return null;
  }
  return fields;
}

function resolveSymbol(symbols, reference) {
  if (!Number.isInteger(reference) || reference < 0) return null;
  if (reference >= SYMBOL_BASE) {
    const value = symbols[reference - SYMBOL_BASE];
    return typeof value === "string" ? value : null;
  }
  const value = DEFAULT_SYMBOLS[reference];
  return typeof value === "string" ? value : null;
}

/**
 * Read the `capability_id` fact of the authority block straight from the token bytes.
 *
 * This is the only read that needs no root key, which is what keeps `status` a predicate
 * separate from chain validity (INV-9): the identifier is a signed fact of the authority block,
 * so altering it breaks verification even though `status` itself verifies nothing. The path is
 * the pinned 0.6.0 wiring (token field 2 -> block container field 1 -> block: field 1 symbol
 * table, field 4 facts); anything unexpected is refused, never guessed.
 * @returns {{ok: true, value: string} | {ok: false, reasonCode: string}}
 */
function readTokenCapabilityId(authorization) {
  const raw = decodeTokenString(authorization);
  if (raw === null) return REFUSED_MALFORMED;

  const top = readProtoFields(raw);
  if (top === null) return REFUSED_MALFORMED;
  const container = top.find((entry) => entry.field === 2 && entry.wire === 2);
  if (container === undefined) return REFUSED_MALFORMED;
  const containerFields = readProtoFields(container.bytes);
  if (containerFields === null) return REFUSED_MALFORMED;
  const blockEntry = containerFields.find((entry) => entry.field === 1 && entry.wire === 2);
  if (blockEntry === undefined) return REFUSED_MALFORMED;
  const blockFields = readProtoFields(blockEntry.bytes);
  if (blockFields === null) return REFUSED_MALFORMED;

  const symbols = [];
  const factEntries = [];
  for (const entry of blockFields) {
    if (entry.field === 1 && entry.wire === 2) {
      if (symbols.length >= MAX_SYMBOLS) return REFUSED_MALFORMED;
      symbols.push(utf8Decode(entry.bytes));
    } else if (entry.field === 4 && entry.wire === 2) {
      factEntries.push(entry.bytes);
    }
  }

  const found = [];
  for (const factBytes of factEntries.slice(0, MAX_FACTS_PER_BLOCK)) {
    const factFields = readProtoFields(factBytes);
    if (factFields === null) continue;
    const predicateEntry = factFields.find((entry) => entry.field === 1 && entry.wire === 2);
    if (predicateEntry === undefined) continue;
    const predicateFields = readProtoFields(predicateEntry.bytes);
    if (predicateFields === null) continue;
    const nameEntry = predicateFields.find((entry) => entry.field === 1 && entry.wire === 0);
    if (nameEntry === undefined) continue;
    if (resolveSymbol(symbols, nameEntry.value) !== "capability_id") continue;

    const terms = [];
    for (const term of predicateFields) {
      if (term.field !== 2 || term.wire !== 2) continue;
      const termFields = readProtoFields(term.bytes);
      if (termFields === null) continue;
      const inline = termFields.find((entry) => entry.field === 2 && entry.wire === 2);
      if (inline !== undefined) {
        terms.push(utf8Decode(inline.bytes));
        continue;
      }
      const symbol = termFields.find((entry) => entry.field === 3 && entry.wire === 0);
      if (symbol !== undefined) terms.push(resolveSymbol(symbols, symbol.value));
    }
    if (terms.length === 1 && isSafeValue(terms[0], 128)) found.push(terms[0]);
  }
  if (found.length === 0) return REFUSED_CAPABILITY_ID_MISSING;
  if (found.length > 1) return REFUSED_CAPABILITY_ID_INVALID;
  return Object.freeze({ ok: true, value: found[0] });
}

// --- exports ---

/**
 * Mint an authorization: one Biscuit token signed by the issuer key carrying the capability
 * identifier, the trust-model bindings and the grants.
 * @param {object} params `{issuerKey, kid, grants, exp, nbf?, jti, requestDigest, action, purpose, origin, capabilityId?}`
 * @returns {string | {ok: false, reasonCode: string}} base64url token, or a frozen refusal
 */
export function mintAuthorization(params) {
  const library = getBiscuit();
  try {
    if (params === null || typeof params !== "object" || Array.isArray(params)) return REFUSED_MALFORMED;
    const {
      issuerKey, kid, grants, exp, nbf, jti, requestDigest, action, purpose, origin,
      capabilityId: injectedId,
    } = params;

    if (issuerKey === undefined || issuerKey === null) return REFUSED_MALFORMED;
    const privateKey = toPrivateKey(issuerKey);
    if (privateKey === null) return REFUSED_MALFORMED;
    if (!Array.isArray(grants)) return REFUSED_MALFORMED;

    const values = { kid, origin, action, purpose, exp, jti, request_digest: requestDigest };
    for (const key of REQUIRED_FACT_KEYS) {
      if (values[key] === undefined || values[key] === null || values[key] === "") {
        return refuse(REASONS.BINDING_MISSING);
      }
    }
    for (const key of REQUIRED_FACT_KEYS) {
      if (!isSafeValue(values[key], key === "exp" ? 40 : 256)) return refuse(REASONS.BINDING_INVALID);
    }
    if (!isInstant(values.exp)) return refuse(REASONS.BINDING_INVALID);
    if (nbf !== undefined && nbf !== null && !isInstant(nbf)) return refuse(REASONS.BINDING_INVALID);

    const grantList = [];
    const seen = new Set();
    for (const entry of grants) {
      const grant = parseGrant(entry);
      if (grant === null) return REFUSED_MALFORMED;
      if (seen.has(grant.key)) continue;
      seen.add(grant.key);
      grantList.push(grant);
    }
    if (grantList.length > MAX_GRANTS) return REFUSED_MALFORMED;

    let capabilityIdValue;
    if (injectedId === undefined || injectedId === null) {
      capabilityIdValue = toBase64Url(globalThis.crypto.getRandomValues(new Uint8Array(16)));
    } else if (isSafeValue(injectedId, 128)) {
      capabilityIdValue = injectedId;
    } else {
      return refuse(REASONS.CAPABILITY_ID_INVALID);
    }

    const lines = ['capability_id("' + capabilityIdValue + '");'];
    for (const key of REQUIRED_FACT_KEYS) lines.push('binding("' + key + '", "' + values[key] + '");');
    if (nbf !== undefined && nbf !== null) lines.push('binding("nbf", "' + nbf + '");');
    for (const grant of grantList) {
      lines.push('grant("' + grant.origin + '", "' + grant.action + '", "' + grant.purpose + '");');
    }

    const builder = new library.BiscuitBuilder();
    builder.addCode(lines.join("\n"));
    return builder.build(privateKey).toBase64();
  } catch {
    return REFUSED_MALFORMED;
  }
}

/**
 * The random capability identifier the authorization carries. Read from the token bytes: this
 * is not a statement about the chain's validity (INV-9, use `verifyChain` for that).
 * @param {unknown} authorization
 * @returns {string | {ok: false, reasonCode: string}}
 */
export function capabilityId(authorization) {
  try {
    const result = readTokenCapabilityId(authorization);
    return result.ok ? result.value : result;
  } catch {
    return REFUSED_MALFORMED;
  }
}

/**
 * The revocation-list entry of a capability identifier (REV-07): sha256 over the random
 * identifier, in the frozen `base64url-unpadded` encoding (`SIGNATURE_ENCODING`).
 * @param {unknown} capabilityIdValue
 * @returns {string | {ok: false, reasonCode: string}}
 */
export function revocationDigest(capabilityIdValue) {
  try {
    if (!isSafeValue(capabilityIdValue, 128)) return REFUSED_MALFORMED;
    // The entry form is frozen to base64url-unpadded; a changed frozen constant is a refusal.
    if (SIGNATURE_ENCODING !== "base64url-unpadded") return REFUSED_MALFORMED;
    return sha256Base64Url(capabilityIdValue);
  } catch {
    return REFUSED_MALFORMED;
  }
}

/**
 * Offline verification against the root public key: signature chain, monotone hops and the
 * presence of the trust-model bindings. No network, no clock.
 * @param {unknown} authorization
 * @param {unknown} rootKey `ed25519/<hex>`, bare hex, or a PublicKey
 * @returns {{ok: true, claims: object} | {ok: false, reasonCode: string}}
 */
export function verifyChain(authorization, rootKey) {
  getBiscuit();
  try {
    const inspected = inspect(authorization, rootKey);
    if (!inspected.ok) return refuse(inspected.reasonCode);
    return Object.freeze({ ok: true, claims: inspected.claims });
  } catch {
    return REFUSED_MALFORMED;
  }
}

/**
 * The permitted set read from the verified chain, as sorted `origin|action|purpose` strings.
 * @param {unknown} authorization
 * @param {unknown} rootKey
 * @returns {{ok: true, permits: readonly string[]} | {ok: false, reasonCode: string}}
 */
export function permittedSet(authorization, rootKey) {
  getBiscuit();
  try {
    const inspected = inspect(authorization, rootKey);
    if (!inspected.ok) return refuse(inspected.reasonCode);
    return Object.freeze({ ok: true, permits: inspected.claims.permits });
  } catch {
    return REFUSED_MALFORMED;
  }
}

/**
 * Narrow an authorization. The request must be a subset of the input's permitted set — and its
 * `exp`, when given, no later than the input's effective `exp`; anything else is refused with
 * `widening-refused` plus a recordable refusal record, never clamped (INV-8, PT-ATT-03).
 * @param {unknown} authorization
 * @param {{grants: readonly {origin: string, action: string, purpose: string}[], exp?: string}} narrowing
 * @param {unknown} rootKey
 * @returns {{ok: true, authorization: string} | {ok: false, reasonCode: string, recordable: object}}
 */
export function attenuate(authorization, narrowing, rootKey) {
  const library = getBiscuit();
  try {
    const requested = parseNarrowing(narrowing);
    const inspected = inspect(authorization, rootKey);
    const idResult = readTokenCapabilityId(authorization);
    const capabilityDigest = idResult.ok ? sha256Base64Url(idResult.value) : null;

    if (requested === null) {
      return attenuateRefusal(REASONS.MALFORMED_INPUT, capabilityDigest, [], inspected.ok ? inspected.claims.permits : []);
    }
    if (!inspected.ok) {
      return attenuateRefusal(inspected.reasonCode, capabilityDigest, requested.keys, []);
    }

    const claims = inspected.claims;
    const permitted = new Set(claims.permits);
    for (const key of requested.keys) {
      if (!permitted.has(key)) {
        return attenuateRefusal(REASONS.WIDENING_REFUSED, capabilityDigest, requested.keys, claims.permits);
      }
    }
    if (requested.exp !== null && Date.parse(requested.exp) > Date.parse(claims.exp)) {
      return attenuateRefusal(REASONS.WIDENING_REFUSED, capabilityDigest, requested.keys, claims.permits);
    }

    const hop = inspected.sources.length;
    const lines = ['hop(' + hop + ', "' + chainDigest(inspected.sources) + '");'];
    for (const grant of requested.grants) {
      lines.push('narrowing("' + grant.origin + '", "' + grant.action + '", "' + grant.purpose + '");');
    }
    if (requested.exp !== null) lines.push('expires("' + requested.exp + '");');

    const block = library.Biscuit.block_builder();
    block.addCode(lines.join("\n"));
    const next = inspected.token.appendBlock(block);
    return Object.freeze({ ok: true, authorization: next.toBase64() });
  } catch {
    return attenuateRefusal(REASONS.MALFORMED_INPUT, null, [], []);
  }
}

function parseNarrowing(narrowing) {
  if (narrowing === null || typeof narrowing !== "object" || Array.isArray(narrowing)) return null;
  for (const key of Object.keys(narrowing)) {
    if (key !== "grants" && key !== "exp") return null;
  }
  if (!Array.isArray(narrowing.grants)) return null;
  const grants = [];
  const keys = [];
  const seen = new Set();
  for (const entry of narrowing.grants) {
    const grant = parseGrant(entry);
    if (grant === null) return null;
    if (seen.has(grant.key)) continue;
    seen.add(grant.key);
    grants.push(grant);
    keys.push(grant.key);
  }
  if (grants.length > MAX_GRANTS) return null;
  let exp = null;
  if (narrowing.exp !== undefined && narrowing.exp !== null) {
    if (!isInstant(narrowing.exp)) return null;
    exp = narrowing.exp;
  }
  return { grants, keys, exp };
}

/**
 * The refusal of `attenuate`, with the record T-015 (`core/receipts`) signs: no clock, no
 * protected value, no signature — receipt signing is T-015's module and is not imported here.
 */
function attenuateRefusal(reasonCode, capabilityDigest, narrowingKeys, permitKeys) {
  const recordable = Object.freeze({
    kind: "attenuation-refusal",
    reasonCode,
    capabilityDigest: capabilityDigest,
    narrowing: Object.freeze([...narrowingKeys].sort(compare)),
    permits: Object.freeze([...permitKeys].sort(compare)),
  });
  return Object.freeze({ ok: false, reasonCode, recordable });
}

/**
 * The status predicate, separate from chain validity (INV-9). A capability whose revocation
 * digest is in `list.entries` is `revoked`; an absent, unparsable, ttl-less, future or stale
 * list — or an unreadable capability identifier — is `unknown` (INV-10), which callers treat as
 * a refusal; otherwise `active`. Authenticity of the list itself (REV-07/REV-08) is T-018's.
 * @param {unknown} authorization
 * @param {unknown} list revocation list document `{entries, issued_at, ttl, next_update?, ...}`
 * @param {string | number} now explicit instant (ISO 8601 string or epoch milliseconds)
 * @returns {"active" | "revoked" | "unknown"}
 */
export function status(authorization, list, now) {
  try {
    const idResult = readTokenCapabilityId(authorization);
    if (!idResult.ok) return "unknown";
    const digest = sha256Base64Url(idResult.value);

    const nowMs = instantMs(now);
    if (nowMs === null) return "unknown";
    if (list === null || typeof list !== "object" || Array.isArray(list)) return "unknown";
    const entries = list.entries;
    if (!Array.isArray(entries) || entries.length > MAX_ENTRIES) return "unknown";
    for (const entry of entries) {
      if (typeof entry !== "string") return "unknown";
    }

    const issuedAt = instantMs(list.issued_at);
    if (issuedAt === null) return "unknown";
    const ttlMs = ttlToMs(list.ttl);
    if (ttlMs === null) return "unknown";
    const skewMs = CLOCK_SKEW_SECONDS * 1000;
    if (nowMs < issuedAt - skewMs) return "unknown";
    if (nowMs > issuedAt + ttlMs + skewMs) return "unknown";
    if (list.next_update !== undefined && list.next_update !== null) {
      const nextUpdate = instantMs(list.next_update);
      if (nextUpdate === null) return "unknown";
      if (nowMs > nextUpdate + skewMs) return "unknown";
    }
    return entries.includes(digest) ? "revoked" : "active";
  } catch {
    return "unknown";
  }
}

/** An explicit instant as epoch milliseconds: number or ISO 8601 string. Never the clock. */
function instantMs(value) {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** `ttl` as milliseconds: seconds (number or numeric string) or an ISO 8601 duration `PT#H#M#S`. */
function ttlToMs(value) {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value * 1000 : null;
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (/^\d+(\.\d+)?$/.test(text)) {
    const seconds = Number(text);
    return seconds > 0 ? seconds * 1000 : null;
  }
  const matched = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(text);
  if (matched === null) return null;
  if (!matched[1] && !matched[2] && !matched[3] && !matched[4]) return null;
  const seconds =
    Number(matched[1] || 0) * 86400 +
    Number(matched[2] || 0) * 3600 +
    Number(matched[3] || 0) * 60 +
    Number(matched[4] || 0);
  return seconds > 0 ? seconds * 1000 : null;
}
