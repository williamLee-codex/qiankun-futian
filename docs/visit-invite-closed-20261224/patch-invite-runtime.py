from pathlib import Path
import hashlib,sys,re,subprocess
entry=Path(sys.argv[1]).resolve()
assert re.findall(r'await import\("([^"]+)"\)',entry.read_text('utf8'))==['../dist/serverless.mjs']
target=(entry.parent/'../dist/serverless.mjs').resolve()
data=target.read_bytes()
assert hashlib.sha256(data).hexdigest()=='a2ee4d13b183de4ad3801b85904811ca0f731d5d03ed84f95b540b1d5f29a645'
s=data.decode('utf8')
marker='router2.get(\n  "/farm/v2/friends/:targetId/cave",'
assert s.count(marker)==1
routes='''router2.get("/farm/v2/friends/visit-invite", authorizedRoute(async (_req,res) => {
  res.setHeader("Cache-Control","private, no-store");
  const {rows}=await pool.query("select public.farm_v2_visit_invite_status_v1($1::uuid) as result",[String(res.locals.authenticatedUserId)]);
  const result=rows[0]?.result;
  if(!result||result.status!=="ready"){res.status(503).json({status:"unavailable"});return;}
  res.json(result);
}));
router2.post("/farm/v2/friends/visit-invite", authorizedRoute(async (req,res) => {
  res.setHeader("Cache-Control","private, no-store");
  if(req.body!=null&&(typeof req.body!=="object"||Array.isArray(req.body)||Object.keys(req.body).length!==0)){res.status(400).json({status:"invalid"});return;}
  const {rows}=await pool.query("select public.farm_v2_visit_invite_all_v1($1::uuid) as result",[String(res.locals.authenticatedUserId)]);
  const result=rows[0]?.result;
  if(result?.status==="closed"){res.status(409).json(result);return;}
  if(result?.status!=="complete"){res.status(503).json({status:"unavailable"});return;}
  res.json(result);
}));
'''
target.write_bytes(s.replace(marker,routes+marker,1).encode('utf8'))
subprocess.run(['node','--check',str(target)],check=True)
print('Patched authorized invite routes only:',hashlib.sha256(target.read_bytes()).hexdigest())