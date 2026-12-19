import { expect, it, vi } from "vitest";
import { readFarmV2Consumables } from "./farm-v2-consumables-read";
const flags = {talismans:false, taskGate:()=>false, chaosMail:false};
const gate = "exact joint planter privilege";
const ready = (grant = false) => ({rows:[{result:{status:"ready",items:{mystic_upgrade:4}},planter_upgrade_usable:grant}]});
it("stops on an unready identity before optional reads", async () => {
  const query = vi.fn().mockResolvedValue({rows:[]});
  expect(await readFarmV2Consumables("actor",query,gate,flags)).toEqual({status:409,body:{status:"unverified_identity"}});
  expect(query).toHaveBeenCalledTimes(1);
});
it("uses the defaults and never calls unavailable routines", async () => {
  const query = vi.fn().mockResolvedValue(ready());
  const taskGate = vi.fn();
  expect(await readFarmV2Consumables("actor",query,gate,{...flags,taskGate})).toEqual({status:200,body:{
    mystic_upgrade:4,earth_upgrade:0,planterUpgradeUsable:false,usable:false,mysticUpgradeUsable:false,
    activeEffects:{protectionExpiresAt:null,doubleLandIds:[]},
  }});
  expect(query).toHaveBeenCalledExactlyOnceWith("select farm_v2_rewards.read_consumables($1) as result, "+gate+" as planter_upgrade_usable", ["actor"]);
  expect(taskGate).not.toHaveBeenCalled();
});
it("projects zero earth vouchers distinctly from unavailable, keeps gate and scoped parameters", async () => {
  const active = {protectionExpiresAt:"fixture",doubleLandIds:[1]};
  const query = vi.fn().mockResolvedValueOnce(ready(true)).mockResolvedValueOnce({rows:[{active}]})
    .mockResolvedValueOnce({rows:[{result:{status:"ready",earth_upgrade:3}}]})
    .mockResolvedValueOnce({rows:[{enabled:true}]}).mockResolvedValueOnce({rows:[{result:{status:"ready",quantity:0}}]});
  expect(await readFarmV2Consumables("actor",query,gate,{talismans:true,taskGate:()=>true,chaosMail:true})).toEqual({
    status:200,body:{mystic_upgrade:4, random_earth_pot:0,earth_upgrade:3,planterUpgradeUsable:true,usable:true,mysticUpgradeUsable:false,activeEffects:active},
  });
  expect(query.mock.calls.map(c=>c[1])).toEqual([["actor"],["actor"],["actor"],[],["actor"]]);
});
it.each(["no-grant","throw","negative","unverified"])("omits earth count on %s without failing primary read", async which => {
  const query = vi.fn().mockResolvedValueOnce(ready()).mockResolvedValueOnce({rows:[{enabled:which!=="no-grant"}]});
  if (which === "throw") query.mockRejectedValueOnce(Error("opaque"));
  else query.mockResolvedValueOnce({rows:[{result:{status: which === "unverified" ? "unverified_identity" : "ready",quantity:-1}}]});
  const result = await readFarmV2Consumables("actor",query,gate,{...flags,chaosMail:true});
  expect(result.status).toBe(200);
  expect(result.body).not.toHaveProperty("random_earth_pot");
});
it("keeps the talisman task gate and propagates non-voucher query failures", async () => {
  const query = vi.fn().mockResolvedValueOnce(ready()).mockResolvedValueOnce({rows:[{}]});
  expect((await readFarmV2Consumables("actor",query,gate,{...flags,talismans:true})).body).toMatchObject({usable:false});
  const failure = vi.fn().mockResolvedValueOnce(ready(true)).mockRejectedValueOnce(Error("planter read failed"));
  await expect(readFarmV2Consumables("actor",failure,gate,flags)).rejects.toThrow("planter read failed");
});
