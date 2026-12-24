from pathlib import Path
import hashlib, json, re, shutil, subprocess, sys
# Input is an isolated copy of the verified previous deployment, not a live project.
base, stage, manifest = map(Path, sys.argv[1:4])
records=json.loads(manifest.read_text('utf-8-sig'))
sha=lambda p:hashlib.sha1(p.read_bytes()).hexdigest()
for rec in records:
    assert sha(base/rec['path'])==rec['sha1'],rec['path']
entry=Path('.vercel/output/functions/api/index.func/api/index.mjs')
# Resolve the entry actually loaded by the production handler (not the unrelated index bundle).
matches=re.findall(r'await import\("([^"]+)"\)', (base/entry).read_text('utf-8'))
assert len(matches)==1,matches
target=(base/entry.parent/matches[0]).resolve().relative_to(base.resolve())
assert target.as_posix()=='.vercel/output/functions/api/index.func/dist/serverless.mjs',target
assert not stage.exists(),stage
shutil.copytree(base/'.vercel',stage/'.vercel')
subprocess.run([sys.executable,str(Path(__file__).with_name('patch-formal-api.py')),str(stage/target)],check=True)
assert sha(stage/target)!=sha(base/target)
for rec in records:
    if rec['path']!=target.as_posix():
        assert sha(stage/rec['path'])==rec['sha1'],rec['path']
subprocess.run(['node','--check',str(stage/target)],check=True)
print(json.dumps({'entry':entry.as_posix(),'runtime':target.as_posix(),'changedSha1':sha(stage/target),'unchanged':len(records)-1,'total':len(records)}))
