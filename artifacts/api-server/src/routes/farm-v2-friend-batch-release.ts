import type { IRouter } from "express";
type Kind = "ASSIST" | "BORROW";
type Run = (input: Readonly<{actorId:string;launchToken:string;requestId:string;kind:Kind;mode:"start"|"receipt"}>) => Promise<{status:number;body:object}>;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const token=/^fvs1\.[A-Za-z0-9_-]{43}$/;

/** Production route owner must supply the attested handler explicitly after
 * approving both catalogs and the private paired exact-End operator. */
export function mountFarmV2FriendBatchRelease(router:IRouter, run?:Run){
  const names=[["ASSIST","assist-all"],["BORROW","borrow-all"]] as const;
  for (const [kind,name] of names) router.all("/farm/v2/friends/"+name,async(req,res)=>{
    res.setHeader("Cache-Control","private, no-store");
    if (!run || process.env.FARM_V2_FRIEND_BATCH_RELEASE_ENABLED!=="1") {
      res.status(404).json({error:"FRIEND_BATCH_NOT_ENABLED"}); return;
    }
    if (req.method!=="GET"&&req.method!=="POST"){
      res.status(405).json({error:"FRIEND_BATCH_METHOD"});return;
    }
    const { authenticatedUserId:actorId, authenticatedAppId, launchToken }=res.locals;
    if (authenticatedAppId!=="qiankun-futian"||typeof actorId!=="string"||!uuid.test(actorId)||
        typeof launchToken!=="string"||!token.test(launchToken)){
      res.status(401).json({error:"INVALID_LAUNCH_IDENTITY"});return;
    }
    const requestId=req.get("x-request-id");
    const body=req.body;
    if (!requestId||!uuid.test(requestId)||Object.keys(req.query).length||
        (req.method==="POST"&&(!body||typeof body!=="object"||Array.isArray(body)||Reflect.ownKeys(body).length))||
        (req.method==="GET"&&body!==undefined&&(!body||typeof body!=="object"||Array.isArray(body)||Reflect.ownKeys(body).length))){
      res.status(400).json({error:"INVALID_FRIEND_REQUEST"});return;
    }
    try{
      const result=await run(Object.freeze({actorId,launchToken,requestId,kind,mode:req.method==="GET"?"receipt":"start"}));
      res.status(result.status).json(result.body);
    }catch {
      res.status(503).json({error:"FARM_FRIEND_BATCH_ATTEMPT_UNCONFIRMED"});
    }
  });
}
