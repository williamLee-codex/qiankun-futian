# Peak inbox navigation verification

Source commit: 69deeb0b86e083c4f9e7f70e656e3159b1d7ef0d

Playwright ran the actual FarmRankCandidatePanel in headless Microsoft Edge at
1366 × 768. The local harness supplied a fixture rank with an earned position
and intercepted the destination so it could observe navigation without a login.

1. Open Peak and select the personal rank view.
2. Verify the inbox link targets the top-level window.
3. Click the link and wait for the browser location to become /inbox.

Result: passed. This covers browser navigation only. The signed-in Core inbox,
award issuance, claiming and asset credit are outside this verification.
