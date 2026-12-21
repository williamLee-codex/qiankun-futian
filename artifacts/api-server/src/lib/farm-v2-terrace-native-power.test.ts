import { expect,it,vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { farmAuthorityContext } from "./farm-v2-authority-context";
import { readLockedNaturalTapBaseRoll } from "./farm-v2-terrace-native-power";

const actorId="a1111111-1111-4111-8111-111111111111";
const teamId="a2222222-2222-4222-8222-222222222222";
const operationId="a3333333-3333-4333-8333-333333333333";
const scope={actorId,teamId,requestId:"tap:1",week:"2026-12-14",authorityAt:"2026-12-14T08:00:00+08:00"};
const state={
 access_state:{historicallyUnlocked:[1,2,3,4,5,6],firstUnlockedAt:{1:0,2:12,3:13,4:14,5:15,6:16}},
 pet_state:{owned:["尋星犬","辟邪狻猊","噬時諦聽","乾坤麒麟"]},
};
const tx=(row:Record<string,unknown>)=>({execute:vi.fn()
 .mockResolvedValueOnce({rows:[{state:"OPEN"}]}).mockResolvedValueOnce({rows:[state]})
 .mockResolvedValueOnce({rows:[row]})});

it.each([[0,115],[0.5,136],[0.999999,157]])("uses real-source bindings and approved full power (wave %d)",async(wave,baseStrike)=>{
 const db=tx({friends:80,wave});
 expect(await farmAuthorityContext.run({userId:actorId,qualification:999,operationId},()=>readLockedNaturalTapBaseRoll(db,scope)))
 .toEqual({status:"READY",baseStrike});
 const q=new PgDialect().sqlToQuery(db.execute.mock.calls[2]![0]);
 expect(q.params).toEqual([actorId,teamId,scope.week,scope.authorityAt]);
 expect(q.sql).toContain("lock_native_strike_friend_count_v1");
 expect(q.sql).toContain("random()");
});
it("does not turn missing current paid/relationship evidence into zero",async()=>{
 const absent=tx({friends:80,wave:0.5});
 expect(await readLockedNaturalTapBaseRoll(absent,scope)).toEqual({status:"NOT_READY",reason:"PAID_AUTHORITY_UNVERIFIED"});
 expect(absent.execute).not.toHaveBeenCalled();
 const incorrect=tx({wave:0.5});
 expect(await farmAuthorityContext.run({userId:actorId,qualification:999,operationId},()=>readLockedNaturalTapBaseRoll(incorrect,scope)))
 .toEqual({status:"NOT_READY",reason:"FRIEND_OR_ROLL_UNVERIFIED"});
});
