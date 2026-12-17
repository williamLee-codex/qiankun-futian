import {expect,it,vi} from "vitest";
import {farmAuthorityContext} from "./farm-v2-authority-context";
import {captureApprovedPeakSource,PEAK_CAPTURE_SOURCE_SHA} from "./farm-v2-peak-capture";
const userId="d7310000-0000-4000-8000-000000000001",operationId="d7310000-0000-4000-8000-000000000002";
const scope={userId,requestId:"official-workshop-request"};
const env={VERCEL_ENV:"preview",FARM_V2_PEAK_CAPTURE_SOURCE_ENABLED:"1",FARM_V2_PEAK_CAPTURE_SOURCE_SHA256:PEAK_CAPTURE_SOURCE_SHA};
it("does not read or grant when the candidate flag is closed or the Core permit is absent",async()=>{
 const execute=vi.fn();
 expect(await captureApprovedPeakSource({execute},scope,{})).toBe("disabled");
 expect(await captureApprovedPeakSource({execute},scope,env)).toBe("not_authorized");
 expect(execute).not.toHaveBeenCalled();
});
it("uses only the pinned original capture on the existing transaction, never derives eligibility locally",async()=>{
 const execute=vi.fn().mockResolvedValueOnce({rows:[{ready:true}]}).mockResolvedValueOnce({rows:[{state:"verified"}]});
 expect(await farmAuthorityContext.run({userId,operationId,qualification:799},()=>captureApprovedPeakSource({execute},scope,env))).toBe("verified");
 expect(execute).toHaveBeenCalledTimes(2);
});
it("does not call the function for an unattested version or a mismatched request",async()=>{
 const execute=vi.fn().mockResolvedValueOnce({rows:[{ready:false}]});
 expect(await farmAuthorityContext.run({userId,operationId,qualification:0},()=>captureApprovedPeakSource({execute},scope,env))).toBe("not_authorized");
 expect(execute).toHaveBeenCalledTimes(1);
});
