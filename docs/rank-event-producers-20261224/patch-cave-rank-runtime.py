# Candidate only; patch the already capacity-corrected isolated serverless copy.
from pathlib import Path
import sys,hashlib,re,subprocess
entry=Path(sys.argv[1]).resolve()
assert re.findall(r'await import\("([^"]+)"\)',entry.read_text(encoding='utf8'))==['../dist/serverless.mjs']
target=(entry.parent/'../dist/serverless.mjs').resolve()
data=target.read_bytes()
assert hashlib.sha256(data).hexdigest()=='815b4d82645a40d82c6e4b816b5343d90825799eff3fe76c0c0c1ba6d67c3d60'
s=data.decode('utf8')
a=s.index('async function visitFarmV2Cave(input) {'); b=s.index('// src/lib/farm-v2-bonus-sources.ts',a)
p=s[a:b]
old='  return {\n    ownerId: input.targetId,'
assert p.count(old)==1
p=p.replace(old,'  const view = {\n    ownerId: input.targetId,')
end='  };\n}\n'
assert p.count(end)==1
p=p.replace(end,'''  };
  if (input.recordRankVisit) {
    const enabled = player.farmerState?.enabledByLand;
    const farmerActive = grant.targetPaidCrystals >= 999 &&
      (enabled == null || [1,2,3,4,5,6].some(land => enabled[land] === true));
    await input.recordRankVisit(farmerActive);
  }
  return view;
}
''')
s=s[:a]+p+s[b:]
a=s.index('  "/farm/v2/friends/:targetId/cave",');b=s.index('var commitMountainWorkshop',a);p=s[a:b]
old='    const view = await visitFarmV2Cave({'
assert p.count(old)==1
p=p.replace(old,'''    const visitId = req2.query.taskVisit;
    const explicitVisit = typeof visitId === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(visitId);
    const view = await visitFarmV2Cave({''')
old='      targetId: String(req2.params.targetId)\n    });'
assert p.count(old)==1
p=p.replace(old,'''      targetId: String(req2.params.targetId),
      recordRankVisit: explicitVisit ? async (farmerActive) => {
        try {
          await pool.query("select public.farm_v2_note_rank_cave_visit($1,$2,$3)", [
            String(res.locals.authenticatedUserId), String(req2.params.targetId), farmerActive
          ]);
        } catch { console.warn("FARM_RANK_CAVE_VISIT_RECORD_FAILED"); }
      } : undefined
    });''')
old='    const visitId = req2.query.taskVisit;\n    if (recurring'
assert p.count(old)==1
p=p.replace(old,'    if (recurring')
s=s[:a]+p+s[b:]
target.write_bytes(s.encode('utf8'))
subprocess.run(['node','--check',str(target)],check=True)
print('Patched authenticated cave path, runtime SHA256:',hashlib.sha256(target.read_bytes()).hexdigest())