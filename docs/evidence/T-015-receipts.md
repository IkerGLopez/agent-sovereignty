# T-015 evidence — receipts: RFC 8785 canonical JSON, async Ed25519, provenance chain (S6)

Date: 2026-12-16. Task: plan T-015 (spec S6, `odd/tasks/phase1.md`). Branch `feat/phase1-security-core`.
Pure ESM, zero dependency added, no existing file edited, nothing committed by this worker.

Files written:
- `core/receipts/index.js` — `canonicalize`, `record`, `link`, `sign`, `verify`, `issue`, `validateChain`; frozen `RECORD_FIELDS`, `SIGNED_RECEIPT_FIELDS`, `RECEIPT_REASON_CODES`, `NONCE_BYTES=16`, `SIGNATURE_BYTES=64`, `DIGEST_BYTES=32`; imports `DECISIONS` from `core/contracts.js` and `SIGNATURE_ENCODING` = `base64url-unpadded` from `core/crypto/trust-model.js`.
- `tests/unit/receipts.test.mjs` — `node:test`, 6 tests: UT-RCP-01/02/03/05/06 plus the JCS `canonicalize` contract.
- `tests/browser/receipts.html` — browser half of the cross-environment check.
- `scripts/receipts-probe.mjs` — headless runner serving `/`, `/input` (Node public key, Node receipt, Node chain) and `/core/*`, and verifying browser output in Node.
- `docs/evidence/T-015-receipts.md` — this file.

Record shape (`record(result, options?)`, synchronous, frozen): `{intentId, decision, reasonCode, labelsInvolved, recordedAt, nonce, sequence, previousDigest}`.
Label NAMES only; `nonce` 128-bit random base64url-unpadded (22 chars, injectable via `options.nonce`); `recordedAt` from `options.now` (number | Date, no hidden clock when supplied); `sequence` 0-based;
`previousDigest` a 32-byte base64url SHA-256 link or `null` at genesis. `record` reads only the four `MediationResult` fields and never hashes anything (INV-11, RCP-03, RCP-05).
A signed receipt is exactly `{canonical, signature}`: decision and provenance live in `canonical`, separately from the base64url-unpadded Ed25519 signature over its UTF-8 bytes.

JCS approach: `canonicalize` serialises directly — keys sorted by UTF-16 code units, no whitespace, numbers via ECMAScript `JSON.stringify` (`-0` → `0`, `1e21` → `1e+21`, checked against the RFC 8785 §3.2.3 sample), strings validated for lone surrogates then `JSON.stringify`.
It throws `TypeError` for `undefined`, functions, symbols, BigInt, `NaN`/±`Infinity`, non-plain objects (Date, RegExp, Map, Set, class instances, boxed primitives), sparse arrays, accessors, symbol keys and circular structures.
`verify` re-parses the canonical bytes, requires a well-formed record and `canonicalize(parsed) === canonical`, so tampered or non-canonical bytes fail.

Reason codes (`RECEIPT_REASON_CODES`, frozen, distinct): `signer-failed`, `malformed-record`, `signature-invalid`, `chain-reordered` (sequences are a permutation of 0..n-1 out of order), `chain-link-dropped` (missing/duplicate sequence), `chain-link-broken` (previous-link digest mismatch).
`issue()` never throws: signer failure yields `{record, signedReceipt: null, unsignedReason: "signer-failed"}` with the decision unchanged (INV-12, RCP-01); a malformed result yields `{record: null, signedReceipt: null, unsignedReason: "malformed-record"}`.

Commands and observed results (Node v22.23.1):

| Command | Exit | Observed |
| --- | --- | --- |
| `node --test tests/unit/receipts.test.mjs` (RED, before the module existed) | `1` | `ERR_MODULE_NOT_FOUND` `core/receipts/index.js`; tests 1, pass 0, fail 1 |
| `node --test tests/unit/receipts.test.mjs` (first run after implementing) | `1` | tests 6, pass 4, fail 2 — test-data error only: `"B"/"C".repeat(22)` are not canonical base64url of 16 bytes; replaced by `"Q"/"g".repeat(22)` |
| `node --test tests/unit/receipts.test.mjs` (GREEN) | `0` | tests 6, pass 6, fail 0 |
| `node --test tests/unit/policy.test.mjs`; `node --test tests/property/labels.test.mjs` | `0` | pass 7 and pass 9 (untouched files, no regression) |
| `node --check core/receipts/index.js && node --check scripts/receipts-probe.mjs` | `0` | syntax clean |
| `node scripts/receipts-probe.mjs --browser "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe" --label chrome` | `0` | HeadlessChrome/159.0.0.0: 12 browser checks ok, 4 Node checks ok, `failures: []` |
| `node scripts/receipts-probe.mjs --browser "/mnt/c/Program Files/Mozilla Firefox/firefox.exe" --label firefox` | `0` | Firefox/162.0 headless: same 12 browser + 4 Node checks ok, `failures: []` |

Cross-environment check: both directions held in each browser. The browser verified the Node-signed receipt and two-entry Node chain under the Node raw public key (tampered receipt false; reordered chain `chain-reordered`), and Node verified the browser-signed chain under the browser raw public key (`verify-browser-signed-receipt`, `validate-browser-chain`, `reject-browser-chain-reordered`, `canonical-jcs-parity`).
The browser private key was non-extractable.

Spec coverage — `S6` covered: `UT-RCP-01` (second verifier path holding only the raw public key; format separates decision/provenance from signature), `UT-RCP-02` (tampering each of the 8 fields fails; chain reorder, dropped link, forged link and bad signature each carry a distinct reason code), `UT-RCP-03`, `UT-RCP-05` (no low-entropy commitment; enumeration over a postcode × date-of-birth space recovers nothing; random per-request 128-bit nonce), `UT-RCP-06` (failing and slow injected signers leave the decision unchanged).
`UT-RCP-08` belongs to T-019.

Reconciliation and limits:
- **`verify` signature:** the `Receipt` row in `docs/contracts.md` writes `verify(...) -> boolean`; WebCrypto verifies asynchronously, so the module returns `Promise<boolean>` and the row describes the resolved value. `docs/contracts.md` was not edited.
- The previous-link digest is SHA-256 over a domain separator plus the previous signed receipt (canonical + signature), so it commits to a random 128-bit nonce, never to a low-entropy value.
- The chain is a hash chain, not a transparency log: a truncated tail is undetectable to a verifier that never saw the head; an empty chain validates as `{ok: true}`.
- A signature proves who recorded what, never that the decision was correct (`[L10]`, RCP-05); a receipt is never an authorization, capability or write nonce (RCP-08, T-019).
- Cross-check observed on Chrome 159 and Firefox 162 on this machine only; Safari/WebKit was not available (the same limit as `[L9]`/`[L17]`, T-003 evidence).
