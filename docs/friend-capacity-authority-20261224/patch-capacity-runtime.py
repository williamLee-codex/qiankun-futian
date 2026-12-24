# Validate & patch only the active Vercel runtime module of an isolated copy.
from pathlib import Path
import hashlib, re, sys, subprocess
entry=Path(sys.argv[1]).resolve()
assert entry.name=='index.mjs' and entry.parent.name=='api'
m=re.findall(r'await import\("([^"]+)"\)',entry.read_text(encoding='utf-8'))
assert m==['../dist/serverless.mjs'],m
target=(entry.parent/m[0]).resolve()
assert target.name=='serverless.mjs'
before=target.read_bytes()
assert hashlib.sha256(before).hexdigest()=='b9d9dbbf819b6f899203fa804bdde6dc88da707287c083718248555590cd0f57'
s=before.decode('utf-8')
old='''function workshopPublicState(w) {
  const state = workshopState(w), lingyun = workshopLingyun(state);
  return {
    state,
    lingyun,
    friendCapacity: 30 + lingyun,'''
new='''function workshopPublicState(w) {
  const state = workshopState(w), lingyun = workshopLingyun(state);
  const ginseng = state.pots.find(p => p.species === 3 && p.displayed);
  const ability = ginseng ? potAbilityForGrade(3, ginseng.grade) : null;
  if (ability && ability.kind !== "friends") throw new Error("FRIEND_CAPACITY_SOURCE_UNAVAILABLE");
  return {
    state,
    lingyun,
    friendCapacity: 30 + (ability ? ability.slots : 0),'''
assert s.count(old)==1
target.write_bytes(s.replace(old,new,1).encode('utf-8'))
subprocess.run(['node','--check',str(target)],check=True)
print('Patched exact active runtime only:',hashlib.sha256(target.read_bytes()).hexdigest())