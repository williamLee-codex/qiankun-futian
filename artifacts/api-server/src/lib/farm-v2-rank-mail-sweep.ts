import {timingSafeEqual} from "node:crypto";
import {sql,type SQL} from "drizzle-orm";

type Reader={execute(statement:SQL):Promise<{rows:Record<string,unknown>[]} >};

// Restore the 0051 transport only. The original maintenance SQL and its
// grants must be verified before enabling; no release rule or payout is
// reimplemented here.
export async function runFarmV2RankMailSweep(db:Reader,authorization?:string,env:Record<string,string|undefined>=process.env){
  if(env.FARM_V2_RANK_MAIL_ENABLED!=="1")return {status:404,body:{error:"FARM_V2_RANK_MAIL_DISABLED"}};
  const secret=env.CRON_SECRET;
  const provided=Buffer.from(authorization?.match(/^Bearer ([^\s]{1,256})$/i)?.[1]??"");
  const expected=Buffer.from(secret??"");
  if(!secret||provided.length!==expected.length||!timingSafeEqual(provided,expected))
    return {status:403,body:{error:"FARM_V2_RANK_MAIL_FORBIDDEN"}};
  const result=(await db.execute(sql`select public.farm_v2_rank_mail_maintenance() as result`)).rows[0]?.result;
  if(!result||typeof result!=="object")throw new Error("FARM_V2_RANK_MAIL_UNAVAILABLE");
  return {status:200,body:result};
}
