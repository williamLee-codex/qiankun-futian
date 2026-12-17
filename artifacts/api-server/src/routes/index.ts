import { Router, type IRouter } from "express";
import healthRouter from "./health";
import farmV2Router from "./farm-v2";
import {mountFarmFriendBatchCandidate} from "./farm-v2-friend-batch-candidate";
import {openHostedFarmFriendQaRuntime} from "../lib/farm-v2-friend-qa-runtime";

const router: IRouter = Router();

router.use(healthRouter);
const candidate=openHostedFarmFriendQaRuntime();
if(candidate){
  mountFarmFriendBatchCandidate(router,{
    ready:()=>true,isolatedLaunch:true,
    origin:()=>"https://"+process.env.VERCEL_URL,
    batch:candidate,
  });
}
router.use(farmV2Router);

export default router;
