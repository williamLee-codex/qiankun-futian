import {timingSafeEqual} from "node:crypto";
import {sql,type SQL} from "drizzle-orm";

type Reader={execute(statement:SQL):Promise<{rows:Record<string,unknown>[]} >};

// Restore the 0051 transport only. The original maintenance SQL and its
// grants must be verified before enabling; no release rule or payout is
// reimplemented here.
export async function runFarmV2RankMailSweep(db:Reader,authorization?:string,env:Record<string,string|undefined>=process.env){
  const classic=env.FARM_V2_RANK_MAIL_ENABLED==="1";
  const terrace=env.FARM_V2_TERRACE_BREAK_RANK_MAIL_V1_ENABLED==="1";
  const craft=env.FARM_V2_TERRACE_CRAFT_RANK_MAIL_V1_ENABLED==="1";
  const harmony=env.FARM_V2_TERRACE_HARMONY_RANK_MAIL_V1_ENABLED==="1";
  if(!classic&&!terrace&&!craft&&!harmony)return {status:404,body:{error:"FARM_V2_RANK_MAIL_DISABLED"}};
  const secret=env.CRON_SECRET;
  const provided=Buffer.from(authorization?.match(/^Bearer ([^\s]{1,256})$/i)?.[1]??"");
  const expected=Buffer.from(secret??"");
  if(!secret||provided.length!==expected.length||!timingSafeEqual(provided,expected))
    return {status:403,body:{error:"FARM_V2_RANK_MAIL_FORBIDDEN"}};
  const result=classic?(await db.execute(sql`select public.farm_v2_rank_mail_maintenance() as result`)).rows[0]?.result:undefined;
  if(classic&&(!result||typeof result!=="object"))throw new Error("FARM_V2_RANK_MAIL_UNAVAILABLE");
  if(!terrace&&!craft&&!harmony)return {status:200,body:result};
  let terraceBreakMail:unknown,terraceCraftMail:unknown,terraceHarmonyMail:unknown;
  if(terrace){try{
    terraceBreakMail=(await db.execute(sql`select public.farm_v2_break_rank_mail_maintenance_v1() as result`)).rows[0]?.result;
    if(!terraceBreakMail||typeof terraceBreakMail!=="object")throw Error("FARM_V2_TERRACE_RANK_MAIL_UNAVAILABLE");
  }catch{
    if(!classic&&!craft&&!harmony)return {status:503,body:{error:"FARM_V2_TERRACE_RANK_MAIL_UNAVAILABLE"}};
    terraceBreakMail={status:"unavailable"};
  }}
  if(craft){try{
    terraceCraftMail=(await db.execute(sql`select public.farm_v2_craft_rank_mail_maintenance_v1() as result`)).rows[0]?.result;
    if(!terraceCraftMail||typeof terraceCraftMail!=="object")throw Error("FARM_V2_TERRACE_CRAFT_MAIL_UNAVAILABLE");
  }catch{
    if(!classic&&!terrace&&!harmony)return {status:503,body:{error:"FARM_V2_TERRACE_CRAFT_MAIL_UNAVAILABLE"}};
    terraceCraftMail={status:"unavailable"};
  }}
  if(harmony){try{
    terraceHarmonyMail=(await db.execute(sql`select public.farm_v2_harmony_rank_mail_maintenance_v1() as result`)).rows[0]?.result;
    if(!terraceHarmonyMail||typeof terraceHarmonyMail!=="object")throw Error("FARM_V2_TERRACE_HARMONY_MAIL_UNAVAILABLE");
  }catch{
    if(!classic&&!terrace&&!craft)return {status:503,body:{error:"FARM_V2_TERRACE_HARMONY_MAIL_UNAVAILABLE"}};
    terraceHarmonyMail={status:"unavailable"};
  }}
  return {status:200,body:{...(result as object ?? {}),...(terrace?{terraceBreakMail}:{}),...(craft?{terraceCraftMail}:{}),...(harmony?{terraceHarmonyMail}:{})}};
}
