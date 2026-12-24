from pathlib import Path
import hashlib,json,shutil,subprocess
home=Path.home();base=home/'farm-merit-runtime-prebuilt-20261224';candidate=home/'terrace-final-read-20261224';stage=home/'farm-terrace-header-final-prebuilt-20261224'
rel=Path('.vercel/output/functions/api/index.func/dist/serverless.mjs');before='b9d9dbbf819b6f899203fa804bdde6dc88da707287c083718248555590cd0f57';after='afbff169775fe1a4ac8c87db8557baec80bae05e1aa27c218a19e19f0b311e95'
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
assert sha(base/rel)==before
assert sha(candidate/'serverless-versioned.mjs')==after
assert not stage.exists()
expected=json.loads((home/'farm-merit-rank-consolidated-20261224/farm-remote-manifest.json').read_text('utf-8-sig'))
assert len(expected)==23
assert all(hashlib.sha1((base/r['path']).read_bytes()).hexdigest()==r['sha1'] for r in expected if Path(r['path'])!=rel)
shutil.copytree(base/'.vercel',stage/'.vercel')
shutil.copy2(candidate/'serverless-versioned.mjs',stage/rel)
assert sha(stage/rel)==after
for f in (base/'.vercel/output').rglob('*'):
 if f.is_file() and f.relative_to(base)!=rel: assert sha(stage/f.relative_to(base))==sha(f),f
subprocess.run(['node','--check',str(stage/rel)],check=True)
report={'base':'dpl_A2uC8XAvN5seY6nh4BoVALPvwWXm','unchangedOfficialFiles':22,'changedRuntime':rel.as_posix(),'sha256':after,'bytes':(stage/rel).stat().st_size,'boardCandidatePin':'fca85742b3727d341d721d584064671c05dbe77aa4b4afe84627e4265b0d3dfd','productionUntouched':True}
(candidate/'farm-stage-versioned-evidence.json').write_text(json.dumps(report,indent=2),encoding='utf-8');print(json.dumps(report))
