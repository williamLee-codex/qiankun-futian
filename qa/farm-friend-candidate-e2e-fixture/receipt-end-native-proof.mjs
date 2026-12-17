import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import assert from "node:assert/strict";
import {test} from "node:test";

test("native receipt End updates both exact permits or neither", async()=>{
 if(!process.env.PGLITE_ENTRY)throw new Error("Local PGlite path is required");
 const {PGlite}=await import(pathToFileURL(process.env.PGLITE_ENTRY).href);
 const src=await readFile(new URL("../../artifacts/api-server/src/lib/farm-v2-friend-player-batch-native.ts",import.meta.url),"utf8");
 const read=src.match(/`(SELECT p\.operation_id AS "operationId"[^\x60]+)`/)?.[1];
 const write=src.match(/`(WITH matched AS MATERIALIZED[^\x60]+)`/)?.[1];
 assert.ok(read&&write);
 const id=n=>"11111111-1111-4111-8111-"+String(n).padStart(12,"0");
 const db=new PGlite();
 const a=[id(1),id(2),id(3),"farm-assist-all:1:"+id(4),"ASSIST","1"];
 const b=[...a,id(5),id(6)];
 try{
  await db.exec(`
   CREATE TABLE public.farm_v2_friend_batch_pair_v1(
    actor_id uuid,target_id uuid,parent_id uuid,request_id text,kind text,day_start bigint,
    operation_id uuid PRIMARY KEY,target_operation_id uuid NOT NULL);
   CREATE TABLE public.farm_v2_authorization_attempt(
    id uuid PRIMARY KEY,user_id text,request_id text,action text,state text,core_settled_at timestamptz);
  `);
  await db.query("INSERT INTO public.farm_v2_friend_batch_pair_v1 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",b);
  await db.query("INSERT INTO public.farm_v2_authorization_attempt VALUES ($1,$2,$3,'FRIEND:ASSIST','SETTLED',NULL),($4,$5,$3,'FRIEND:ASSIST','OPEN',NULL)",[id(5),id(1),a[3],id(6),id(2)]);
  assert.deepEqual((await db.query(read,a)).rows,[]);
  assert.equal((await db.query(write,b)).affectedRows,0);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM public.farm_v2_authorization_attempt WHERE core_settled_at IS NOT NULL")).rows[0].n,0);
  await db.query("UPDATE public.farm_v2_authorization_attempt SET state='FENCED' WHERE id=$1",[id(6)]);
  assert.deepEqual((await db.query(read,a)).rows,[{operationId:id(5),targetOperationId:id(6),coreSettled:false}]);
  assert.equal((await db.query(write,[...b.slice(0,7),id(7)])).affectedRows,0);
  await db.exec("BEGIN");
  assert.equal((await db.query(write,b)).affectedRows,2);
  await db.exec("ROLLBACK");
  assert.equal((await db.query(read,a)).rows[0].coreSettled,false);
  assert.equal((await db.query(write,b)).affectedRows,2);
  const once=(await db.query("SELECT id,core_settled_at::text AS at FROM public.farm_v2_authorization_attempt ORDER BY id")).rows;
  assert.deepEqual((await db.query(read,a)).rows,[{operationId:id(5),targetOperationId:id(6),coreSettled:true}]);
  assert.equal((await db.query(write,b)).affectedRows,2);
  const twice=(await db.query("SELECT id,core_settled_at::text AS at FROM public.farm_v2_authorization_attempt ORDER BY id")).rows;
  assert.deepEqual(once,twice);
 }finally{await db.close();}
});
