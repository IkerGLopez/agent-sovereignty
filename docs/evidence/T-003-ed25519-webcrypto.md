# T-003 evidence — WebCrypto Ed25519 compatibility test

Date: 2026-12-16. Candidate: working tree on branch `feat/phase0` (T-000 to T-003); probe files
`tests/browser/ed25519-probe.html` and `scripts/ed25519-probe.mjs`.
Environment: WSL Linux kernel on a Windows 11 host; Node v22.23.1 (grid runner); the browsers are the
host's own Windows executables, started headless by the runner and served the probe page from
`http://127.0.0.1:<ephemeral port>/` (a trustworthy origin, so `crypto.subtle` is available).

## What was checked

The probe page (`tests/browser/ed25519-probe.html`) asks the browser, at runtime, for:

1. `crypto.subtle` exists;
2. `crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"])` works, the private key
   is not extractable (`extractable === false`), and the public key names algorithm `Ed25519`;
3. `crypto.subtle.sign` produces a 64-byte signature and `crypto.subtle.verify` accepts it;
4. the same verify call on a tampered signature returns `false`;
5. the public key exports as `raw` (32 bytes) and `spki` (44 bytes);
6. `crypto.subtle.exportKey("pkcs8", privateKey)` is refused (`InvalidAccessError`), so a
   non-extractable session key cannot leave the browser.

Reproduce (from the repository root; the executable path is the host's browser binary):

```shell
node scripts/ed25519-probe.mjs --browser "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe" --label chrome
node scripts/ed25519-probe.mjs --browser "/mnt/c/Program Files/Mozilla Firefox/firefox.exe" --label firefox
```

The runner exits 0 when every check reports `ok` and prints the JSON the page posted back.

## Observed result — Chrome (primary browser)

Command exit: `0`

- user agent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36`
- secure context: `true`

| Check | Outcome | Observed value |
| --- | --- | --- |
| `subtle-present` | ok | `true` |
| `generateKey-Ed25519-nonextractable` | ok | `{"privateType":"private","privateExtractable":false,"publicExtractable":true,"publicAlgorithm":{"name":"Ed25519"}}` |
| `sign-Ed25519` | ok | `{"bytes":64}` |
| `verify-Ed25519` | ok | `true` |
| `verify-tampered-is-false` | ok | `true` |
| `export-public-key-raw` | ok | `{"bytes":32}` |
| `export-public-key-spki` | ok | `{"bytes":44}` |
| `export-private-key-refused` | ok | `{"exported":false,"name":"InvalidAccessError"}` |

## Observed result — Firefox

Command exit: `0`

- user agent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:152.0) Gecko/20100101 Firefox/152.0`
- secure context: `true`

| Check | Outcome | Observed value |
| --- | --- | --- |
| `subtle-present` | ok | `true` |
| `generateKey-Ed25519-nonextractable` | ok | `{"privateType":"private","privateExtractable":false,"publicExtractable":true,"publicAlgorithm":{"name":"Ed25519"}}` |
| `sign-Ed25519` | ok | `{"bytes":64}` |
| `verify-Ed25519` | ok | `true` |
| `verify-tampered-is-false` | ok | `true` |
| `export-public-key-raw` | ok | `{"bytes":32}` |
| `export-public-key-spki` | ok | `{"bytes":44}` |
| `export-private-key-refused` | ok | `{"exported":false,"name":"InvalidAccessError"}` |

## Verdict for `[P3]` and the support floor

- **Native WebCrypto Ed25519 suffices in both browsers tested here** (Chrome 159 headless on Windows,
  Firefox 152 headless on Windows). `[P3]`'s condition is therefore satisfied for these target
  browsers: **no fallback implementation was added or installed**, and nothing changed in the
  dependency list.
- **Declared support floor (`[L9]`, `[L17]`/S-j):** one primary demo browser is supported and tested
  end to end — Chrome (Chromium, version 159 in this run); Firefox 152 was also probed and passed the
  same checks. Other browsers are not guaranteed and degrade gracefully.
- **What remains unverified:** Safari/WebKit and any mobile browser were not available on this
  machine, so they were not tested; this is recorded as missing evidence, not implied.

## What this evidence does not claim

- It does not claim support in browsers that were not run here.
- It does not exercise receipt signing, key storage, revocation or any core module — those are
  T-015 and later tasks; this test only establishes the WebCrypto Ed25519 primitives the plan relies
  on.
