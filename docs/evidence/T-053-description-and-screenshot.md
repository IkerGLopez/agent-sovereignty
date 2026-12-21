# T-053 — English project description and real-UI screenshot

Task: plan T-053 (S4 of `odd/tasks/phase5.md`). Date: 2026-12-21. Branch:
`feat/phase5-deployment-delivery`. Criteria: S3 (English project description explaining
capabilities, behaviour, audience, and the limits `[L1]`–`[L23]` next to the claims) and S5
(≥1 real-UI screenshot, English, showing the inspector or a consent prompt with destination and
arguments).

## Deliverables

- **`docs/submission/description.md`** — English submission text: one-line pitch, what it is
  and the three-origin relocation scenario, audience, capabilities and behaviour mapped to the
  guarantee test ids (`[G1]`–`[G9]`), how it works, the limits `[L1]`–`[L23]` verbatim,
  "what we do not claim" (including the declared unresolved matrix ids `IT-RCP-07` and
  `SEC-LLM-06`), how to verify offline and live, and links (three live origins, repository,
  licence/NOTICE). No technical hypothesis `[H#]` is presented as a finding.
- **`docs/submission/consent-prompt.png`** — real-UI screenshot (1440×2200 PNG, 113,629 bytes,
  SHA-256 `05ed0330661bc0a8e69c5991eaeafd104eed29f0c6d46981587617a0574ca93e`), captured with
  headless Google Chrome from the live origin A page:

  ```
  chrome.exe --headless=new --disable-gpu --no-sandbox --hide-scrollbars \
    --user-data-dir=<temp> --window-size=1440,2200 --virtual-time-budget=15000 \
    --screenshot=docs/submission/consent-prompt.png \
    "https://agent-sovereignty-origin-a.pages.dev/?flow=consent"
  ```

  The captured page shows the Sovereign Wallet real UI in English: the consent prompt
  `Consent for destination agent-sovereignty-origin-b.pages.dev · fields: move_date,
  household_size · labels: internal` with the `Allow this hop` / `Decline this hop` controls,
  the wallet field list with every protected field rendered `protected — not rendered`, the
  single-turn timeline and decision list, and public fields only (`service_tier: standard`,
  `destination_city: Testville`). No synthetic protected value appears in the image.

## Checks

- S3: description covers capabilities, behaviour, audience and the limits `[L1]`–`[L23]`; each
  capability claim carries test ids from the plan's catalogue and the matrix; the two declared
  unresolved ids and the no-claim list are stated.
- S5: the screenshot is the real UI of the live frozen origin A (same bytes as the recorded
  digest list, `docs/evidence/T-051-freeze-digests.json`), English, showing destination and
  arguments on the consent prompt.
- The screenshot uses the live, unmodified origin A page (`?flow=consent` is the shipped
  consent-boundary flow); no test driver was injected.
