import express from "express";
import {once} from "node:events";
import {expect,test,vi} from "vitest";
import {mountFarmV2ReleasedRosterStatus} from "./farm-v2-released-roster";

test("preserves the 0051 status gate, session boundary, and private projection",async()=>{
 const previous=process.env.FARM_V2_RELEASED_ROSTER_STATUS;
 const app=express();
 app.use((req,res,next)=>{
  res.locals.launchToken=req.header("authorization")??"";
  res.locals.authenticatedUserId="DEADBEEF-0000-4000-8000-000000000001";
  next();
 });
 const read=vi.fn(async()=>({friends:[]}));
 mountFarmV2ReleasedRosterStatus(app,read);
 const server=app.listen(0,"127.0.0.1");
 await once(server,"listening");
 try{
  const bound=server.address();
  if(!bound||typeof bound==="string")throw new Error("expected local listener");
  const url="http://127.0.0.1:"+bound.port+"/farm/v2/friends/status?ids=friend";
  process.env.FARM_V2_RELEASED_ROSTER_STATUS="0";
  const off=await fetch(url);
  expect(off.status).toBe(404);
  expect(await off.json()).toEqual({error:"FARM_FRIEND_STATUS_UNAVAILABLE"});
  process.env.FARM_V2_RELEASED_ROSTER_STATUS="1";
  const invalid=await fetch(url,{headers:{authorization:"old-launch"}});
  expect(invalid.status).toBe(401);
  expect(await invalid.json()).toEqual({error:"FARM_SESSION_NOT_ACTIVE"});
  expect(read).not.toHaveBeenCalled();
  const token="fvs1."+"a".repeat(43);
  const ok=await fetch(url,{headers:{authorization:token}});
  expect(ok.status).toBe(200);
  expect(ok.headers.get("cache-control")).toBe("private, no-store");
  expect(await ok.json()).toEqual({friends:[]});
  expect(read).toHaveBeenCalledExactlyOnceWith("deadbeef-0000-4000-8000-000000000001",token,{ids:"friend"});
 }finally{
  if(previous===undefined)delete process.env.FARM_V2_RELEASED_ROSTER_STATUS;
  else process.env.FARM_V2_RELEASED_ROSTER_STATUS=previous;
  await new Promise<void>(resolve=>server.close(()=>resolve()));
 }
});
