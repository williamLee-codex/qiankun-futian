// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {createFarmV2Api} from './farmV2ApiClient';import {FarmTerraceTeamBenefits} from './terrace664/FarmTerraceTeamBenefits';
import {BENEFIT_DEED,BENEFIT_MATCH,BENEFIT_OPT,parseBenefitReceipt,parseDeedStatus,type TeamBenefitApi} from './terrace664/terraceTeamBenefits';
const teamId='493cf0da-ec31-4e32-b736-531430460113',week='2026-12-21',seatedAt='2026-12-21T00:00:00Z',transactionId='389972d2-91b4-4d7b-a4dc-42d64bcbd174';
const match={path:BENEFIT_MATCH,body:{week}} as const,deed={path:BENEFIT_DEED,body:{week,teamId,seatedAt}} as const;
afterEach(()=>{cleanup();vi.unstubAllGlobals()});
it('matches an exact server receipt and preserves original ID after network failure/reload',async()=>{
 const journal=new Map<string,string>(),calls:{id:string,body:any}[]=[];
 vi.stubGlobal('location',{origin:'https://farm.example'});vi.stubGlobal('sessionStorage',{getItem:(k:string)=>journal.get(k)??null,setItem:(k:string,v:string)=>journal.set(k,v)});
 vi.stubGlobal('fetch',vi.fn(async(url:string,opts:RequestInit)=>{
 if(url.endsWith('/session'))return Response.json({userId:'u',sessionToken:'cookie-session',reauthenticateUrl:'https://farm.example/launch'});
 if(url.endsWith('/capabilities'))return Response.json({terrace:{manualGrid:true}});
 const id=(opts.headers as Record<string,string>)['x-request-id'],body=JSON.parse(opts.body as string);calls.push({id,body});
 return calls.length===1?Response.json({error:'UNCONFIRMED'},{status:503}):calls.length===2?Response.json({status:'joined',requestId:id,teamId,week,seat:77}):Response.json({status:'joined',requestId:id,teamId,week,seat:3});
 }));
 const make=()=>createFarmV2Api({baseUrl:'https://farm.example/api/farm-backend/',launchToken:'browser-session'});const a=make();expect((await a.readHallCapabilities()).randomMatchLive).toBe(false);
 await expect(a.terraceTeamBenefits.commit(match)).rejects.toThrow('UNCONFIRMED');const b=make();expect(await b.terraceTeamBenefits.pending()).toEqual(match);
 await expect(b.terraceTeamBenefits.commit(deed)).rejects.toThrow('TEAM_BENEFIT_PENDING');await expect(b.terraceTeamBenefits.commit(match)).rejects.toThrow('UNCONFIRMED_TEAM_BENEFIT');
 await expect(b.terraceTeamBenefits.commit(match)).resolves.toMatchObject({status:'joined',teamId,seat:3});expect(await b.terraceTeamBenefits.pending()).toBeNull();expect(new Set(calls.map(c=>c.id)).size).toBe(1);for(const c of calls)expect(c.body).toEqual({week,requestId:c.id});
});
it('allows name deed only with exact server qualification or ownership; rejects false qualification and wrong receipt',()=>{
 const eligible={status:'ok',teamId,week,seatedAt,displayName:'Approved',owned:false,assigned:false,eligibility:{status:'finalized_evidence_required',qualifyingWeeks:0,qualifies:false}};
 expect(parseDeedStatus(eligible)).toMatchObject({eligibility:{qualifies:false,qualifyingWeeks:0}});
 expect(()=>parseDeedStatus({...eligible,eligibility:{status:'qualified',qualifyingWeeks:2,qualifies:true}})).toThrow();expect(()=>parseBenefitReceipt({status:'purchased',requestId:'x',teamId,week,transactionId,assigned:false},deed,'x')).toThrow();
 expect(parseBenefitReceipt({status:'purchased',requestId:'x',teamId,week,transactionId,assigned:true},deed,'x')).toMatchObject({status:'purchased',transactionId});
});
it('shows explicit captain opt-in and blocks purchase for nonqualifying player',async()=>{
 const api:TeamBenefitApi={pending:vi.fn(async()=>null),readRandom:vi.fn(async()=>({status:'ok',week,captains:[{teamId,seatedAt,revision:1,enabled:false}]})),readDeed:vi.fn(async()=>({status:'ok',week,teamId,seatedAt,displayName:'Test team',owned:false,assigned:false,eligibility:{status:'finalized_evidence_required',qualifyingWeeks:0,qualifies:false}})),commit:vi.fn(async()=>({status:'ok',requestId:'x',enabled:true,revision:2}))};
 render(<FarmTerraceTeamBenefits api={api} randomEnabled deedEnabled/>);const opt=await screen.findByRole('button',{name:'開放接受配隊'});const buy=await screen.findByRole('button',{name:'購買永久名契（99 水晶）'});expect((buy as HTMLButtonElement).disabled).toBe(true);await waitFor(()=>expect((opt as HTMLButtonElement).disabled).toBe(false));fireEvent.click(opt);await waitFor(()=>expect(api.commit).toHaveBeenCalledWith({path:BENEFIT_OPT,body:{week,teamId,seatedAt,enabled:true,expectedRevision:1}}));
});
