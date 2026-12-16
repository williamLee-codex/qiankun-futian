# Production baseline for pre-deploy comparison

`prod-farm-release-e6a5e2dd.json` is the manifest served by
https://www.yuceluopan.com/farm-v2/farm-release.json on 2026-12-16
(commit `e6a5e2ddc62bba295d5fda706bc0ac6b1047f3e2`, 344 files).

Before any deployment, diff the candidate `farm-release.json` against this file:

```bash
python3 - <<'PY'
import json
prod = json.load(open("preserve/production-baseline/prod-farm-release-e6a5e2dd.json"))["files"]
cand = json.load(open("artifacts/qiankun-farm/dist/public/farm-release.json"))["files"]
print("removed", len(set(prod) - set(cand)), "added", len(set(cand) - set(prod)),
      "changed", sum(1 for k in set(prod) & set(cand) if prod[k] != cand[k]))
PY
```

A candidate that removes production files is not deployable, whatever else it
improves. Refresh this file only from a live deployment, never from a branch.
