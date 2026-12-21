import {timingSafeEqual} from "node:crypto";
import {sql,type SQL} from "drizzle-orm";

type Reader={execute(statement:SQL):Promise<{rows:Record<string,unknown>[]} >};

const authorized=(authorization:string|undefined,secret:string|undefined)=>{
  const provided=Buffer.from(authorization?.match(/^Bearer ([^\s]{1,256})$/i)?.[1]??"");
  const expected=Buffer.from(secret??"");
  return Boolean(secret)&&provided.length===expected.length&&timingSafeEqual(provided,expected);
};

// Restore the 0051 transport only. The original maintenance SQL and its
// grants must be verified before enabling; no release rule or payout is
// reimplemented here.
export async function runFarmV2RankMailSweep(db:Reader,authorization?:string,env:Record<string,string|undefined>=process.env){
  if(env.FARM_V2_RANK_MAIL_ENABLED!=="1")
    // A bare 404 reads like a missing route; name the switch that is off.
    return {status:404,body:{error:"FARM_V2_RANK_MAIL_DISABLED",reason:"flag_off",
      hint:"set FARM_V2_RANK_MAIL_ENABLED=1 after farm_v2_rank_mail_maintenance() is installed and its grants are verified"}};
  if(!authorized(authorization,env.CRON_SECRET))
    return {status:403,body:{error:"FARM_V2_RANK_MAIL_FORBIDDEN",reason:"cron_secret"}};
  const result=(await db.execute(sql`select public.farm_v2_rank_mail_maintenance() as result`)).rows[0]?.result;
  if(!result||typeof result!=="object")throw new Error("FARM_V2_RANK_MAIL_UNAVAILABLE");
  return {status:200,body:result};
}

/**
 * Explains why the weekly settlement sweep answers 404/403/paused without
 * running any payout. Read-only: every query below is a catalog or control-row
 * lookup, so it is safe to call on production.
 */
export async function runFarmV2RankSettlementStatus(db:Reader,authorization?:string,env:Record<string,string|undefined>=process.env){
  if(!authorized(authorization,env.CRON_SECRET))
    return {status:403,body:{error:"FARM_V2_RANK_FORBIDDEN"}};
  const flagOn=env.FARM_V2_RANK_MAIL_ENABLED==="1";
  const present=async(relation:string)=>{
    const row=(await db.execute(sql`select to_regclass(${relation}) is not null as present`)).rows[0];
    return row?.present===true;
  };
  const routinePresent=(await db.execute(
    sql`select to_regprocedure('public.farm_v2_rank_mail_maintenance()') is not null as present`)).rows[0]?.present===true;
  const settlementTable=await present("farm_v2_rank.rank_settlement_control");
  const mailTable=await present("farm_v2_rank.reward_mail_control");
  const settlementEnabled=settlementTable
    ? (await db.execute(sql`select enabled from farm_v2_rank.rank_settlement_control limit 1`)).rows[0]?.enabled===true
    : null;
  const mailEnabled=mailTable
    ? (await db.execute(sql`select send_enabled and claim_enabled as enabled from farm_v2_rank.reward_mail_control limit 1`)).rows[0]?.enabled===true
    : null;
  const blockers=[
    ...(flagOn?[]:["FARM_V2_RANK_MAIL_ENABLED is not 1"]),
    ...(routinePresent?[]:["public.farm_v2_rank_mail_maintenance() is not installed"]),
    ...(settlementEnabled===false&&mailEnabled===false?["both settlement and reward mail controls are off"]:[]),
  ];
  return {status:200,body:{flagOn,routinePresent,settlementEnabled,mailEnabled,
    blocked:blockers.length>0,blockers,sweepWouldReturn:!flagOn?404:blockers.length?200:"200"}};
}
