import type {KeyObject} from "node:crypto";
import type {FarmHostedQaScope} from "./farm-v2-friend-qa-scope.mjs";
export function makeFarmScopedPeerProof(config:{
 scope:FarmHostedQaScope;key:KeyObject;fingerprint:string;launchToken:string;sharedSecret:string|undefined;
 sendPlatform(url:URL,init:RequestInit):Promise<Response>;checkScope():Promise<boolean>;now?:()=>number;
}):(expected:Pick<FarmHostedQaScope,"marker"|"farmDeployment"|"coreDeployment"|"farmSource"|"coreSource">&{
 actorId:string;requestId:string;kind:"ASSIST"|"BORROW";
},upstream?:AbortSignal)=>Promise<Readonly<{expiresAt:number}>|null>;
