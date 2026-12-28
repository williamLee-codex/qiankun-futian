const fs=require('node:fs');const path=require('node:path');
(async()=>{const {PGlite}=await import('file:///C:/Users/willi/farm-boards-pglite-36035a3/node_modules/@electric-sql/pglite/dist/index.js');const pg=new PGlite();try{
const dir=path.join(__dirname,'deploy/farm-v2-api/migrations');for(const file of ['exploration-v1.fixture.sql','exploration-v1-up.sql','exploration-v1.test.sql']){let sql=fs.readFileSync(path.join(dir,file),'utf8');if(file.endsWith('.test.sql')) sql=sql.split('CREATE EXTENSION dblink;')[0];await pg.exec(sql);console.log('PASS',file)}
console.log('PGlite PostgreSQL engine, no external DB; dblink multi-session test not executed');}finally{await pg.close()}})().catch(e=>{console.error(e);process.exit(1)});
