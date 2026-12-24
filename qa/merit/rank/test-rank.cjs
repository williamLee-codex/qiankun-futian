const {PGlite}=require(process.env.FARM_PGLITE_MODULE||'@electric-sql/pglite');
const fs=require('node:fs'),path=require('node:path');
const sql=f=>fs.readFileSync(path.join(__dirname,f),'utf8');
(async()=>{const db=new PGlite();try{await db.exec(sql('rank-fixture.sql'));await db.exec(sql('leaderboard-before.sql'));if(process.argv[2]==='green')await db.exec(sql('leaderboard-candidate.sql'));const r=await db.exec(sql('rank-test.sql'));console.log(JSON.stringify(r));}finally{await db.close()}})().catch(e=>{console.error(e.message); process.exit(1)});
