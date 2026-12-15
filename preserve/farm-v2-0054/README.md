# Farm V2 0054 — production preservation

The live farm at https://www.yuceluopan.com/farm-v2/index.html serves a build whose
`farm-release.json` points at commit `78fb6741d1310845cc621ba5b77d598a96fcd78e`.
That commit is no longer obtainable from this repository, so the TypeScript source
behind the live farm cannot be rebuilt from git.

This directory preserves what the live site actually serves, byte for byte, and a
recipe that reproduces those exact bytes.

## What was lost

| Check | Result |
| --- | --- |
| `GET /repos/williamLee-codex/qiankun-futian/commits/78fb674…` | `422 No commit found` |
| `GET /repos/…/commits/328fc1e8…` (0054 release pin) | `422 No commit found` |
| `git fetch origin 78fb674…` | `not our ref` |
| any branch or tag containing `artifacts/qiankun-farm/public/images/farm/linlang` | none |
| `git log --all -S "linlang" / "peak-limited" / "season-limited"` | no commits |
| source maps in the served build | none |

Consequence: the production farm source is gone from git and cannot be reconstructed
from the served bundle (the JavaScript is minified and ships no source maps).

## What is preserved

```
artifact/   294 files captured from https://www.yuceluopan.com/farm-v2/
            (index.html, assets/, images/farm/, images/plants/, first-purchase/,
            farm-release.json) — 189,066,080 bytes
manifest.json   provenance, per-file sha256 and sizes, deployment id
reference/0054-expected-manifest.json
            imperial-compass-platform scripts/releases/farm-v2/0054-expected-manifest.json
verify-artifact.mjs   dependency-free integrity check
source/     minimal pnpm workspace that rebuilds dist/public from artifact/
```

Every captured file matches the deployed `farm-release.json` and the imperial 0054
expected manifest: 294/294 sha256 identical.

## Verify

```bash
node preserve/farm-v2-0054/verify-artifact.mjs
```

Expected tail: `Farm V2 0054 production artifact verified against preserved manifest`.

## Rebuild and re-release

`source/` satisfies the contract of `imperial-compass-platform/scripts/prepare-farm-v2.mjs`
(a committed checkout whose `artifacts/qiankun-farm/package.json` is named
`@workspace/qiankun-farm` and whose `build` script writes `dist/public`). The build has
no npm dependencies: it copies `artifact/` and converts the approved coin icon back to
its pre-matte RGB form so imperial's `remove-approved-coin-matte.mjs` re-derives the
published RGBA file exactly.

```bash
cd imperial-compass-platform
node scripts/prepare-farm-v2.mjs --source <this-branch-checkout>/preserve/farm-v2-0054/source
node scripts/verify-farm-v2-artifact.mjs
```

The regenerated `public/farm-v2/farm-release.json` carries the same 294 sha256 values as
production; only `commit` changes to the checkout's HEAD.

## Limits

- This is the deployed build output, not the original TypeScript source. Code changes
  to the farm require the real source line; this branch cannot be edited as if it were
  the app.
- Anything served outside `/farm-v2/` (the Next.js shell, API routes) is out of scope.

## Rule for future releases

Keep the farm source commit reachable: tag or push the exact commit that a production
build consumes before deploying, and record it next to the release manifest. A build
whose source commit is unreachable is not reproducible, no matter how complete the
deployed artifact looks.
