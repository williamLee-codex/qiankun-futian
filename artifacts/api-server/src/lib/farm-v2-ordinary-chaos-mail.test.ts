import { expect,it,vi } from "vitest";
import {createOrdinaryChaosMailbox} from "./farm-v2-ordinary-chaos-mail";
const actor="00000000-0000-4000-8000-000000000011";
it("falls back only when the database's ordinary inbox routine is not installed or explicitly legacy",async()=>{
 const missing=vi.fn(async()=>({rows:[{allowed:false}]}));
 expect(await createOrdinaryChaosMailbox(missing).queue(actor)).toEqual({status:"legacy"});
 expect(missing).toHaveBeenCalledTimes(1);
 const paused=vi.fn().mockResolvedValueOnce({rows:[{allowed:true}]}).mockResolvedValueOnce({rows:[{result:{status:"paused"}}]});
 expect(await createOrdinaryChaosMailbox(paused).queue(actor)).toEqual({status:"paused"});
 expect(paused).toHaveBeenLastCalledWith("select farm_v2_rewards.queue_ordinary_chaos($1) as result",[actor]);
});
it("does not fall back to stock credit if settlement fails or its receipt is invalid",async()=>{
 const query=vi.fn().mockResolvedValueOnce({rows:[{allowed:true}]}).mockResolvedValueOnce({rows:[{result:{status:"inbox",queued:24,pendingInbox:24}}]});
 await expect(createOrdinaryChaosMailbox(query).queue(actor)).rejects.toThrow("FARM_ORDINARY_CHAOS_BAD_RECEIPT");
 const failure=vi.fn().mockResolvedValueOnce({rows:[{allowed:true}]}).mockRejectedValueOnce(new Error("DATABASE_NOT_READY"));
 await expect(createOrdinaryChaosMailbox(failure).queue(actor)).rejects.toThrow("DATABASE_NOT_READY");
});
it("returns only a bounded receipt and never allows the caller to supply an asset or quantity",async()=>{
 const query=vi.fn().mockResolvedValueOnce({rows:[{allowed:true}]}).mockResolvedValueOnce({rows:[{result:{status:"inbox",queued:9,pendingInbox:120,quantity:999}}]});
 expect(await createOrdinaryChaosMailbox(query).queue(actor)).toEqual({status:"inbox",queued:9,pendingInbox:120});
 expect(query).toHaveBeenLastCalledWith("select farm_v2_rewards.queue_ordinary_chaos($1) as result",[actor]);
 await expect(createOrdinaryChaosMailbox(query).queue("not-member")).rejects.toThrow("AUTH_REQUIRED");
});
it("validates signed-in mode and limits the automatic sweep to a bounded server operation",async()=>{
 const query=vi.fn()
  .mockResolvedValueOnce({rows:[{allowed:true}]}).mockResolvedValueOnce({rows:[{result:"inbox"}]})
  .mockResolvedValueOnce({rows:[{allowed:true}]}).mockResolvedValueOnce({rows:[{result:{status:"inbox",processed:4,failed:1}}]});
 const api=createOrdinaryChaosMailbox(query);
 expect(await api.mode()).toBe("inbox");
 expect(await api.sweep()).toEqual({status:"inbox",processed:4,failed:1});
 expect(query).toHaveBeenLastCalledWith("select farm_v2_rewards.sweep_ordinary_chaos_inbox(5) as result",[]);
});
