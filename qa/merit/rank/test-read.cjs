const fs=require('node:fs'),path=require('node:path'),{PGlite}=require(process.env.FARM_PGLITE_MODULE||'@electric-sql/pglite');
const sql=f=>fs.readFileSync(path.join(__dirname,f),'utf8');
(async()=>{const db=new PGlite();try{await db.exec(sql('rank-fixture.sql'));await db.exec(sql('leaderboard-candidate.sql'));await db.exec(sql('read-before.sql'));if(process.argv[2]==='green')await db.exec(sql('read-candidate.sql'));console.log(JSON.stringify(await db.exec(sql('read-test.sql'))));}finally{await db.close()}})().catch(e=>{console.error(e.message);process.exit(1)});
