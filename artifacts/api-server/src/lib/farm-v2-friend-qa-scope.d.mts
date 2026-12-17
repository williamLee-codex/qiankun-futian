export type FarmHostedQaScope=Readonly<{
  profile:"fixed664-qa"; marker:string; farmHost:string; coreHost:string; farmOrigin:string; coreOrigin:string;
  farmDeployment:string; coreDeployment:string; farmSource:string; coreSource:string;
  expiresAt:number; qaActors:readonly string[]; keyId:string;
}>;
export function readHostedFarmFriendScope(pool:{
  options?:{user?:string;database?:string};
  query(sql:string,values:unknown[]):Promise<{rows:unknown[]}>;
},env:Readonly<Record<string,string|undefined>>,now?:()=>number):Promise<FarmHostedQaScope|null>;
