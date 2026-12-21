import {describe,expect,it,vi} from "vitest";
import {ordinaryChaosClaim, ordinaryChaosSnapshotFeatures} from "./farm-v2-ordinary-chaos-delivery";
describe("maintained ordinary Chaos claim mode",()=>{
  const userId="00000000-0000-4000-8000-000000000101";
  it("preserves the legacy caller only while mail is off",async()=>{
    const old=vi.fn(async()=>({credited:1})),queue=vi.fn();
    expect(await ordinaryChaosClaim(false,userId,queue,old)).toEqual({status:200,body:{credited:1}});
    expect(queue).not.toHaveBeenCalled();
    expect(old).toHaveBeenCalledOnce();
  });
  it.each([["ineligible",403],["unverified_identity",403],["busy",409],["legacy",503],["paused",200]] as const)
    ("handles %s without falling through to a direct credit",async(state,code)=>{
      const old=vi.fn(),queue=vi.fn(async()=>({status:state}));
      const receipt=await ordinaryChaosClaim(true,userId,queue,old);
      expect(receipt.status).toBe(code);
      expect(queue).toHaveBeenCalledExactlyOnceWith(userId);
      expect(old).not.toHaveBeenCalled();
    });
  it("doesn't reveal a database failure or credit stock when mail status cannot be verified",async()=>{
    const old=vi.fn(),queue=vi.fn(async()=>{throw Error("fixture database detail");});
    expect(await ordinaryChaosClaim(true,userId,queue,old)).toEqual({status:503,body:{error:"FARM_ORDINARY_CHAOS_MAIL_UNAVAILABLE"}});
    expect(old).not.toHaveBeenCalled();
  });
  it("publishes a verified mail mode, and never calls storage in disabled or new-player snapshots",async()=>{
    const mode=vi.fn(async()=>"paused" as const);
    expect(await ordinaryChaosSnapshotFeatures({localCoins:false,chaosCrystalMail:false,alreadyTracked:true,readMode:mode})).toBeUndefined();
    expect(await ordinaryChaosSnapshotFeatures({localCoins:false,chaosCrystalMail:true,alreadyTracked:false,readMode:mode})).toEqual({chaosCrystalMail:true});
    expect(mode).not.toHaveBeenCalled();
    expect(await ordinaryChaosSnapshotFeatures({localCoins:true,chaosCrystalMail:true,alreadyTracked:true,readMode:mode})).toEqual({localCoins:true,chaosCrystalMail:true,ordinaryChaosDelivery:"paused"});
    mode.mockRejectedValueOnce(Error("fixture offline"));
    expect(await ordinaryChaosSnapshotFeatures({localCoins:false,chaosCrystalMail:true,alreadyTracked:true,readMode:mode})).toEqual({chaosCrystalMail:true,ordinaryChaosDelivery:"unavailable"});
  });
});
