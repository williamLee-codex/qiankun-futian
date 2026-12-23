export const BENEFIT_MATCH='farm/v2/terrace/team/match';
export const BENEFIT_OPT='farm/v2/terrace/team/random-opt-in';
export const BENEFIT_DEED='farm/v2/terrace/name-deed/purchase';
export const BENEFIT_DEED_READ='farm/v2/terrace/name-deed';
export const isBenefitPath=(p:string)=>[BENEFIT_MATCH,BENEFIT_OPT,BENEFIT_DEED].includes(p);
const obj=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
const week=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v&&new Date(v+'T00:00:00Z').getUTCDay()===1;
const time=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(v)&&Number.isFinite(Date.parse(v));
const rev=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=2147483646;
export type BenefitIntent={path:typeof BENEFIT_MATCH,body:{week:string}}|{path:typeof BENEFIT_OPT,body:{week:string;teamId:string;seatedAt:string;expectedRevision:number;enabled:boolean}}|{path:typeof BENEFIT_DEED,body:{week:string;teamId:string;seatedAt:string}};
export function parseBenefitIntent(path:string,body:unknown):BenefitIntent{
 if(!obj(body)||!week(body.week))throw Error('INVALID_TEAM_BENEFIT_INTENT');
 if(path===BENEFIT_MATCH&&Object.keys(body).length===1)return{path,body:{week:body.week}};
 if(!uuid(body.teamId)||!time(body.seatedAt))throw Error('INVALID_TEAM_BENEFIT_SCOPE');
 if(path===BENEFIT_DEED&&Object.keys(body).length===3)return{path,body:{week:body.week,teamId:body.teamId,seatedAt:body.seatedAt}};
 if(path===BENEFIT_OPT&&Object.keys(body).length===5&&typeof body.enabled==='boolean'&&rev(body.expectedRevision))return{path,body:{week:body.week,teamId:body.teamId,seatedAt:body.seatedAt,enabled:body.enabled,expectedRevision:body.expectedRevision}};
 throw Error('INVALID_TEAM_BENEFIT_INTENT');
}
export type RandomStatus={status:'weekly_closed'}|{status:'ok';week:string;captains:{teamId:string;seatedAt:string;revision:number;enabled:boolean}[]};
export type DeedStatus={status:'not_eligible'|'weekly_closed'|'team_selection_required'}|{status:'ok';week:string;teamId:string;seatedAt:string;displayName:string;owned:boolean;assigned:boolean;eligibility:{status:string;qualifyingWeeks:number;qualifies:boolean}};
export function parseRandomStatus(v:unknown):RandomStatus{
 if(obj(v)&&v.status==='weekly_closed')return{status:'weekly_closed'};
 if(!obj(v)||v.status!=='ok'||!week(v.week)||!Array.isArray(v.captains)||v.captains.length>3)throw Error('INVALID_RANDOM_STATUS');
 if(!v.captains.every(c=>obj(c)&&uuid(c.teamId)&&time(c.seatedAt)&&rev(c.revision)&&typeof c.enabled==='boolean'))throw Error('INVALID_RANDOM_CAPTAIN');
 if(new Set(v.captains.map(c=>c.teamId)).size!==v.captains.length)throw Error('INVALID_RANDOM_CAPTAIN');
 return{status:'ok',week:v.week,captains:v.captains};
}
export function parseDeedStatus(v:unknown):DeedStatus{
 if(obj(v)&&['not_eligible','weekly_closed','team_selection_required'].includes(String(v.status)))return {status:v.status as 'not_eligible'|'weekly_closed'|'team_selection_required'};
 if(!obj(v)||v.status!=='ok'||!week(v.week)||!uuid(v.teamId)||!time(v.seatedAt)||typeof v.displayName!=='string'||!v.displayName||v.displayName.length>120||typeof v.owned!=='boolean'||typeof v.assigned!=='boolean'||v.assigned&&!v.owned||!obj(v.eligibility))throw Error('INVALID_DEED_STATUS');
 const e=v.eligibility;if(!['qualified','finalized_evidence_required','already_owned','already_owns_another_name','not_eligible'].includes(String(e.status))||typeof e.qualifyingWeeks!=='number'||!Number.isSafeInteger(e.qualifyingWeeks)||e.qualifyingWeeks<0||e.qualifies!==(e.status==='qualified')||e.qualifies&&e.qualifyingWeeks<3)throw Error('INVALID_DEED_ELIGIBILITY');
 return {status:'ok',week:v.week,teamId:v.teamId,seatedAt:v.seatedAt,displayName:v.displayName,owned:v.owned,assigned:v.assigned,eligibility:{status:String(e.status),qualifyingWeeks:e.qualifyingWeeks,qualifies:e.qualifies===true}};
}
export type BenefitReceipt={status:string;requestId:string;teamId?:string;week?:string;seat?:number;assigned?:true;transactionId?:string;revision?:number;enabled?:boolean};
const refused:Record<string,readonly string[]>={
 [BENEFIT_MATCH]:['weekly_closed','no_candidate','friend_capacity_full','friend_not_eligible','intent_conflict'],
 [BENEFIT_OPT]:['weekly_closed','intent_conflict','stale_scope','captain_required','revision_conflict'],
 [BENEFIT_DEED]:['not_eligible','stale_scope','assignment_conflict','already_owns_another_name','name_already_owned','finalized_evidence_required','insufficient_funds','wallet_not_active']
};
export function parseBenefitReceipt(v:unknown,intent:BenefitIntent,requestId:string):BenefitReceipt{
 if(!obj(v)||v.requestId!==requestId||typeof v.status!=='string')throw Error('UNCONFIRMED_TEAM_BENEFIT');
 if(refused[intent.path]?.includes(v.status))return{status:v.status,requestId};
 if(intent.path===BENEFIT_MATCH&&v.status==='joined'&&uuid(v.teamId)&&v.week===intent.body.week&&typeof v.seat==='number'&&Number.isInteger(v.seat)&&v.seat>=1&&v.seat<=50)return {status:v.status,requestId,teamId:v.teamId,week:v.week,seat:v.seat};
 if(intent.path===BENEFIT_OPT&&v.status==='ok'&&v.revision===intent.body.expectedRevision+1&&v.enabled===intent.body.enabled)return {status:v.status,requestId,revision:intent.body.expectedRevision+1,enabled:intent.body.enabled};
 if(intent.path===BENEFIT_DEED&&['purchased','already_owned'].includes(v.status)&&uuid(v.transactionId)&&v.teamId===intent.body.teamId&&v.week===intent.body.week&&v.assigned===true)return {status:v.status,requestId,teamId:intent.body.teamId,week:intent.body.week,assigned:true,transactionId:v.transactionId};
 throw Error('UNCONFIRMED_TEAM_BENEFIT');
}
export type TeamBenefitApi={readRandom():Promise<RandomStatus>;readDeed():Promise<DeedStatus>;pending():Promise<BenefitIntent|null>;commit(intent:BenefitIntent):Promise<BenefitReceipt>};
