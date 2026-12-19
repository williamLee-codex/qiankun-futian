/** Loopback-only development gate. Under a hosted environment the proof is never callable. */
export function oneClickLoopbackOnly(env:Record<string,string|undefined>,remote:string|undefined){
 if(env.NODE_ENV!=="test"||env.VERCEL_ENV||env.FARM_V2_ONE_CLICK_FRIEND_PROOF!=="1"||
    (remote!=="127.0.0.1"&&remote!=="::ffff:127.0.0.1"))return false;
 try{
  const db=new URL(env.DATABASE_URL??""), platform=new URL(env.PLATFORM_BASE_URL??"");
  return ["postgres:","postgresql:"].includes(db.protocol)&&db.hostname==="127.0.0.1"&&!!db.port&&
   db.pathname==="/farm_v2_friend_one_click"&&!db.search&&!db.hash&&platform.protocol==="http:"&&
   platform.hostname==="127.0.0.1"&&!!platform.port&&platform.pathname==="/"&&
   !platform.username&&!platform.password&&!platform.search&&!platform.hash;
 }catch{return false;}
}
export function parseOneClickBody(value:unknown):"BORROW"|"ASSIST"{
 if(value&&typeof value==="object"&&!Array.isArray(value)&&Object.keys(value).length===1&&Object.hasOwn(value,"kind")){
  const kind=(value as {kind:unknown}).kind;if(kind==="BORROW"||kind==="ASSIST")return kind;
 }
 throw new Error("INVALID_FRIEND_REQUEST");
}
